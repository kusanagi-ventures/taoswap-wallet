import * as recipientRegistrationOps from './recipient-registration';
import type { PrepareRecipientRegistrationPayload, SubmitRecipientRegistrationPayload } from '../../shared/messages';
import * as messageAuthorityOps from './message-authority';
import type { PrepareMessageAuthorityPayload, SubmitMessageAuthorityPayload } from '../../shared/messages';
import { prepareCryptoContext } from '../signing/authority';
import { holdSession, type SessionCheck } from '../signing/session';
import { isCryptoProfile } from '../../domain/subtensor-crypto/types';
/**
 * Background controller: index RPC handlers and helpers.
 */
import * as approvalOps from './approval';
import * as extrinsicOps from './extrinsic';
import * as multisigOps from './multisig';
import * as proxyOps from './proxy';
import * as txOps from './tx-ops';
import * as permissionOps from './permissions';
import * as passkeyOps from './passkey';
import * as devOps from './dev';
import * as ledgerOps from './ledger';
import * as walletOps from './wallet';
import * as accountOps from './accounts';
import * as settingsOps from './settings';
import { resolveBlockTime } from './settings';
import * as announcementOps from './announcements';
import * as qrSignerOps from './qr-signer';
import * as stakingOps from './staking';
import * as blockDetailsOps from './block-details';
import {
    fetchSubnetValidators,
    getOrderValidatorName as fetchOrderValidatorName,
    getValidatorNames as fetchValidatorNames,
    getColdkeyNames as fetchColdkeyNames,
    getHotkeyOwners as fetchHotkeyOwners,
} from '../validator-data';
import { generateVaultMetadata as generateVaultMetadataHandler } from './vault-metadata';
import {
    PENDING_RECONCILE_ALARM_NAME,
    NOTIFICATION_ID_ANNOUNCEMENT_FOUND,
    NOTIFICATION_ID_ANNOUNCEMENT_READY,
    NOTIFICATION_TITLE,
    DEFAULT_AUTO_LOCK_MINUTES,
    DEFAULT_BLOCK_TIME_SECONDS,
    DEFAULT_DEV_MODE_AUTO_DISABLE_HOURS,
    DEFAULT_NETWORK,
    DEV_MODE_ALARM_NAME,
    DEV_MODE_NETWORK_SWITCH_ALARM_NAME,
    DEV_MODE_NETWORK_SWITCH_DELAY_MINUTES,
    PENDING_RECONCILE_CONCURRENCY,
    PENDING_RECONCILE_INTERVAL_MINUTES,
    RECONCILE_PASSIVE_COOLDOWN_MS,
    RAO_PER_TAO,
    SESSION_KEYS,
    DEFAULT_MIN_STAKE_RAO,
    STORAGE_KEYS,
    RELAY_SIGNING_GATE_TIMEOUT_MS,
    endpointRequiresDevMode,
} from '../../shared/constants';
import {
    assertColdkey,
    fetchAccountTao,
    fetchBalances,
    fetchStakedTaoBatch,
    fetchStakePositions,
    fetchTaoPrice,
    getCachedTaoPrice,
    getSelectedFiatCurrency,
    loadSelectedFiatCurrency,
    setSelectedFiatCurrency,
    fetchSupportedFiatCurrencies,
    fetchSubnetMetadata,
} from '../balance';
import { fetchLendingPositions } from '../lending';
import { fetchRootRewards } from '../root-rewards';
import type { UpdateFiatCurrencyPayload, SaveStakingPreferencesPayload } from '../../shared/messages';
import { DEFAULT_STAKING_PREFERENCES } from '../../shared/staking-preferences';
import { DEFAULT_FIAT_CURRENCY, MULTISIG_OP_OPTIMISTIC_REMOVAL_GRACE_MS } from '../../shared/constants';
import {
    APPROVAL_ERROR_MESSAGES,
    RELAY_SIGNING_TIMEOUT_ERROR,
    RELAY_SIGNING_CANCELLED_ERROR,
    CONTRADICTORY_NODE_ERROR,
} from '../../shared/tx-messages';
import { VaultManager } from '../vault-manager';
import { PermissionStateStore } from '../permissions/store';
import { PermissionCoordinator } from '../permissions/coordinator';
import { ApprovalRequestStore, normalizePersistedApprovalRequests } from '../approval-request-store';
import { SerialTaskQueue } from '../concurrency';
import {
    ChainSyncContext,
    ChainSyncManager,
    pureProxySyncTask,
    regularProxySyncTask,
    delegateProxyDiscoveryTask,
} from '../chain-sync';
import { mapWithConcurrency } from '../concurrency';
import { StateBroadcaster } from '../state-broadcaster';
import { getFinalizedBlockHeader } from '../rpc';
import { getChainHandle, isRefusedNode } from '../chain';
import { getActionableMultisigs, countActionableOps } from '../../shared/multisig-utils';
import { initChainUtilsFromMetadata } from '../chain-utils';
import { _getCache as getProxyFilterCache, getProxyFilterData, isProxyFilterCacheValid } from '../proxy-filter';
import { fetchStakeAvailability, fetchUnlockRate, fetchLocksWithHotkeys } from '../lock-state';
import type {
    AccountSigningKey,
    ApprovalRequestRecord,
    DevSigner,
    NetworkConfig,
    PageRpcEnvelope,
    PageRpcResult,
    PortfolioAccountEntry,
    PortfolioAggregate,
    PortfolioSummary,
    PopupState,
    PendingAnnouncement,
    PureProxyHoldings,
    RootClaim,
    SweptRest,
    PendingMultisigOp,
    TxOperationStatus,
    TxSignerKind,
    VaultAccount,
    VaultUnlockedState,
} from '../../shared/types';
import { getCryptoType, isTerminalTxOperationPhase, KIND, APPROVAL_KIND } from '../../shared/types';
import type { VaultAccountPublicInfo, WalletBackupEnvelope, StakingPreferences } from '../../shared/types';
import { canonicalizeAccountAddress, findAccountByAddress } from '../../shared/identity';
import { assertString } from '../../shared/guards';
import { buildDevAccountPublicInfo } from '../../domain/accounts';
import { debug, errDetail, isVerboseLoggingEnabled, setVerbose } from '../../shared/logger';
import { hasCapability } from '../../domain/capabilities';
import { fromBase64 } from '../../shared/base64';
import { decryptVaultWithSession, deserializeUnlockSession } from '../../domain/crypto';
import { unwrapSession } from '../../domain/passkey-session';
import {
    DevSignerAdapter,
    LedgerSignerAdapter,
    QrSignerAdapter,
    type SignerAdapter,
    SoftwareSignerAdapter,
} from '../signing';
import { scheduleAlarm, clearAlarm, isAlarmArmed } from '../../platform/alarms';
import { remainingBlocksUntilExecutable, waitBlocksAfterAnnouncement } from '../../shared/proxy-timelock';
import { showNotification } from '../../platform/notifications';
import {
    getLocalStorageValue,
    getSessionStorageValue,
    removeLocalStorageValue,
    setLocalStorageValue,
    setSessionStorageValue,
} from '../../platform/storage';
import type {
    AddMultisigAccountPayload,
    AddWatchOnlyAccountPayload,
    ApproveMultisigOperationPayload,
    CancelMultisigOperationPayload,
    CacheCallDataPayload,
    AddLedgerAccountPayload,
    AddAccountImportPayload,
    ImportKeyJsonPayload,
    ImportKeyJsonResult,
    CreateWalletLedgerPayload,
    CreateWalletVaultPayload,
    CreateWalletPayload,
    CreateWalletResult,
    DeriveAddressPayload,
    DeriveAddressResult,
    DeriveMultisigPreviewPayload,
    DeriveMultisigPreviewResult,
    EstimateFeePayload,
    EstimateFeeResult,
    EstimateMultisigFeePayload,
    EstimateMultisigActionFeePayload,
    ExportMnemonicPayload,
    ExportMnemonicResult,
    ExportAccountTransferPayload,
    ExportAccountTransferResult,
    ExportBackupPayload,
    DeleteWalletPayload,
    RestoreBackupPayload,
    GetPortfolioPayload,
    LedgerFetchAccountsPayload,
    LedgerFetchAccountsResult,
    LedgerIsAppOpenResult,
    GetTxOperationStatusPayload,
    StartSendTaoResult,
    StartMultisigOperationPayload,
    SendTaoPayload,
    GetRequestPayload,
    PreviewGenerateAccountPayload,
    PreviewGenerateAccountResult,
    RenameAccountPayload,
    RemoveAccountPayload,
    ReopenRequestPayload,
    ResolveRequestPayload,
    RevokeOriginPayload,
    UpdateAutoLockPayload,
    UpdateNetworkPayload,
    UnlockPayload,
    ChangePasswordPayload,
    LedgerRequestDeviceAccessPayload,
    UpdateOriginAccountsPayload,
    UpdateDeveloperModePayload,
    UpdateVerboseLoggingPayload,
    UpdateShowTxCountdownPayload,
    RefreshAnnouncementsPayload,
    RefreshAnnouncementsResult,
    ExecuteAnnouncementPayload,
    EstimateExecuteAnnouncementFeePayload,
    EstimateExecuteAnnouncementFeeResult,
    CancelAnnouncementPayload,
    RejectAnnouncementPayload,
    CancelAnnouncementMultisigPayload,
    CacheAnnouncementCallDataPayload,
    ExtendDevModePayload,
    EstimateCustomExtrinsicFeePayload,
    EstimateCustomExtrinsicFeeResult,
    SubmitCustomExtrinsicPayload,
    EstimateSignRequestFeePayload,
    AddProxyRelationshipPayload,
    RemoveProxyRelationshipPayload,
    QueryChainProxiesPayload,
    QueryChainProxiesResult,
    CreateProxyOnChainPayload,
    BatchRevokeProxiesPayload,
    EstimateBatchRevokeProxyFeePayload,
    RevokePureProxyTypesPayload,
    AddProxyTypeToPureProxyPayload,
    EstimateProxyFeePayload,
    CreatePureProxyPayload,
    GetDestroyedHoldingsPayload,
    GetOrderValidatorNamePayload,
    GetRootClaimsPayload,
    ClaimRootPayload,
    StartClaimRootPayload,
    GetSweptRestsPayload,
    KillPureProxyPayload,
    TransferPureProxyOwnershipPayload,
    EstimatePureProxyFeePayload,
    ImportPureProxyPayload,
    VerifyPureProxyMetaPayload,
    VerifyPureProxyMetaResult,
    EnablePasskeyPayload,
    UnlockPasskeyPayload,
    PasskeyInfoResult,
    AddPureProxyToMultisigPayload,
    AttachPureProxyToMultisigPayload,
    EstimatePureProxySetupFeePayload,
    EstimateAttachPureProxyFeePayload,
    VerifyMultisigPureProxyPayload,
    VerifyMultisigPureProxyResult,
    ExportMultisigSetupPayload,
    ImportMultisigSetupPayload,
    ImportMultisigSetupResult,
    AddQrSignerAccountPayload,
    GetQrSigningPayloadPayload,
    GetQrSigningPayloadResult,
    RegenerateQrPayloadPayload,
    SubmitQrSignaturePayload,
    GenerateVaultMetadataResult,
} from '../../shared/messages';
import type {
    BlockDetailsResult,
    DecodedCallInfo,
    GetAccountBalancesPayload,
    GetBlockDetailsPayload,
    GetBlockByNumberPayload,
    GetPortfolioAggregatePayload,
    GetStakePositionsPayload,
    ToggleDevAccountPayload,
    VerifyProxyRelationshipsPayload,
} from '../../shared/messages';
import type { StakePositionsResult } from '../../shared/types';
import type {
    DeferredAnnouncement,
    DeferredMultisigCallData,
    DeferredPureProxy,
    TxOperationInit,
    TxOperationPatch,
} from './context';
import { removePendingAnnouncement, addPureProxyAccount, removePendingOperation } from '../../domain/vault';
import { queryChainProxies } from '../proxy-chain';

type ApprovalMap = Record<string, ApprovalRequestRecord>;
type TxOperationMap = Record<string, TxOperationStatus>;

function isDeferredAnnouncement(value: unknown): value is DeferredAnnouncement {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<DeferredAnnouncement>;
    return (
        typeof candidate.rpcEndpoint === 'string' &&
        !!candidate.meta &&
        typeof candidate.meta === 'object' &&
        typeof candidate.meta.callHash === 'string' &&
        typeof candidate.meta.callDataHex === 'string'
    );
}

function isDeferredMultisigCallData(value: unknown): value is DeferredMultisigCallData {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<DeferredMultisigCallData>;
    return (
        typeof candidate.multisigAddress === 'string' &&
        typeof candidate.innerCallHex === 'string' &&
        typeof candidate.genesisHash === 'string'
    );
}

function isDeferredPureProxy(value: unknown): value is DeferredPureProxy {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<DeferredPureProxy>;
    return (
        typeof candidate.address === 'string' &&
        typeof candidate.meta?.spawner === 'string' &&
        typeof candidate.genesisHash === 'string'
    );
}

function hydrateDeferredQueue<T>(raw: unknown, isItem: (value: unknown) => value is T): T[] {
    return Array.isArray(raw) ? raw.filter(isItem) : [];
}

/** Central service worker facade: vault, approvals, tx ops, popup state, dev accounts. */
/** The chain minimum as last seen, remembered with the chain it came from. */
interface CachedMinStake {
    value: string;
    genesisHash: string;
}

const RPC_UNAVAILABLE = 'RPC endpoint unavailable.';
/** Why nothing could be read from a node. */
const unreadReason = (endpoint: string) => (isRefusedNode(endpoint) ? CONTRADICTORY_NODE_ERROR : RPC_UNAVAILABLE);

export class WalletController {
    private initialized = false;
    private initPromise: Promise<void> | null = null;
    readonly vault = new VaultManager();
    private readonly permissionStateAccess = PermissionStateStore.create();
    readonly permissionState = this.permissionStateAccess.reader;
    readonly approvalStore = new ApprovalRequestStore(this);
    readonly permissionCoordinator = new PermissionCoordinator(
        this.vault,
        this.permissionState,
        this.permissionStateAccess.writer,
        this.approvalStore,
    );
    approvalRequests: ApprovalMap = {};
    txOperations: TxOperationMap = {};
    txOperationByRequestId: Record<string, string> = {};
    txOperationByTxHash: Record<string, string> = {};
    txNotifyEventsByOrigin: Record<string, number[]> = {};
    passwordRememberedAt: number | null = null;
    lastNetwork: NetworkConfig = { ...DEFAULT_NETWORK };
    blockTimeSeconds: number = DEFAULT_BLOCK_TIME_SECONDS;
    networkSwitchGen = 0;
    devModeExpiredNotice = false;
    enabledDevAccounts = new Set<string>();
    devSigningKeys = new Map<string, AccountSigningKey>();
    deferredAnnouncements: DeferredAnnouncement[] = [];
    deferredMultisigCallData: DeferredMultisigCallData[] = [];
    deferredPureProxies: DeferredPureProxy[] = [];
    qrSigningSessions: Map<string, QrSignerAdapter> = new Map();
    private relaySigningGates = new Map<
        string,
        {
            resolve: () => void;
            reject: (err: Error) => void;
            timer: ReturnType<typeof setTimeout>;
        }
    >();
    private _pendingQrAdapter: QrSignerAdapter | null = null;
    private wrapperRetryData = new Map<string, import('./context').WrapperRetryData>();
    verifyingRelationshipIds: Set<string> = new Set();
    lastCleanupAt = 0;
    lastTxOperationCleanupAt = 0;
    private chainSync = new ChainSyncManager();
    private broadcaster = new StateBroadcaster();
    private readonly txOperationQueue = new SerialTaskQueue();

    constructor() {
        this.vault.setVaultMaintenanceGuard(() => this.permissionState.getSnapshot().pending === null);
    }

    /** Cached minimum stake threshold in rao (from chain runtime constants). */
    private minStakeRao: string | null = null;

    // --- Backend-verified pending snapshot (SSOT for the Pending tab + badge) ---
    /** Last chain-verified actionable multisig ops, keyed by multisig address. */
    private verifiedMultisigOps: Record<string, PendingMultisigOp[]> = {};
    /** Count of chain-verified actionable multisig ops across all multisigs. */
    private verifiedOpsCount = 0;
    /** True once a reconcile pass has produced verified pending data for the active network. */
    private pendingVerified = false;
    /** Finalized block height from the last successful reconcile (countdown reference). */
    private currentBlock: number | null = null;
    /** When `currentBlock` was read: a sleeping computer wakes hours past it. */
    private currentBlockReadAt = 0;
    /** What local storage holds under `announcementReadyAt`, undefined until this worker wrote it. */
    private announcementReadyAt: number | null | undefined;
    /** Single-flight guard for reconcileActivePending. */
    private reconcileInFlight: Promise<void> | null = null;
    /** Set when a reconcile is requested while one is already running (run once more after). */
    private reconcileRerunRequested = false;
    /** Timestamp of the last successful reconcile pass (passive-trigger cooldown reference). */
    private lastReconcileSuccessAt = 0;
    /** Announcement ids already notified as ready, so the 1-minute cadence does not re-nag. */
    private notifiedAnnouncementIds = new Set<string>();
    /** Optimistically removed multisig ops (key "address:callHash" -> timestamp). */
    private optimisticallyRemovedOps = new Map<string, number>();

    async init(): Promise<void> {
        if (this.initialized) return;
        if (this.initPromise) return this.initPromise;

        this.initPromise = (async () => {
            const [
                approvalRequests,
                storedTxOperations,
                pwRemembered,
                lastNetwork,
                devExpired,
                blockTimeCached,
                storedDeferredAnnouncements,
                storedDeferredCallData,
                storedDeferredPureProxies,
            ] = await Promise.all([
                getSessionStorageValue<ApprovalMap>(SESSION_KEYS.approvalRequests),
                getSessionStorageValue<TxOperationMap>(SESSION_KEYS.txOperations),
                getSessionStorageValue<number>(SESSION_KEYS.passwordRememberedAt),
                getSessionStorageValue<NetworkConfig>(SESSION_KEYS.lastNetwork),
                getSessionStorageValue<boolean>(SESSION_KEYS.devModeExpiredNotice),
                getLocalStorageValue<number>(STORAGE_KEYS.blockTimeSeconds),
                getSessionStorageValue<unknown>(SESSION_KEYS.deferredAnnouncements),
                getSessionStorageValue<unknown>(SESSION_KEYS.deferredMultisigCallData),
                getSessionStorageValue<unknown>(SESSION_KEYS.deferredPureProxies),
            ]);
            await Promise.all([this.vault.initFromStorage(), this.permissionState.initialize()]);

            this.approvalRequests = normalizePersistedApprovalRequests(approvalRequests ?? {});
            this.txOperations = storedTxOperations ?? {};
            this.deferredAnnouncements = hydrateDeferredQueue(storedDeferredAnnouncements, isDeferredAnnouncement);
            this.deferredMultisigCallData = hydrateDeferredQueue(storedDeferredCallData, isDeferredMultisigCallData);
            this.deferredPureProxies = hydrateDeferredQueue(storedDeferredPureProxies, isDeferredPureProxy);
            txOps.rebuildTxOperationIndex(this);
            this.passwordRememberedAt = typeof pwRemembered === 'number' ? pwRemembered : null;
            this.devModeExpiredNotice = devExpired ?? false;
            await this.permissionCoordinator.reconcile();
            await this.permissionCoordinator.healDanglingPermissionIds();
            await devOps.loadEnabledDevAccounts(this);
            this.blockTimeSeconds =
                typeof blockTimeCached === 'number' && blockTimeCached > 0
                    ? blockTimeCached
                    : DEFAULT_BLOCK_TIME_SECONDS;
            if (blockTimeCached === null) {
                void setLocalStorageValue(STORAGE_KEYS.blockTimeSeconds, this.blockTimeSeconds).catch((err) => {
                    debug('[controller]', 'operation failed', errDetail(err));
                });
            }
            if (lastNetwork && typeof lastNetwork.rpcEndpoint === 'string') {
                this.lastNetwork = lastNetwork;
            } else {
                this.lastNetwork = this.vault.getCachedNetworkConfig();
            }
            await this.resolveMinStakeForCurrentNetwork();
            await txOps.cleanupApprovalRequests(this, Date.now(), true);
            await txOps.cleanupTxOperations(this, Date.now(), true);
            await txOps.endFormerOrders(this);

            await removeLocalStorageValue(SESSION_KEYS.approvalRequests);

            await this.endDevModeOnTime();

            this.syncVerboseLogging();
            this.chainSync.register(pureProxySyncTask);
            this.chainSync.register(regularProxySyncTask);
            this.chainSync.register(delegateProxyDiscoveryTask);
            this.ensurePendingReconcileAlarm();
            // A restart of the browser may drop the alarm of a locked wallet.
            if (this.vault.hasVault && this.vault.isLocked) {
                await this.remindWhileLocked().catch((err) => {
                    debug('[controller]', 'reminder of a locked wallet failed', errDetail(err));
                });
            }
            if (this.vault.unlockedState) {
                await multisigOps.reconcileCallDataShadow(this).catch((err) => {
                    debug('[controller]', 'WAL reconciliation failed', errDetail(err));
                });
            }
            await loadSelectedFiatCurrency();
            this.refreshTaoPrice();
            if (this.vault.unlockedState) {
                void this.runChainSync().catch((err) => {
                    debug('[controller]', 'init chain sync failed', errDetail(err));
                });
            }
            this.initialized = true;
        })();

        try {
            await this.initPromise;
        } finally {
            this.initPromise = null;
        }
    }

    requireInitialized(): void {
        if (!this.initialized) {
            throw new Error('Wallet controller is not initialized.');
        }
    }

    resetTransientControllerState(): void {
        devOps.clearDevAccountRuntime(this);
        this.approvalRequests = {};
        this.txOperations = {};
        this.txOperationByRequestId = {};
        this.txOperationByTxHash = {};
        this.txNotifyEventsByOrigin = {};
        this.passwordRememberedAt = null;
        this.verifyingRelationshipIds.clear();
        this.resetVerifiedPendingSnapshot();
    }

    async runTxOperationExclusive<R>(operation: () => Promise<R>): Promise<R> {
        return this.txOperationQueue.run(operation);
    }

    /**
     * Clears the backend-verified pending snapshot so a stale count from a previous wallet or
     * network never surfaces before the next chain reconcile re-verifies it. Single source of
     * truth for both wallet swaps (resetTransientControllerState) and network switches.
     */
    private resetVerifiedPendingSnapshot(): void {
        this.verifiedMultisigOps = {};
        this.verifiedOpsCount = 0;
        this.pendingVerified = false;
        this.currentBlock = null;
        this.notifiedAnnouncementIds.clear();
        this.optimisticallyRemovedOps.clear();
    }

    /**
     * Builds the verified multisig snapshot from a fresh chain read, applying retention for
     * addresses whose RPC read failed and filtering out optimistically removed ops.
     */
    private buildVerifiedSnapshot(
        freshOpsMap: Record<string, PendingMultisigOp[]>,
        requestedAddresses: string[],
    ): Record<string, PendingMultisigOp[]> {
        const now = Date.now();
        const snapshot: Record<string, PendingMultisigOp[]> = {};

        for (const addr of requestedAddresses) {
            if (addr in freshOpsMap) {
                snapshot[addr] = freshOpsMap[addr];
            } else {
                snapshot[addr] = this.verifiedMultisigOps[addr] ?? [];
            }
        }

        for (const [key, ts] of this.optimisticallyRemovedOps) {
            if (now - ts > MULTISIG_OP_OPTIMISTIC_REMOVAL_GRACE_MS) {
                this.optimisticallyRemovedOps.delete(key);
                continue;
            }
            const sep = key.indexOf(':');
            const addr = key.slice(0, sep);
            const callHash = key.slice(sep + 1);
            if (addr in freshOpsMap && !freshOpsMap[addr].some((op) => op.callHash === callHash)) {
                this.optimisticallyRemovedOps.delete(key);
                continue;
            }
            if (snapshot[addr]) {
                snapshot[addr] = snapshot[addr].filter((op) => op.callHash !== callHash);
            }
        }

        return snapshot;
    }

    /**
     * Single source of truth for the actionable multisig op count derived from the current
     * verified snapshot (`verifiedMultisigOps`). Every mutation of the snapshot must recompute
     * the count through here so the Pending badge stays consistent.
     */
    private computeVerifiedOpsCount(accounts: readonly VaultAccountPublicInfo[]): number {
        return getActionableMultisigs(accounts).reduce(
            (sum, ms) => sum + countActionableOps(ms, accounts, this.verifiedMultisigOps[ms.address] ?? []),
            0,
        );
    }

    syncDevModeBadge(enabled: boolean): void {
        type BadgeApi = {
            setBadgeText(d: { text: string }): void;
            setBadgeBackgroundColor(d: { color: string }): void;
        };
        try {
            const g = globalThis as unknown as { chrome?: { action?: BadgeApi } };
            const action = g.chrome?.action;
            if (!action) return;
            if (enabled) {
                action.setBadgeText({ text: 'DEV' });
                action.setBadgeBackgroundColor({ color: '#F59E0B' });
            } else {
                action.setBadgeText({ text: '' });
            }
        } catch (err) {
            debug('[controller]', 'dev mode badge update failed', errDetail(err));
        }
    }

    syncVerboseLogging(): void {
        setVerbose(isVerboseLoggingEnabled(this.vault.unlockedState?.settings));
    }

    async handleAutoLockAlarm(): Promise<void> {
        if (!this.initialized) return;
        this.ensurePendingReconcileAlarm();
        this.passwordRememberedAt = null;
        try {
            await Promise.all([
                this.vault.handleAutoLockAlarm(),
                setSessionStorageValue(SESSION_KEYS.passwordRememberedAt, null),
            ]);
        } finally {
            devOps.clearDevAccountRuntime(this);
            this.syncVerboseLogging();
            this.broadcastState();
        }
    }

    async handlePermissionReconcileAlarm(): Promise<void> {
        if (!this.initialized) return;
        await this.permissionCoordinator.reconcile();
        if (!this.vault.unlockedState) return;
        await this.permissionCoordinator.healDanglingPermissionIds();
    }

    // --- TX Operations (delegated) ---

    async cleanupApprovalRequests(now?: number, force?: boolean): Promise<void> {
        return txOps.cleanupApprovalRequests(this, now, force);
    }
    private _consumePendingQrAdapter(operationId: string): void {
        if (this._pendingQrAdapter) {
            this.qrSigningSessions.set(operationId, this._pendingQrAdapter);
            this._pendingQrAdapter = null;
        }
    }
    setPendingQrAdapter(adapter: SignerAdapter): void {
        this._pendingQrAdapter = adapter as QrSignerAdapter;
    }
    registerQrSigningSession(operationId: string, adapter: SignerAdapter): void {
        this.qrSigningSessions.set(operationId, adapter as QrSignerAdapter);
    }
    createRelaySigningGate(operationId: string): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.relaySigningGates.delete(operationId);
                reject(new Error(RELAY_SIGNING_TIMEOUT_ERROR));
            }, RELAY_SIGNING_GATE_TIMEOUT_MS);
            this.relaySigningGates.set(operationId, { resolve, reject, timer });
        });
    }
    resolveRelaySigningGate(operationId: string): void {
        const gate = this.relaySigningGates.get(operationId);
        if (!gate) return;
        clearTimeout(gate.timer);
        gate.resolve();
        this.relaySigningGates.delete(operationId);
    }
    cancelRelaySigningGate(operationId: string): void {
        const gate = this.relaySigningGates.get(operationId);
        if (!gate) return;
        clearTimeout(gate.timer);
        gate.reject(new Error(RELAY_SIGNING_CANCELLED_ERROR));
        this.relaySigningGates.delete(operationId);
    }
    saveWrapperRetryData(operationId: string, data: import('./context').WrapperRetryData): void {
        this.wrapperRetryData.set(operationId, data);
    }
    getWrapperRetryData(operationId: string): import('./context').WrapperRetryData | undefined {
        return this.wrapperRetryData.get(operationId);
    }
    clearWrapperRetryData(operationId: string): void {
        this.wrapperRetryData.delete(operationId);
    }
    async createTxOperation(params: TxOperationInit): Promise<TxOperationStatus> {
        const op = await txOps.createTxOperation(this, params);
        this._consumePendingQrAdapter(op.operationId);
        this.broadcastState();
        return op;
    }
    async updateTxOperation(operationId: string, patch: TxOperationPatch): Promise<TxOperationStatus | null> {
        const result = await txOps.updateTxOperation(this, operationId, patch);
        if (patch.phase === 'done' || patch.phase === 'error') {
            this.qrSigningSessions.delete(operationId);
            if (patch.phase === 'done') this.wrapperRetryData.delete(operationId);
        }
        return result;
    }
    async notifyTxSubmitted(origin: string, rawPayload: unknown): Promise<{ accepted: boolean; operationId: string }> {
        return txOps.notifyTxSubmitted(this, origin, rawPayload);
    }
    async ensureRequestTxOperation(requestId: string, signerKind: TxSignerKind): Promise<TxOperationStatus> {
        const op = await txOps.ensureRequestTxOperation(this, requestId, signerKind);
        this._consumePendingQrAdapter(op.operationId);
        return op;
    }
    getTxOperationByRequestId(requestId: string): TxOperationStatus | null {
        return txOps.getTxOperationByRequestId(this, requestId);
    }
    async getTxOperationStatus(payload: GetTxOperationStatusPayload): Promise<TxOperationStatus | null> {
        const operation = await txOps.getTxOperationStatus(this, payload);
        if (operation) await txOps.markSeen(this, operation);
        return operation;
    }

    // --- Auth ---

    async verifyAuthForTransaction(password?: string, passkeyPrfOutput?: string): Promise<void> {
        if (passkeyPrfOutput) {
            const blob = await this.vault.loadPasskeyBlob();
            if (!blob) throw new Error('Passkey unlock is not set up.');

            const prfOutput = fromBase64(passkeyPrfOutput);
            let serialized;
            try {
                serialized = await unwrapSession(blob.wrappedSession, blob.iv, prfOutput);
            } catch (err) {
                debug('[controller]', 'unwrap passkey session failed', errDetail(err));
                await this.vault.clearPasskeyBlob();
                throw new Error('Passkey data is outdated. Please use your password.');
            }

            const session = await deserializeUnlockSession(serialized);
            const encrypted = this.vault.requireVault();
            try {
                await decryptVaultWithSession(encrypted, session);
            } catch (err) {
                debug('[controller]', 'decrypt vault with passkey session failed', errDetail(err));
                await this.vault.clearPasskeyBlob();
                throw new Error('Passkey data is outdated. Please use your password.');
            }
            return;
        }

        if (!password) throw new Error('Password is required.');
        await this.vault.unlockWithPasswordAndLockout(password);
    }

    // --- Popup State ---

    getPopupState(): PopupState {
        this.requireInitialized();

        const state = this.vault.unlockedState;

        let permissions: PopupState['permissions'] = [];
        if (state) {
            const addressById = new Map(state.accounts.map((a) => [a.id, a.address]));
            permissions = Object.values(state.permissions).map((perm) => ({
                origin: perm.origin,
                accountAddresses: perm.accountIds
                    .map((id) => addressById.get(id))
                    .filter((addr): addr is string => Boolean(addr)),
            }));
        }

        const devAccounts = devOps.getDevAccountsForPopup(this);
        const accounts = state
            ? [...state.accounts, ...devAccounts]
            : this.vault.hasVault
              ? [...this.vault.getAccountsPublicMetadataForUi(), ...devAccounts]
              : [...devAccounts];

        return {
            hasVault: this.vault.hasVault,
            isLocked: this.vault.isLocked,
            accounts,
            network: state?.settings.network ?? { ...this.lastNetwork },
            autoLockMinutes: state?.settings.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES,
            ...(this.passwordRememberedAt ? { passwordRememberedAt: this.passwordRememberedAt } : {}),
            permissions,
            pendingRequests: txOps.sortByCreatedAtAsc(
                Object.values(this.approvalRequests).filter((record) => record.status === 'pending'),
            ),
            developerMode: state?.settings.developerMode ?? false,
            devModeAutoDisableHours: state?.settings.devModeAutoDisableHours ?? DEFAULT_DEV_MODE_AUTO_DISABLE_HOURS,
            devModeEnabledAt: state?.settings.devModeEnabledAt ?? null,
            devModeExpiredNotice: this.devModeExpiredNotice,
            verboseLogging: state?.settings.verboseLogging ?? false,
            showTxCountdown: state?.settings.showTxCountdown ?? false,
            passkeyEnabled: this.vault.passkeyEnabled,
            passkeyAuthenticatorType: this.vault.passkeyAuthenticatorType ?? undefined,
            pendingPureProxySetup: (() => {
                const op = (state?.pendingOperations ?? []).find((o) => o.kind === KIND.pure_proxy_setup);
                return op ? { multisigAddress: op.data.multisigAddress, pureAddress: op.data.pureAddress } : null;
            })(),
            enabledDevAccounts: [...this.enabledDevAccounts],
            proxyRelationships: this.vault.getCachedProxyRelationships(),
            pendingAnnouncements: state?.pendingAnnouncements ?? [],
            pureProxyMetas: state?.pureProxyMetas ?? [],
            pureProxyChainStatuses: state
                ? this.vault.getPureProxyChainStatuses(state.settings.network.genesisHash)
                : {},
            taoPriceInFiat: getCachedTaoPrice(),
            fiatCurrency: getSelectedFiatCurrency(),
            blockTimeSeconds: this.blockTimeSeconds,
            stakingPreferences: state?.settings.stakingPreferences ?? DEFAULT_STAKING_PREFERENCES,
            minStakeRao: this.minStakeRao,
            pendingCount: state ? state.pendingAnnouncements.length + this.verifiedOpsCount : 0,
            pendingVerified: state ? this.pendingVerified : false,
            pendingMultisigOps: state ? this.verifiedMultisigOps : {},
            currentBlock: state ? this.currentBlock : null,
            unseenOrders: txOps.unseenOrders(this.txOperations),
        };
    }

    broadcastState(): void {
        this.broadcaster.broadcast(() => this.getPopupState());
    }

    /** Never awaited: neither the popup nor a balance may wait for a price site that does not answer. */
    refreshTaoPrice(): void {
        const known = getCachedTaoPrice();
        void fetchTaoPrice()
            .then((price) => {
                if (price !== known) this.broadcastState();
            })
            .catch((err) => {
                debug('[controller]', 'TAO price refresh failed', errDetail(err));
            });
    }

    /**
     * Reconciles the active network's pending state (announcements + multisig ops)
     * against the finalized chain, updates the in-memory verified snapshot, and
     * broadcasts it. Single-flight with a rerun flag so the last trigger's intent
     * (e.g. a just-created op) is never dropped by naive coalescing.
     *
     * Triggers:
     * - 'mutation' (default): something changed on-chain state (op created/approved/
     *   cancelled, network switched). Joining an in-flight pass schedules exactly one
     *   rerun so the mutation is never missed.
     * - 'passive': freshness-only (popup opened a screen, periodic alarm). Joins an
     *   in-flight pass WITHOUT scheduling a rerun, and is skipped entirely while the
     *   last successful pass is recent. Without this, every screen open during a slow
     *   pass chained additional full passes back-to-back, permanently saturating the
     *   single WS connection (livelock observed as "wallet frozen forever" when a
     *   multisig screen was opened right after unlock).
     */
    async reconcileActivePending(trigger: 'mutation' | 'passive' = 'mutation'): Promise<void> {
        if (this.reconcileInFlight) {
            if (trigger === 'mutation') this.reconcileRerunRequested = true;
            return this.reconcileInFlight;
        }
        if (trigger === 'passive' && Date.now() - this.lastReconcileSuccessAt < RECONCILE_PASSIVE_COOLDOWN_MS) {
            return;
        }
        this.reconcileInFlight = this.runReconcilePass();
        try {
            await this.reconcileInFlight;
        } finally {
            this.reconcileInFlight = null;
        }
        if (this.reconcileRerunRequested) {
            this.reconcileRerunRequested = false;
            await this.reconcileActivePending();
        }
    }

    /**
     * Scoped reconcile for a single multisig: refreshes only that address's pending ops
     * and merges them into the verified snapshot. Used by the multisig details screen so
     * opening one account does not fan out a full all-accounts reconcile (which, when
     * raced against the unlock-time pass, saturated the shared WS connection). Does NOT
     * set `pendingVerified` — the global badge stays gated on a full pass.
     */
    async reconcileMultisigPending(multisigAddress: string): Promise<void> {
        if (!this.initialized || !this.vault.hasVault || this.vault.isLocked) return;
        const state = this.vault.unlockedState;
        if (!state) return;
        const account = state.accounts.find((a) => a.address === multisigAddress);
        if (!account || account.signer.kind !== KIND.multisig) return;

        const activeGenesisHash = state.settings.network.genesisHash;
        try {
            const opsMap = await multisigOps.getAllMultisigPendingOps(this, {
                multisigAddresses: [multisigAddress],
            });

            const after = this.vault.unlockedState;
            if (!after || after.settings.network.genesisHash !== activeGenesisHash) return;

            const scoped = this.buildVerifiedSnapshot(opsMap, [multisigAddress]);
            this.verifiedMultisigOps = { ...this.verifiedMultisigOps, ...scoped };
            this.verifiedOpsCount = this.computeVerifiedOpsCount(after.accounts);
            this.broadcastState();
        } catch (err) {
            debug('[controller]', 'reconcileMultisigPending failed', errDetail(err));
        }
    }

    private async runReconcilePass(): Promise<void> {
        if (!this.initialized || !this.vault.hasVault || this.vault.isLocked) return;
        const state = this.vault.unlockedState;
        if (!state) return;

        const activeNetworkGeneration = this.networkSwitchGen;
        const activeNetwork = {
            name: state.settings.network.name,
            rpcEndpoint: state.settings.network.rpcEndpoint,
            genesisHash: state.settings.network.genesisHash,
            chainId: state.settings.network.chainId,
        };
        const isCurrentNetwork = () => {
            const currentNetwork = this.vault.unlockedState?.settings.network;
            return (
                this.networkSwitchGen === activeNetworkGeneration &&
                currentNetwork?.name === activeNetwork.name &&
                currentNetwork.rpcEndpoint === activeNetwork.rpcEndpoint &&
                currentNetwork.genesisHash === activeNetwork.genesisHash &&
                currentNetwork.chainId === activeNetwork.chainId
            );
        };
        const rpcEndpoint = activeNetwork.rpcEndpoint;
        const prevStatuses = new Map(state.pendingAnnouncements.map((a) => [a.id, a.status]));

        try {
            const finalized = await getFinalizedBlockHeader(rpcEndpoint);
            if (!isCurrentNetwork()) return;

            // Every delegate is read against one finalized snapshot.
            if (finalized) {
                const announcementResults = await mapWithConcurrency(
                    announcementOps.announcementTargets(
                        state.accounts,
                        state.proxyRelationships,
                        state.pendingAnnouncements,
                    ),
                    PENDING_RECONCILE_CONCURRENCY,
                    async (target) =>
                        announcementOps.reconcileAnnouncementsForDelegate(this, target, finalized, isCurrentNetwork),
                );
                const rejectedAnnouncement = announcementResults.find((result) => result.status === 'rejected');
                if (rejectedAnnouncement?.status === 'rejected') throw rejectedAnnouncement.reason;
                if (!isCurrentNetwork()) return;
                await this.recoverPureProxySetups(finalized.hash, isCurrentNetwork);
            }

            // Network switched mid-run: discard, the switch owns the new network's reconcile.
            const afterAnnouncements = this.vault.unlockedState;
            if (!afterAnnouncements || !isCurrentNetwork()) return;

            const allMultisigAddresses = afterAnnouncements.accounts
                .filter((a) => a.signer.kind === KIND.multisig)
                .map((a) => a.address);
            const opsMap = await multisigOps.getAllMultisigPendingOps(this, {
                multisigAddresses: allMultisigAddresses,
            });

            const afterOps = this.vault.unlockedState;
            if (!afterOps || !isCurrentNetwork()) return;

            this.verifiedMultisigOps = this.buildVerifiedSnapshot(opsMap, allMultisigAddresses);
            this.verifiedOpsCount = this.computeVerifiedOpsCount(afterOps.accounts);
            if (finalized) {
                this.currentBlock = finalized.number;
                this.currentBlockReadAt = Date.now();
            }
            if (finalized || this.pendingVerified) this.pendingVerified = true;

            this.maybeNotifyAnnouncements(prevStatuses, afterOps.pendingAnnouncements);
            this.lastReconcileSuccessAt = Date.now();
            this.broadcastState();
        } catch (err) {
            debug('[controller]', 'reconcileActivePending failed', errDetail(err));
        } finally {
            // Always re-arm (or clear) the one-shot cadence alarm. Re-arming only on the
            // success path meant a single failed pass (e.g. RPC timeouts during an
            // unlock-time burst) silently killed background reconciliation forever:
            // pendingVerified stayed false and the Pending badge never appeared.
            this.ensurePendingReconcileAlarm();
        }
    }

    /**
     * Chain-based recovery for in-progress pure-proxy setups: if the finalized chain proves the
     * multisig now controls the pure account (setup completed, possibly out-of-band), materialize
     * the account and clear the operation. Never deletes an operation without chain proof.
     */
    private async recoverPureProxySetups(
        finalizedHash: string,
        isCurrentNetwork: () => boolean = () => true,
    ): Promise<void> {
        if (!isCurrentNetwork()) return;
        const state = this.vault.unlockedState;
        if (!state) return;
        const setups = state.pendingOperations.filter((o) => o.kind === KIND.pure_proxy_setup);
        if (setups.length === 0) return;
        const rpcEndpoint = state.settings.network.rpcEndpoint;
        const genesisHash = state.settings.network.genesisHash;

        for (const op of setups) {
            if (!isCurrentNetwork() || this.vault.unlockedState?.settings.network.genesisHash !== genesisHash) break;
            try {
                const delegates = await queryChainProxies(rpcEndpoint, op.data.pureAddress, finalizedHash);
                // Settled once the multisig is in, or once its creator handed it to another or left it.
                const holds = (address: string) => delegates.some((d) => d.delegate === address);
                if (delegates.length === 0 || (!holds(op.data.multisigAddress) && holds(op.data.controllerAddress))) {
                    continue;
                }
                if (!isCurrentNetwork() || this.vault.unlockedState?.settings.network.genesisHash !== genesisHash) {
                    break;
                }
                await this.permissionCoordinator.patchVaultAndRefreshProjection((vault) => {
                    if (!isCurrentNetwork() || this.vault.unlockedState?.settings.network.genesisHash !== genesisHash) {
                        return { patched: vault, result: undefined };
                    }
                    let patched = vault;
                    if (!patched.accounts.some((a) => a.address === op.data.pureAddress)) {
                        patched = addPureProxyAccount(patched, op.data.pureAddress, op.data.meta).vault;
                    }
                    patched = removePendingOperation(patched, op.id);
                    return { patched, result: undefined };
                });
            } catch (err) {
                debug('[controller]', 'Pure Proxy setup recovery failed', errDetail(err));
            }
        }
    }

    /**
     * Notifies once per announcement: of this wallet's, when it becomes ready; of another account's, when it is found, while
     * its delay still leaves time to reject. Suppressed while a popup is connected (the UI shows the state directly); tracked
     * ids are dropped when their announcement is removed so the set stays bounded.
     */
    private maybeNotifyAnnouncements(
        prevStatuses: Map<string, PendingAnnouncement['status']>,
        next: PendingAnnouncement[],
    ): void {
        const currentIds = new Set(next.map((a) => a.id));
        for (const id of this.notifiedAnnouncementIds) {
            if (!currentIds.has(id)) this.notifiedAnnouncementIds.delete(id);
        }

        const accounts = this.vault.unlockedState?.accounts ?? [];
        const messages = new Map<string, string>();
        for (const ann of next) {
            const prev = prevStatuses.get(ann.id);
            const isOwn = findAccountByAddress(accounts, ann.delegateAddress) !== undefined;
            const isDue = isOwn
                ? ann.status === 'ready' && prev !== undefined && prev !== 'ready'
                : prev === undefined && ann.status !== 'invalidated';
            if (!isDue || this.notifiedAnnouncementIds.has(ann.id)) continue;
            this.notifiedAnnouncementIds.add(ann.id);
            if (isOwn) messages.set(NOTIFICATION_ID_ANNOUNCEMENT_READY, 'A delayed transaction is ready to execute.');
            else
                messages.set(
                    NOTIFICATION_ID_ANNOUNCEMENT_FOUND,
                    'Another account announced a transaction on one of your accounts. Open your wallet to check it.',
                );
        }
        if (this.broadcaster.connectedCount > 0) return;
        for (const [id, message] of messages) showNotification(id, NOTIFICATION_TITLE, message);
    }

    /**
     * Re-arms the single one-shot pending-reconcile alarm when there is a reason to keep
     * polling (a popup is connected to an UNLOCKED vault, an announcement is maturing, or a
     * pure-proxy setup is in progress); otherwise clears it. A locked wallet reads nothing:
     * each lock leaves it this alarm, which `remindWhileLocked` then moves.
     */
    ensurePendingReconcileAlarm(): void {
        const state = this.vault.unlockedState;
        if (!state) return;
        this.noteAnnouncementReadyAt(state);
        const hasMaturingAnnouncement = (state.pendingAnnouncements ?? []).some((a) => a.status === 'pending');
        const hasPureProxySetup = (state.pendingOperations ?? []).some((o) => o.kind === KIND.pure_proxy_setup);
        const uiNeedsFreshness = this.broadcaster.connectedCount > 0;
        if (uiNeedsFreshness || hasMaturingAnnouncement || hasPureProxySetup) {
            void scheduleAlarm(PENDING_RECONCILE_ALARM_NAME, PENDING_RECONCILE_INTERVAL_MINUTES);
        } else {
            void clearAlarm(PENDING_RECONCILE_ALARM_NAME);
        }
    }

    /** Keeps, for a locked wallet, when the first transaction it announced should be ready. */
    private noteAnnouncementReadyAt(state: VaultUnlockedState): void {
        const blockMs = this.blockTimeSeconds * 1000;
        const times = (state.pendingAnnouncements ?? [])
            .filter((a) => a.status === 'pending' && findAccountByAddress(state.accounts, a.delegateAddress))
            .map((a) =>
                this.currentBlock !== null && a.announcedAtBlock > 0
                    ? this.currentBlockReadAt +
                      remainingBlocksUntilExecutable(a.announcedAtBlock, a.delay, this.currentBlock) * blockMs
                    : Date.parse(a.createdAt) + waitBlocksAfterAnnouncement(a.delay) * blockMs,
            );
        const readyAt = times.length > 0 ? Math.min(...times) : null;
        if (readyAt === null && this.announcementReadyAt === null) return;
        this.announcementReadyAt = readyAt;
        void (
            readyAt === null
                ? removeLocalStorageValue(STORAGE_KEYS.announcementReadyAt)
                : setLocalStorageValue(STORAGE_KEYS.announcementReadyAt, readyAt)
        ).catch((err) => debug('[controller]', 'keep the time of the next announcement failed', errDetail(err)));
    }

    /** Wakes a locked wallet once, when the first transaction it announced should be ready, and never when it announced none. */
    private async remindWhileLocked(): Promise<void> {
        const readyAt = await getLocalStorageValue<number>(STORAGE_KEYS.announcementReadyAt);
        if (readyAt === null) return;
        const waitMs = readyAt - Date.now();
        if (waitMs > 0) {
            await scheduleAlarm(PENDING_RECONCILE_ALARM_NAME, waitMs / 60_000);
            return;
        }
        await removeLocalStorageValue(STORAGE_KEYS.announcementReadyAt);
        showNotification(
            NOTIFICATION_ID_ANNOUNCEMENT_READY,
            NOTIFICATION_TITLE,
            'You may have a delayed transaction ready. Unlock your wallet to check.',
        );
    }

    markMultisigOpRemoved(multisigAddress: string, callHash: string): void {
        if (!this.vault.unlockedState) return;
        this.optimisticallyRemovedOps.set(`${multisigAddress}:${callHash}`, Date.now());
        const ops = this.verifiedMultisigOps[multisigAddress];
        if (ops) {
            this.verifiedMultisigOps[multisigAddress] = ops.filter((op) => op.callHash !== callHash);
        }
        const state = this.vault.unlockedState;
        this.verifiedOpsCount = this.computeVerifiedOpsCount(state.accounts);
        this.broadcastState();
        void this.reconcileActivePending();
    }

    /**
     * Single pending-reconcile alarm handler. Cold-wake safe: initializes first, so a
     * restart with an idle worker still re-arms the alarm and reconciles correctly.
     */
    async handlePendingReconcileAlarm(): Promise<void> {
        await this.init();
        if (!this.initialized || !this.vault.hasVault) return;
        if (this.vault.isLocked) return this.remindWhileLocked();
        await this.reconcileActivePending('passive');
    }

    /**
     * Registers the state-broadcast port listener. Must run synchronously at
     * service worker load (MV3): a statically registered `runtime.onConnect`
     * listener is required for `runtime.connect()` to wake an idle worker.
     */
    startStateBroadcast(): void {
        this.broadcaster.setCallbacks({
            onActive: () =>
                void this.init()
                    .then(() => {
                        this.ensurePendingReconcileAlarm();
                        void this.reconcileActivePending('passive');
                    })
                    .catch((err) => debug('[controller]', 'onActive reconcile failed', errDetail(err))),
            onIdle: () =>
                void this.init()
                    .then(() => this.ensurePendingReconcileAlarm())
                    .catch((err) => debug('[controller]', 'onIdle alarm update failed', errDetail(err))),
        });
        this.broadcaster.listen();
    }

    async ensureProxyFilterData(): Promise<void> {
        this.requireInitialized();
        const state = this.vault.unlockedState;
        if (!state) return;

        const rpcEndpoint = state.settings.network.rpcEndpoint;
        const chain = await getChainHandle(rpcEndpoint);
        const cached = getProxyFilterCache();
        if (isProxyFilterCacheValid(cached, chain.genesisHash, chain.specVersion)) return;

        await getProxyFilterData(chain, rpcEndpoint);
    }

    // --- Account Resolution & Adapter Creation ---

    resolveAccount(state: VaultUnlockedState, address: string): VaultAccountPublicInfo | undefined {
        const vaultAccount = findAccountByAddress(state.accounts, address);
        if (vaultAccount) return vaultAccount;

        const devName = devOps.findDevAccountName(address);
        if (devName && this.enabledDevAccounts.has(devName) && state.settings.developerMode) {
            return buildDevAccountPublicInfo(devName) ?? undefined;
        }
        return undefined;
    }

    prepareRecipientRegistration(payload: PrepareRecipientRegistrationPayload) {
        return recipientRegistrationOps.prepareRecipientRegistration(this, payload);
    }
    submitRecipientRegistration(payload: SubmitRecipientRegistrationPayload) {
        return recipientRegistrationOps.submitRecipientRegistration(this, payload);
    }
    prepareMessageAuthority(payload: PrepareMessageAuthorityPayload) {
        return messageAuthorityOps.prepareMessageAuthority(this, payload);
    }
    getReceivingAddress(payload: { address: string }) {
        return accountOps.getReceivingAddress(this, payload);
    }
    getAvailableCryptoProfiles() {
        return accountOps.getAvailableCryptoProfiles(this);
    }
    submitMessageAuthority(payload: SubmitMessageAuthorityPayload) {
        return messageAuthorityOps.submitMessageAuthority(this, payload);
    }

    /** A signer for as long as this wallet stays open on this network, with this account. */
    createAdapterFromUnlockedState(state: VaultUnlockedState, address: string): SignerAdapter {
        const account = findAccountByAddress(state.accounts, address);
        const assertSession = holdSession(this.vault, account);
        const { network } = state.settings;
        const signer = this.signerFor(state, address, account, assertSession);
        return Object.assign(signer, { assertActive: () => assertSession(network) });
    }

    private signerFor(
        state: VaultUnlockedState,
        address: string,
        account: VaultAccountPublicInfo | undefined,
        assertSession: SessionCheck,
    ): SignerAdapter {
        if (!account) {
            const devName = devOps.findDevAccountName(address);
            const isDevModeOn = state.settings.developerMode;
            if (devName && this.enabledDevAccounts.has(devName) && isDevModeOn) {
                const cached = this.devSigningKeys.get(address);
                return new DevSignerAdapter(devName, cached);
            }
            throw new Error('Account not found.');
        }

        if (!hasCapability(account, 'can_sign')) throw new Error(APPROVAL_ERROR_MESSAGES.accountCannotSign);

        if (account.signer.kind === KIND.software) {
            if (isCryptoProfile(account.cryptoType)) {
                const signerId = account.id;
                return new SoftwareSignerAdapter(
                    account as VaultAccount,
                    undefined,
                    undefined,
                    async (network, mode, offset) => {
                        const assertActive = () => assertSession(network);
                        assertActive();
                        const privateVault = await decryptVaultWithSession(
                            this.vault.requireVault(),
                            this.vault.requireUnlockSession(),
                        );
                        assertActive();
                        const privateAccount = privateVault.accounts.find((item) => item.id === signerId);
                        if (!privateAccount) throw new Error('Account not found.');
                        return prepareCryptoContext(privateAccount, network, assertActive, mode, offset);
                    },
                );
            }
            // Use account.address (vault-stored format) for the signing-key map lookup,
            // not the input address which may use a different SS58 prefix.
            return new SoftwareSignerAdapter(account as VaultAccount, () =>
                this.vault.signingKeys.get(account.address),
            );
        }

        if (account.signer.kind === KIND.dev) {
            const devSigner = account.signer as DevSigner;
            const cached = this.devSigningKeys.get(address);
            return new DevSignerAdapter(devSigner.name, cached);
        }

        if (account.signer.kind === KIND.qr_signer) {
            const meta = this.vault.qrSignerMetadataCache.get(address);
            if (!meta) throw new Error('QR signer metadata not found.');
            const adapter = new QrSignerAdapter(meta.cryptoType);
            this._pendingQrAdapter = adapter;
            return adapter;
        }

        return new LedgerSignerAdapter(account as VaultAccount);
    }

    createAdapterFromVault(vault: { accounts: VaultAccount[] }, address: string): SignerAdapter {
        const account = findAccountByAddress(vault.accounts, address);

        if (!account) {
            const devName = devOps.findDevAccountName(address);
            const isDevModeOn = this.vault.unlockedState?.settings.developerMode ?? false;
            if (devName && this.enabledDevAccounts.has(devName) && isDevModeOn) {
                const cached = this.devSigningKeys.get(address);
                return new DevSignerAdapter(devName, cached);
            }
            throw new Error('Account not found.');
        }

        if (!hasCapability(account, 'can_sign')) throw new Error(APPROVAL_ERROR_MESSAGES.accountCannotSign);

        if (account.signer.kind === KIND.software) {
            if (isCryptoProfile(account.cryptoType)) {
                const revision = this.vault.signingSessionRevision;
                const ambientSession = this.vault.unlockSession;
                return new SoftwareSignerAdapter(account, undefined, undefined, async (network, mode, offset) => {
                    const assertActive = () => {
                        const current = this.vault.unlockedState?.settings.network ?? this.lastNetwork;
                        if (
                            this.vault.signingSessionRevision !== revision ||
                            this.vault.unlockSession !== ambientSession ||
                            !this.vault.encryptedVault ||
                            current.genesisHash !== network.genesisHash ||
                            current.rpcEndpoint !== network.rpcEndpoint
                        )
                            throw Object.assign(new Error('Signing session changed.'), {
                                i18nKey: 'accounts:messageAuthority.changed',
                            });
                    };
                    return prepareCryptoContext(account, network, assertActive, mode, offset);
                });
            }
            return new SoftwareSignerAdapter(account);
        }

        if (account.signer.kind === KIND.qr_signer) {
            const adapter = new QrSignerAdapter(getCryptoType(account));
            this._pendingQrAdapter = adapter;
            return adapter;
        }

        return new LedgerSignerAdapter(account);
    }

    // --- Portfolio ---

    async getPortfolio(payload: GetPortfolioPayload): Promise<PortfolioSummary> {
        this.requireInitialized();
        const vault = this.vault.requireUnlockedState();

        const address = assertString(payload.address, 'Address');
        assertColdkey(address);

        const rpcEndpoint = vault.settings.network.rpcEndpoint;

        this.refreshTaoPrice();
        const [holdings] = await this.readHoldings([address], rpcEndpoint);
        const unread = holdings.available === null && holdings.staked === null;
        return {
            ...holdings,
            taoPriceInFiat: getCachedTaoPrice(),
            fiatCurrency: getSelectedFiatCurrency(),
            source: unread ? null : 'rpc',
            fetchedAt: Date.now(),
            ...(unread ? { error: unreadReason(rpcEndpoint) } : {}),
        };
    }

    /** What each address holds, a part that cannot be read leaving the others. */
    private async readHoldings(addresses: string[], rpcEndpoint: string): Promise<PortfolioAccountEntry[]> {
        const [tao, staked, rewards, lending] = await Promise.all([
            fetchAccountTao(addresses, rpcEndpoint),
            fetchStakedTaoBatch(addresses, rpcEndpoint),
            fetchRootRewards(addresses, rpcEndpoint),
            fetchLendingPositions(addresses, rpcEndpoint),
        ]);
        const inTao = (rao: bigint | undefined) => (rao === undefined ? null : Number(rao) / RAO_PER_TAO);
        return addresses.map((address) => ({
            address,
            available: inTao(tao[address]?.free),
            reserved: inTao(tao[address]?.reserved),
            staked: staked[address],
            rewards: rewards[address],
            lending: lending[address],
        }));
    }

    async getAccountBalances(payload: GetAccountBalancesPayload): Promise<Record<string, string | null>> {
        this.requireInitialized();
        const rpcEndpoint = this.vault.unlockedState?.settings.network.rpcEndpoint ?? this.lastNetwork.rpcEndpoint;
        const result = await fetchBalances(payload.addresses, rpcEndpoint);
        const serialized: Record<string, string | null> = {};
        for (const [addr, rao] of Object.entries(result)) {
            serialized[addr] = rao === null ? null : rao.toString();
        }
        return serialized;
    }

    async getPortfolioAggregate(payload: GetPortfolioAggregatePayload): Promise<PortfolioAggregate> {
        this.requireInitialized();
        const rpcEndpoint =
            payload.rpcEndpoint ??
            this.vault.unlockedState?.settings.network.rpcEndpoint ??
            this.lastNetwork.rpcEndpoint;
        const addresses = payload.addresses;

        if (addresses.length === 0) {
            return {
                accounts: [],
                taoPriceInFiat: null,
                fiatCurrency: getSelectedFiatCurrency(),
                fetchedAt: Date.now(),
            };
        }

        this.refreshTaoPrice();
        const accounts = await this.readHoldings(addresses, rpcEndpoint);
        const unread = accounts.every(({ available, staked }) => available === null && staked === null);
        return {
            accounts,
            taoPriceInFiat: getCachedTaoPrice(),
            fiatCurrency: getSelectedFiatCurrency(),
            fetchedAt: Date.now(),
            ...(unread ? { error: unreadReason(rpcEndpoint) } : {}),
        };
    }

    async getStakePositions(payload: GetStakePositionsPayload): Promise<StakePositionsResult> {
        this.requireInitialized();
        const vault = this.vault.requireUnlockedState();
        const address = assertString(payload.address, 'Address');
        assertColdkey(address);
        const rpcEndpoint = vault.settings.network.rpcEndpoint;

        this.refreshTaoPrice();
        const positions = await fetchStakePositions(address, rpcEndpoint).catch((err) => {
            debug('[controller]', 'stake positions failed', errDetail(err));
            return null;
        });

        return {
            address,
            positions: positions ?? [],
            taoPriceInFiat: getCachedTaoPrice(),
            fiatCurrency: getSelectedFiatCurrency(),
            fetchedAt: Date.now(),
            ...(positions === null ? { error: 'Failed to load stake positions.' } : {}),
        };
    }

    async getStakeAvailability(payload: {
        address: string;
    }): Promise<Record<number, import('../../shared/types').SubnetStakeAvailability>> {
        this.requireInitialized();
        const vault = this.vault.requireUnlockedState();
        const address = assertString(payload.address, 'Address');
        assertColdkey(address);
        const rpcEndpoint = vault.settings.network.rpcEndpoint;
        return fetchStakeAvailability(rpcEndpoint, address);
    }

    // --- Staking ---

    async estimateStakeFee(payload: any) {
        return stakingOps.estimateStakeFee(this, payload);
    }
    async getStakingExecutionModel(payload: any) {
        return stakingOps.getStakingExecutionModel(this, payload);
    }
    async startStake(payload: any) {
        return stakingOps.startStake(this, payload);
    }
    async startUnstake(payload: any) {
        return stakingOps.startUnstake(this, payload);
    }
    async estimateSwapStakeFee(payload: any) {
        return stakingOps.estimateSwapStakeFee(this, payload);
    }
    async startSwapStake(payload: any) {
        return stakingOps.startSwapStake(this, payload);
    }
    async estimateTransferStakeFee(payload: any) {
        return stakingOps.estimateTransferStakeFee(this, payload);
    }
    async startTransferStake(payload: any) {
        return stakingOps.startTransferStake(this, payload);
    }
    async retryWrapperSigning(operationId: string): Promise<{ ok: boolean; fallbackToConfirm?: boolean }> {
        return stakingOps.retryWrapperSigning(this, operationId);
    }
    async getRootClaims(payload: GetRootClaimsPayload): Promise<RootClaim[]> {
        return stakingOps.getRootClaims(this, payload);
    }
    async estimateClaimRootFee(payload: ClaimRootPayload) {
        return stakingOps.estimateClaimRootFee(this, payload);
    }
    async startClaimRoot(payload: StartClaimRootPayload) {
        return stakingOps.startClaimRoot(this, payload);
    }
    async startLockStake(payload: any) {
        return stakingOps.startLockStake(this, payload);
    }
    async startMoveLock(payload: any) {
        return stakingOps.startMoveLock(this, payload);
    }
    async startSetPerpetualLock(payload: any) {
        return stakingOps.startSetPerpetualLock(this, payload);
    }
    async estimateLockStakeFee(payload: any) {
        return stakingOps.estimateLockStakeFee(this, payload);
    }
    async estimateMoveLockFee(payload: any) {
        return stakingOps.estimateMoveLockFee(this, payload);
    }
    async estimateSetPerpetualLockFee(payload: any) {
        return stakingOps.estimateSetPerpetualLockFee(this, payload);
    }
    async getUnlockRate() {
        this.requireInitialized();
        const vault = this.vault.requireUnlockedState();
        const unlockRate = await fetchUnlockRate(vault.settings.network.rpcEndpoint);
        return { unlockRate };
    }
    async getLocksWithHotkeys(payload: { address: string }) {
        this.requireInitialized();
        const vault = this.vault.requireUnlockedState();
        const address = assertString(payload.address, 'Address');
        assertColdkey(address);
        return fetchLocksWithHotkeys(vault.settings.network.rpcEndpoint, address);
    }
    async getSubnetMetadata() {
        this.requireInitialized();
        const vault = this.vault.requireUnlockedState();
        return fetchSubnetMetadata(vault.settings.network.rpcEndpoint);
    }
    assertShownNetwork(genesisHash: string | undefined): void {
        if (this.vault.requireUnlockedState().settings.network.genesisHash !== genesisHash)
            throw new Error('accounts:messageAuthority.changed');
    }
    isOrderUnderWay(operationId: string): boolean {
        const operation = this.txOperations[operationId];
        return !!operation && !isTerminalTxOperationPhase(operation.phase);
    }
    async getProxyTypes(): Promise<Array<{ name: string; index: number; deprecated: boolean; sendsTao: boolean }>> {
        this.requireInitialized();
        const { rpcEndpoint } = this.vault.requireUnlockedState().settings.network;
        const chain = await getChainHandle(rpcEndpoint);
        const { types } = await getProxyFilterData(chain, rpcEndpoint);
        // A rao is under the most a type may send at once, which the quote of a transfer checks.
        const sendsTao = await extrinsicOps.proxyTypesAllowing(chain, rpcEndpoint, {
            section: 'balances',
            method: 'transferKeepAlive',
            args: [{ name: 'value', value: '1' }],
        });
        return types.map((type) => ({ ...type, sendsTao: sendsTao(type.name) }));
    }
    async getAlphaPrices() {
        return stakingOps.getAlphaPrices(this);
    }
    async simulateSwap(payload: any) {
        return stakingOps.simulateSwap(this, payload);
    }
    async checkSubtokenEnabled(payload: any) {
        return stakingOps.checkSubtokenEnabled(this, payload);
    }
    async getSweptRests(payload: GetSweptRestsPayload): Promise<SweptRest[]> {
        return stakingOps.getSweptRests(this, payload);
    }
    async getValidatorsForSubnet(payload: { netuid: number }) {
        this.requireInitialized();
        const vault = this.vault.requireUnlockedState();
        const { rpcEndpoint } = vault.settings.network;
        const validators = await fetchSubnetValidators(payload.netuid, rpcEndpoint);
        return { validators };
    }

    async getValidatorNames(payload: { hotkeys: string[] }) {
        this.requireInitialized();
        const vault = this.vault.requireUnlockedState();
        return fetchValidatorNames(payload.hotkeys, vault.settings.network.rpcEndpoint);
    }

    async getOrderValidatorName({ hotkey, account }: GetOrderValidatorNamePayload): Promise<string> {
        this.requireInitialized();
        const { rpcEndpoint } = this.vault.unlockedState?.settings.network ?? this.lastNetwork;
        return fetchOrderValidatorName(hotkey, account, rpcEndpoint);
    }

    async getColdkeyNames(payload: { coldkeys: string[] }) {
        this.requireInitialized();
        const vault = this.vault.requireUnlockedState();
        for (const coldkey of payload.coldkeys) {
            if (!canonicalizeAccountAddress(assertString(coldkey, 'Coldkey'))) {
                throw new Error('Address must be a valid SS58 coldkey.');
            }
        }
        return fetchColdkeyNames(payload.coldkeys, vault.settings.network.rpcEndpoint);
    }

    async getHotkeyOwners(payload: { hotkeys: string[] }) {
        this.requireInitialized();
        const vault = this.vault.requireUnlockedState();
        return fetchHotkeyOwners(payload.hotkeys, vault.settings.network.rpcEndpoint);
    }

    async saveStakingPreferences(payload: SaveStakingPreferencesPayload): Promise<PopupState> {
        this.requireInitialized();
        this.vault.requireUnlockedState();
        const prefs: StakingPreferences = {
            mevShield: Boolean(payload.preferences.mevShield),
            relayEnabled: Boolean(payload.preferences.relayEnabled),
            relayMode: payload.preferences.relayMode === 'personal' ? 'personal' : 'external',
            personalRelayAddress: payload.preferences.personalRelayAddress || undefined,
            compensateRelayFee: payload.preferences.compensateRelayFee ?? true,
        };
        await this.vault.patchAndPersistVault((vault) => {
            const patched = {
                ...vault,
                settings: { ...vault.settings, stakingPreferences: prefs },
                updatedAt: new Date().toISOString(),
            };
            return { patched, result: undefined };
        });
        return this.getPopupState();
    }

    // --- Delegations to extracted modules ---

    async handleApprovalWindowClosed(windowId: number): Promise<void> {
        await approvalOps.handleApprovalWindowClosed(this, windowId);
        this.broadcastState();
    }
    async reopenRequest(payload: ReopenRequestPayload): Promise<ApprovalRequestRecord> {
        return approvalOps.reopenRequest(this, payload);
    }
    async getRequest(payload: GetRequestPayload): Promise<ApprovalRequestRecord> {
        return approvalOps.getRequest(this, payload);
    }
    async approveRequest(payload: ResolveRequestPayload): Promise<ApprovalRequestRecord> {
        const result = await approvalOps.approveRequest(this, payload);
        this.broadcastState();
        return result;
    }
    async rejectRequest(payload: ResolveRequestPayload): Promise<ApprovalRequestRecord> {
        const result = await approvalOps.rejectRequest(this, payload);
        this.broadcastState();
        return result;
    }
    async pageRpc(envelope: PageRpcEnvelope): Promise<PageRpcResult> {
        const result = await approvalOps.pageRpc(this, envelope);
        this.broadcastState();
        return result;
    }

    async estimateFee(payload: EstimateFeePayload): Promise<EstimateFeeResult> {
        return extrinsicOps.estimateFee(this, payload);
    }
    async startSendTao(payload: SendTaoPayload): Promise<StartSendTaoResult> {
        return extrinsicOps.startSendTao(this, payload);
    }
    async decodeCallData(hex: string): Promise<DecodedCallInfo | undefined> {
        return extrinsicOps.decodeCallData(this, hex);
    }
    async getBlockDetails(payload: GetBlockDetailsPayload): Promise<BlockDetailsResult> {
        return blockDetailsOps.getBlockDetails(this, payload);
    }
    async getBlockByNumber(payload: GetBlockByNumberPayload): Promise<BlockDetailsResult> {
        return blockDetailsOps.getBlockByNumber(this, payload);
    }
    async estimateCustomExtrinsicFee(
        payload: EstimateCustomExtrinsicFeePayload,
    ): Promise<EstimateCustomExtrinsicFeeResult> {
        return extrinsicOps.estimateCustomExtrinsicFee(this, payload);
    }
    async estimateSignRequestFee(
        payload: EstimateSignRequestFeePayload,
    ): Promise<EstimateFeeResult & { multisigDepositRao?: string; announcementDepositRao?: string }> {
        return extrinsicOps.estimateSignRequestFee(this, payload);
    }
    async submitCustomExtrinsic(payload: SubmitCustomExtrinsicPayload): Promise<StartSendTaoResult> {
        return extrinsicOps.submitCustomExtrinsic(this, payload);
    }
    async estimateMultisigFee(payload: EstimateMultisigFeePayload): Promise<
        EstimateFeeResult & {
            operationalFreeBalanceRao?: string;
            signatoryFreeBalanceRao?: string;
            multisigFreeBalanceRao?: string;
            operationalAddress?: string;
        }
    > {
        return multisigOps.estimateMultisigFee(this, payload);
    }
    async startMultisigOperation(payload: StartMultisigOperationPayload): Promise<StartSendTaoResult> {
        const result = await multisigOps.startMultisigOperation(this, payload);
        void this.reconcileActivePending();
        return result;
    }
    async approveMultisigOperation(payload: ApproveMultisigOperationPayload): Promise<StartSendTaoResult> {
        const result = await multisigOps.approveMultisigOperation(this, payload);
        void this.reconcileActivePending();
        return result;
    }
    async cancelMultisigOperation(payload: CancelMultisigOperationPayload): Promise<StartSendTaoResult> {
        const result = await multisigOps.cancelMultisigOperation(this, payload);
        void this.reconcileActivePending();
        return result;
    }
    async estimateMultisigActionFee(payload: EstimateMultisigActionFeePayload): Promise<EstimateFeeResult> {
        return multisigOps.estimateMultisigActionFee(this, payload);
    }
    async cacheCallData(payload: CacheCallDataPayload): Promise<PendingMultisigOp[]> {
        const result = await multisigOps.cacheCallData(this, payload);
        if (this.verifiedMultisigOps[payload.multisigAddress]) {
            this.verifiedMultisigOps[payload.multisigAddress] = result.filter(
                (op) => !this.optimisticallyRemovedOps.has(`${payload.multisigAddress}:${op.callHash}`),
            );
            const state = this.vault.unlockedState;
            if (state) {
                this.verifiedOpsCount = this.computeVerifiedOpsCount(state.accounts);
            }
            this.broadcastState();
        }
        return result;
    }
    async addPureProxyToExistingMultisig(payload: AddPureProxyToMultisigPayload): Promise<StartSendTaoResult> {
        return multisigOps.addPureProxyToExistingMultisig(this, payload);
    }
    async attachPureProxyToMultisig(payload: AttachPureProxyToMultisigPayload): Promise<StartSendTaoResult> {
        return multisigOps.attachPureProxyToMultisig(this, payload);
    }
    async estimatePureProxySetupFee(
        payload: EstimatePureProxySetupFeePayload,
    ): Promise<EstimateFeeResult & { transferDepositRao?: string }> {
        return multisigOps.estimatePureProxySetupFee(this, payload);
    }
    async estimateAttachPureProxyFee(
        payload: EstimateAttachPureProxyFeePayload,
    ): Promise<EstimateFeeResult & { transferDepositRao?: string }> {
        return multisigOps.estimateAttachPureProxyFee(this, payload);
    }
    async verifyMultisigPureProxy(payload: VerifyMultisigPureProxyPayload): Promise<VerifyMultisigPureProxyResult> {
        return multisigOps.verifyMultisigPureProxy(this, payload);
    }
    async removePureProxyRecord(payload: VerifyMultisigPureProxyPayload): Promise<void> {
        return multisigOps.removePureProxyRecord(this, payload);
    }
    async exportMultisigSetup(payload: ExportMultisigSetupPayload): Promise<{ encryptedData: string }> {
        return multisigOps.exportMultisigSetup(this, payload);
    }
    async importMultisigSetup(payload: ImportMultisigSetupPayload): Promise<ImportMultisigSetupResult> {
        return multisigOps.importMultisigSetup(this, payload);
    }

    async addProxyRelationship(payload: AddProxyRelationshipPayload): Promise<PopupState> {
        return proxyOps.addProxyRelationship(this, payload);
    }
    async removeProxyRelationship(payload: RemoveProxyRelationshipPayload): Promise<PopupState> {
        return proxyOps.removeProxyRelationship(this, payload);
    }
    async queryChainProxiesForImport(payload: QueryChainProxiesPayload): Promise<QueryChainProxiesResult> {
        return proxyOps.queryChainProxiesForImport(this, payload);
    }
    async verifyProxyRelationships(payload?: VerifyProxyRelationshipsPayload): Promise<PopupState> {
        return proxyOps.verifyProxyRelationships(this, payload);
    }
    async createProxyOnChain(payload: CreateProxyOnChainPayload): Promise<StartSendTaoResult> {
        return proxyOps.createProxyOnChain(this, payload);
    }
    async batchRevokeProxiesOnChain(payload: BatchRevokeProxiesPayload): Promise<StartSendTaoResult> {
        return proxyOps.batchRevokeProxiesOnChain(this, payload);
    }
    async revokePureProxyTypesOnChain(payload: RevokePureProxyTypesPayload): Promise<StartSendTaoResult> {
        return proxyOps.revokePureProxyTypesOnChain(this, payload);
    }
    async addProxyTypeToPureProxy(payload: AddProxyTypeToPureProxyPayload): Promise<StartSendTaoResult> {
        return proxyOps.addProxyTypeToPureProxy(this, payload);
    }
    async estimateProxyFee(payload: EstimateProxyFeePayload): Promise<EstimateFeeResult> {
        return proxyOps.estimateProxyFee(this, payload);
    }
    async estimateBatchRevokeProxyFee(payload: EstimateBatchRevokeProxyFeePayload): Promise<EstimateFeeResult> {
        return proxyOps.estimateBatchRevokeProxyFee(this, payload);
    }
    async createPureProxyOnChain(payload: CreatePureProxyPayload): Promise<StartSendTaoResult> {
        return proxyOps.createPureProxyOnChain(this, payload);
    }
    async getDestroyedHoldings(payload: GetDestroyedHoldingsPayload): Promise<PureProxyHoldings[]> {
        return proxyOps.getDestroyedHoldings(this, payload);
    }

    async killPureProxyOnChain(payload: KillPureProxyPayload): Promise<StartSendTaoResult> {
        return proxyOps.killPureProxyOnChain(this, payload);
    }
    async transferPureProxyOwnership(payload: TransferPureProxyOwnershipPayload): Promise<StartSendTaoResult> {
        return multisigOps.transferPureProxyOwnership(this, payload);
    }
    async estimatePureProxyFee(payload: EstimatePureProxyFeePayload): Promise<EstimateFeeResult> {
        return proxyOps.estimatePureProxyFee(this, payload);
    }
    async importPureProxy(payload: ImportPureProxyPayload): Promise<PopupState> {
        return proxyOps.importPureProxy(this, payload);
    }
    verifyPureProxyMeta(payload: VerifyPureProxyMetaPayload): Promise<VerifyPureProxyMetaResult> {
        return proxyOps.verifyPureProxyMeta(this, payload);
    }

    // --- Ledger ---
    getLedgerCapabilities() {
        return ledgerOps.getLedgerCapabilities();
    }
    async requestLedgerDeviceAccess(payload?: LedgerRequestDeviceAccessPayload) {
        return ledgerOps.requestLedgerDeviceAccess(payload);
    }
    async listLedgerDevices() {
        return ledgerOps.listLedgerDevices();
    }
    async ledgerIsAppOpen(): Promise<LedgerIsAppOpenResult> {
        return ledgerOps.ledgerIsAppOpen();
    }
    async ledgerFetchAccounts(payload: LedgerFetchAccountsPayload): Promise<LedgerFetchAccountsResult> {
        return ledgerOps.ledgerFetchAccounts(this, payload);
    }
    async createWalletWithLedgerAccount(payload: CreateWalletLedgerPayload): Promise<PopupState> {
        const state = await ledgerOps.createWalletWithLedgerAccount(this, payload);
        this.syncDevModeBadge(Boolean(this.vault.unlockedState?.settings.developerMode));
        this.syncVerboseLogging();
        return state;
    }
    async addLedgerAccount(payload: AddLedgerAccountPayload): Promise<PopupState> {
        const state = await ledgerOps.addLedgerAccount(this, payload);
        this.scheduleChainSyncAfterWalletChange();
        return state;
    }

    // --- QR Signer (Polkadot Vault) ---
    async addQrSignerAccount(payload: AddQrSignerAccountPayload): Promise<PopupState> {
        const state = await qrSignerOps.addQrSignerAccount(this, payload);
        this.scheduleChainSyncAfterWalletChange();
        return state;
    }
    async createWalletWithQrSignerAccount(payload: CreateWalletVaultPayload): Promise<PopupState> {
        const state = await qrSignerOps.createWalletWithQrSignerAccount(this, payload);
        this.syncDevModeBadge(Boolean(this.vault.unlockedState?.settings.developerMode));
        this.syncVerboseLogging();
        return state;
    }
    async getQrSigningPayload(payload: GetQrSigningPayloadPayload): Promise<GetQrSigningPayloadResult> {
        return qrSignerOps.getQrSigningPayload(this, payload);
    }
    async regenerateQrPayload(payload: RegenerateQrPayloadPayload): Promise<GetQrSigningPayloadResult> {
        return qrSignerOps.regenerateQrPayload(this, payload);
    }
    async submitQrSignature(payload: SubmitQrSignaturePayload): Promise<null> {
        return qrSignerOps.submitQrSignature(this, payload);
    }
    async generateVaultMetadata(): Promise<GenerateVaultMetadataResult> {
        return generateVaultMetadataHandler(this);
    }

    async enqueueDeferredAnnouncement(item: DeferredAnnouncement): Promise<void> {
        this.deferredAnnouncements.push(item);
        await this.persistDeferredAnnouncementsQueue();
    }

    async enqueueDeferredMultisigCallData(item: DeferredMultisigCallData): Promise<void> {
        this.deferredMultisigCallData.push(item);
        await this.persistDeferredMultisigCallDataQueue();
    }

    async enqueueDeferredPureProxy(item: DeferredPureProxy): Promise<void> {
        this.deferredPureProxies.push(item);
        await this.persistDeferredPureProxiesQueue();
    }

    private async persistDeferredAnnouncementsQueue(): Promise<void> {
        try {
            await setSessionStorageValue(SESSION_KEYS.deferredAnnouncements, this.deferredAnnouncements);
        } catch (err) {
            debug('[controller]', 'persisting deferred announcements failed', errDetail(err));
        }
    }

    private async persistDeferredMultisigCallDataQueue(): Promise<void> {
        try {
            await setSessionStorageValue(SESSION_KEYS.deferredMultisigCallData, this.deferredMultisigCallData);
        } catch (err) {
            debug('[controller]', 'persisting deferred multisig call data failed', errDetail(err));
        }
    }

    private async persistDeferredPureProxiesQueue(): Promise<void> {
        try {
            await setSessionStorageValue(SESSION_KEYS.deferredPureProxies, this.deferredPureProxies);
        } catch (err) {
            debug('[controller]', 'persisting deferred pure proxies failed', errDetail(err));
        }
    }

    private async flushDeferredAnnouncements(): Promise<void> {
        if (this.deferredAnnouncements.length === 0) return;
        const toFlush = this.deferredAnnouncements.splice(0);
        const failed: typeof toFlush = [];

        for (const item of toFlush) {
            const { meta, rpcEndpoint } = item;
            try {
                const state = this.vault.requireUnlockedState();
                // The wallet may be another one since.
                if (!this.resolveAccount(state, meta.delegateAddress)) continue;
                const placeholder = state.pendingAnnouncements.find(
                    (a) => a.realAddress === meta.realAddress && a.callHash === meta.callHash && !a.callDataHex,
                );
                if (placeholder) {
                    await this.vault.patchAndPersistVault((vault) => {
                        const patched = removePendingAnnouncement(vault, placeholder.id);
                        return { patched, result: undefined };
                    });
                }
                await extrinsicOps.persistAnnouncementFromApproval(this, rpcEndpoint, meta);
            } catch (err) {
                debug('[controller]', 'deferred announcement flush failed; re-queued for retry', errDetail(err));
                failed.push(item);
            }
        }

        // Re-queue failures at the front so a later unlock/flush retries instead of dropping them.
        if (failed.length > 0) this.deferredAnnouncements.unshift(...failed);
        await this.persistDeferredAnnouncementsQueue();
    }

    private async flushDeferredMultisigCallData(): Promise<void> {
        if (this.deferredMultisigCallData.length === 0) return;
        const toFlush = this.deferredMultisigCallData.splice(0);
        const failed: typeof toFlush = [];

        for (const item of toFlush) {
            try {
                await multisigOps.persistDeferredMultisigCallData(this, item);
            } catch (err) {
                debug('[controller]', 'deferred multisig call data flush failed; re-queued for retry', errDetail(err));
                failed.push(item);
            }
        }

        // Re-queue failures at the front so a later unlock/flush retries instead of dropping them.
        if (failed.length > 0) this.deferredMultisigCallData.unshift(...failed);
        await this.persistDeferredMultisigCallDataQueue();
    }

    private async flushDeferredPureProxies(): Promise<void> {
        if (this.deferredPureProxies.length === 0) return;
        const toFlush = this.deferredPureProxies.splice(0);
        const failed: typeof toFlush = [];

        for (const item of toFlush) {
            try {
                const state = this.vault.requireUnlockedState();
                const isHeld = (address: string) => !!this.resolveAccount(state, address);
                // The wallet may be another one since.
                if (!isHeld(item.meta.spawner) || isHeld(item.address)) continue;
                await extrinsicOps.addNewPureProxy(this, item);
                this.scheduleChainSyncAfterWalletChange();
            } catch (err) {
                debug('[controller]', 'deferred pure proxy flush failed; re-queued for retry', errDetail(err));
                failed.push(item);
            }
        }

        this.deferredPureProxies.unshift(...failed);
        await this.persistDeferredPureProxiesQueue();
    }

    /** Runs all registered chain sync tasks with current unlocked state. */
    private async runChainSync(): Promise<void> {
        const state = this.vault.unlockedState;
        if (!state) return;
        const syncGenesisHash = state.settings.network.genesisHash;
        await this.refreshBlockTime(state.settings.network.rpcEndpoint);
        if (this.vault.unlockedState?.settings.network.rpcEndpoint !== state.settings.network.rpcEndpoint) return;
        await this.chainSync.runAll(this.buildChainSyncContext(syncGenesisHash));

        // A wallet-change sync was requested while we were running — rerun with fresh state.
        if (this.chainSync.rerunNeeded) {
            this.chainSync.clearRerunFlag();
            if (this.vault.unlockedState?.settings.network.genesisHash === syncGenesisHash) {
                await this.chainSync.runAll(this.buildChainSyncContext(syncGenesisHash));
            }
        }

        // Network may have changed while sync tasks were running; bail out so we
        // don't reconnect the shared WS to a stale endpoint.
        const currentEndpoint = this.vault.unlockedState?.settings.network.rpcEndpoint;
        if (currentEndpoint !== state.settings.network.rpcEndpoint) return;

        try {
            const chain = await getChainHandle(state.settings.network.rpcEndpoint);
            if (this.vault.unlockedState?.settings.network.rpcEndpoint !== state.settings.network.rpcEndpoint) return;
            initChainUtilsFromMetadata(chain);

            try {
                const rawConst = chain.getConstant('SubtensorModule', 'InitialMinStake') as bigint | number | null;
                if (rawConst != null) {
                    const value = rawConst.toString();
                    this.minStakeRao = value;
                    const cached: CachedMinStake = { value, genesisHash: chain.genesisHash };
                    void setLocalStorageValue(STORAGE_KEYS.minStakeRao, cached).catch((err) => {
                        debug('[controller]', 'minStakeRao cache write failed', errDetail(err));
                    });
                }
            } catch (err) {
                debug('[controller]', 'initialMinStake const read failed', errDetail(err));
            }

            try {
                await getProxyFilterData(chain, state.settings.network.rpcEndpoint);
            } catch (err) {
                debug('[controller]', 'proxy filter data unavailable', errDetail(err));
            }

            await this.approvalStore.update(async (current) => {
                let enriched = false;
                const next = { ...current };
                for (const record of Object.values(current)) {
                    if (record.kind !== APPROVAL_KIND.sign_payload || record.status !== 'pending') continue;
                    const candidate = structuredClone(record);
                    if (await approvalOps.enrichSignPayloadApprovalRecord(this, candidate)) {
                        next[record.id] = candidate;
                        enriched = true;
                    }
                }
                return {
                    next: enriched ? next : current,
                    result: undefined,
                };
            });
        } catch (err) {
            debug('[controller]', 'deferred approval enrichment failed', errDetail(err));
        }

        this.broadcastState();
    }

    private buildChainSyncContext(syncGenesisHash: string): ChainSyncContext {
        return {
            genesisHash: syncGenesisHash,
            rpcEndpoint: this.vault.unlockedState!.settings.network.rpcEndpoint,
            accounts: this.vault.unlockedState!.accounts,
            updatePureProxyChainCache: (results) => {
                if (this.vault.unlockedState?.settings.network.genesisHash !== syncGenesisHash) return;
                return this.vault.updatePureProxyChainCache(results);
            },
            shouldSyncRegularProxy: (realAddress, genesisHash) =>
                this.vault.shouldSyncRegularProxy(realAddress, genesisHash),
            shouldSyncPureProxy: (pureAddress, genesisHash) => this.vault.shouldSyncPureProxy(pureAddress, genesisHash),
            updateRegularProxyChainCache: (genesisHash, results) => {
                if (this.vault.unlockedState?.settings.network.genesisHash !== syncGenesisHash) return;
                return this.vault.updateRegularProxyChainCache(genesisHash, results);
            },
            recordRegularProxySyncAttempts: (genesisHash, realAddresses) =>
                this.vault.recordRegularProxySyncAttempts(genesisHash, realAddresses),
            recordPureProxySyncAttempts: (genesisHash, pureAddresses) =>
                this.vault.recordPureProxySyncAttempts(genesisHash, pureAddresses),
            shouldSyncDelegateProxyDiscovery: (accounts) => this.vault.shouldSyncDelegateProxyDiscovery(accounts),
            updateDelegateProxyDiscoveryCache: (genesisHash, results, walletDelegateAddresses, delegateSetHash) => {
                if (this.vault.unlockedState?.settings.network.genesisHash !== syncGenesisHash) return;
                return this.vault.updateDelegateProxyDiscoveryCache(
                    genesisHash,
                    results,
                    walletDelegateAddresses,
                    delegateSetHash,
                );
            },
            recordDelegateProxyDiscoveryAttempt: (genesisHash) =>
                this.vault.recordDelegateProxyDiscoveryAttempt(genesisHash),
        };
    }

    /**
     * Reruns background chain sync after a wallet change.
     *
     * Account add/remove changes the wallet delegate set, which delegate-proxy discovery detects
     * via its set-hash — no explicit invalidation needed. Proxy create/revoke changes on-chain
     * relationships without changing the delegate set, so callers must opt in via
     * `invalidateDelegateDiscovery` (and `invalidateRegularProxyForReal`) to force a rescan.
     */
    scheduleChainSyncAfterWalletChange(options?: {
        invalidateRegularProxyForReal?: string;
        invalidateDelegateDiscovery?: boolean;
    }): void {
        const state = this.vault.unlockedState;
        if (!state) return;
        const genesisHash = state.settings.network.genesisHash;
        void (async () => {
            try {
                if (options?.invalidateDelegateDiscovery) {
                    await this.vault.invalidateDelegateProxyDiscovery(genesisHash);
                }
                if (options?.invalidateRegularProxyForReal) {
                    await this.vault.invalidateRegularProxySyncForReal(
                        genesisHash,
                        options.invalidateRegularProxyForReal,
                    );
                }
                await this.runChainSync();
            } catch (err) {
                debug('[controller]', 'wallet-change chain sync failed', errDetail(err));
            }
        })();
    }

    private async refreshBlockTime(rpcEndpoint: string): Promise<void> {
        const seconds = await resolveBlockTime(rpcEndpoint);
        if (this.vault.unlockedState?.settings.network.rpcEndpoint !== rpcEndpoint) return;
        if (seconds !== this.blockTimeSeconds) {
            this.blockTimeSeconds = seconds;
            void setLocalStorageValue(STORAGE_KEYS.blockTimeSeconds, seconds).catch((err) => {
                debug('[controller]', 'operation failed', errDetail(err));
            });
        }
    }

    /** On-demand sync for specific pure proxy addresses (from popup). */
    async syncPureProxyDelegates(pureAddresses: string[]): Promise<PopupState> {
        this.requireInitialized();
        const state = this.vault.requireUnlockedState();
        const rpcEndpoint = state.settings.network.rpcEndpoint;
        for (const addr of pureAddresses) {
            await this.vault.updatePureProxyCacheForAddress(addr, rpcEndpoint);
            // Best-effort heal of creation metadata corrupted by the pre-PAPI event
            // parser, so details/export screens show real values. Hard failures
            // surface later on the kill path, which requires usable metadata.
            const meta = state.pureProxyMetas.find((m) => m.address === addr);
            if (meta) {
                try {
                    await proxyOps.ensureUsablePureProxyMeta(this, addr, meta, rpcEndpoint);
                } catch (err) {
                    debug('[controller]', 'pure proxy metadata heal failed', errDetail(err));
                }
            }
        }
        return this.getPopupState();
    }

    // --- Wallet lifecycle ---
    async createWallet(payload: CreateWalletPayload): Promise<CreateWalletResult> {
        const result = await walletOps.createWallet(this, payload);
        this.syncDevModeBadge(Boolean(this.vault.unlockedState?.settings.developerMode));
        this.syncVerboseLogging();
        return result;
    }
    async unlock(payload: UnlockPayload): Promise<PopupState> {
        await walletOps.unlock(this, payload);
        await devOps.loadEnabledDevAccounts(this);
        await this.flushDeferredAnnouncements();
        await this.flushDeferredMultisigCallData();
        await this.flushDeferredPureProxies();
        await multisigOps.migrateMultisigCallCacheToVault(this);
        await multisigOps.reconcileCallDataShadow(this);
        this.ensurePendingReconcileAlarm();
        void this.endDevModeOnTime().catch((err) => {
            debug('[controller]', 'end of the developer mode failed', errDetail(err));
        });
        void this.reconcileActivePending();
        void this.runChainSync().catch((err) => {
            debug('[controller]', 'unlock chain sync failed', errDetail(err));
        });
        return this.getPopupState();
    }
    async lock(): Promise<PopupState> {
        this.ensurePendingReconcileAlarm();
        try {
            return await walletOps.lock(this);
        } finally {
            devOps.clearDevAccountRuntime(this);
            this.broadcastState();
        }
    }
    async addImportedAccount(payload: AddAccountImportPayload): Promise<PopupState> {
        const state = await walletOps.addImportedAccount(this, payload);
        this.scheduleChainSyncAfterWalletChange();
        return state;
    }
    async importKeyJson(payload: ImportKeyJsonPayload): Promise<ImportKeyJsonResult> {
        const result = await walletOps.importKeyJson(this, payload);
        this.scheduleChainSyncAfterWalletChange();
        return result;
    }
    async deriveAddress(payload: DeriveAddressPayload): Promise<DeriveAddressResult> {
        return walletOps.deriveAddress(this, payload);
    }
    async exportMnemonic(payload: ExportMnemonicPayload): Promise<ExportMnemonicResult> {
        return walletOps.exportMnemonic(this, payload);
    }
    async exportAccountTransfer(payload: ExportAccountTransferPayload): Promise<ExportAccountTransferResult> {
        return walletOps.exportAccountTransfer(this, payload);
    }
    async exportBackup(payload: ExportBackupPayload): Promise<WalletBackupEnvelope> {
        // Prune stale pending state against the finalized chain before snapshotting, so backups
        // never carry announcements/operations that already completed off-wallet.
        await this.reconcileActivePending();
        return walletOps.exportBackup(this, payload);
    }
    async deleteWallet(payload: DeleteWalletPayload): Promise<PopupState> {
        const state = await walletOps.deleteWallet(this, payload);
        this.syncDevModeBadge(false);
        this.syncVerboseLogging();
        return state;
    }
    async restoreBackup(payload: RestoreBackupPayload): Promise<PopupState> {
        await walletOps.restoreBackup(this, payload);
        await devOps.loadEnabledDevAccounts(this);
        this.syncDevModeBadge(Boolean(this.vault.unlockedState?.settings.developerMode));
        this.syncVerboseLogging();
        // Fold any write-ahead call-data shadow into the restored vault so multisig call data is
        // never lost, then arm the cadence and validate restored pending state against the chain.
        await multisigOps.reconcileCallDataShadow(this);
        this.ensurePendingReconcileAlarm();
        void this.endDevModeOnTime().catch((err) => {
            debug('[controller]', 'end of the developer mode failed', errDetail(err));
        });
        void this.reconcileActivePending();
        return this.getPopupState();
    }
    async changePassword(payload: ChangePasswordPayload): Promise<PopupState> {
        return walletOps.changePassword(this, payload);
    }

    // --- Accounts ---
    async addMultisigAccount(payload: AddMultisigAccountPayload): Promise<PopupState> {
        return accountOps.addMultisigAccount(this, payload);
    }
    async addWatchOnlyAccount(payload: AddWatchOnlyAccountPayload): Promise<PopupState> {
        return accountOps.addWatchOnlyAccount(this, payload);
    }
    deriveMultisigPreview(payload: DeriveMultisigPreviewPayload): DeriveMultisigPreviewResult {
        return accountOps.deriveMultisigPreview(this, payload);
    }
    async previewGenerateAccount(payload?: PreviewGenerateAccountPayload): Promise<PreviewGenerateAccountResult> {
        return accountOps.previewGenerateAccount(this, payload);
    }
    async renameAccount(payload: RenameAccountPayload): Promise<PopupState> {
        return accountOps.renameAccount(this, payload);
    }
    async togglePinAccount(payload: { address?: unknown; pinned?: unknown }): Promise<PopupState> {
        return accountOps.togglePinAccount(this, payload);
    }
    async removeAccount(payload: RemoveAccountPayload): Promise<PopupState> {
        const state = await accountOps.removeAccount(this, payload);
        this.scheduleChainSyncAfterWalletChange();
        return state;
    }

    // --- Dev accounts ---
    async toggleDevAccount(payload: ToggleDevAccountPayload): Promise<PopupState> {
        return devOps.toggleDevAccount(this, payload);
    }

    /**
     * What the dust rule judges by until this chain answers with its own minimum.
     *
     * The chain constant only reaches `minStakeRao` through a completed chain sync, which is far
     * rarer than a service worker restart or a network switch. The last value this very chain
     * gave, or failing that the runtime's own default, keeps the rule working in between; the next
     * sync overwrites either. A value remembered from another chain is never reused, because
     * another runtime may set another minimum.
     */
    private async resolveMinStakeForCurrentNetwork(): Promise<void> {
        const cached = await getLocalStorageValue<CachedMinStake>(STORAGE_KEYS.minStakeRao);
        this.minStakeRao =
            cached && cached.genesisHash === this.lastNetwork.genesisHash ? cached.value : DEFAULT_MIN_STAKE_RAO;
    }

    // --- Settings ---
    async updateNetwork(payload: UpdateNetworkPayload): Promise<PopupState> {
        const gen = ++this.networkSwitchGen;
        await settingsOps.updateNetwork(this, payload);
        await this.approvalStore.update((current) => {
            const next = { ...current };
            for (const request of Object.values(current)) {
                if (request.kind === APPROVAL_KIND.sign_raw && request.status === 'pending')
                    next[request.id] = {
                        ...request,
                        status: 'error',
                        error: 'Network changed. Request a new message approval.',
                        updatedAt: Date.now(),
                        result: undefined,
                    };
            }
            return { next, result: undefined };
        });

        if (this.networkSwitchGen !== gen) {
            return this.getPopupState();
        }

        this.resetVerifiedPendingSnapshot();
        this.chainSync.reset();
        // The previous chain's minimum must not outlive the switch.
        await this.resolveMinStakeForCurrentNetwork();
        this.broadcastState();

        // Fire-and-forget: chain sync + reconcile run in background so the popup gets a
        // fast response (~2s vault persist) instead of blocking on proxy discovery (~5-10s).
        void (async () => {
            try {
                await this.runChainSync();
            } catch (err) {
                debug('[controller]', 'post-network-switch chain sync failed', errDetail(err));
            }
            this.broadcastState();
        })();
        void this.reconcileActivePending();

        return this.getPopupState();
    }
    async updateAutoLock(payload: UpdateAutoLockPayload): Promise<PopupState> {
        return settingsOps.updateAutoLock(this, payload);
    }
    async updateDeveloperMode(payload: UpdateDeveloperModePayload): Promise<PopupState> {
        return settingsOps.updateDeveloperMode(this, payload);
    }
    /** Ends the developer mode past its time, and has the network it chose end after it: their alarms do nothing to a locked wallet. */
    private async endDevModeOnTime(): Promise<void> {
        const settings = this.vault.unlockedState?.settings;
        if (settings?.developerMode) {
            this.syncDevModeBadge(true);
            const autoH = settings.devModeAutoDisableHours ?? DEFAULT_DEV_MODE_AUTO_DISABLE_HOURS;
            if (autoH > 0 && settings.devModeEnabledAt) {
                const elapsed = Date.now() - new Date(settings.devModeEnabledAt).getTime();
                const limitMs = autoH * 60 * 60 * 1000;
                if (elapsed >= limitMs) {
                    await this.handleDevModeAlarm();
                } else {
                    const remainingMinutes = Math.max(1, Math.ceil((limitMs - elapsed) / 60_000));
                    await scheduleAlarm(DEV_MODE_ALARM_NAME, remainingMinutes);
                }
            }
        } else if (settings && endpointRequiresDevMode(settings.network.rpcEndpoint)) {
            // Told before the first wait, for the state that an unlock returns: a restart of the browser forgot it.
            this.devModeExpiredNotice = true;
            void setSessionStorageValue(SESSION_KEYS.devModeExpiredNotice, true).catch((err) => {
                debug('[controller]', 'operation failed', errDetail(err));
            });
            if (!(await isAlarmArmed(DEV_MODE_NETWORK_SWITCH_ALARM_NAME))) {
                await scheduleAlarm(DEV_MODE_NETWORK_SWITCH_ALARM_NAME, DEV_MODE_NETWORK_SWITCH_DELAY_MINUTES);
            }
        }
    }
    async handleDevModeAlarm(): Promise<void> {
        await settingsOps.handleDevModeAlarm(this);
        this.broadcastState();
    }
    async handleDevModeNetworkSwitchAlarm(): Promise<void> {
        await settingsOps.handleDevModeNetworkSwitchAlarm(this);
        this.broadcastState();
    }
    async updateVerboseLogging(payload: UpdateVerboseLoggingPayload): Promise<PopupState> {
        return settingsOps.updateVerboseLogging(this, payload);
    }
    async updateShowTxCountdown(payload: UpdateShowTxCountdownPayload): Promise<PopupState> {
        return settingsOps.updateShowTxCountdown(this, payload);
    }
    async extendDevMode(payload: ExtendDevModePayload): Promise<PopupState> {
        return settingsOps.extendDevMode(this, payload);
    }
    async dismissDevModeNotice(): Promise<PopupState> {
        return settingsOps.dismissDevModeNotice(this);
    }

    // --- Announcements ---
    async refreshAnnouncements(payload: RefreshAnnouncementsPayload): Promise<RefreshAnnouncementsResult> {
        return announcementOps.refreshAnnouncements(this, payload);
    }
    async executeAnnouncement(payload: ExecuteAnnouncementPayload): Promise<StartSendTaoResult> {
        return announcementOps.executeAnnouncement(this, payload);
    }
    async estimateExecuteAnnouncementFee(
        payload: EstimateExecuteAnnouncementFeePayload,
    ): Promise<EstimateExecuteAnnouncementFeeResult> {
        return announcementOps.estimateExecuteAnnouncementFee(this, payload);
    }
    async cancelAnnouncement(payload: CancelAnnouncementPayload): Promise<StartSendTaoResult> {
        return announcementOps.cancelAnnouncement(this, payload);
    }
    async rejectAnnouncement(payload: RejectAnnouncementPayload): Promise<StartSendTaoResult> {
        return announcementOps.rejectAnnouncement(this, payload);
    }
    async cancelAnnouncementMultisig(payload: CancelAnnouncementMultisigPayload): Promise<StartSendTaoResult> {
        return announcementOps.cancelAnnouncementMultisig(this, payload);
    }
    async cacheAnnouncementCallData(payload: CacheAnnouncementCallDataPayload): Promise<void> {
        return announcementOps.cacheAnnouncementCallData(this, payload);
    }

    // --- Permissions ---
    async revokeOrigin(payload: RevokeOriginPayload): Promise<PopupState> {
        return permissionOps.revokeOrigin(this, payload);
    }
    async updateOriginAccounts(payload: UpdateOriginAccountsPayload): Promise<PopupState> {
        return permissionOps.updateOriginAccounts(this, payload);
    }

    // --- Passkey ---
    async enablePasskey(payload: EnablePasskeyPayload): Promise<PopupState> {
        return passkeyOps.enablePasskey(this, payload);
    }
    async disablePasskey(): Promise<PopupState> {
        return passkeyOps.disablePasskey(this);
    }
    async unlockPasskey(payload: UnlockPasskeyPayload): Promise<PopupState> {
        await passkeyOps.unlockPasskey(this, payload);
        await this.permissionCoordinator.healDanglingPermissionIds();
        await devOps.loadEnabledDevAccounts(this);
        await this.flushDeferredAnnouncements();
        await this.flushDeferredMultisigCallData();
        await this.flushDeferredPureProxies();
        await multisigOps.migrateMultisigCallCacheToVault(this);
        await multisigOps.reconcileCallDataShadow(this);
        this.ensurePendingReconcileAlarm();
        void this.endDevModeOnTime().catch((err) => {
            debug('[controller]', 'end of the developer mode failed', errDetail(err));
        });
        void this.reconcileActivePending();
        return this.getPopupState();
    }
    async getPasskeyInfoWithDetails(): Promise<PasskeyInfoResult> {
        return passkeyOps.getPasskeyInfoWithDetails(this);
    }

    // --- Fiat Currency ---
    async updateFiatCurrency(payload: UpdateFiatCurrencyPayload): Promise<PopupState> {
        this.requireInitialized();
        const currency = (payload?.currency ?? DEFAULT_FIAT_CURRENCY).toLowerCase();
        await setSelectedFiatCurrency(currency);
        this.refreshTaoPrice();
        return this.getPopupState();
    }

    async getSupportedCurrencies(): Promise<string[]> {
        this.requireInitialized();
        return fetchSupportedFiatCurrencies();
    }
}
