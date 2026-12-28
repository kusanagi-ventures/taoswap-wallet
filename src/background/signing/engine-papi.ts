import { canonicalizeAccountAddress } from '../permissions/identity';
import { accountAddressesEqual } from '../../shared/identity';
/**
 * PAPI-based signing engine: callData input, SignerPayloadJSON pivot.
 *
 * Replaces PJS-based engine.ts flows. Controllers pass callData: Uint8Array
 * instead of extrinsicBuilder: (api) => SubmittableExtrinsic.
 */
import {
    getChainHandle,
    type ChainHandle,
    type SignerPayloadJSON,
    type InclusionEvent,
    type InclusionResult,
} from '../chain';
import type { BlockWindow } from '../mev-verify';
import { buildFeeEstimateExtrinsic } from '../chain/fee-estimate';
import { parseMetadataHex } from '../chain/metadata';
import { trackCallStart, trackCallEnd } from '../chain/transport';
import { debug, errDetail } from '../../shared/logger';
import { parseMultiSignature } from '../../shared/codec';
import type { NetworkConfig, SignPayloadRequest } from '../../shared/types';
import {
    TX_INCLUSION_TIMEOUT_MS,
    CHAIN_ERROR_PREFIX,
    INNER_ERA_PERIOD,
    WRAPPER_ERA_PERIOD,
    MEV_FEE_QUOTE_MAX_ITERATIONS,
} from '../../shared/constants';
import { isDeviceSigner } from '../../shared/types';
import { DEFAULT_ERA_PERIOD, MEV_INNER_NONCE_OFFSET } from '../chain/consts';
import { ordersDropped, ordersEnded, ordersOpened, orderRan, paysOthers, type SentOrder } from '../chain/open-orders';
import { PALLETS, CALLS } from '../chain/pallets';
import { answered, withTimeout } from '../utils';
import { fetchMevShieldPublicKey, encryptForMevShield } from '../mev-shield';
import { submitViaRelay, type RelaySubmissionResult } from '../relay-client';
import { resolveMevWrapperPaymentAddress } from '../../domain/relay-policy';
import type { SignerAdapter, TxLifecycleEvent } from './types';
import { verifyDispatchOutcome } from './dispatch';
import { assertInnerExecutable } from './inner-order';
import type { OrderTime } from './order-time';
import type { SignPayloadResult } from './types';
import { blake2b } from '@noble/hashes/blake2b';
import { toHex, fromHex } from '@polkadot-api/utils';

export interface SignAndSendPreSignContext {
    chain: ChainHandle;
    payload: SignerPayloadJSON;
    request: SignPayloadRequest;
}

export interface SignAndSendOptions {
    time: OrderTime;
    /** See `OrderToSign`. */
    isNextStep?: true;
    signingQueueHeld?: true;
    preSignCheck?: (context: SignAndSendPreSignContext) => Promise<void>;
    preSubmitCheck?: (context: SignAndSendPreSignContext & { signedTxBytes: Uint8Array }) => Promise<void>;
}

/** What a signer is handed. The node writes its own genesis in the payload: another one signs nothing here. */
function payloadToSignRequest(
    payload: SignerPayloadJSON,
    metadataRpc: string,
    network: NetworkConfig,
): SignPayloadRequest {
    if (payload.genesisHash.toLowerCase() !== network.genesisHash.toLowerCase()) throw new Error('Network mismatch.');
    return {
        id: 1,
        address: payload.address,
        blockHash: payload.blockHash,
        blockNumber: payload.blockNumber,
        era: payload.era,
        genesisHash: payload.genesisHash,
        method: payload.method,
        nonce: payload.nonce,
        specVersion: payload.specVersion,
        tip: payload.tip,
        transactionVersion: payload.transactionVersion,
        version: payload.version,
        signedExtensions: payload.signedExtensions,
        assetId: payload.assetId,
        metadataHash: payload.metadataHash,
        mode: payload.mode,
        withSignedTransaction: true,
        metadataRpc,
    };
}

const isDevice = ({ signerKind: kind }: SignerAdapter) => isDeviceSigner({ signer: { kind } });

/** The phase of a signature about to be asked, with the time that a device gives for it. */
const asking = (phase: 'signing' | 'signing_inner', adapter: SignerAdapter): TxLifecycleEvent => ({
    phase,
    ...(isDevice(adapter) ? { deadlineAt: Date.now() + adapter.signingTimeoutMs } : {}),
    ...(adapter.signerKind === 'ledger' ? { isLedger: true } : {}),
});

/** A signature, asked for only while its order is awaited. Who holds a device takes their time: the order has its own again after. */
async function signedInTime(
    adapter: SignerAdapter,
    time: OrderTime,
    label: string,
    sign: () => Promise<SignPayloadResult>,
): Promise<SignPayloadResult> {
    time.assertAwaited(adapter);
    if (!isDevice(adapter)) return answered(sign(), label, adapter.signingTimeoutMs);
    const result = await withTimeout(sign(), adapter.signingTimeoutMs, label);
    time.restart();
    return result;
}

/** Reads again, once signed, what the order depends on: the authority of its signers, then its time and its wallet. */
async function recheck(time: OrderTime, signers: SignerAdapter[]): Promise<void> {
    for (const signer of signers) await signer.recheck?.();
    time.assertAwaited(...signers);
}

async function assembleResult(chain: ChainHandle, payload: SignerPayloadJSON, result: SignPayloadResult) {
    if (result.signatureFormat) {
        if (!result.signedTransaction) throw new Error('A complete signed extrinsic is required.');
        const signedTxBytes = fromHex(result.signedTransaction);
        return {
            signedTxBytes,
            signedTxHex: result.signedTransaction,
            txHash: toHex(blake2b(signedTxBytes, { dkLen: 32 })),
        };
    }
    const sig = parseMultiSignature(result.signature);
    return chain.assembleSignedExtrinsic({ ...payload, ...result.signedMode }, sig.bytes, undefined, sig.signingType);
}

// Every submitting route builds a mortal payload with the explicit period below.
// The preparation checkpoint is a conservative lower bound; even a quantized era
// expires no later than checkpoint + period. Never use the current network/head here.
function submissionWindow(blockNumber: string, period: number) {
    const fromBlock = Number(blockNumber);
    const toBlock = fromBlock + period - 1;
    if (!blockNumber || !Number.isSafeInteger(fromBlock) || fromBlock < 0 || !Number.isSafeInteger(toBlock)) {
        throw new Error('Invalid submission checkpoint');
    }
    return { fromBlock, toBlock };
}

const sentOrder = (chain: ChainHandle, payload: SignerPayloadJSON, hash: string, era: number): SentOrder => ({
    genesisHash: payload.genesisHash,
    address: payload.address,
    hash,
    nonce: Number(payload.nonce),
    era,
    lastBlock: submissionWindow(payload.blockNumber, era).toBlock,
    paysOthers: paysOthers(chain.decodeCallRecursive(payload.method)),
});

/** What leaves with an envelope: a single order of its signer, or one of each signer. */
const enveloped = (envelope: SentOrder, inner: SentOrder): SentOrder[] =>
    accountAddressesEqual(envelope.address, inner.address)
        ? [{ ...inner, hash: envelope.hash, nonce: envelope.nonce, inner: inner.hash }]
        : [envelope, { ...inner, isSealed: true }];

function notifyProgress(
    callback: ((event: TxLifecycleEvent) => void | Promise<void>) | undefined,
    event: TxLifecycleEvent,
): void {
    Promise.resolve()
        .then(() => callback?.(event))
        .catch((error) => debug('[engine-papi]', 'progress persistence failed', errDetail(error)));
}

interface Sending {
    assembled: { signedTxBytes: Uint8Array; txHash: string };
    callData: Uint8Array;
    orders: SentOrder[];
    time: OrderTime;
    signers: SignerAdapter[];
    label: string;
    onPhaseChange?: (event: TxLifecycleEvent) => void | Promise<void>;
    lastChecks?: () => Promise<void>;
}

/** Sends what was signed, and follows it until a final block tells its outcome. */
async function sendAndVerify(
    chain: ChainHandle,
    sending: Sending,
): Promise<{ inclusion: import('../chain').InclusionResult; events: InclusionEvent[] }> {
    // Those that an envelope hides end with it, unless it opens.
    let ended = sending.orders.flatMap(({ hash, inner }) => (inner ? [{ hash }, { hash: inner }] : [{ hash }]));
    try {
        const inclusion = await sendAndFollow(chain, sending);
        const events = await verifyInclusion(chain, sending, inclusion);
        // What it opened on is followed from here: `verifyInnerTx` ends it.
        ended = sending.orders.filter(({ isSealed }) => !isSealed);
        return { inclusion, events };
    } finally {
        await ordersEnded(ended);
    }
}

/** Sends what was signed once its last checks hold and while it is awaited, and follows it to its final block. The record
 *  leaves the outcome open from before the send: only a check that stops it closes it, since what left may go through though
 *  the node refused it. */
async function sendAndFollow(
    chain: ChainHandle,
    { assembled: { signedTxBytes, txHash }, orders, time, signers, label, onPhaseChange, lastChecks }: Sending,
): Promise<import('../chain').InclusionResult> {
    let sent = false;
    try {
        await recheck(time, signers);
        await lastChecks?.();
        await ordersOpened(orders);
        const onStatus = (kind: string) => {
            if (kind === 'ready' || kind === 'broadcast') notifyProgress(onPhaseChange, { phase: kind, txHash });
            else if (kind === 'inBlock') notifyProgress(onPhaseChange, { phase: 'in_block_unverified', txHash });
        };
        const onSending = () => {
            time.assertAwaited(...signers);
            sent = true;
        };
        return await answered(chain.submitAndWatch(signedTxBytes, onStatus, onSending), label, TX_INCLUSION_TIMEOUT_MS);
    } catch (error) {
        if (!sent) {
            await ordersDropped(orders);
            await onPhaseChange?.({ phase: 'refused', txHash, dispatchOutcome: 'failure' });
        }
        throw error;
    }
}

async function verifyInclusion(
    chain: ChainHandle,
    { assembled: { txHash }, callData, onPhaseChange }: Sending,
    inclusion: import('../chain').InclusionResult,
): Promise<InclusionEvent[]> {
    let events: InclusionEvent[] = [];
    let call: import('../chain').RawDecodedCall | undefined;
    try {
        events = await chain.getBlockEvents(inclusion.blockHash);
        call = chain.decodeCallRecursive(toHex(callData));
    } catch (error) {
        debug('[engine-papi]', 'inclusion verification unavailable', errDetail(error));
    }
    const result = verifyDispatchOutcome(events, inclusion.extrinsicIndex, call, chain);
    await orderRan(chain, txHash, { dispatchOutcome: result.outcome, blockHash: inclusion.blockHash });
    await onPhaseChange?.({
        phase: 'in_block',
        txHash,
        blockHash: inclusion.blockHash,
        blockNumber: inclusion.blockNumber,
        dispatchOutcome: result.outcome,
    });
    if (result.outcome !== 'success')
        throw Object.assign(
            new Error(
                result.outcome === 'failure'
                    ? `${CHAIN_ERROR_PREFIX} ${result.error}`
                    : 'Transaction outcome could not be verified.',
            ),
            {
                txHash,
                blockHash: inclusion.blockHash,
                blockNumber: inclusion.blockNumber,
                dispatchOutcome: result.outcome,
                i18nKey: result.outcome === 'unknown' ? 'accounts:messageAuthority.verificationUnknown' : undefined,
            },
        );
    return events.filter(
        (event) => event.phase?.isApplyExtrinsic && event.phase.asApplyExtrinsic === inclusion.extrinsicIndex,
    );
}

/**
 * Sign and submit a transaction using callData + ChainHandle.
 * Replaces the PJS-based signAndSendExtrinsic.
 */
export async function signAndSendExtrinsic(
    rpcEndpoint: string,
    fromAddress: string,
    callData: Uint8Array,
    adapter: SignerAdapter,
    network: NetworkConfig,
    onPhaseChange: ((event: TxLifecycleEvent) => void | Promise<void>) | undefined,
    options: SignAndSendOptions,
): Promise<{ txHash: string; blockNumber?: string; blockHash?: string; events?: InclusionEvent[] }> {
    if (adapter.authorizationProfile && adapter.runExclusiveSigning && !options.signingQueueHeld) {
        return adapter.runExclusiveSigning(network, (scoped) =>
            signAndSendExtrinsic(rpcEndpoint, fromAddress, callData, scoped, network, onPhaseChange, {
                ...options,
                signingQueueHeld: true,
            }),
        );
    }
    trackCallStart();

    try {
        const chain = await getChainHandle(rpcEndpoint);
        const metadataRpc = chain.getMetadataHex();

        const { payload } = await chain.getSignerPayload(callData, fromAddress, {
            order: { isNextStep: options.isNextStep },
        });
        if (adapter.authorizationProfile) payload.authorizationProfile = adapter.authorizationProfile;
        const request = payloadToSignRequest(payload, metadataRpc, network);

        if (adapter.signerKind === 'ledger') {
            request.metadataBytesHex = metadataRpc;
        }

        // The terms of another wallet or network would be its own.
        options.time.assertAwaited(adapter);
        await options.preSignCheck?.({ chain, payload, request });

        await onPhaseChange?.(asking('signing', adapter));
        const result = await signedInTime(adapter, options.time, 'Transaction signing', () =>
            adapter.signPayload(request, network),
        );

        const assembled = await assembleResult(chain, payload, result);

        await options.preSubmitCheck?.({ chain, payload, request, signedTxBytes: assembled.signedTxBytes });
        await recheck(options.time, [adapter]);
        await onPhaseChange?.({
            phase: 'submitting',
            txHash: assembled.txHash,
            dispatchOutcome: 'unknown',
            verificationContext: { genesisHash: network.genesisHash, rpcEndpoint },
            submissionWindow: submissionWindow(payload.blockNumber, DEFAULT_ERA_PERIOD),
        });

        const { inclusion, events } = await sendAndVerify(chain, {
            assembled,
            callData,
            orders: [sentOrder(chain, payload, assembled.txHash, DEFAULT_ERA_PERIOD)],
            time: options.time,
            signers: [adapter],
            label: 'Transaction inclusion',
            onPhaseChange,
        });

        return { txHash: assembled.txHash, blockNumber: inclusion.blockNumber, blockHash: inclusion.blockHash, events };
    } finally {
        trackCallEnd();
    }
}

/**
 * Sign an extrinsic without submitting. Returns raw bytes + hash.
 * Used for MEV inner signing and relay flows.
 */
export async function signExtrinsicOnly(
    rpcEndpoint: string,
    fromAddress: string,
    callData: Uint8Array,
    adapter: SignerAdapter,
    network: NetworkConfig,
    opts: { time: OrderTime; era?: number; nonce?: number; signingQueueHeld?: true },
    onPhaseChange?: (event: TxLifecycleEvent) => void | Promise<void>,
): Promise<{ signedBytes: Uint8Array; txHash: string; blockNumber: string }> {
    if (adapter.authorizationProfile && adapter.runExclusiveSigning && !opts.signingQueueHeld) {
        return adapter.runExclusiveSigning(network, (scoped) =>
            signExtrinsicOnly(
                rpcEndpoint,
                fromAddress,
                callData,
                scoped,
                network,
                { ...opts, signingQueueHeld: true },
                onPhaseChange,
            ),
        );
    }
    trackCallStart();

    try {
        const chain = await getChainHandle(rpcEndpoint);
        const metadataRpc = chain.getMetadataHex();

        const { payload } = await chain.getSignerPayload(callData, fromAddress, {
            era: opts.era ?? INNER_ERA_PERIOD,
            nonce: opts.nonce,
        });
        if (adapter.authorizationProfile) payload.authorizationProfile = adapter.authorizationProfile;
        const request = payloadToSignRequest(payload, metadataRpc, network);

        if (adapter.signerKind === 'ledger') {
            request.metadataBytesHex = metadataRpc;
        }

        await onPhaseChange?.(asking('signing', adapter));
        const result = await signedInTime(adapter, opts.time, 'Transaction signing', () =>
            adapter.signPayload(request, network),
        );

        const assembled = await assembleResult(chain, payload, result);

        return { signedBytes: assembled.signedTxBytes, txHash: assembled.txHash, blockNumber: payload.blockNumber };
    } finally {
        trackCallEnd();
    }
}

/**
 * Sign inner tx, encrypt with ML-KEM-768, submit via external HTTP relay.
 */
export async function signEncryptAndSubmitViaRelay(
    rpcEndpoint: string,
    fromAddress: string,
    callData: Uint8Array,
    adapter: SignerAdapter,
    network: NetworkConfig,
    time: OrderTime,
    onPhaseChange?: (event: TxLifecycleEvent) => void | Promise<void>,
    signingQueueHeld = false,
): Promise<{ innerTxHash: string; innerWindow: BlockWindow; relayResult: RelaySubmissionResult }> {
    if (adapter.authorizationProfile && adapter.runExclusiveSigning && !signingQueueHeld) {
        return adapter.runExclusiveSigning(network, (scoped) =>
            signEncryptAndSubmitViaRelay(
                rpcEndpoint,
                fromAddress,
                callData,
                scoped,
                network,
                time,
                onPhaseChange,
                true,
            ),
        );
    }
    const {
        signedBytes,
        txHash: innerTxHash,
        blockNumber,
    } = await signExtrinsicOnly(rpcEndpoint, fromAddress, callData, adapter, network, { time }, onPhaseChange);

    await onPhaseChange?.({ phase: 'encrypting', innerTxHash });
    const pkBytes = await fetchMevShieldPublicKey(rpcEndpoint);
    const ciphertext = await encryptForMevShield(pkBytes, signedBytes);
    const ciphertextHex = toHex(ciphertext);

    await recheck(time, [adapter]);
    const innerWindow = submissionWindow(blockNumber, INNER_ERA_PERIOD);
    await onPhaseChange?.({
        phase: 'submitting_encrypted',
        txHash: innerTxHash,
        submissionWindow: innerWindow,
        innerTxHash,
        dispatchOutcome: 'unknown',
        verificationContext: { genesisHash: network.genesisHash, rpcEndpoint },
    });
    await adapter.recheck?.();
    const relayResult = await submitViaRelay(fromAddress, ciphertextHex);

    return { innerTxHash, innerWindow, relayResult };
}

/** Public-only fee preparation shared by confirmation and the signing engine. */
export async function prepareEncryptedFeeQuote(
    chain: ChainHandle,
    rpcEndpoint: string,
    fromAddress: string,
    callData: Uint8Array,
    options: {
        authorizationProfile?: SignerPayloadJSON['authorizationProfile'];
        relayAddress?: string;
        wrapperAuthorizationProfile?: SignerPayloadJSON['authorizationProfile'];
        feeBatchAddress?: string;
        sourceNonce?: number;
        wrapperNonce?: number;
    },
) {
    const hasRelay = !!options.relayAddress && !accountAddressesEqual(options.relayAddress, fromAddress);
    const sourceNonce = options.sourceNonce ?? (await chain.getNonce(fromAddress));
    const innerNonce = hasRelay ? sourceNonce : sourceNonce + MEV_INNER_NONCE_OFFSET;
    const wrapperAddress = resolveMevWrapperPaymentAddress(fromAddress, hasRelay, options.relayAddress);
    const wrapperNonce = options.wrapperNonce ?? (hasRelay ? await chain.getNonce(wrapperAddress) : sourceNonce);
    const pkBytes = await fetchMevShieldPublicKey(rpcEndpoint);
    const parsed = parseMetadataHex(chain.getMetadataHex());
    let compensation = 0n;
    // Compensation changes SCALE compact width, so converge before any real proof.
    for (let attempt = 0; attempt < MEV_FEE_QUOTE_MAX_ITERATIONS; attempt++) {
        const innerCallData = options.feeBatchAddress
            ? chain.flattenBatch(
                  callData,
                  chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_keep_alive, {
                      dest: { Id: options.feeBatchAddress },
                      value: compensation,
                  }),
                  true,
              )
            : callData;
        const { payload } = await chain.getSignerPayload(innerCallData, fromAddress, {
            era: INNER_ERA_PERIOD,
            nonce: innerNonce,
        });
        const innerPayload = {
            ...payload,
            authorizationProfile: options.authorizationProfile,
            generationOffset: hasRelay ? 0 : MEV_INNER_NONCE_OFFSET,
        };
        const dummySigned = await buildFeeEstimateExtrinsic(parsed, innerPayload);
        // The wrapper pays for the size of its ciphertext alone.
        const dummyCipher = await encryptForMevShield(pkBytes, new Uint8Array(dummySigned.length));
        const wrapperCall = chain.buildCall(PALLETS.MevShield, CALLS.MevShield.submit_encrypted, {
            ciphertext: dummyCipher,
        });
        const { payload: outerPayload } = await chain.getSignerPayload(wrapperCall, wrapperAddress, {
            era: WRAPPER_ERA_PERIOD,
            nonce: wrapperNonce,
        });
        const wrapperFee = await chain.getFeeEstimate({
            ...outerPayload,
            authorizationProfile: hasRelay ? options.wrapperAuthorizationProfile : options.authorizationProfile,
        });
        if (!options.feeBatchAddress || wrapperFee === compensation) {
            return { innerCallData, innerPayload, wrapperFee, pkBytes };
        }
        compensation = wrapperFee;
    }
    throw new Error('accounts:messageAuthority.changed');
}

/** An envelope in its block, and where what it opens on may be. */
export interface EncryptedSubmission {
    txHash: string;
    blockHash?: string;
    innerTxHash: string;
    innerWindow: BlockWindow;
    events?: InclusionEvent[];
}

const innerWindowFrom = (envelope: InclusionResult, { lastBlock }: SentOrder): BlockWindow => ({
    fromBlock: Number(envelope.blockNumber),
    toBlock: lastBlock,
});

/**
 * On-chain MEV Shield: sign inner tx, encrypt, build submitEncrypted wrapper, sign & submit.
 */
export async function signAndSubmitEncrypted(
    rpcEndpoint: string,
    fromAddress: string,
    callData: Uint8Array,
    adapter: SignerAdapter,
    network: NetworkConfig,
    options: {
        time: OrderTime;
        relayAdapter?: SignerAdapter;
        relayAddress?: string;
        signingQueueHeld?: true;
        feeBatchAddress?: string;
        onBeforeWrapperSign?: () => void | Promise<void>;
        waitForRelayReady?: Promise<void>;
        onCiphertextReady?: (
            ciphertextHex: string,
            meta: {
                fromAddress: string;
                wrapperAddress: string;
                wrapperNonce: number | undefined;
                innerSignedAt: number;
                sourceNonce: number;
                sourcePayload: Pick<
                    SignPayloadRequest,
                    'specVersion' | 'transactionVersion' | 'blockHash' | 'blockNumber'
                >;
                innerOrder: SentOrder;
                innerSigner: SignerAdapter;
            },
        ) => void;
    },
    onPhaseChange?: (event: TxLifecycleEvent) => void | Promise<void>,
): Promise<EncryptedSubmission> {
    const separateSigner = !!(
        options.relayAdapter &&
        options.relayAddress &&
        !accountAddressesEqual(options.relayAddress, fromAddress)
    );
    if (!options.signingQueueHeld) {
        const signers: { address: string; adapter: SignerAdapter; role: 'inner' | 'wrapper' }[] = [
            { address: fromAddress, adapter, role: 'inner' },
        ];
        if (separateSigner)
            signers.push({ address: options.relayAddress!, adapter: options.relayAdapter!, role: 'wrapper' });
        // Lock actual accounts in a stable order so opposite relay pairs cannot deadlock.
        signers.sort((a, b) =>
            String(canonicalizeAccountAddress(a.address)).localeCompare(String(canonicalizeAccountAddress(b.address))),
        );
        const acquire = (
            index: number,
            inner: SignerAdapter,
            wrapper: SignerAdapter | undefined,
        ): Promise<EncryptedSubmission> => {
            const next = signers[index];
            if (!next)
                return signAndSubmitEncrypted(
                    rpcEndpoint,
                    fromAddress,
                    callData,
                    inner,
                    network,
                    { ...options, relayAdapter: wrapper, signingQueueHeld: true },
                    onPhaseChange,
                );
            const proceed = (scoped: SignerAdapter) =>
                acquire(index + 1, next.role === 'inner' ? scoped : inner, next.role === 'inner' ? wrapper : scoped);
            return next.adapter.authorizationProfile && next.adapter.runExclusiveSigning
                ? next.adapter.runExclusiveSigning(network, proceed)
                : proceed(next.adapter);
        };
        return acquire(0, adapter, options.relayAdapter);
    }
    trackCallStart();

    try {
        const chain = await getChainHandle(rpcEndpoint);
        const metadataRpc = chain.getMetadataHex();

        const hasRelay = separateSigner;
        const currNonce = await chain.getNonce(fromAddress, { callData, isEnvelope: !hasRelay });
        const innerNonce = hasRelay ? currNonce : currNonce + MEV_INNER_NONCE_OFFSET;

        const wrapperSignerAdapter = hasRelay ? options.relayAdapter! : adapter;
        const wrapperSignerAddress = resolveMevWrapperPaymentAddress(fromAddress, hasRelay, options.relayAddress);
        const wrapperNonce = hasRelay ? await chain.getNonce(wrapperSignerAddress, {}) : currNonce;
        let innerCallData = callData;
        let pkBytes: Uint8Array | undefined;

        if (options.feeBatchAddress) {
            const quote = await prepareEncryptedFeeQuote(chain, rpcEndpoint, fromAddress, callData, {
                authorizationProfile: adapter.authorizationProfile,
                relayAddress: hasRelay ? wrapperSignerAddress : undefined,
                wrapperAuthorizationProfile: wrapperSignerAdapter.authorizationProfile,
                feeBatchAddress: options.feeBatchAddress,
                sourceNonce: currNonce,
                wrapperNonce,
            });
            innerCallData = quote.innerCallData;
            pkBytes = quote.pkBytes;
        }

        const { payload: innerPayload } = await chain.getSignerPayload(innerCallData, fromAddress, {
            era: INNER_ERA_PERIOD,
            nonce: innerNonce,
        });
        const since = Date.now();

        const innerRequest = payloadToSignRequest(innerPayload, metadataRpc, network);
        if (adapter.signerKind === 'ledger') {
            innerRequest.metadataBytesHex = metadataRpc;
        }

        await onPhaseChange?.(asking('signing_inner', adapter));
        const innerResult = await signedInTime(adapter, options.time, 'Inner transaction signing', () =>
            adapter.signPayload(innerRequest, network, hasRelay ? 0n : BigInt(MEV_INNER_NONCE_OFFSET)),
        );

        const innerAssembled = await assembleResult(chain, innerPayload, innerResult);
        const innerTxHash = innerAssembled.txHash;
        const innerOrder = { ...sentOrder(chain, innerPayload, innerTxHash, INNER_ERA_PERIOD), since };

        await onPhaseChange?.({ phase: 'encrypting', innerTxHash });
        await chain.ensureAlive();

        pkBytes ??= await fetchMevShieldPublicKey(rpcEndpoint);
        const ciphertext = await encryptForMevShield(pkBytes, innerAssembled.signedTxBytes);
        const ciphertextHex = toHex(ciphertext);

        options.onCiphertextReady?.(ciphertextHex, {
            fromAddress,
            wrapperAddress: wrapperSignerAddress,
            wrapperNonce,
            innerSignedAt: Date.now(),
            sourceNonce: currNonce,
            sourcePayload: {
                specVersion: innerPayload.specVersion,
                transactionVersion: innerPayload.transactionVersion,
                blockHash: innerPayload.blockHash,
                blockNumber: innerPayload.blockNumber,
            },
            innerOrder,
            innerSigner: adapter,
        });

        if (options.onBeforeWrapperSign) {
            await options.onBeforeWrapperSign();
        }
        await onPhaseChange?.({ phase: 'signing_wrapper' });
        await personReady(options);

        await chain.ensureAlive();
        const takesTime = [adapter, wrapperSignerAdapter].some(isDevice);
        if (takesTime) await assertInnerExecutable(chain, innerPayload);

        const wrapperCallData = chain.buildCall(PALLETS.MevShield, CALLS.MevShield.submit_encrypted, {
            ciphertext: fromHexToU8a(ciphertextHex),
        });

        const { payload: wrapperPayload } = await chain.getSignerPayload(wrapperCallData, wrapperSignerAddress, {
            era: WRAPPER_ERA_PERIOD,
            nonce: wrapperNonce,
        });

        const wrapperRequest = payloadToSignRequest(wrapperPayload, metadataRpc, network);
        if (wrapperSignerAdapter.signerKind === 'ledger') {
            wrapperRequest.metadataBytesHex = metadataRpc;
        }

        const wrapperResult = await signedInTime(
            wrapperSignerAdapter,
            options.time,
            'Wrapper transaction signing',
            () => wrapperSignerAdapter.signPayload(wrapperRequest, network),
        );

        const wrapperAssembled = await assembleResult(chain, wrapperPayload, wrapperResult);

        await recheck(options.time, [adapter, wrapperSignerAdapter]);
        await onPhaseChange?.({
            phase: 'submitting_encrypted',
            txHash: wrapperAssembled.txHash,
            submissionWindow: submissionWindow(wrapperPayload.blockNumber, WRAPPER_ERA_PERIOD),
            dispatchOutcome: 'unknown',
            verificationContext: { genesisHash: network.genesisHash, rpcEndpoint },
        });

        const { inclusion, events } = await sendAndVerify(chain, {
            assembled: wrapperAssembled,
            callData: wrapperCallData,
            orders: enveloped(
                sentOrder(chain, wrapperPayload, wrapperAssembled.txHash, WRAPPER_ERA_PERIOD),
                innerOrder,
            ),
            time: options.time,
            signers: [adapter, wrapperSignerAdapter],
            label: 'MEV wrapper inclusion',
            onPhaseChange,
            lastChecks: async () => {
                if (takesTime) await assertInnerExecutable(chain, innerPayload);
            },
        });

        return {
            txHash: wrapperAssembled.txHash,
            blockHash: inclusion.blockHash,
            innerTxHash,
            innerWindow: innerWindowFrom(inclusion, innerOrder),
            events,
        };
    } finally {
        trackCallEnd();
    }
}

/** Waits for the person to say that the relay's device is at hand, which starts the time of the order again. */
async function personReady({ time, waitForRelayReady }: { time: OrderTime; waitForRelayReady?: Promise<void> }) {
    if (!waitForRelayReady) return;
    await waitForRelayReady;
    time.restart();
}

function fromHexToU8a(hex: string): Uint8Array {
    const h = hex.startsWith('0x') ? hex.slice(2) : hex;
    const bytes = new Uint8Array(h.length / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
}

/**
 * Sign and submit only the MEV Shield wrapper (for retry after wrapper-signing failure).
 */
export async function signAndSubmitWrapperOnly(
    rpcEndpoint: string,
    ciphertextHex: string,
    wrapperSignerAdapter: SignerAdapter,
    wrapperSignerAddress: string,
    wrapperNonce: number | undefined,
    network: NetworkConfig,
    options: {
        time: OrderTime;
        innerOrder: SentOrder;
        innerSigner: SignerAdapter;
        waitForRelayReady?: Promise<void>;
        onBeforeWrapperSign?: () => void | Promise<void>;
        preSubmitCheck?: () => Promise<void>;
        signingQueueHeld?: true;
    },
    onPhaseChange?: (event: TxLifecycleEvent) => void | Promise<void>,
): Promise<{ txHash: string; blockHash?: string; innerWindow: BlockWindow; events?: InclusionEvent[] }> {
    if (
        wrapperSignerAdapter.authorizationProfile &&
        wrapperSignerAdapter.runExclusiveSigning &&
        !options.signingQueueHeld
    ) {
        return wrapperSignerAdapter.runExclusiveSigning(network, (scoped) =>
            signAndSubmitWrapperOnly(
                rpcEndpoint,
                ciphertextHex,
                scoped,
                wrapperSignerAddress,
                wrapperNonce,
                network,
                { ...options, signingQueueHeld: true },
                onPhaseChange,
            ),
        );
    }
    const signers = [options.innerSigner, wrapperSignerAdapter];
    await recheck(options.time, signers);
    await options.preSubmitCheck?.();
    if (options.onBeforeWrapperSign) {
        await options.onBeforeWrapperSign();
    }
    await onPhaseChange?.({ phase: 'signing_wrapper' });
    await personReady(options);

    const chain = await getChainHandle(rpcEndpoint);
    await chain.ensureAlive();
    const metadataRpc = chain.getMetadataHex();

    const wrapperCallData = chain.buildCall(PALLETS.MevShield, CALLS.MevShield.submit_encrypted, {
        ciphertext: fromHexToU8a(ciphertextHex),
    });

    const { payload: wrapperPayload } = await chain.getSignerPayload(wrapperCallData, wrapperSignerAddress, {
        era: WRAPPER_ERA_PERIOD,
        nonce: wrapperNonce,
    });

    const wrapperRequest = payloadToSignRequest(wrapperPayload, metadataRpc, network);
    if (wrapperSignerAdapter.signerKind === 'ledger') {
        wrapperRequest.metadataBytesHex = metadataRpc;
    }

    const wrapperResult = await signedInTime(wrapperSignerAdapter, options.time, 'Wrapper transaction signing', () =>
        wrapperSignerAdapter.signPayload(wrapperRequest, network),
    );

    const wrapperAssembled = await assembleResult(chain, wrapperPayload, wrapperResult);

    await recheck(options.time, signers);
    await onPhaseChange?.({
        phase: 'submitting_encrypted',
        txHash: wrapperAssembled.txHash,
        submissionWindow: submissionWindow(wrapperPayload.blockNumber, WRAPPER_ERA_PERIOD),
        dispatchOutcome: 'unknown',
        verificationContext: { genesisHash: network.genesisHash, rpcEndpoint },
    });

    const { inclusion, events } = await sendAndVerify(chain, {
        assembled: wrapperAssembled,
        callData: wrapperCallData,
        orders: enveloped(
            sentOrder(chain, wrapperPayload, wrapperAssembled.txHash, WRAPPER_ERA_PERIOD),
            options.innerOrder,
        ),
        time: options.time,
        signers,
        label: 'MEV wrapper inclusion',
        onPhaseChange,
        lastChecks: options.preSubmitCheck,
    });

    return {
        txHash: wrapperAssembled.txHash,
        blockHash: inclusion.blockHash,
        innerWindow: innerWindowFrom(inclusion, options.innerOrder),
        events,
    };
}
