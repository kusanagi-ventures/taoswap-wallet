/**
 * Public types for the chain facade (ChainHandle).
 *
 * ChainHandle is the single entry point for all chain interactions.
 * Obtained via `getChainHandle(endpoint)`, cached per endpoint.
 */
import type { MultiSignatureType } from '../../shared/codec';
import type { OtherNode } from '../../shared/constants';
import type { CallDecodeStatus } from '../../shared/types';

export class CallDecodeError extends Error {
    constructor(public readonly reason: Exclude<CallDecodeStatus, 'ok' | 'metadata_missing'>) {
        super(`Call decode failed: ${reason}`);
        this.name = 'CallDecodeError';
    }
}

export interface RawDecodedCall {
    palletName: string;
    methodName: string;
    args: Record<string, unknown>;
    innerCalls?: RawDecodedCall[];
}

export interface SignerPayloadJSON {
    /** Internal fee context, never copied from an untrusted dApp request. */
    authorizationProfile?: import('../../domain/subtensor-crypto/types').CryptoProfile;
    /** Internal fee context too: how many transactions its own signer sends before this one. */
    generationOffset?: number;
    address: string;
    blockHash: string;
    blockNumber: string;
    era: string;
    genesisHash: string;
    method: string;
    nonce: string;
    specVersion: string;
    tip: string;
    transactionVersion: string;
    signedExtensions: string[];
    version: number;
    assetId?: string | null;
    metadataHash?: string | null;
    mode?: number;
    withSignedTransaction?: boolean;
}

export interface SignerPayloadOpts {
    era?: number;
    nonce?: number;
    tip?: bigint;
    /** The payload is about to be signed, and not only priced. */
    order?: Pick<OrderToSign, 'isNextStep'>;
}

/** An order about to be signed. Its nonce is not given while an earlier one leaves something to tell its signer. */
export interface OrderToSign {
    callData?: Uint8Array;
    /** It hides another transaction of the same signer, at the next nonce. */
    isEnvelope?: boolean;
    /** The wallet sends it by itself, after the first step of what was pressed: nobody hears what is said before it, so that
     *  what an earlier order leaves to tell is kept for the next press. */
    isNextStep?: boolean;
}

export interface SignerPayloadResult {
    payload: SignerPayloadJSON;
    shortMetadata?: string;
}

export interface PaymentInfo {
    partialFee: bigint;
    weight: { refTime: bigint; proofSize: bigint };
}

export interface AssembledExtrinsic {
    signedTxBytes: Uint8Array;
    signedTxHex: string;
    txHash: string;
}

export interface InclusionResult {
    txHash: string;
    blockHash: string;
    blockNumber: string;
    extrinsicIndex?: number;
    events: InclusionEvent[];
    dispatchError?: string;
}

export interface InclusionEvent {
    phase?: { isApplyExtrinsic?: boolean; asApplyExtrinsic?: number };
    event: { section: string; method: string; data: Record<string, unknown> & { length: number } };
}

/**
 * ChainHandle -- the facade object returned by `getChainHandle(endpoint)`.
 *
 * Sync methods operate on pre-loaded metadata (fetched during handle creation).
 * Async methods perform RPC calls.
 */
export interface ChainHandle {
    readonly endpoint: string;
    readonly genesisHash: string;
    readonly specVersion: number;
    readonly transactionVersion: number;

    /** Raw metadata hex blob for this chain/specVersion. */
    getMetadataHex(): string;

    /** Encode a call to raw SCALE bytes. Sync (metadata pre-loaded). */
    buildCall(pallet: string, method: string, args: unknown): Uint8Array;

    /** Compose multiple calls into a Utility.batch_all call. Sync. */
    buildBatchAll(calls: Uint8Array[]): Uint8Array;

    /** Compose multiple calls into a Utility.batch call, which stops at the first one refused. Sync. */
    buildBatch(calls: Uint8Array[]): Uint8Array;

    /**
     * If `existingCallData` is already a Utility.batch_all, splice `extraCallData`
     * into its call list (prepend or append). Otherwise wrap both in a new batch_all.
     * Sync (metadata-aware detection of batch_all pallet+method prefix).
     */
    flattenBatch(existingCallData: Uint8Array, extraCallData: Uint8Array, prepend?: boolean): Uint8Array;

    /** Read a runtime constant. Sync (metadata pre-loaded). */
    getConstant(pallet: string, name: string): unknown;

    /** Decode SCALE-encoded call data; throws on a call that was read otherwise since it was shown. Sync. */
    decodeCall(callDataHex: string): RawDecodedCall;

    /** `decodeCall`, with every call that the arguments hold, run at once or stored for later. Sync. */
    decodeCallRecursive(callDataHex: string): RawDecodedCall;

    /** Decode a module dispatch error from metadata. Sync. */
    decodeModuleError(errorIndex: number, moduleIndex: number): string;

    /**
     * Build a complete SignerPayloadJSON from raw callData.
     * Async: fetches nonce and finalized blockHash via RPC.
     */
    getSignerPayload(callData: Uint8Array, address: string, opts?: SignerPayloadOpts): Promise<SignerPayloadResult>;

    /** Assemble a signed extrinsic from payload + signature. */
    assembleSignedExtrinsic(
        payload: SignerPayloadJSON,
        signature: Uint8Array,
        signerPublicKey?: Uint8Array,
        signingType?: MultiSignatureType,
    ): Promise<AssembledExtrinsic>;

    /**
     * Estimate the fee for a transaction described by its SignerPayloadJSON.
     * Async: calls payment_queryInfo JSON-RPC.
     */
    getFeeEstimate(payload: SignerPayloadJSON): Promise<bigint>;

    /**
     * Query payment info (partial fee + dispatch weight) for a transaction.
     * Async: calls payment_queryInfo JSON-RPC.
     */
    getPaymentInfo(payload: SignerPayloadJSON): Promise<PaymentInfo>;

    /** The nonce of the next transaction of an address: see `nextNonce`. Async. */
    getNonce(address: string, order?: OrderToSign): Promise<number>;

    /** Another node of this chain, when the wallet knows one. */
    readonly otherNode: OtherNode | null;

    /** Reads the chain as that other node holds it, on a line of its own. Async. */
    onOtherNode<T>(read: (other: ChainHandle) => Promise<T>): Promise<T>;

    /** Re-validate the WS connection, reconnect if stale. Async. */
    ensureAlive(): Promise<void>;

    /** Fire-and-forget extrinsic submission. Async. */
    submitExtrinsic(signedTxHex: string): Promise<string>;

    /** Submit and watch for inclusion (InBlock). `onSending` runs right before the line takes it, and stops it by throwing. */
    submitAndWatch(
        signedTxBytes: Uint8Array,
        onStatusUpdate?: (kind: string, value?: string) => void,
        onSending?: () => void,
    ): Promise<InclusionResult>;

    /** Generic WS subscription. Returns unsubscribe function. */
    subscribe(
        method: string,
        params: unknown[],
        callback: (data: unknown) => void,
        onError?: (error: unknown) => void,
    ): Promise<() => void>;

    /**
     * Encode a storage key using the PAPI DynamicBuilder.
     * Uses metadata-derived hashers (Blake2_128Concat, Identity, etc.).
     * Sync — operates on pre-loaded metadata.
     */
    buildStorageKey(pallet: string, entry: string, keys?: unknown[]): string;

    /** Read a storage value. Async. */
    getStorage(pallet: string, entry: string, keys?: unknown[], blockHash?: string): Promise<unknown>;

    /**
     * Read the same storage entry for multiple key combinations in a single
     * state_queryStorageAt call. Returns decoded values in the same order as keysList.
     * Absent keys return undefined (fallback is NOT applied).
     */
    batchGetStorage(
        pallet: string,
        entry: string,
        keysList: unknown[][],
        blockHash?: string,
    ): Promise<(unknown | undefined)[]>;

    /** Fetch and decode all events for a given block hash. Async. */
    getBlockEvents(blockHash: string): Promise<InclusionEvent[]>;

    /** Whether this runtime has the API at all. */
    hasRuntimeApi(api: string): boolean;

    /** Call a runtime API method. Async. Optional blockHash for historical queries. */
    runtimeCall(api: string, method: string, args?: unknown[], blockHash?: string): Promise<unknown>;

    /**
     * Decode a runtime call result hex without making an RPC call.
     * Uses the pre-loaded DynamicBuilder to decode the result codec.
     * Sync-like (no RPC), but typed as Promise for interface consistency.
     */
    decodeRuntimeCallResult(api: string, method: string, hex: string): unknown;

    /**
     * Paginated raw storage key enumeration via state_getKeysPaged.
     * Returns hex-encoded storage keys.
     */
    getRawStorageKeys(hexPrefix: string, pageSize: number, startKey?: string): Promise<string[]>;

    /**
     * Decode storage values for pre-built hex keys via a single state_queryStorageAt call.
     * Returns decoded values in the same order as hexKeys. Absent keys return undefined.
     */
    batchDecodeStorage(pallet: string, entry: string, hexKeys: string[]): Promise<(unknown | undefined)[]>;

    /** Get the runtime pallet index for a given pallet name (-1 if not found). Sync. */
    getPalletIndex(palletName: string): number;

    /** Generic one-shot JSON-RPC call. Async. */
    request(method: string, params: unknown[]): Promise<unknown>;

    /** The metadata in force at a block: this handle's while the runtime is the same, since a download weighs 1 MB. */
    getMetadataAtBlock(blockHash: string): Promise<string>;

    /** Disconnect the underlying WS transport. */
    disconnect(): void;
}
