import { canAffordFeeAndReserve } from '../balance';
import { CRYPTO_PROFILES, isCryptoProfile } from '../../platform/subtensor-crypto';
import { accountAddressesEqual, canonicalizeAccountAddress, findAccountByAddress } from '../../shared/identity';
import {
    readRecipientRegistration,
    buildRecipientRegistrationCall,
    readRegisteredRecipientGuard,
} from '../chain/recipient-registration';
import { readCryptoAuthority } from '../signing/authority';
import { getReceivingAddress } from './accounts';
import { assertCallDataMatchesHash, assertMultisigCallReady, findMultisigCallData } from './multisig';
import { CONSTANTS, STORAGE } from '../chain/pallets';
import type { PreparedTransferQuote } from '../../shared/messages';
import { withFeeAuthorization } from './context';
/**
 * Background controller: extrinsic RPC handlers and helpers.
 */
import {
    assertVaultWriteContextMatches,
    requirePermissionCoordinator,
    type ControllerContext,
    type DeferredPureProxy,
    type VaultWriteContext,
} from './context';
import { stringCamelCase } from '@polkadot/util';
import { assertString } from '../../shared/guards';
import type { DecodedCallInfo } from '../../shared/messages';
import type {
    NetworkConfig,
    ProxyRelationship,
    VaultPlaintext,
    VaultUnlockedState,
    CallDecodeStatus,
} from '../../shared/types';
import { isMultisig as isMultisigHelper, isWatchOnly as isWatchOnlyHelper, KIND } from '../../shared/types';
import type { SignerAdapter } from '../signing';
import { signAndSendExtrinsic } from '../signing/engine-papi';
import { OrderTime } from '../signing/order-time';
import { getChainHandle, type ChainHandle, type RawDecodedCall, CallDecodeError } from '../chain';
import { PALLETS, CALLS } from '../chain/pallets';
import { toLedgerUserError } from '../../shared/ledger-errors';
import { buildProgressCallback } from './tx-ops';
import {
    APPROVAL_ERROR_MESSAGES,
    buildTxMessages,
    TRANSFER_ANNOUNCED_MESSAGE,
    WALLET_LOCKED_ERROR,
} from '../../shared/tx-messages';
import { signerBehavior, signerBehaviorByKind } from '../../shared/signer-behavior';
import { CALL_ARGS, collectPreviewCalls, summarizeCall } from '../../shared/call-labels';
import { inTao, throughProxy } from '../../shared/order-summary';
import { partsOf, serializeArgValue } from '../call-args';
import { callsRunBy } from '../chain-utils';
import { limitOrderTerms } from '../limit-orders';
import { wrapCallForProxyOrAnnounce, buildProxyCallDataOrAnnounce, queryChainProxies } from '../proxy-chain';
import type { AnnounceMetadata } from '../proxy-chain';
import { sameTerms } from '../reviewed-terms';
import {
    createProxyCapabilityChecker,
    evaluateProxyCallCapability,
    getProxyFilterData,
    PROXY_CALL_CAPABILITY,
    proxyCallContext,
} from '../proxy-filter';
import {
    addPendingAnnouncement,
    addPendingOperation,
    addPureProxyAccount,
    assertNoDuplicateAnnouncement,
    withGenesisHash,
} from '../../domain/vault';
import { createId, nowIso, truncateMiddle } from '../../shared/utils';
import { buildAsMultiExtrinsic, calculateMultisigDeposit, getMultisigDepositInfo } from '../multisig-service';
import type {
    EstimateFeePayload,
    EstimateFeeResult,
    SendTaoPayload,
    StartSendTaoResult,
    EstimateCustomExtrinsicFeePayload,
    EstimateCustomExtrinsicFeeResult,
    EstimateSignRequestFeePayload,
    SubmitCustomExtrinsicPayload,
} from '../../shared/messages';
import { debug, errDetail } from '../../shared/logger';
import { RPC_METHODS } from '../chain/consts';
import { fromHex, toHex } from '@polkadot-api/utils';
import { blake2b } from '@noble/hashes/blake2b';

export interface SendTaoExecution {
    operationId: string;
    time: OrderTime;
    quote: PreparedTransferQuote;
    recheck: () => Promise<void>;
    fromAddress: string;
    toAddress: string;
    amountRao: bigint;
    isMaxSend: boolean;
    viaPureProxy?: { pureAddress: string; proxyType: string };
    proxyDelay: number;
    adapter: SignerAdapter;
    network: NetworkConfig;
}

function requireDeveloperMode(ctx: ControllerContext): VaultUnlockedState {
    const state = ctx.vault.requireUnlockedState();
    if (!state.settings.developerMode) {
        throw new Error('Developer Mode is not enabled.');
    }
    return state;
}

function validateCallDataHex(hex: string): void {
    if (!hex || typeof hex !== 'string') throw new Error('Call data is required.');
    if (!/^0x[0-9a-fA-F]*$/.test(hex))
        throw new Error('Invalid hex format. Must start with 0x and contain only hex characters.');
    if (hex.length < 6) throw new Error('Call data is too short to be a valid extrinsic call.');
    if (hex.length % 2 !== 0) throw new Error('Hex string must have even length.');
}

const transferQuoteSession = crypto.randomUUID();

/** Incremental reserve for `count` announcements; final dispatch can enforce it even without a recipient preimage. */
export async function prepareAnnouncementReserve(
    chain: ChainHandle,
    delegate: string,
    blockHash: string,
    enforceFunding: boolean,
    count = 1,
): Promise<bigint> {
    const current = (await chain.getStorage(PALLETS.Proxy, STORAGE.Proxy.Announcements, [delegate], blockHash)) as
        [unknown[], bigint] | null;
    const required =
        BigInt(String(chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.AnnouncementDepositBase))) +
        BigInt(String(chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.AnnouncementDepositFactor))) *
            BigInt((current?.[0].length ?? 0) + count);
    const reserve = required > (current?.[1] ?? 0n) ? required - (current?.[1] ?? 0n) : 0n;
    if (enforceFunding && reserve > 0n) {
        const account = (await chain.getStorage(PALLETS.System, STORAGE.System.Account, [delegate], blockHash)) as {
            data: { free: bigint; frozen: bigint };
            providers: number;
        };
        const remaining = BigInt(account.data.free) - reserve;
        const ed = BigInt(String(chain.getConstant(PALLETS.Balances, CONSTANTS.Balances.ExistentialDeposit)));
        if (remaining < 0n || remaining < BigInt(account.data.frozen) || (remaining < ed && account.providers <= 1))
            throw new Error('send:insufficientFee');
    }
    return reserve;
}

/** One transfer preparation shared by direct, proxy and multisig initiation. */
export async function prepareTransferQuote(
    ctx: ControllerContext,
    input: EstimateFeePayload,
    multisigAddress?: string,
    recovered?: {
        innerCallHex: string;
        wrappedCallHex: string;
        callDataHex: string;
        fundsOwner: string;
        descriptor?: { type: string; value: unknown };
        announcementDelegate?: string;
        keepAlive?: boolean;
        multisigOrigin?: string;
    },
    funding: 'required' | 'preview' = 'required',
): Promise<PreparedTransferQuote> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const network = { ...state.settings.network };
    const revision = ctx.vault.signingSessionRevision;
    const from = findAccountByAddress(state.accounts, assertString(input.fromAddress, 'Sender address'));
    if (!from || !['software', 'ledger', 'qr_signer', 'dev'].includes(from.signer.kind))
        throw new Error('Sender account cannot sign directly.');
    const { id: signerId, address: signerAddress, cryptoType: signerProfile } = from;
    const signerKind = from.signer.kind;
    const assertActive = () => {
        // Background reconciliation re-encrypts the vault without replacing the signing session.
        const current = ctx.vault.unlockedState;
        if (
            ctx.vault.signingSessionRevision !== revision ||
            current?.settings.network.genesisHash !== network.genesisHash ||
            current.settings.network.rpcEndpoint !== network.rpcEndpoint ||
            !current.accounts.some(
                (account) =>
                    account.id === signerId &&
                    account.address === signerAddress &&
                    account.cryptoType === signerProfile &&
                    account.signer.kind === signerKind,
            )
        )
            throw new Error('accounts:messageAuthority.changed');
    };
    const amount = BigInt(assertString(input.amountRao, 'Amount'));
    if (amount <= 0n) throw new Error('Amount must be greater than zero.');
    const multisig = multisigAddress ? findAccountByAddress(state.accounts, multisigAddress) : undefined;
    if (
        multisigAddress &&
        (multisig?.signer.kind !== KIND.multisig ||
            !multisig.signer.signatories.some((a) => accountAddressesEqual(a, from.address)))
    )
        throw new Error('Selected account is not a signatory of this multisig.');
    const delegate = recovered?.announcementDelegate ?? multisig?.address ?? from.address;
    const proxy = input.viaPureProxy
        ? state.proxyRelationships.find(
              (r) =>
                  (r.kind === KIND.proxy || r.kind === KIND.pure_proxy) &&
                  accountAddressesEqual(r.realAddress, input.viaPureProxy!.pureAddress) &&
                  accountAddressesEqual(r.delegateAddress, delegate) &&
                  r.proxyType === input.viaPureProxy!.proxyType,
          )
        : undefined;
    if (input.viaPureProxy && !proxy) throw new Error('Proxy relationship not found.');
    const chain = await getChainHandle(network.rpcEndpoint);
    const blockHash = (await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
    if (!blockHash) throw new Error('Finalized state is unavailable.');
    if ((await chain.request(RPC_METHODS.chain_getBlockHash, [0])) !== network.genesisHash)
        throw new Error('Network mismatch.');
    const read = await readRecipientRegistration(
        assertString(input.toAddress, 'Recipient address'),
        network,
        chain,
        blockHash,
    );
    if (recovered?.descriptor)
        await readRegisteredRecipientGuard(chain, read.address, recovered.descriptor, network, blockHash);
    const quote: PreparedTransferQuote = {
        signerId: from.id,
        signerKind: from.signer.kind,
        signerProfile: from.cryptoType,
        recipient: read.recipient,
        recipientAddress: read.address,
        recipientAccountId: canonicalizeAccountAddress(read.address)!,
        recipientStatus: recovered?.descriptor ? 'registered' : read.status,
        fromAddress: from.address,
        fundsOwner: recovered?.fundsOwner ?? proxy?.realAddress ?? delegate,
        feePayer: from.address,
        amountRao: amount.toString(),
        isMaxSend: Boolean(input.isMaxSend),
        proxyAddress: proxy?.realAddress ?? (recovered?.announcementDelegate ? recovered.fundsOwner : undefined),
        proxyType: proxy?.proxyType,
        proxyDelay: proxy?.delay ?? 0,
        multisigAddress: multisig?.address ?? recovered?.announcementDelegate,
        threshold: multisig?.signer.kind === KIND.multisig ? multisig.signer.threshold : undefined,
        signatories: multisig?.signer.kind === KIND.multisig ? JSON.stringify(multisig.signer.signatories) : undefined,
        genesisHash: network.genesisHash,
        rpcEndpoint: network.rpcEndpoint,
        sessionRevision: revision,
        quoteSession: transferQuoteSession,
        innerCallHex: '',
        innerCallHash: '',
        wrappedCallHex: '',
        callDataHex: '',
        feeRao: '0',
        registrationDepositRao: '0',
        announcementDepositRao: '0',
        multisigDepositRao: '0',
    };
    // Known local rotating origins must be registered separately. Unknown SS58 never implies a profile.
    for (const address of new Set([from.address, delegate, quote.fundsOwner])) {
        const local = findAccountByAddress(state.accounts, address);
        if (!local || !isCryptoProfile(local.cryptoType) || CRYPTO_PROFILES[local.cryptoType].mode !== 'rotating')
            continue;
        const receiving = await getReceivingAddress(ctx, { address: local.address });
        const prerequisite = await readRecipientRegistration(receiving, network, chain, blockHash);
        if (prerequisite.status === 'registration_required') {
            assertActive();
            return { ...quote, requiredRegistration: receiving };
        }
    }
    if (read.status === 'registration_required' && (proxy || multisig)) {
        assertActive();
        return { ...quote, requiredRegistration: read.recipient };
    }
    let inner = recovered
        ? fromHex(recovered.innerCallHex)
        : quote.isMaxSend
          ? chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_all, {
                dest: { Id: read.address },
                keep_alive: false,
            })
          : chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_keep_alive, {
                dest: { Id: read.address },
                value: amount,
            });
    if (!recovered && read.status !== 'not_required') {
        const register = read.status === 'registration_required';
        inner = chain.buildBatchAll([
            buildRecipientRegistrationCall(
                chain,
                read.receiver,
                register ? CALLS.HashedAccounts.register : CALLS.HashedAccounts.check_registered,
            ),
            inner,
        ]);
        if (register) {
            if (accountAddressesEqual(from.address, read.address)) throw new Error('Select a separate direct sponsor.');
            quote.registrationSponsor = from.address;
            quote.registrationDepositRao = String(
                chain.getConstant(
                    PALLETS.HashedAccounts,
                    read.receiver.registrationDescriptor.type === 'Classical'
                        ? CONSTANTS.HashedAccounts.RegistrationDeposit
                        : CONSTANTS.HashedAccounts.MlDsaRegistrationDeposit,
                ),
            );
        }
    }
    quote.innerCallHex = toHex(inner);
    if (proxy) {
        const allows = await proxyTypesAllowing(
            chain,
            network.rpcEndpoint,
            decodeCallInfo(chain, quote.innerCallHex).info,
        );
        if (!allows(proxy.proxyType)) throw new Error(`Proxy type "${proxy.proxyType}" is not allowed for this call.`);
    }
    quote.innerCallHash = toHex(blake2b(inner, { dkLen: 32 }));
    let wrapped = recovered
        ? fromHex(recovered.wrappedCallHex)
        : proxy
          ? buildProxyCallDataOrAnnounce(chain, inner, proxy.realAddress, proxy.proxyType, proxy.delay).tx
          : inner;
    quote.wrappedCallHex = toHex(wrapped);
    if (proxy && proxy.delay === 0 && !multisig) {
        // Runtime fee redirection recognizes only a top-level ordinary proxy, not multisig/announce/batch.
        const key = chain.buildStorageKey(PALLETS.Proxy, STORAGE.Proxy.RealPaysFeeConsentV1, [
            proxy.realAddress,
            delegate,
        ]);
        const consent = await chain.request(RPC_METHODS.state_getStorage, [key, blockHash]);
        if (consent !== null && (typeof consent !== 'string' || !/^0x(?:[0-9a-fA-F]{2})*$/.test(consent)))
            throw new Error('accounts:messageAuthority.changed');
        if (consent !== null) quote.feePayer = proxy.realAddress;
    }
    if ((proxy && proxy.delay > 0) || recovered?.announcementDelegate) {
        quote.announcementDepositRao = (await prepareAnnouncementReserve(chain, delegate, blockHash, false)).toString();
    }
    if (multisig?.signer.kind === KIND.multisig) {
        wrapped = buildAsMultiExtrinsic(
            chain,
            multisig.signer.threshold,
            multisig.signer.signatories,
            from.address,
            wrapped,
        );
        if (multisig.signer.threshold > 1)
            quote.multisigDepositRao = calculateMultisigDeposit(
                BigInt(String(chain.getConstant(PALLETS.Multisig, CONSTANTS.Multisig.DepositBase))),
                BigInt(String(chain.getConstant(PALLETS.Multisig, CONSTANTS.Multisig.DepositFactor))),
                multisig.signer.threshold,
            ).toString();
    }
    if (recovered) wrapped = fromHex(recovered.callDataHex);
    quote.callDataHex = toHex(wrapped);
    const { payload } = await chain.getSignerPayload(wrapped, from.address);
    quote.nonce = BigInt(payload.nonce).toString();
    quote.specVersion = payload.specVersion;
    quote.transactionVersion = payload.transactionVersion;
    if (isCryptoProfile(from.cryptoType)) {
        const authority = await readCryptoAuthority(from.address, from.cryptoType, network);
        if (authority.nonce !== BigInt(payload.nonce)) throw new Error('accounts:messageAuthority.changed');
        quote.authority = `${authority.generation}:${toHex(authority.descriptorRecord ?? new Uint8Array())}`;
    }
    quote.feeRao = (await chain.getFeeEstimate(withFeeAuthorization(ctx, payload))).toString();
    let ownerRelease = 0n;
    if (recovered?.multisigOrigin) {
        const final = chain.decodeCallRecursive(recovered.callDataHex);
        const timepoint = final.args.maybe_timepoint as { height: number; index: number } | undefined;
        if (final.palletName === PALLETS.Multisig && final.methodName === CALLS.Multisig.as_multi && timepoint) {
            const stored = await assertMultisigCallReady(
                chain,
                network,
                recovered.multisigOrigin,
                recovered.wrappedCallHex,
                toHex(blake2b(fromHex(recovered.wrappedCallHex), { dkLen: 32 })),
                timepoint,
                blockHash,
            );
            if (stored.depositor && accountAddressesEqual(stored.depositor, quote.fundsOwner))
                ownerRelease = BigInt(stored.deposit);
        }
    }
    const dispatchesNow = !quote.threshold || quote.threshold === 1;
    const transfersNow = dispatchesNow && quote.proxyDelay === 0 && !recovered?.announcementDelegate;
    quote.transfersNow = transfersNow;
    const ed = BigInt(String(chain.getConstant(PALLETS.Balances, CONSTANTS.Balances.ExistentialDeposit)));
    for (const address of new Set([quote.feePayer, quote.fundsOwner, delegate, from.address])) {
        const balance = (await chain.getStorage(PALLETS.System, STORAGE.System.Account, [address], blockHash)) as {
            data: { free: bigint; reserved: bigint; frozen: bigint };
            providers: number;
            consumers: number;
        };
        const fee = accountAddressesEqual(address, quote.feePayer) ? BigInt(quote.feeRao) : 0n;
        const reserve =
            (accountAddressesEqual(address, from.address)
                ? BigInt(quote.registrationDepositRao) + BigInt(quote.multisigDepositRao)
                : 0n) +
            (dispatchesNow && accountAddressesEqual(address, delegate) ? BigInt(quote.announcementDepositRao) : 0n);
        const free = BigInt(balance.data.free),
            reserved = BigInt(balance.data.reserved),
            frozen = BigInt(balance.data.frozen);
        const afterFee = free - fee,
            afterReserve = afterFee - reserve;
        if (funding === 'required' && !canAffordFeeAndReserve(balance, fee, reserve, ed))
            throw new Error('send:insufficientFee');
        if (accountAddressesEqual(address, quote.fundsOwner)) {
            // SDK cacb431 balances: reserve adds a consumer; transfer_all(false) is Expendable/Polite.
            // Preserve (fixed amount) always retains ED; Expendable retains it only if a provider is needed.
            // Final as_multi unreserves its depositor before dispatch, but cannot fund the prepaid fee.
            const released = ownerRelease < reserved + reserve ? ownerRelease : reserved + reserve;
            quote.ownerReserveReleaseRao = released.toString();
            const transferFree = afterReserve + released;
            const transferReserved = reserved + reserve - released;
            const removesConsumer = reserved + reserve > 0n && transferReserved === 0n && frozen === 0n;
            const hasConsumers = balance.consumers > (removesConsumer ? 1 : 0) || transferReserved > 0n || frozen > 0n;
            const preserve = !quote.isMaxSend || recovered?.keepAlive === true;
            const providersAfterReserve = balance.providers - (afterFee >= ed && afterReserve < ed ? 1 : 0);
            const providersAfterRelease = providersAfterReserve + (afterReserve < ed && transferFree >= ed ? 1 : 0);
            const retainedEd = preserve || (transferFree > 0n && hasConsumers && providersAfterRelease <= 1) ? ed : 0n;
            const transferFloor = frozen > transferReserved ? frozen - transferReserved : 0n;
            const retained = transferFloor > retainedEd ? transferFloor : retainedEd;
            const available = transferFree > retained ? transferFree - retained : 0n;
            quote.retainedBalanceRao = retained.toString();
            quote.estimatedAmountRao = (quote.isMaxSend ? available : amount).toString();
            if (funding === 'required' && transfersNow && (quote.isMaxSend ? available === 0n : amount > available)) {
                if (!quote.isMaxSend && amount <= free && amount + fee > free) throw new Error('send:insufficientFee');
                throw new Error('send:insufficientBalance');
            }
        }
    }
    assertActive();
    return quote;
}

/** Recover exact plain or guarded wallet balance transfers; other calls retain their existing policy. */
export async function prepareRecoveredTransferQuote(
    ctx: ControllerContext,
    fromAddress: string,
    fundsOwner: string,
    agreedCallHex: string,
    finalCallHex: string,
): Promise<PreparedTransferQuote | undefined> {
    const chain = await getChainHandle(ctx.vault.requireUnlockedState().settings.network.rpcEndpoint);
    const multisigOrigin = fundsOwner;
    let decoded = chain.decodeCallRecursive(agreedCallHex);
    let innerCallHex = agreedCallHex;
    let announcementDelegate: string | undefined;
    if (decoded.palletName === PALLETS.Proxy && decoded.methodName === CALLS.Proxy.announce) {
        const state = ctx.vault.requireUnlockedState();
        const callHash = String(decoded.args.call_hash);
        const cached =
            state.announcementCallDataCache?.[callHash] ??
            findMultisigCallData(state.multisigCallDataCache, fundsOwner, callHash, true);
        if (cached == null) return undefined;
        assertCallDataMatchesHash(cached, callHash);
        const real = decoded.args.real as { type: string; value: string };
        if (real?.type !== 'Id' || !canonicalizeAccountAddress(real.value)) throw new Error('Invalid proxy real.');
        announcementDelegate = fundsOwner;
        fundsOwner = real.value;
        innerCallHex = cached;
        decoded = chain.decodeCallRecursive(cached);
    }
    if (
        decoded.palletName === PALLETS.Proxy &&
        decoded.methodName === CALLS.Proxy.proxy &&
        decoded.innerCalls?.length === 1
    ) {
        const real = decoded.args.real as { type: string; value: string };
        if (real?.type !== 'Id' || !canonicalizeAccountAddress(real.value)) throw new Error('Invalid proxy real.');
        fundsOwner = real.value;
        decoded = decoded.innerCalls[0];
        // Re-encoding decoded PAPI fields is used only to locate the guarded inner; the agreed outer bytes stay untouched.
        innerCallHex = toHex(chain.buildCall(decoded.palletName, decoded.methodName, decoded.args));
    }
    let transfer = decoded;
    let descriptor: { type: string; value: unknown } | undefined;
    if (decoded.palletName === PALLETS.Utility && decoded.methodName === CALLS.Utility.batch_all) {
        if (decoded.innerCalls?.length !== 2) return undefined;
        const guard = decoded.innerCalls[0];
        if (guard.palletName !== PALLETS.HashedAccounts || guard.methodName !== CALLS.HashedAccounts.check_registered)
            return undefined;
        descriptor = guard.args.descriptor as { type: string; value: unknown };
        transfer = decoded.innerCalls[1];
    }
    if (
        transfer.palletName !== PALLETS.Balances ||
        ![CALLS.Balances.transfer_keep_alive, CALLS.Balances.transfer_all].includes(
            transfer.methodName as typeof CALLS.Balances.transfer_all,
        )
    )
        return undefined;
    const dest = transfer.args.dest as { type: string; value: string };
    if (dest?.type !== 'Id' || !canonicalizeAccountAddress(dest.value))
        throw new Error('Invalid transfer destination.');
    const isMaxSend = transfer.methodName === CALLS.Balances.transfer_all;
    return prepareTransferQuote(
        ctx,
        { fromAddress, toAddress: dest.value, amountRao: isMaxSend ? '1' : String(transfer.args.value), isMaxSend },
        undefined,
        {
            innerCallHex,
            wrappedCallHex: agreedCallHex,
            callDataHex: finalCallHex,
            fundsOwner,
            announcementDelegate,
            multisigOrigin,
            keepAlive: isMaxSend ? transfer.args.keep_alive === true : true,
            descriptor,
        },
    );
}

export function assertTransferQuote(actual: PreparedTransferQuote, expected?: PreparedTransferQuote): void {
    let reviewed = expected;
    // All that an account holds is sent less the fee, when that account pays it.
    if (
        reviewed?.isMaxSend &&
        reviewed.estimatedAmountRao !== undefined &&
        accountAddressesEqual(reviewed.feePayer, reviewed.fundsOwner)
    ) {
        const beforeFee = BigInt(reviewed.estimatedAmountRao) + BigInt(reviewed.feeRao);
        reviewed = { ...reviewed, estimatedAmountRao: (beforeFee - BigInt(actual.feeRao)).toString() };
    }
    if (!reviewed || actual.requiredRegistration || !actual.callDataHex || !sameTerms(actual, reviewed))
        throw new Error('accounts:messageAuthority.changed');
}

/** Preview the exact final transfer call, including its actual signer proof and reserves. */
export async function estimateFee(ctx: ControllerContext, payload: EstimateFeePayload): Promise<EstimateFeeResult> {
    const transferQuote = await prepareTransferQuote(ctx, payload);
    return { estimatedFeeRao: transferQuote.feeRao, depositRao: transferQuote.registrationDepositRao, transferQuote };
}

async function prepareSendTaoExecution(ctx: ControllerContext, payload: SendTaoPayload): Promise<SendTaoExecution> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    let state = ctx.vault.requireUnlockedState();

    const fromAddress = assertString(payload.fromAddress, 'Sender address');
    const toAddress = assertString(payload.toAddress, 'Recipient address');
    const amountRao = BigInt(assertString(payload.amountRao, 'Amount'));
    if (amountRao <= 0n) throw new Error('Amount must be greater than zero.');

    const account = ctx.resolveAccount(state, fromAddress);
    if (!account) throw new Error('Sender account not found.');

    if (signerBehavior(account).needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
        state = ctx.vault.requireUnlockedState();
    }

    const quote = await prepareTransferQuote(ctx, payload);
    assertTransferQuote(quote, payload.transferQuote);
    const proxyDelay = quote.proxyDelay;
    if (quote.proxyAddress && proxyDelay > 0)
        assertNoDuplicateAnnouncement(state.pendingAnnouncements, quote.proxyAddress, fromAddress, quote.innerCallHash);

    const adapter = ctx.createAdapterFromUnlockedState(state, fromAddress);
    // Another wallet or network would quote terms of its own.
    const recheck = async () => {
        time.assertAwaited(adapter);
        assertTransferQuote(await prepareTransferQuote(ctx, payload), payload.transferQuote);
    };
    const signerKind = adapter.signerKind;
    const behavior = signerBehaviorByKind(signerKind);
    const msgs = buildTxMessages('transfer');
    const amount = `${quote.isMaxSend ? '≈ ' : ''}${inTao(quote.estimatedAmountRao ?? amountRao)}`;
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        ...time.opened(throughProxy({ words: ['send:title', amount], party: toAddress }, proxyDelay)),
        message: behavior.initialMessage(msgs.initialDevice) ?? msgs.initial!,
    });

    if (adapter.signerKind === 'qr_signer') ctx.registerQrSigningSession?.(operation.operationId, adapter);
    return {
        operationId: operation.operationId,
        time,
        quote,
        recheck,
        fromAddress,
        toAddress,
        amountRao,
        isMaxSend: Boolean(payload.isMaxSend),
        viaPureProxy: payload.viaPureProxy,
        proxyDelay,
        adapter,
        network: state.settings.network,
    };
}

async function runSendTaoExecution(ctx: ControllerContext, execution: SendTaoExecution): Promise<void> {
    const { operationId, time, fromAddress, adapter, network } = execution;
    let capturedAnnounceMetadata: AnnounceMetadata | undefined;

    try {
        const { quote, recheck } = execution;
        await recheck();
        const callData = fromHex(quote.callDataHex);
        if (quote.proxyAddress && quote.proxyDelay > 0) {
            capturedAnnounceMetadata = {
                callHash: quote.innerCallHash,
                callDataHex: quote.innerCallHex,
                delay: quote.proxyDelay,
                realAddress: quote.proxyAddress,
                delegateAddress: quote.fromAddress,
                proxyType: quote.proxyType!,
            };
        }
        const progress = buildProgressCallback(ctx, operationId, buildTxMessages('transfer'));
        const result = await signAndSendExtrinsic(
            network.rpcEndpoint,
            fromAddress,
            callData,
            adapter,
            network,
            async (event) => {
                if (event.phase === 'submitting') await recheck();
                await progress(event);
            },
            {
                time,
                preSignCheck: async ({ payload: signingPayload }) => {
                    await recheck();
                    if (
                        BigInt(signingPayload.nonce).toString() !== quote.nonce ||
                        signingPayload.method !== quote.callDataHex
                    )
                        throw new Error('accounts:messageAuthority.changed');
                },
            },
        );

        if (capturedAnnounceMetadata) {
            await persistAnnouncementAfterSend(ctx, network.rpcEndpoint, capturedAnnounceMetadata);
        }

        await ctx.vault.touchActivity();
        await ctx.updateTxOperation(operationId, {
            phase: 'done',
            deadlineAt: undefined,
            txHash: result.txHash,
            blockHash: result.blockHash,
            blockNumber: result.blockNumber,
            message: capturedAnnounceMetadata ? TRANSFER_ANNOUNCED_MESSAGE : buildTxMessages('transfer').done!,
            finalizationStatus: 'in_block',
            error: undefined,
        });
    } catch (error) {
        debug('[extrinsic]', 'send TAO failed', errDetail(error));
        const mapped = adapter.signerKind === 'ledger' ? toLedgerUserError(error) : error;
        const message =
            mapped instanceof Error
                ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                : 'Send failed.';
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            deadlineAt: undefined,
            finalizationStatus: 'failed',
            error: message,
        });
    }
}

/** Whether a lock refused a write, whatever it says, even if an unlock has ended that lock by the time it is read. */
const isRefusedByLock = (ctx: ControllerContext, err: unknown) =>
    !ctx.vault.unlockedState || (err instanceof Error && err.message === WALLET_LOCKED_ERROR);

/** Keeps the announcement that was sent, at the next unlock if the wallet has locked since. */
export async function persistAnnouncementAfterSend(
    ctx: ControllerContext,
    rpcEndpoint: string,
    meta: AnnounceMetadata,
    writeCtx?: VaultWriteContext,
): Promise<void> {
    try {
        await writeAnnouncement(ctx, rpcEndpoint, meta, writeCtx);
    } catch (err) {
        if (writeCtx || !isRefusedByLock(ctx, err)) throw err;
        await ctx.enqueueDeferredAnnouncement({ meta, rpcEndpoint });
    }
}

async function writeAnnouncement(
    ctx: ControllerContext,
    rpcEndpoint: string,
    meta: AnnounceMetadata,
    writeCtx?: VaultWriteContext,
): Promise<void> {
    const genesisHash = writeCtx?.genesisHash ?? ctx.vault.requireUnlockedState().settings.network.genesisHash;

    let announcedAtBlock = 0;
    let description = '';
    let decodedArgs: Array<{ name: string; value: string }> | undefined;
    let confirmedOnChain = false;
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const header = (await chain.request(RPC_METHODS.chain_getHeader, [])) as { number: string } | null;
        announcedAtBlock = header?.number ? parseInt(header.number, 16) : 0;
        confirmedOnChain = true;
        ({ description, decodedArgs } = decodeAnnouncementDescription(chain, meta.callDataHex));
    } catch (err) {
        debug('[extrinsic]', 'resolve announcement block/description failed; persisting best-effort', errDetail(err));
    }

    const announcement = {
        id: createId('ann'),
        callHash: meta.callHash,
        callDataHex: meta.callDataHex,
        description,
        decodedArgs,
        announcedAtBlock,
        delay: meta.delay,
        realAddress: meta.realAddress,
        delegateAddress: meta.delegateAddress,
        proxyType: meta.proxyType,
        status: 'pending' as const,
        createdAt: nowIso(),
        genesisHash,
        multisigAddress: meta.multisigAddress,
        confirmedOnChain,
        mevShield: meta.mevShield,
    };

    const patchFn = (vault: VaultPlaintext) => {
        if (writeCtx) assertVaultWriteContextMatches(vault, writeCtx);
        const patched = addPendingAnnouncement(vault, announcement);
        return { patched, result: undefined };
    };
    if (writeCtx) {
        await ctx.vault.patchAndPersistVaultWithSession(writeCtx.session, patchFn);
    } else {
        await ctx.vault.patchAndPersistVault(patchFn);
    }

    ctx.ensurePendingReconcileAlarm();
    void ctx.reconcileActivePending();
}

/** Adds the account that an order created, to its own network, at the next unlock if the wallet has locked since. */
export async function addNewPureProxy(ctx: ControllerContext, created: DeferredPureProxy): Promise<void> {
    const { address, meta, label, setup, genesisHash } = created;
    try {
        await requirePermissionCoordinator(ctx).patchVaultAndRefreshProjection((vault) => {
            const { vault: withPure } = addPureProxyAccount(withGenesisHash(vault, genesisHash), address, meta, label);
            const patched = setup ? addPendingOperation(withPure, setup) : withPure;
            return { patched: withGenesisHash(patched, vault.settings.network.genesisHash), result: undefined };
        });
    } catch (err) {
        if (!isRefusedByLock(ctx, err)) throw err;
        await ctx.enqueueDeferredPureProxy(created);
    }
}

/** Builds, signs, and broadcasts a balance transfer. */
export async function startSendTao(ctx: ControllerContext, payload: SendTaoPayload): Promise<StartSendTaoResult> {
    const execution = await prepareSendTaoExecution(ctx, payload);
    void runSendTaoExecution(ctx, execution);
    return { operationId: execution.operationId };
}

/** Persists an announcement to vault from the approval flow (used by approval.ts). */
export async function persistAnnouncementFromApproval(
    ctx: ControllerContext,
    rpcEndpoint: string,
    meta: AnnounceMetadata,
    writeCtx?: VaultWriteContext,
): Promise<void> {
    await persistAnnouncementAfterSend(ctx, rpcEndpoint, meta, writeCtx);
}

export type DecodeCallInfoResult =
    { status: 'ok'; info: DecodedCallInfo } | { status: Exclude<CallDecodeStatus, 'ok'>; info: null };

/** Decodes extrinsic call bytes using chain metadata via ChainHandle. */
export function decodeCallInfo(chain: ChainHandle, hex: string): DecodeCallInfoResult {
    try {
        const decoded = chain.decodeCallRecursive(hex);
        return { status: 'ok', info: rawDecodedToDecodedCallInfo(decoded) };
    } catch (err) {
        debug('[extrinsic]', 'decodeCallInfo failed', errDetail(err));
        const reason = err instanceof CallDecodeError ? err.reason : ('metadata_missing' as const);
        return { status: reason, info: null };
    }
}

/** Which proxy types the chain lets run this call. */
export async function proxyTypesAllowing(
    chain: ChainHandle,
    rpcEndpoint: string,
    call: DecodedCallInfo | null,
): Promise<(proxyType: string) => boolean> {
    const { filters } = await getProxyFilterData(chain, rpcEndpoint);
    return createProxyCapabilityChecker(
        filters,
        call && { palletName: call.section, callName: call.method },
        call ? proxyCallContext(call) : undefined,
    );
}

type ProxyGrant = Pick<ProxyRelationship, 'proxyType' | 'delay'>;

const hasGrant = (grants: ProxyGrant[], { proxyType, delay }: ProxyGrant) =>
    grants.some((grant) => grant.proxyType === proxyType && grant.delay === delay);

/** What a delegate may do for an account. The chain says it when the wallet knows of nothing, or not of the recorded grant. */
async function grantsHeld(
    state: VaultUnlockedState,
    realAddress: string,
    delegateAddress: string,
    recorded: ProxyGrant | undefined,
): Promise<ProxyGrant[]> {
    const known = state.proxyRelationships.filter(
        (r) =>
            accountAddressesEqual(r.realAddress, realAddress) &&
            accountAddressesEqual(r.delegateAddress, delegateAddress),
    );
    if (recorded ? hasGrant(known, recorded) : known.length > 0) return known;
    try {
        const onChain = await queryChainProxies(state.settings.network.rpcEndpoint, realAddress);
        return onChain.filter(({ delegate }) => accountAddressesEqual(delegate, delegateAddress));
    } catch (err) {
        debug('[extrinsic]', 'grants of a delegate unavailable', errDetail(err));
        return recorded ? [recorded] : [];
    }
}

/**
 * The grant an announced call waits on: the recorded one while the delegate holds it, or holds none that the chain says may run
 * the call; else the shortest delay among those. With neither, the shortest delay there is.
 */
export async function announcedGrant(
    state: VaultUnlockedState,
    realAddress: string,
    delegateAddress: string,
    callDataHex: string,
    recorded?: ProxyGrant,
): Promise<ProxyGrant | undefined> {
    const held = await grantsHeld(state, realAddress, delegateAddress, recorded);
    if (held.length === 0 || (recorded && hasGrant(held, recorded))) return recorded;
    const shortest = (grants: ProxyGrant[]) => [...grants].sort((a, b) => a.delay - b.delay)[0];
    if (callDataHex && (recorded || held.length > 1)) {
        try {
            const { rpcEndpoint } = state.settings.network;
            const chain = await getChainHandle(rpcEndpoint);
            const { info } = decodeCallInfo(chain, callDataHex);
            if (info) {
                const { filters } = await getProxyFilterData(chain, rpcEndpoint);
                const call = { palletName: info.section, callName: info.method };
                const mayRun = ({ proxyType }: ProxyGrant) =>
                    evaluateProxyCallCapability(filters, proxyType, call, proxyCallContext(info)) ===
                    PROXY_CALL_CAPABILITY.allowed;
                const grant = shortest(held.filter(mayRun));
                if (grant) return grant;
            }
        } catch (err) {
            debug('[extrinsic]', 'proxy types of an announced call unavailable', errDetail(err));
        }
        if (recorded) return recorded;
    }
    return shortest(held.filter((r) => r.delay > 0)) ?? held[0];
}

function rawDecodedToDecodedCallInfo(raw: RawDecodedCall): DecodedCallInfo {
    const { palletName, methodName, innerCalls = [] } = raw;
    const args = Object.entries(raw.args).map(([name, value]) => {
        // The calls that it holds are read apart.
        const holdsCalls = innerCalls.length > 0 && CALL_ARGS.includes(stringCamelCase(name));
        const parts = holdsCalls ? undefined : partsOf(raw, name, value);
        return { name: stringCamelCase(name), value: serializeArgValue(value), ...(parts ? { parts } : {}) };
    });
    const limitOrder = limitOrderTerms(raw);
    return {
        section: stringCamelCase(palletName),
        method: stringCamelCase(methodName),
        args,
        ...(innerCalls.length > 0 ? { innerCalls: innerCalls.map(rawDecodedToDecodedCallInfo) } : {}),
        ...(limitOrder ? { limitOrder } : {}),
    };
}

/** SSOT: resolves an announcement's human label + decoded args from call bytes. Never throws. */
export function decodeAnnouncementDescription(
    chain: ChainHandle,
    callDataHex: string,
): { description: string; decodedArgs?: Array<{ name: string; value: string }> } {
    const result = decodeCallInfo(chain, callDataHex);
    const decoded = result.status === 'ok' ? result.info : undefined;
    if (!decoded) return { description: '' };
    const decodedArgs = decoded.args.map(({ name, value }) => ({ name, value }));
    return { description: `${decoded.section}.${decoded.method}`, decodedArgs };
}

/** A call and those that it carries, as the lists of calls show them: behind a proxy, the one that it runs. */
export function callInWords(chain: ChainHandle, callDataHex: string): string[] {
    const { info } = decodeCallInfo(chain, callDataHex);
    if (!info) return [];
    const call = (info.section === 'proxy' && info.innerCalls?.[0]) || info;
    return [summarizeCall(call), ...collectPreviewCalls(call)].flatMap(({ label, detail, party }) => [
        label,
        detail ?? '',
        truncateMiddle(party ?? '', 8, 6),
    ]);
}

/** Decodes extrinsic call bytes for the dev extrinsic screen. */
export async function decodeCallData(ctx: ControllerContext, hex: string): Promise<DecodedCallInfo | undefined> {
    ctx.requireInitialized();
    const rpcEndpoint = ctx.vault.unlockedState?.settings.network.rpcEndpoint ?? ctx.lastNetwork.rpcEndpoint;
    const chain = await getChainHandle(rpcEndpoint);
    const result = decodeCallInfo(chain, hex);
    return result.status === 'ok' ? result.info : undefined;
}

/** Fee preview for arbitrary call data. */
export async function estimateCustomExtrinsicFee(
    ctx: ControllerContext,
    payload: EstimateCustomExtrinsicFeePayload,
): Promise<EstimateCustomExtrinsicFeeResult> {
    ctx.requireInitialized();
    const state = requireDeveloperMode(ctx);

    const fromAddress = assertString(payload.fromAddress, 'Sender address');
    const callDataHex = assertString(payload.callDataHex, 'Call data');
    validateCallDataHex(callDataHex);

    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    try {
        const callBytes = fromHex(callDataHex.startsWith('0x') ? callDataHex.slice(2) : callDataHex);
        const { payload: signerPayload } = await chain.getSignerPayload(callBytes, fromAddress);
        const feeRao = await chain.getFeeEstimate(withFeeAuthorization(ctx, signerPayload));
        const decodeResult = decodeCallInfo(chain, callDataHex);
        const decodedCall = decodeResult.status === 'ok' ? decodeResult.info : undefined;
        return { estimatedFeeRao: feeRao.toString(), decodedCall };
    } catch (err) {
        debug('[extrinsic]', 'estimate custom extrinsic fee failed', errDetail(err));
        if (err instanceof Error && err.message.includes('Developer Mode')) throw err;
        throw new Error('Failed to decode call data. Verify the hex is a valid encoded extrinsic call.');
    }
}

const MULTISIG_OPENINGS: ReadonlySet<string> = new Set([
    CALLS.Multisig.as_multi,
    CALLS.Multisig.approve_as_multi,
    CALLS.Multisig.as_multi_safe,
    CALLS.Multisig.approve_as_multi_safe,
]);

/** What the multisig operations that a site's own call opens reserve on their signer; undefined when it opens none. One
 *  opened through a proxy reserves it on the account the proxy acts for. */
async function openedMultisigsDeposit(
    chain: ChainHandle,
    rpcEndpoint: string,
    callHex: string,
): Promise<string | undefined> {
    const thresholds = callsRunBy(chain.decodeCallRecursive(callHex)).flatMap(({ call, realAddress }) => {
        const { threshold = 1, maybe_timepoint } = call.args as { threshold?: number; maybe_timepoint?: unknown };
        const isOpening = call.palletName === PALLETS.Multisig && MULTISIG_OPENINGS.has(call.methodName);
        return isOpening && !realAddress && maybe_timepoint === undefined && threshold > 1 ? [threshold] : [];
    });
    if (thresholds.length === 0) return undefined;
    const { depositBase, depositFactor } = await getMultisigDepositInfo(rpcEndpoint);
    return thresholds
        .reduce((sum, threshold) => sum + calculateMultisigDeposit(depositBase, depositFactor, threshold), 0n)
        .toString();
}

/**
 * Fee preview for signing an approval extrinsic.
 */
export async function estimateSignRequestFee(
    ctx: ControllerContext,
    payload: EstimateSignRequestFeePayload,
): Promise<EstimateFeeResult & { multisigDepositRao?: string; announcementDepositRao?: string }> {
    ctx.requireInitialized();
    const rpcEndpoint = ctx.vault.unlockedState?.settings.network.rpcEndpoint ?? ctx.lastNetwork.rpcEndpoint;

    const fromAddress = assertString(payload.fromAddress, 'Sender address');
    let callHex = assertString(payload.callDataHex, 'Call data');

    if (payload.proxyFor) {
        const result = await wrapCallForProxyOrAnnounce(
            rpcEndpoint,
            callHex,
            payload.proxyFor.realAddress,
            payload.proxyFor.proxyType,
            payload.proxyFor.delay,
        );
        callHex = result.wrappedHex;
    }

    if (payload.multisigFor) {
        const chain = await getChainHandle(rpcEndpoint);
        const innerCallData = fromHex(callHex.startsWith('0x') ? callHex.slice(2) : callHex);
        const multisigCallData = buildAsMultiExtrinsic(
            chain,
            payload.multisigFor.threshold,
            payload.multisigFor.allSignatories,
            payload.multisigFor.signatoryAddress,
            innerCallData,
        );
        callHex = toHex(multisigCallData);
    }

    let estimatedFeeRao: string;
    const chain = await getChainHandle(rpcEndpoint);
    try {
        const callBytes = fromHex(callHex.startsWith('0x') ? callHex.slice(2) : callHex);
        const { payload: signerPayload } = await chain.getSignerPayload(callBytes, fromAddress);
        const feeRao = await chain.getFeeEstimate(withFeeAuthorization(ctx, signerPayload));
        estimatedFeeRao = feeRao.toString();
    } catch (err) {
        debug('[extrinsic]', 'fee estimate for sign-request failed', errDetail(err));
        throw new Error('Failed to estimate fee for this transaction.');
    }

    let multisigDepositRao: string | undefined;
    let announcementDepositRao: string | undefined;
    try {
        if (payload.multisigFor && payload.multisigFor.threshold > 1) {
            const depositInfo = await getMultisigDepositInfo(rpcEndpoint);
            multisigDepositRao = calculateMultisigDeposit(
                depositInfo.depositBase,
                depositInfo.depositFactor,
                payload.multisigFor.threshold,
            ).toString();
        } else if (payload.proxyFor && payload.proxyFor.delay > 0) {
            // A multisig that waits for others announces, and pays for it, with their last signature.
            const delegate = payload.multisigFor?.multisigAddress ?? payload.delegateAddress ?? fromAddress;
            const blockHash = (await chain.request(RPC_METHODS.chain_getBlockHash, [])) as string;
            announcementDepositRao = (await prepareAnnouncementReserve(chain, delegate, blockHash, false)).toString();
        } else if (!payload.multisigFor && !payload.proxyFor) {
            multisigDepositRao = await openedMultisigsDeposit(chain, rpcEndpoint, payload.callDataHex);
        }
    } catch (err) {
        debug('[extrinsic]', 'deposit info for sign-request fee failed', errDetail(err));
        throw new Error('Failed to estimate fee for this transaction.');
    }

    return { estimatedFeeRao, multisigDepositRao, announcementDepositRao };
}

async function runCustomExtrinsicExecution(
    ctx: ControllerContext,
    operationId: string,
    params: {
        time: OrderTime;
        fromAddress: string;
        callDataHex: string;
        adapter: SignerAdapter;
        network: NetworkConfig;
    },
): Promise<void> {
    const { time, fromAddress, callDataHex, adapter, network } = params;
    try {
        const callBytes = fromHex(callDataHex.startsWith('0x') ? callDataHex.slice(2) : callDataHex);

        const result = await signAndSendExtrinsic(
            network.rpcEndpoint,
            fromAddress,
            callBytes,
            adapter,
            network,
            buildProgressCallback(ctx, operationId, buildTxMessages('customExtrinsic')),
            { time },
        );

        await ctx.vault.touchActivity();
        await ctx.updateTxOperation(operationId, {
            phase: 'done',
            deadlineAt: undefined,
            txHash: result.txHash,
            blockHash: result.blockHash,
            blockNumber: result.blockNumber,
            message: buildTxMessages('customExtrinsic').done!,
            finalizationStatus: 'in_block',
            error: undefined,
        });
    } catch (error) {
        debug('[extrinsic]', 'custom extrinsic failed', errDetail(error));
        const mapped = adapter.signerKind === 'ledger' ? toLedgerUserError(error) : error;
        const message =
            mapped instanceof Error
                ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                : 'Custom extrinsic failed.';
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            deadlineAt: undefined,
            finalizationStatus: 'failed',
            error: message,
        });
    }
}

/** Signs and submits arbitrary call data (dev mode). */
export async function submitCustomExtrinsic(
    ctx: ControllerContext,
    payload: SubmitCustomExtrinsicPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    let state = requireDeveloperMode(ctx);

    const fromAddress = assertString(payload.fromAddress, 'Sender address');
    const callDataHex = assertString(payload.callDataHex, 'Call data');
    validateCallDataHex(callDataHex);

    const account = ctx.resolveAccount(state, fromAddress);
    if (!account) throw new Error('Sender account not found.');
    if (isMultisigHelper(account)) throw new Error('Multisig accounts cannot submit custom extrinsics directly.');
    if (isWatchOnlyHelper(account)) throw new Error(APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign);

    if (signerBehavior(account).needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
        state = requireDeveloperMode(ctx);
    }

    const call = callInWords(await getChainHandle(state.settings.network.rpcEndpoint), callDataHex);
    const adapter = ctx.createAdapterFromUnlockedState(state, fromAddress);
    const signerKind = adapter.signerKind;
    const behavior = signerBehaviorByKind(signerKind);
    const customMsgs = buildTxMessages('customExtrinsic');
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        ...time.opened({
            words: ['settings:devExtrinsic.screenTitle', ...call],
            party: truncateMiddle(callDataHex, 8, 6),
        }),
        message: behavior.initialMessage(customMsgs.initialDevice) ?? customMsgs.initial!,
    });

    void runCustomExtrinsicExecution(ctx, operation.operationId, {
        time,
        fromAddress,
        callDataHex,
        adapter,
        network: state.settings.network,
    });

    return { operationId: operation.operationId };
}
