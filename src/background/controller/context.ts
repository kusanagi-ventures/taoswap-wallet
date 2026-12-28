import { findAccountByAddress } from '../../shared/identity';
import { isCryptoProfile } from '../../domain/subtensor-crypto/types';
/**
 * Background controller: context RPC handlers and helpers.
 */
import type { SignPayloadRequest } from '../../shared/types';
import type { VaultManager } from '../vault-manager';
import type { PermissionStateStore } from '../permissions/store';
import type { PermissionCoordinator } from '../permissions/coordinator';
import type { SignerAdapter } from '../signing';
import type { SentOrder } from '../chain/open-orders';
import type { AnnounceMetadata } from '../proxy-chain';
import type { OrderSummary } from '../../shared/order-summary';
import type { TranslatableString } from '../../shared/translatable';
import type { VaultUnlockSession } from '../../domain/crypto';
import type {
    NetworkConfig,
    PendingOperation,
    PopupState,
    PureProxyMeta,
    TxOperationKind,
    TxOperationPhase,
    TxOperationStatus,
    TxSignerKind,
    VaultAccount,
    VaultAccountPublicInfo,
    VaultPlaintext,
    VaultUnlockedState,
} from '../../shared/types';

/** Fields when creating a new tx-operation row (before chain hash is known). */
export interface TxOperationInit {
    kind: TxOperationKind;
    signerKind: TxSignerKind;
    requestId?: string;
    phase: TxOperationPhase;
    askedAt?: number;
    summary?: OrderSummary;
    deadlineAt?: number;
    message?: TranslatableString;
}

/** Partial update for an existing tx operation (phase, hash, errors, …). */
export type TxOperationPatch = Partial<
    Pick<
        TxOperationStatus,
        | 'registration'
        | 'dispatchOutcome'
        | 'verificationContext'
        | 'submissionWindow'
        | 'phase'
        | 'deadlineAt'
        | 'message'
        | 'txHash'
        | 'error'
        | 'innerError'
        | 'viaPureProxy'
        | 'innerTxHash'
        | 'viaMevShield'
        | 'finalizationStatus'
        | 'blockHash'
        | 'blockNumber'
        | 'signingTarget'
        | 'totalSteps'
        | 'stepsDone'
        | 'isSeen'
    >
>;

export interface DeferredAnnouncement {
    meta: AnnounceMetadata;
    rpcEndpoint: string;
}

/**
 * Multisig call data signed during a locked device bypass (Ledger/QR). The vault cannot
 * be written without an unlock session, so the entry is queued and flushed after the
 * next unlock into the network scope identified by `genesisHash`.
 */
export interface DeferredMultisigCallData {
    multisigAddress: string;
    innerCallHex: string;
    genesisHash: string;
}

/** An account that an order created on chain, whose wallet had locked by then. */
export interface DeferredPureProxy {
    address: string;
    meta: PureProxyMeta;
    genesisHash: string;
    label?: string;
    /** The setup that its creation is the first step of. */
    setup?: PendingOperation;
}

/**
 * Explicit credentials for vault writes performed while the wallet stays locked
 * (temporary unlock via password without "remember me"). Carries the unlock session
 * used to re-encrypt the vault and the genesis hash the write was prepared for.
 */
export interface VaultWriteContext {
    genesisHash: string;
    session: VaultUnlockSession;
}

/** Fail-closed guard: a session-explicit write must land on the network it was prepared for. */
export function assertVaultWriteContextMatches(vault: VaultPlaintext, writeCtx: VaultWriteContext): void {
    if (vault.settings.network.genesisHash !== writeCtx.genesisHash) {
        throw new Error('Vault network changed during a session-explicit write; refusing to persist.');
    }
}

export interface WrapperRetryData {
    ciphertextHex: string;
    fromAddress: string;
    wrapperAddress: string;
    wrapperNonce: number;
    innerSignedAt: number;
    sourceNonce: number;
    sourcePayload: Pick<SignPayloadRequest, 'specVersion' | 'transactionVersion' | 'blockHash' | 'blockNumber'>;
    innerOrder: SentOrder;
    verificationContext: { genesisHash: string; rpcEndpoint: string };
    innerSigner: SignerAdapter;
}

/** Shared deps for controller modules: vault, adapters, tx-op helpers. */
export interface ControllerContext {
    readonly vault: VaultManager;
    readonly permissionState?: PermissionStateStore;
    readonly permissionCoordinator?: PermissionCoordinator;
    lastNetwork: NetworkConfig;
    blockTimeSeconds: number;
    deferredAnnouncements: DeferredAnnouncement[];
    deferredMultisigCallData: DeferredMultisigCallData[];
    deferredPureProxies: DeferredPureProxy[];
    /** Queues an announcement for persistence after the next unlock; survives SW restarts. */
    enqueueDeferredAnnouncement(item: DeferredAnnouncement): Promise<void>;
    /** Queues multisig call data for persistence after the next unlock; survives SW restarts. */
    enqueueDeferredMultisigCallData(item: DeferredMultisigCallData): Promise<void>;
    /** Queues a new Pure Proxy for persistence after the next unlock; survives SW restarts. */
    enqueueDeferredPureProxy(item: DeferredPureProxy): Promise<void>;
    requireInitialized(): void;
    getPopupState(): PopupState;
    /** Reconcile active-network pending state (announcements + multisig) against the finalized chain. */
    reconcileActivePending(): Promise<void>;
    /** Re-arm (or clear) the single 1-minute pending-reconcile alarm based on current need. */
    ensurePendingReconcileAlarm(): void;
    /** Optimistically hide a multisig op from the snapshot after a dispatched execute or cancel. */
    markMultisigOpRemoved(multisigAddress: string, callHash: string): void;
    createTxOperation(init: TxOperationInit): Promise<TxOperationStatus>;
    getTxOperationStatus(
        payload: import('../../shared/messages').GetTxOperationStatusPayload,
    ): Promise<TxOperationStatus | null>;
    updateTxOperation(operationId: string, patch: TxOperationPatch): Promise<TxOperationStatus | null>;
    verifyAuthForTransaction(password?: string, passkeyPrfOutput?: string): Promise<void>;
    resolveAccount(state: VaultUnlockedState, address: string): VaultAccountPublicInfo | undefined;
    createAdapterFromUnlockedState(state: VaultUnlockedState, address: string): SignerAdapter;
    createAdapterFromVault(vault: { accounts: VaultAccount[] }, address: string): SignerAdapter;
    setPendingQrAdapter?(adapter: SignerAdapter): void;
    registerQrSigningSession?(operationId: string, adapter: SignerAdapter): void;
    createRelaySigningGate?(operationId: string): Promise<void>;
    resolveRelaySigningGate?(operationId: string): void;
    cancelRelaySigningGate?(operationId: string): void;
    saveWrapperRetryData?(operationId: string, data: WrapperRetryData): void;
    getWrapperRetryData?(operationId: string): WrapperRetryData | undefined;
    clearWrapperRetryData?(operationId: string): void;
    /** Rerun background chain sync after a wallet change, optionally invalidating proxy caches. */
    scheduleChainSyncAfterWalletChange(options?: {
        invalidateRegularProxyForReal?: string;
        invalidateDelegateDiscovery?: boolean;
    }): void;
}

export function requirePermissionCoordinator(ctx: ControllerContext): PermissionCoordinator {
    if (!ctx.permissionCoordinator) {
        throw new Error('PermissionCoordinator is not configured.');
    }
    return ctx.permissionCoordinator;
}

/** Internal fee metadata is resolved from the actual local signer, never from page input. */
export function getFeeAuthorizationProfile(ctx: ControllerContext, address: string) {
    const accounts = ctx.vault.unlockedState?.accounts ?? ctx.vault.accountsPublicCache;
    const account = accounts ? findAccountByAddress(accounts, address) : undefined;
    return account && isCryptoProfile(account.cryptoType) ? account.cryptoType : undefined;
}
export function withFeeAuthorization(
    ctx: ControllerContext,
    payload: import('../chain').SignerPayloadJSON,
): import('../chain').SignerPayloadJSON {
    const authorizationProfile = getFeeAuthorizationProfile(ctx, payload.address);
    return authorizationProfile ? { ...payload, authorizationProfile } : payload;
}
