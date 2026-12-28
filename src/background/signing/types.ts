/**
 * Shared types for the signing pipeline.
 */
import type {
    NetworkConfig,
    SignPayloadRequest,
    SignRawRequest,
    TxSignerKind,
    TxOperationStatus,
    PayloadSignResult,
    MessageSignResult,
} from '../../shared/types';

export type TxLifecyclePhase =
    | 'signing'
    | 'submitting'
    | 'ready'
    | 'broadcast'
    | 'in_block_unverified'
    | 'in_block'
    | 'signing_inner'
    | 'encrypting'
    | 'signing_wrapper'
    | 'submitting_encrypted'
    | 'verifying_inner'
    | 'refused';

export interface TxLifecycleEvent {
    submissionWindow?: TxOperationStatus['submissionWindow'];
    phase: TxLifecyclePhase;
    txHash?: string;
    blockHash?: string;
    blockNumber?: string;
    dispatchOutcome?: 'success' | 'failure' | 'unknown';
    innerTxHash?: string;
    verificationContext?: { genesisHash: string; rpcEndpoint: string };
    /** Until when a device may be held for the signature that is asked. */
    deadlineAt?: number;
    /** The signature is asked on a Ledger. */
    isLedger?: boolean;
}

export interface TxSubmitStatus {
    isInBlock?: boolean;
    asInBlock?: { toHex: () => string };
    isFinalized?: boolean;
    asFinalized?: { toHex: () => string };
    isDropped?: boolean;
    isInvalid?: boolean;
    isUsurped?: boolean;
    toString?: () => string;
}

export interface TxSubmitResult {
    txHash?: { toHex: () => string };
    status: TxSubmitStatus;
    dispatchError?: { toString?: () => string };
    events?: Array<{
        phase?: { isApplyExtrinsic?: boolean; asApplyExtrinsic?: number };
        event: { section: string; method: string; data: Record<string, unknown> & { length: number } };
    }>;
}

export type SignPayloadResult = PayloadSignResult & {
    /** The metadata mode a device signed, once switched from the one asked: the signature only holds for it. */
    signedMode?: { mode?: number; metadataHash?: string | null };
};
export type AdapterRawResult = string | MessageSignResult;

export interface SignerAdapter {
    readonly authorizationProfile?: import('../../domain/subtensor-crypto/types').CryptoProfile;
    /** @deprecated Use `signerKind` for signer-specific logic. Kept for test-mock compat. */
    readonly isHardware: boolean;
    readonly signerKind: TxSignerKind;
    readonly signingTimeoutMs: number;
    signPayload(
        request: SignPayloadRequest,
        network: NetworkConfig,
        generationOffset?: bigint,
    ): Promise<SignPayloadResult>;
    recheck?(): Promise<void>;
    /** Throws once the wallet that made this signer is locked or changed, or no longer has its account. */
    assertActive?(): void;
    runExclusiveSigning?<T>(network: NetworkConfig, operation: (adapter: SignerAdapter) => Promise<T>): Promise<T>;
    signRaw(request: SignRawRequest, network: NetworkConfig): Promise<AdapterRawResult>;
}

export class InnerDispatchError extends Error {
    constructor(
        message: string,
        public readonly txHash: string,
        public readonly events?: TxSubmitResult['events'],
    ) {
        super(message);
        this.name = 'InnerDispatchError';
    }
}

/** Normalize only legacy raw strings; preserve the complete versioned proof envelope. */
export function publicRawSignResult(id: number | string | undefined, result: AdapterRawResult) {
    return typeof result === 'string' ? { id, signature: result } : { ...result, id };
}
