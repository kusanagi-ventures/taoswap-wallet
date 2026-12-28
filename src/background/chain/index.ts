/**
 * Chain facade -- single source of truth for all chain interactions.
 *
 * Public API: getChainHandle(endpoint) -> Promise<ChainHandle>
 */
import type { SubstrateClient } from '@polkadot-api/substrate-client';
import { answered, withTimeout } from '../utils';
import { DEFAULT_BLOCK_TIME_SECONDS, getOtherNode, RPC_TIMEOUT_MS } from '../../shared/constants';
import { toHex, fromHex } from '@polkadot-api/utils';
import type { MultiSignatureType } from '../../shared/codec';
import { debug, errDetail } from '../../shared/logger';
import { CONTRADICTORY_NODE_ERROR } from '../../shared/tx-messages';
import {
    createDisposableClient,
    ensureTransportAlive,
    getAnsweringClient,
    openClient,
    trackCallEnd,
    trackCallStart,
} from './transport';
import { fetchAndParseMetadata, parseMetadataHex, type ParsedMetadata } from './metadata';
import {
    buildCall as buildCallImpl,
    buildBatch as buildBatchImpl,
    buildBatchAll as buildBatchAllImpl,
    flattenBatch as flattenBatchImpl,
} from './call';
import { withInnerCalls } from './call-decoder';
import { readCall, restoreMeanings } from './call-meaning';
import { nextNonce } from './open-orders';
import { buildSignerPayload } from './signer-payload';
import { assembleSignedExtrinsic as assembleSignedExtrinsicImpl } from './signed-extrinsic';
import { getFeeEstimate as getFeeEstimateImpl, getPaymentInfo as getPaymentInfoImpl } from './fee-estimate';
import { decodeModuleError } from './errors';
import {
    submitExtrinsic as submitExtrinsicImpl,
    submitAndWatch as submitAndWatchImpl,
    type SubmitAndWatchResult,
} from './submit';
import { subscribe as subscribeImpl } from './subscribe';
import { RPC_METHODS } from './consts';
import type {
    ChainHandle,
    OrderToSign,
    SignerPayloadJSON,
    SignerPayloadOpts,
    SignerPayloadResult,
    AssembledExtrinsic,
    InclusionResult,
    InclusionEvent,
    PaymentInfo,
    RawDecodedCall,
} from './types';

export type {
    ChainHandle,
    SignerPayloadJSON,
    SignerPayloadOpts,
    SignerPayloadResult,
    AssembledExtrinsic,
    InclusionResult,
    InclusionEvent,
    PaymentInfo,
    RawDecodedCall,
} from './types';

export { PALLETS, CALLS, STORAGE, RUNTIME_APIS, RUNTIME_API_METHODS, CONSTANTS } from './pallets';
export { CallDecodeError } from './types';
export { RPC_METHODS, DEFAULT_ERA_PERIOD, MEV_INNER_NONCE_OFFSET } from './consts';

interface CachedHandle {
    handle: ChainHandle;
    endpoint: string;
    createdAt: number;
    /** When the chain was last asked which runtime it runs. */
    checkedAt: number;
}

const HANDLE_TTL_MS = 5 * 60 * 1_000;
const RUNTIME_CHECK_MS = DEFAULT_BLOCK_TIME_SECONDS * 1_000;

let cachedHandle: CachedHandle | null = null;
let creatingPromise: Promise<ChainHandle> | null = null;
let creatingEndpoint = '';

/** Drops a handle once its runtime was upgraded, so that the next one builds and reads calls as the chain does now. */
async function dropAfterUpgrade(cached: CachedHandle): Promise<void> {
    cached.checkedAt = Date.now();
    try {
        const version = (await cached.handle.request(RPC_METHODS.state_getRuntimeVersion, [])) as {
            specVersion: number;
        };
        if (version.specVersion !== cached.handle.specVersion && cachedHandle === cached) cachedHandle = null;
    } catch (err) {
        debug('[chain]', 'runtime version check failed', errDetail(err));
    }
}

/** The node whose metadata contradicted itself when it was last read. */
let refusedEndpoint = '';

export function isRefusedNode(endpoint: string): boolean {
    return endpoint === refusedEndpoint;
}

/**
 * Obtain a cached ChainHandle for the given endpoint.
 * The handle is pre-initialized with parsed metadata and a DynamicBuilder.
 * Cached per endpoint with TTL matching the transport layer, or until its runtime is upgraded.
 * Whoever waits for it waits no longer than for any answer: a slow line goes on bringing the metadata for the next one.
 */
export async function getChainHandle(endpoint: string): Promise<ChainHandle> {
    if (cachedHandle && cachedHandle.endpoint === endpoint) {
        const fresh = Date.now() - cachedHandle.createdAt < HANDLE_TTL_MS;
        if (fresh) {
            if (Date.now() - cachedHandle.checkedAt >= RUNTIME_CHECK_MS) void dropAfterUpgrade(cachedHandle);
            return cachedHandle.handle;
        }
        cachedHandle = null;
    } else if (cachedHandle && cachedHandle.endpoint !== endpoint) {
        cachedHandle = null;
    }

    if (creatingPromise && creatingEndpoint === endpoint) return answered(creatingPromise, 'RPC connection');

    creatingEndpoint = endpoint;
    creatingPromise = (async () => {
        trackCallStart();
        try {
            const { client, opened } = await openClient(endpoint);
            const { parsed, chainInfo } = await fetchAndParseMetadata(client, endpoint, opened);
            await restoreMeanings();

            const handle = createChainHandle(endpoint, parsed, chainInfo);

            cachedHandle = { handle, endpoint, createdAt: Date.now(), checkedAt: Date.now() };
            if (isRefusedNode(endpoint)) refusedEndpoint = '';
            return handle;
        } catch (err) {
            debug('[chain]', 'getChainHandle failed', errDetail(err));
            if (err instanceof Error && err.message === CONTRADICTORY_NODE_ERROR) refusedEndpoint = endpoint;
            throw err;
        } finally {
            trackCallEnd();
            if (creatingEndpoint === endpoint) {
                creatingPromise = null;
                creatingEndpoint = '';
            }
        }
    })();

    return answered(creatingPromise, 'RPC connection');
}

/** Discard the cached ChainHandle so the next getChainHandle() creates a fresh one. */
export function invalidateChainHandle(): void {
    cachedHandle = null;
    creatingPromise = null;
    creatingEndpoint = '';
}

interface ChainInfo {
    genesisHash: string;
    specVersion: number;
    transactionVersion: number;
}

function createChainHandle(
    endpoint: string,
    parsed: ParsedMetadata,
    info: ChainInfo,
    pinned?: SubstrateClient,
): ChainHandle {
    const connection = async () => pinned ?? getAnsweringClient(endpoint);
    const otherNode = getOtherNode(endpoint, info.genesisHash);
    const handle: ChainHandle = {
        endpoint,
        genesisHash: info.genesisHash,
        specVersion: info.specVersion,
        transactionVersion: info.transactionVersion,

        getMetadataHex(): string {
            return parsed.rawHex;
        },

        buildCall(pallet: string, method: string, args: unknown): Uint8Array {
            return buildCallImpl(parsed, pallet, method, args);
        },

        buildBatchAll(calls: Uint8Array[]): Uint8Array {
            return buildBatchAllImpl(parsed, calls);
        },

        buildBatch(calls: Uint8Array[]): Uint8Array {
            return buildBatchImpl(parsed, calls);
        },

        flattenBatch(existingCallData: Uint8Array, extraCallData: Uint8Array, prepend?: boolean): Uint8Array {
            return flattenBatchImpl(parsed, existingCallData, extraCallData, prepend);
        },

        getConstant(pallet: string, name: string): unknown {
            const codec = parsed.builder.buildConstant(pallet, name);
            const constMeta = parsed.unified.pallets
                .find((p) => p.name === pallet)
                ?.constants?.find((c) => c.name === name);
            if (!constMeta) {
                throw new Error(`Constant "${name}" not found in pallet "${pallet}"`);
            }
            return codec.dec(constMeta.value);
        },

        decodeCall(callDataHex: string): RawDecodedCall {
            return readCall(parsed, callDataHex);
        },

        decodeCallRecursive(callDataHex: string): RawDecodedCall {
            return withInnerCalls(readCall(parsed, callDataHex));
        },

        decodeModuleError(errorIndex: number, moduleIndex: number): string {
            return decodeModuleError(parsed, moduleIndex, errorIndex);
        },

        async getSignerPayload(
            callData: Uint8Array,
            address: string,
            opts?: SignerPayloadOpts,
        ): Promise<SignerPayloadResult> {
            const client = await connection();
            return buildSignerPayload(
                client,
                parsed,
                info.genesisHash,
                info.specVersion,
                info.transactionVersion,
                callData,
                address,
                () => nextNonce(handle, address, opts?.order && { ...opts.order, callData }),
                opts,
            );
        },

        async assembleSignedExtrinsic(
            payload: SignerPayloadJSON,
            signature: Uint8Array,
            signerPublicKey?: Uint8Array,
            signingType?: MultiSignatureType,
        ): Promise<AssembledExtrinsic> {
            return assembleSignedExtrinsicImpl(parsed, payload, signature, signerPublicKey, signingType);
        },

        async getFeeEstimate(payload: SignerPayloadJSON): Promise<bigint> {
            const client = await connection();
            return getFeeEstimateImpl(client, parsed, payload);
        },

        async getPaymentInfo(payload: SignerPayloadJSON): Promise<PaymentInfo> {
            const client = await connection();
            return getPaymentInfoImpl(client, parsed, payload);
        },

        async getNonce(address: string, order?: OrderToSign): Promise<number> {
            return nextNonce(handle, address, order);
        },

        otherNode,

        async onOtherNode<T>(read: (other: ChainHandle) => Promise<T>): Promise<T> {
            if (!otherNode) throw new Error('No other node of this chain is known.');
            const client = createDisposableClient(otherNode.endpoint);
            const reads = async () => {
                const genesis = String(await client.request(RPC_METHODS.chain_getBlockHash, [0]));
                if (genesis.toLowerCase() !== info.genesisHash.toLowerCase()) throw new Error('Network mismatch.');
                return read(createChainHandle(otherNode.endpoint, parsed, info, client));
            };
            try {
                return await withTimeout(reads(), RPC_TIMEOUT_MS, 'Other node');
            } finally {
                client.destroy();
            }
        },

        async ensureAlive(): Promise<void> {
            await ensureTransportAlive(endpoint);
        },

        async submitExtrinsic(signedTxHex: string): Promise<string> {
            const client = await connection();
            return submitExtrinsicImpl(client, signedTxHex);
        },

        async submitAndWatch(
            signedTxBytes: Uint8Array,
            onStatusUpdate?: (kind: string, value?: string) => void,
            onSending?: () => void,
        ): Promise<InclusionResult> {
            const hex = toHex(signedTxBytes);
            trackCallStart();
            try {
                // What is handed over between two sockets leaves with the next one, whenever that is.
                await ensureTransportAlive(endpoint);
                const client = await connection();
                onSending?.();
                const result: SubmitAndWatchResult = await submitAndWatchImpl(client, hex, undefined, onStatusUpdate);
                return { ...result, events: [] };
            } finally {
                trackCallEnd();
            }
        },

        async subscribe(
            method: string,
            params: unknown[],
            callback: (data: unknown) => void,
            onError?: (error: unknown) => void,
        ): Promise<() => void> {
            return subscribeImpl(await connection(), method, params, callback, onError);
        },

        async getBlockEvents(blockHash: string): Promise<InclusionEvent[]> {
            const client = await connection();
            const storageEntry = parsed.builder.buildStorage('System', 'Events');
            const storageKey = storageEntry.keys.enc();
            const resultHex = (await client.request('state_getStorage', [storageKey, blockHash])) as string | null;
            if (resultHex === null || resultHex === undefined) return [];
            const decoded = storageEntry.value.dec(fromHex(resultHex)) as Array<{
                phase: { type: string; value?: number };
                event: { type: string; value: { type: string; value: Record<string, unknown> } };
            }>;
            return decoded.map((record) => ({
                phase: {
                    isApplyExtrinsic: record.phase.type === 'ApplyExtrinsic',
                    asApplyExtrinsic: record.phase.type === 'ApplyExtrinsic' ? record.phase.value : undefined,
                },
                event: {
                    section: record.event.type.charAt(0).toLowerCase() + record.event.type.slice(1),
                    method: record.event.value.type,
                    data: { ...record.event.value.value, length: Object.keys(record.event.value.value ?? {}).length },
                },
            }));
        },

        buildStorageKey(pallet: string, entry: string, keys?: unknown[]): string {
            const storageEntry = parsed.builder.buildStorage(pallet, entry);
            return keys ? storageEntry.keys.enc(...keys) : storageEntry.keys.enc();
        },

        async getStorage(pallet: string, entry: string, keys?: unknown[], blockHash?: string): Promise<unknown> {
            const client = await connection();
            const storageEntry = parsed.builder.buildStorage(pallet, entry);
            const storageKey = keys ? storageEntry.keys.enc(...keys) : storageEntry.keys.enc();
            const rpcParams: unknown[] = [storageKey];
            if (blockHash) rpcParams.push(blockHash);
            const resultHex = (await client.request('state_getStorage', rpcParams)) as string | null;
            if (!resultHex || resultHex === '0x') {
                return storageEntry.fallback;
            }
            return storageEntry.value.dec(fromHex(resultHex));
        },

        async batchGetStorage(
            pallet: string,
            entry: string,
            keysList: unknown[][],
            blockHash?: string,
        ): Promise<(unknown | undefined)[]> {
            const client = await connection();
            const storageEntry = parsed.builder.buildStorage(pallet, entry);
            const storageKeys = keysList.map((k) => storageEntry.keys.enc(...k));
            const rpcParams: unknown[] = [storageKeys];
            if (blockHash) rpcParams.push(blockHash);
            const raw = (await client.request(RPC_METHODS.state_queryStorageAt, rpcParams)) as Array<{
                changes: [string, string | null][];
            }> | null;
            const changeMap = new Map<string, string | null>();
            if (raw?.[0]?.changes) {
                for (const [k, v] of raw[0].changes) changeMap.set(k, v);
            }
            return storageKeys.map((k) => {
                const hex = changeMap.get(k);
                if (!hex) return undefined;
                return storageEntry.value.dec(fromHex(hex));
            });
        },

        getPalletIndex(palletName: string): number {
            const pallet = parsed.unified.pallets.find((p) => p.name === palletName);
            return pallet ? pallet.index : -1;
        },

        async request(method: string, params: unknown[]): Promise<unknown> {
            const client = await connection();
            return client.request(method, params);
        },

        async getMetadataAtBlock(blockHash: string): Promise<string> {
            const client = await connection();
            // A pinned handle holds the metadata of its block beside the version of the head.
            const runtime = pinned
                ? undefined
                : await client.request<{ specVersion: number }>(RPC_METHODS.state_getRuntimeVersion, [blockHash]);
            if (runtime?.specVersion === info.specVersion) return parsed.rawHex;
            return client.request<string>(RPC_METHODS.state_getMetadata, [blockHash]);
        },

        hasRuntimeApi(api: string): boolean {
            return parsed.unified.apis.some(({ name }) => name === api);
        },

        async runtimeCall(api: string, method: string, args?: unknown[], blockHash?: string): Promise<unknown> {
            const client = await connection();
            const rtCall = parsed.builder.buildRuntimeCall(api, method);
            const encodedArgs = args ? rtCall.args.enc(args) : rtCall.args.enc([]);
            const argsHex = toHex(encodedArgs);
            const runtimeMethod = `${api}_${method}`;
            const rpcParams: unknown[] = [runtimeMethod, argsHex];
            if (blockHash) rpcParams.push(blockHash);
            const resultHex = (await client.request(RPC_METHODS.state_call, rpcParams)) as string | null;
            if (!resultHex || resultHex === '0x') return undefined;
            return rtCall.value.dec(fromHex(resultHex));
        },

        decodeRuntimeCallResult(api: string, method: string, hex: string): unknown {
            try {
                const rtCall = parsed.builder.buildRuntimeCall(api, method);
                return rtCall.value.dec(fromHex(hex));
            } catch (err) {
                debug('[chain]', 'decodeRuntimeCallResult failed', errDetail(err));
                throw err;
            }
        },

        async getRawStorageKeys(hexPrefix: string, pageSize: number, startKey?: string): Promise<string[]> {
            try {
                const client = await connection();
                const params: unknown[] = [hexPrefix, pageSize];
                if (startKey) params.push(startKey);
                return (await client.request(RPC_METHODS.state_getKeysPaged, params)) as string[];
            } catch (err) {
                debug('[chain]', 'getRawStorageKeys failed', errDetail(err));
                throw err;
            }
        },

        async batchDecodeStorage(pallet: string, entry: string, hexKeys: string[]): Promise<(unknown | undefined)[]> {
            try {
                if (hexKeys.length === 0) return [];
                const client = await connection();
                const storageEntry = parsed.builder.buildStorage(pallet, entry);
                const raw = (await client.request(RPC_METHODS.state_queryStorageAt, [hexKeys])) as Array<{
                    changes: [string, string | null][];
                }> | null;
                const changeMap = new Map<string, string | null>();
                if (raw?.[0]?.changes) {
                    for (const [k, v] of raw[0].changes) changeMap.set(k, v);
                }
                return hexKeys.map((k) => {
                    const hex = changeMap.get(k);
                    if (!hex) return undefined;
                    return storageEntry.value.dec(fromHex(hex));
                });
            } catch (err) {
                debug('[chain]', 'batchDecodeStorage failed', errDetail(err));
                throw err;
            }
        },

        disconnect(): void {
            cachedHandle = null;
        },
    };
    return handle;
}

/** Bounded pinned reads reuse the existing disposable PAPI transport, never the active singleton. */
export async function withPinnedChainHandle<T>(
    endpoint: string,
    genesisHash: string,
    blockHash: string | undefined,
    read: (chain: ChainHandle) => Promise<T>,
): Promise<T> {
    const client = createDisposableClient(endpoint);
    try {
        const { parsed, chainInfo } = await withTimeout(
            fetchAndParseMetadata(client, endpoint),
            RPC_TIMEOUT_MS,
            'Verification metadata',
        );
        if (chainInfo.genesisHash.toLowerCase() !== genesisHash.toLowerCase()) throw new Error('Network mismatch.');
        const metadata = blockHash
            ? parseMetadataHex(
                  (await withTimeout(
                      client.request(RPC_METHODS.state_getMetadata, [blockHash]),
                      RPC_TIMEOUT_MS,
                      'Verification metadata',
                  )) as string,
              )
            : parsed;
        const handle = createChainHandle(endpoint, metadata, chainInfo, client);
        return await withTimeout(
            read({
                ...handle,
                getBlockEvents: async (hash) => {
                    const at = parseMetadataHex(
                        (await client.request(RPC_METHODS.state_getMetadata, [hash])) as string,
                    );
                    return createChainHandle(endpoint, at, chainInfo, client).getBlockEvents(hash);
                },
            }),
            RPC_TIMEOUT_MS,
            'Transaction verification',
        );
    } finally {
        try {
            client.destroy();
        } catch (error) {
            debug('[chain]', 'verification disconnect failed', errDetail(error));
        }
    }
}
