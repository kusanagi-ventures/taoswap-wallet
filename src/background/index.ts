import type { PrepareRecipientRegistrationPayload, SubmitRecipientRegistrationPayload } from '../shared/messages';
import type { PrepareMessageAuthorityPayload, SubmitMessageAuthorityPayload } from '../shared/messages';
import type { PopupSigningAction } from '../shared/messages';
/**
 * Service worker module: index.
 */
import './polyfills';
import { webext } from '../platform/browser';
import {
    AUTO_LOCK_ALARM_NAME,
    DEV_MODE_ALARM_NAME,
    DEV_MODE_NETWORK_SWITCH_ALARM_NAME,
    PENDING_RECONCILE_ALARM_NAME,
    PERMISSION_RECONCILE_ALARM_NAME,
    LEGACY_ANNOUNCEMENT_CHECK_ALARM_NAME,
    SESSION_KEYS,
    POPUP_UI_PATH,
    SIDEPANEL_UI_PATH,
    STORAGE_KEYS,
} from '../shared/constants';
import { clearAlarm } from '../platform/alarms';
import { removeSessionStorageValue, setSessionStorageValue } from '../platform/storage';

interface ExtensionMessageSender {
    id?: string;
    url?: string;
    origin?: string;
    tab?: { id?: number; url?: string; windowId?: number };
}

import type {
    AddMultisigAccountPayload,
    AddWatchOnlyAccountPayload,
    UpdateOriginAccountsPayload,
    ApproveMultisigOperationPayload,
    CancelMultisigOperationPayload,
    AddLedgerAccountPayload,
    AddAccountImportPayload,
    ImportKeyJsonPayload,
    ApiResponse,
    BackgroundMessage,
    PopupAction,
    CreateWalletLedgerPayload,
    CreateWalletVaultPayload,
    CreateWalletPayload,
    DeriveAddressPayload,
    DeriveMultisigPreviewPayload,
    EstimateMultisigFeePayload,
    EstimateMultisigActionFeePayload,
    EstimateFeePayload,
    ExportBackupPayload,
    ExportMnemonicPayload,
    ExportAccountTransferPayload,
    VerifyAuthPayload,
    GetPortfolioPayload,
    LedgerFetchAccountsPayload,
    GetMultisigPendingOpsPayload,
    GetAllMultisigPendingOpsPayload,
    GetTxOperationStatusPayload,
    SendTaoPayload,
    GetRequestPayload,
    RenameAccountPayload,
    RemoveAccountPayload,
    ReopenRequestPayload,
    ResolveRequestPayload,
    RevokeOriginPayload,
    RestoreBackupPayload,
    PendingReturnRoute,
    ReturnToPopupScreenPayload,
    StartMultisigOperationPayload,
    SetUiModePayload,
    UpdateAutoLockPayload,
    UpdateNetworkPayload,
    UiMode,
    UnlockPayload,
    DeleteWalletPayload,
    ChangePasswordPayload,
    UpdateDeveloperModePayload,
    UpdateVerboseLoggingPayload,
    UpdateShowTxCountdownPayload,
    ExtendDevModePayload,
    EstimateCustomExtrinsicFeePayload,
    SubmitCustomExtrinsicPayload,
    EstimateSignRequestFeePayload,
    AddProxyRelationshipPayload,
    RemoveProxyRelationshipPayload,
    QueryChainProxiesPayload,
    CreateProxyOnChainPayload,
    RevokeProxyOnChainPayload,
    BatchRevokeProxiesPayload,
    EstimateBatchRevokeProxyFeePayload,
    RevokePureProxyTypesPayload,
    AddProxyTypeToPureProxyPayload,
    EstimateProxyFeePayload,
    CreatePureProxyPayload,
    GetDestroyedHoldingsPayload,
    GetOrderValidatorNamePayload,
    GetSweptRestsPayload,
    KillPureProxyPayload,
    TransferPureProxyOwnershipPayload,
    EstimatePureProxyFeePayload,
    ImportPureProxyPayload,
    VerifyPureProxyMetaPayload,
    SyncPureProxyDelegatesPayload,
    VerifyProxyRelationshipsPayload,
    EnablePasskeyPayload,
    UnlockPasskeyPayload,
    CreateMultisigWithPureProxyPayload,
    AddPureProxyToMultisigPayload,
    AttachPureProxyToMultisigPayload,
    EstimatePureProxySetupFeePayload,
    EstimateAttachPureProxyFeePayload,
    VerifyMultisigPureProxyPayload,
    ExportMultisigSetupPayload,
    ImportMultisigSetupPayload,
    GetAccountBalancesPayload,
    GetPortfolioAggregatePayload,
    GetBlockDetailsPayload,
    GetBlockByNumberPayload,
    GetStakePositionsPayload,
    GetPositionLocksPayload,
    GetStakeAvailabilityPayload,
    PreviewGenerateAccountPayload,
    ToggleDevAccountPayload,
    RefreshAnnouncementsPayload,
    ExecuteAnnouncementPayload,
    EstimateExecuteAnnouncementFeePayload,
    CancelAnnouncementPayload,
    RejectAnnouncementPayload,
    CancelAnnouncementMultisigPayload,
    CacheCallDataPayload,
    CacheAnnouncementCallDataPayload,
    UpdateFiatCurrencyPayload,
    AddQrSignerAccountPayload,
    GetQrSigningPayloadPayload,
    RegenerateQrPayloadPayload,
    SubmitQrSignaturePayload,
    RelaySignReadyPayload,
    CancelRelaySigningPayload,
    RetryWrapperSigningPayload,
    RefreshPendingPayload,
    MeasureEndpointLatencyPayload,
} from '../shared/messages';
import { normalizeOrigin } from '../shared/utils';
import { catchDebug, debug, errDetail, isVerbose } from '../shared/logger';
import { getLedgerErrorCode, getLedgerErrorOpId, isLedgerRetryableCode } from '../shared/ledger-errors';
import { NOTHING_SENT } from '../shared/tx-messages';
import { WalletController } from './controller';
import * as discoverOps from './controller/discover';
import { getSubnetDetail } from './subnet-detail';
import { isSubnetPricePeriod } from '../shared/subnet-discover';
import { LatencyAbortError, abortLatencyTest, measureEndpointsLatency } from './latency';

const controller = new WalletController();
controller.startStateBroadcast();
const UI_MODE_STORAGE_KEY = STORAGE_KEYS.uiMode;
let uiModeRestored = false;
/** Runs ui-mode settings writes one at a time, so a reconcile cannot interleave with a switch. */
let uiModeWork: Promise<unknown> = Promise.resolve();

function queueUiModeWork<T>(task: () => Promise<T>): Promise<T> {
    const run = uiModeWork.then(task, task);
    uiModeWork = run.catch(() => undefined);
    return run;
}

function hasSidePanelApi(): boolean {
    return typeof webext.sidePanel !== 'undefined';
}

async function resolveWindowId(sender?: ExtensionMessageSender): Promise<number | undefined> {
    const senderWindowId = (sender?.tab as { windowId?: number } | undefined)?.windowId;
    if (senderWindowId != null) return senderWindowId;
    const activeTabs = await webext.tabs.query({ active: true, lastFocusedWindow: true });
    return (activeTabs[0] as { windowId?: number } | undefined)?.windowId;
}

async function closeSidePanel(sender?: ExtensionMessageSender): Promise<void> {
    if (!hasSidePanelApi()) return;
    const windowId = await resolveWindowId(sender);
    if (windowId == null) return;
    try {
        await webext.sidePanel.close({ windowId });
    } catch (err) {
        debug('[bg]', 'close side panel failed', errDetail(err));
        // no-op: close may be unavailable or fail on some Chromium builds
    }
}

/**
 * Point the toolbar icon at the surface `mode` names. This is the only place that writes those
 * browser settings, so they cannot drift apart from each other or from the stored mode.
 *
 * It configures and never opens: opening the side panel needs a user gesture the background does
 * not have, and it must stay safe to repeat on every service worker wake-up.
 */
async function applyUiMode(mode: UiMode, sender?: ExtensionMessageSender): Promise<void> {
    if (!hasSidePanelApi()) {
        return;
    }

    if (mode === 'sidepanel') {
        await webext.sidePanel.setOptions({ path: SIDEPANEL_UI_PATH, enabled: true });
        await webext.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
        await webext.action.setPopup({ popup: '' });
        return;
    }

    await webext.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
    await webext.action.setPopup({ popup: POPUP_UI_PATH });
    await closeSidePanel(sender);
    // `close` only reaches the one window it was resolved for, while every setting above is global.
    // Disabling the panel is the global half: without it the panel stays openable in popup mode.
    await webext.sidePanel.setOptions({ enabled: false });
}

/** Raises the popup for a side panel handoff. The panel has already closed by the time this runs. */
async function openPopupForHandoff(sender?: ExtensionMessageSender): Promise<void> {
    const windowId = await resolveWindowId(sender);
    if (windowId == null) {
        debug('[bg]', 'view mode handoff could not resolve a window for the popup', sender?.url);
        return;
    }
    try {
        // Chrome refuses a popup on an inactive window, and closing the panel can leave it inactive.
        await webext.windows.update(windowId, { focused: true });
        await webext.action.openPopup({ windowId });
    } catch (err) {
        // The mode is already stored and applied, so the toolbar icon opens the popup either way.
        debug('[bg]', 'open popup for view mode handoff failed', errDetail(err));
    }
}

function getRoutedUiPath(basePath: string, screen: ReturnToPopupScreenPayload['screen']): string {
    return `${basePath}?screen=${encodeURIComponent(screen)}`;
}

async function writePendingReturnRoute(screen: ReturnToPopupScreenPayload['screen'], windowId: number): Promise<void> {
    const route: PendingReturnRoute = {
        screen,
        windowId,
        createdAtMs: Date.now(),
    };
    await setSessionStorageValue(SESSION_KEYS.pendingReturnRoute, route);
}

/**
 * Brings the user back from an auth tab to the screen they left, on whichever surface the wallet is
 * in. Runs as one queued unit: it points the icon at a routed popup path and restores it afterwards,
 * so anything writing those settings in between would send the user to the wrong screen.
 */
function returnToPopupScreen(payload: ReturnToPopupScreenPayload, sender: ExtensionMessageSender): Promise<void> {
    if (payload?.screen !== 'account-ledger' && payload?.screen !== 'account-vault') {
        throw new Error('Unsupported popup return screen.');
    }
    return queueUiModeWork(() => runPopupScreenReturn(payload, sender));
}

async function runPopupScreenReturn(
    payload: ReturnToPopupScreenPayload,
    sender: ExtensionMessageSender,
): Promise<void> {
    const windowId = sender.tab?.windowId ?? (await resolveWindowId(sender));
    if (windowId == null) throw new Error('Could not resolve popup window.');

    const stored = await webext.storage.local.get(UI_MODE_STORAGE_KEY);
    const mode: UiMode = stored[UI_MODE_STORAGE_KEY] === 'sidepanel' ? 'sidepanel' : 'popup';

    if (mode === 'sidepanel') {
        if (!hasSidePanelApi()) throw new Error('Side panel API is unavailable.');
        await applyUiMode('sidepanel', sender);
        if (payload.sidePanelOpened !== true) {
            await writePendingReturnRoute(payload.screen, windowId);
            try {
                await webext.sidePanel.open({ windowId });
            } catch (err) {
                await removeSessionStorageValue(SESSION_KEYS.pendingReturnRoute);
                throw err;
            }
        }
        if (sender.tab?.id != null) {
            try {
                await webext.tabs.remove(sender.tab.id);
            } catch (err) {
                debug('[bg]', 'remove auth tab after opening side panel failed', errDetail(err));
            }
        }
        return;
    }

    try {
        await webext.action.setPopup({ popup: getRoutedUiPath(POPUP_UI_PATH, payload.screen) });
        if (sender.tab?.id != null) {
            try {
                await webext.tabs.remove(sender.tab.id);
            } catch (err) {
                debug('[bg]', 'remove auth tab before opening popup failed', errDetail(err));
            }
        }
        await webext.action.openPopup({ windowId });
    } finally {
        try {
            await webext.action.setPopup({ popup: POPUP_UI_PATH });
        } catch (err) {
            debug('[bg]', 'restore default popup failed', errDetail(err));
        }
    }
}

async function restoreUiMode(): Promise<void> {
    if (!hasSidePanelApi()) return;

    const stored = await webext.storage.local.get(UI_MODE_STORAGE_KEY);
    const value = stored[UI_MODE_STORAGE_KEY];
    const mode: UiMode = value === 'sidepanel' ? 'sidepanel' : 'popup';
    if (value !== 'popup' && value !== 'sidepanel') {
        await webext.storage.local.set({ [UI_MODE_STORAGE_KEY]: mode });
    }
    await applyUiMode(mode);
}

async function ensureUiModeRestored(): Promise<void> {
    if (uiModeRestored) return;
    uiModeRestored = true;
    await queueUiModeWork(restoreUiMode);
}

async function ok<T>(value: T): Promise<ApiResponse<T>> {
    return {
        ok: true,
        data: value,
    };
}

function extractErrorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
        return (error as { message: string }).message;
    }
    return 'Unexpected error.';
}

async function fail<T>(error: unknown): Promise<ApiResponse<T>> {
    const code = getLedgerErrorCode(error);
    const opId = getLedgerErrorOpId(error);
    const lockedUntil =
        error && typeof error === 'object' ? (error as { lockedUntil?: number }).lockedUntil : undefined;
    const i18nKey = error && typeof error === 'object' ? (error as { i18nKey?: string }).i18nKey : undefined;
    return {
        ok: false,
        error: extractErrorMessage(error),
        ...(i18nKey ? { i18nKey } : {}),
        ...(code ? { errorCode: code, retryable: isLedgerRetryableCode(code) } : {}),
        ...(opId ? { ledgerOpId: opId } : {}),
        ...(lockedUntil ? { lockedUntil } : {}),
    };
}

function isMessageShape(message: unknown): message is BackgroundMessage {
    if (!message || typeof message !== 'object') return false;

    const candidate = message as Record<string, unknown>;
    return candidate.channel === 'tao-wallet' && (candidate.scope === 'popup' || candidate.scope === 'content');
}

const PASSIVE_ACTIONS = new Set([
    'get_state',
    'get_portfolio',
    'estimate_fee',
    'estimate_multisig_fee',
    'estimate_multisig_action_fee',
    'estimate_custom_extrinsic_fee',
    'estimate_sign_request_fee',
    'estimate_proxy_fee',
    'estimate_batch_revoke_proxy_fee',
    'estimate_pure_proxy_fee',
    'derive_address',
    'derive_multisig_preview',
    'get_multisig_pending_ops',
    'get_all_multisig_pending_ops',
    'refresh_pending',
    'get_tx_operation_status',
    'prepare_message_authority',
    'prepare_recipient_registration',
    'get_receiving_address',
    'get_available_crypto_profiles',
    'get_request',
    'get_passkey_info',
    'query_chain_proxies',
    'verify_proxy_relationships',
    'verify_pure_proxy_meta',
    'sync_pure_proxy_delegates',
    'verify_multisig_pure_proxy',
    'remove_pure_proxy_record',
    'estimate_pure_proxy_setup_fee',
    'get_account_balances',
    'get_portfolio_aggregate',
    'get_block_details',
    'get_block_by_number',
    'get_stake_positions',
    'get_position_locks',
    'get_stake_availability',
    'estimate_stake_fee',
    'estimate_swap_stake_fee',
    'estimate_transfer_stake_fee',
    'get_proxy_types',
    'get_destroyed_holdings',
    'get_subnet_metadata',
    'get_alpha_prices',
    'simulate_swap',
    'check_subtoken_enabled',
    'get_swept_rests',
    'get_validators_for_subnet',
    'get_validator_names',
    'get_order_validator_name',
    'get_coldkey_names',
    'get_hotkey_owners',
    'save_staking_preferences',
    'estimate_lock_stake_fee',
    'estimate_move_lock_fee',
    'estimate_set_perpetual_lock_fee',
    'get_unlock_rate',
    'get_locks_with_hotkeys',
    'ledger_get_capabilities',
    'ledger_request_device_access',
    'ledger_list_devices',
    'ledger_is_app_open',
    'ledger_fetch_accounts',
    'decode_call_data',
    'get_supported_currencies',
    'get_qr_signing_payload',
    'regenerate_qr_payload',
    'get_subnet_discover',
    'get_discover_remaining_prices',
    'get_subnet_detail',
    'measure_endpoint_latency',
    'abort_latency_test',
]);

type PopupRouteHandler = (p: unknown, s: ExtensionMessageSender) => unknown | Promise<unknown>;

let lastPriceFetchAt = 0;

const POPUP_ROUTES: Partial<Record<PopupAction, PopupRouteHandler>> = {
    get_state: async () => {
        if (Date.now() - lastPriceFetchAt > 50_000) {
            lastPriceFetchAt = Date.now();
            controller.refreshTaoPrice();
        }
        // Never awaited: the state is all local, and Settings must open when the node does not answer.
        controller.ensureProxyFilterData().catch((err) => {
            debug('[bg]', 'warm-up proxy filter failed', errDetail(err));
        });
        return controller.getPopupState();
    },
    get_portfolio: (p) => controller.getPortfolio(p as GetPortfolioPayload),
    create_wallet: (p) => controller.createWallet(p as CreateWalletPayload),
    lock: () => controller.lock(),
    add_account_import: (p) => controller.addImportedAccount(p as AddAccountImportPayload),
    import_key_json: (p) => controller.importKeyJson(p as ImportKeyJsonPayload),
    preview_generate_account: (p) => controller.previewGenerateAccount(p as PreviewGenerateAccountPayload | undefined),
    derive_address: (p) => controller.deriveAddress(p as DeriveAddressPayload),
    rename_account: (p) => controller.renameAccount(p as RenameAccountPayload),
    remove_account: (p) => controller.removeAccount(p as RemoveAccountPayload),
    export_mnemonic: (p) => controller.exportMnemonic(p as ExportMnemonicPayload),
    verify_auth: (p) => controller.verifyAuth(p as VerifyAuthPayload),
    export_backup: (p) => controller.exportBackup(p as ExportBackupPayload),
    export_account_transfer: (p) => controller.exportAccountTransfer(p as ExportAccountTransferPayload),
    delete_wallet: (p) => controller.deleteWallet((p ?? {}) as DeleteWalletPayload),
    restore_backup: (p) => controller.restoreBackup(p as RestoreBackupPayload),
    estimate_fee: (p) => controller.estimateFee(p as EstimateFeePayload),
    start_send_tao: (p) => controller.startSendTao(p as SendTaoPayload),
    get_tx_operation_status: (p) => controller.getTxOperationStatus(p as GetTxOperationStatusPayload),
    update_network: (p) => controller.updateNetwork(p as UpdateNetworkPayload),
    update_auto_lock: (p) => controller.updateAutoLock(p as UpdateAutoLockPayload),
    change_password: (p) => controller.changePassword(p as ChangePasswordPayload),
    enable_passkey: (p) => controller.enablePasskey(p as EnablePasskeyPayload),
    disable_passkey: () => controller.disablePasskey(),
    unlock_passkey: (p) => controller.unlockPasskey(p as UnlockPasskeyPayload),
    get_passkey_info: () => controller.getPasskeyInfoWithDetails(),
    ledger_get_capabilities: () => controller.getLedgerCapabilities(),
    ledger_request_device_access: (p) =>
        controller.requestLedgerDeviceAccess(p as { transport?: 'hid' | 'webusb'; selected?: boolean } | undefined),
    ledger_list_devices: () => controller.listLedgerDevices(),
    ledger_is_app_open: () => controller.ledgerIsAppOpen(),
    ledger_fetch_accounts: (p) => controller.ledgerFetchAccounts(p as LedgerFetchAccountsPayload),
    add_account_ledger: (p) => controller.addLedgerAccount(p as AddLedgerAccountPayload),
    create_wallet_ledger: (p) => controller.createWalletWithLedgerAccount(p as CreateWalletLedgerPayload),
    add_multisig_account: (p) => controller.addMultisigAccount(p as AddMultisigAccountPayload),
    add_watch_only_account: (p) => controller.addWatchOnlyAccount(p as AddWatchOnlyAccountPayload),
    toggle_pin_account: (p) => controller.togglePinAccount(p as { address: string; pinned: boolean }),
    derive_multisig_preview: (p) => controller.deriveMultisigPreview(p as DeriveMultisigPreviewPayload),
    get_multisig_pending_ops: (p) => controller.getMultisigPendingOps(p as GetMultisigPendingOpsPayload),
    get_all_multisig_pending_ops: (p) => controller.getAllMultisigPendingOps(p as GetAllMultisigPendingOpsPayload),
    start_multisig_operation: (p) => controller.startMultisigOperation(p as StartMultisigOperationPayload),
    approve_multisig_operation: (p) => controller.approveMultisigOperation(p as ApproveMultisigOperationPayload),
    cancel_multisig_operation: (p) => controller.cancelMultisigOperation(p as CancelMultisigOperationPayload),
    estimate_multisig_fee: (p) => controller.estimateMultisigFee(p as EstimateMultisigFeePayload),
    estimate_multisig_action_fee: (p) => controller.estimateMultisigActionFee(p as EstimateMultisigActionFeePayload),
    get_account_balances: (p) => controller.getAccountBalances(p as GetAccountBalancesPayload),
    get_portfolio_aggregate: (p) => controller.getPortfolioAggregate(p as GetPortfolioAggregatePayload),
    get_block_details: (p) => controller.getBlockDetails(p as GetBlockDetailsPayload),
    get_block_by_number: (p) => controller.getBlockByNumber(p as GetBlockByNumberPayload),
    get_stake_positions: (p) => controller.getStakePositions(p as GetStakePositionsPayload),
    get_position_locks: (p) => controller.getPositionLocks(p as GetPositionLocksPayload),
    get_stake_availability: (p) => controller.getStakeAvailability(p as GetStakeAvailabilityPayload),
    start_lock_stake: (p) => controller.startLockStake(p as any),
    start_move_lock: (p) => controller.startMoveLock(p as any),
    start_set_perpetual_lock: (p) => controller.startSetPerpetualLock(p as any),
    estimate_lock_stake_fee: (p) => controller.estimateLockStakeFee(p as any),
    estimate_move_lock_fee: (p) => controller.estimateMoveLockFee(p as any),
    estimate_set_perpetual_lock_fee: (p) => controller.estimateSetPerpetualLockFee(p as any),
    get_unlock_rate: () => controller.getUnlockRate(),
    get_locks_with_hotkeys: (p) => controller.getLocksWithHotkeys(p as any),
    get_staking_execution_model: (p) => controller.getStakingExecutionModel(p as any),
    estimate_stake_fee: (p) => controller.estimateStakeFee(p as any),
    start_stake: (p) => controller.startStake(p as any),
    start_unstake: (p) => controller.startUnstake(p as any),
    estimate_swap_stake_fee: (p) => controller.estimateSwapStakeFee(p as any),
    start_swap_stake: (p) => controller.startSwapStake(p as any),
    estimate_transfer_stake_fee: (p) => controller.estimateTransferStakeFee(p as any),
    start_transfer_stake: (p) => controller.startTransferStake(p as any),
    get_proxy_types: () => controller.getProxyTypes(),
    get_subnet_metadata: () => controller.getSubnetMetadata(),
    get_alpha_prices: () => controller.getAlphaPrices(),
    simulate_swap: (p) => controller.simulateSwap(p as any),
    check_subtoken_enabled: (p) => controller.checkSubtokenEnabled(p as any),
    get_swept_rests: (p) => controller.getSweptRests(p as GetSweptRestsPayload),
    get_validators_for_subnet: (p) => controller.getValidatorsForSubnet(p as any),
    get_validator_names: (p) => controller.getValidatorNames(p as any),
    get_order_validator_name: (p) => controller.getOrderValidatorName(p as GetOrderValidatorNamePayload),
    get_coldkey_names: (p) => controller.getColdkeyNames(p as any),
    get_hotkey_owners: (p) => controller.getHotkeyOwners(p as any),
    save_staking_preferences: (p) => controller.saveStakingPreferences(p as any),
    relay_sign_ready: (p) => {
        controller.resolveRelaySigningGate((p as RelaySignReadyPayload).operationId);
        return null;
    },
    cancel_relay_signing: (p) => {
        controller.cancelRelaySigningGate((p as CancelRelaySigningPayload).operationId);
        return null;
    },
    retry_wrapper_signing: (p) => controller.retryWrapperSigning((p as RetryWrapperSigningPayload).operationId),
    toggle_dev_account: (p) => controller.toggleDevAccount(p as ToggleDevAccountPayload),
    revoke_origin: (p) => controller.revokeOrigin(p as RevokeOriginPayload),
    update_origin_accounts: (p) => controller.updateOriginAccounts(p as UpdateOriginAccountsPayload),
    get_request: (p) => controller.getRequest(p as GetRequestPayload),
    reopen_request: (p) => controller.reopenRequest(p as ReopenRequestPayload),
    approve_request: (p) => controller.approveRequest(p as ResolveRequestPayload),
    reject_request: (p) => controller.rejectRequest(p as ResolveRequestPayload),
    update_developer_mode: (p) => controller.updateDeveloperMode(p as UpdateDeveloperModePayload),
    update_verbose_logging: (p) => controller.updateVerboseLogging(p as UpdateVerboseLoggingPayload),
    update_show_tx_countdown: (p) => controller.updateShowTxCountdown(p as UpdateShowTxCountdownPayload),
    extend_dev_mode: (p) => controller.extendDevMode(p as ExtendDevModePayload),
    dismiss_dev_mode_notice: () => controller.dismissDevModeNotice(),
    prepare_recipient_registration: (p) =>
        controller.prepareRecipientRegistration(p as PrepareRecipientRegistrationPayload),
    submit_recipient_registration: (p) =>
        controller.submitRecipientRegistration(p as SubmitRecipientRegistrationPayload),
    prepare_message_authority: (p) => controller.prepareMessageAuthority(p as PrepareMessageAuthorityPayload),
    get_receiving_address: (p) => controller.getReceivingAddress(p as { address: string }),
    get_available_crypto_profiles: () => controller.getAvailableCryptoProfiles(),
    submit_message_authority: (p) => controller.submitMessageAuthority(p as SubmitMessageAuthorityPayload),
    estimate_custom_extrinsic_fee: (p) => controller.estimateCustomExtrinsicFee(p as EstimateCustomExtrinsicFeePayload),
    submit_custom_extrinsic: (p) => controller.submitCustomExtrinsic(p as SubmitCustomExtrinsicPayload),
    estimate_sign_request_fee: (p) => controller.estimateSignRequestFee(p as EstimateSignRequestFeePayload),
    add_proxy_relationship: (p) => controller.addProxyRelationship(p as AddProxyRelationshipPayload),
    remove_proxy_relationship: (p) => controller.removeProxyRelationship(p as RemoveProxyRelationshipPayload),
    query_chain_proxies: (p) => controller.queryChainProxiesForImport(p as QueryChainProxiesPayload),
    verify_proxy_relationships: (p) => controller.verifyProxyRelationships(p as VerifyProxyRelationshipsPayload),
    create_proxy_onchain: (p) => controller.createProxyOnChain(p as CreateProxyOnChainPayload),
    revoke_proxy_onchain: (p) => controller.revokeProxyOnChain(p as RevokeProxyOnChainPayload),
    batch_revoke_proxies_onchain: (p) => controller.batchRevokeProxiesOnChain(p as BatchRevokeProxiesPayload),
    estimate_batch_revoke_proxy_fee: (p) =>
        controller.estimateBatchRevokeProxyFee(p as EstimateBatchRevokeProxyFeePayload),
    revoke_pure_proxy_types_onchain: (p) => controller.revokePureProxyTypesOnChain(p as RevokePureProxyTypesPayload),
    add_proxy_type_to_pure_proxy: (p) => controller.addProxyTypeToPureProxy(p as AddProxyTypeToPureProxyPayload),
    estimate_proxy_fee: (p) => controller.estimateProxyFee(p as EstimateProxyFeePayload),
    create_pure_proxy_onchain: (p) => controller.createPureProxyOnChain(p as CreatePureProxyPayload),
    kill_pure_proxy_onchain: (p) => controller.killPureProxyOnChain(p as KillPureProxyPayload),
    get_destroyed_holdings: (p) => controller.getDestroyedHoldings(p as GetDestroyedHoldingsPayload),
    transfer_pure_proxy_ownership: (p) => controller.transferPureProxyOwnership(p as TransferPureProxyOwnershipPayload),
    estimate_pure_proxy_fee: (p) => controller.estimatePureProxyFee(p as EstimatePureProxyFeePayload),
    import_pure_proxy: (p) => controller.importPureProxy(p as ImportPureProxyPayload),
    verify_pure_proxy_meta: (p) => controller.verifyPureProxyMeta(p as VerifyPureProxyMetaPayload),
    sync_pure_proxy_delegates: (p) =>
        controller.syncPureProxyDelegates((p as SyncPureProxyDelegatesPayload).pureAddresses),
    create_multisig_with_pure_proxy: (p) =>
        controller.createMultisigWithPureProxy(p as CreateMultisigWithPureProxyPayload),
    add_pure_proxy_to_multisig: (p) => controller.addPureProxyToExistingMultisig(p as AddPureProxyToMultisigPayload),
    attach_pure_proxy_to_multisig: (p) => controller.attachPureProxyToMultisig(p as AttachPureProxyToMultisigPayload),
    estimate_attach_pure_proxy_fee: (p) =>
        controller.estimateAttachPureProxyFee(p as EstimateAttachPureProxyFeePayload),
    estimate_pure_proxy_setup_fee: (p) => controller.estimatePureProxySetupFee(p as EstimatePureProxySetupFeePayload),
    verify_multisig_pure_proxy: (p) => controller.verifyMultisigPureProxy(p as VerifyMultisigPureProxyPayload),
    async remove_pure_proxy_record(p) {
        await controller.removePureProxyRecord(p as VerifyMultisigPureProxyPayload);
        return controller.getPopupState();
    },
    export_multisig_setup: (p) => controller.exportMultisigSetup(p as ExportMultisigSetupPayload),
    import_multisig_setup: (p) => controller.importMultisigSetup(p as ImportMultisigSetupPayload),
    touch_activity: () => null,
    refresh_announcements: (p) => controller.refreshAnnouncements(p as RefreshAnnouncementsPayload),
    refresh_pending: async (p) => {
        const payload = p as RefreshPendingPayload | undefined;
        if (payload?.multisigAddress) {
            // Scoped: a multisig screen only needs its own ops — a full all-accounts
            // reconcile here raced the unlock-time pass and congested the shared WS.
            await controller.reconcileMultisigPending(payload.multisigAddress);
        } else {
            await controller.reconcileActivePending('passive');
        }
        return controller.getPopupState();
    },
    execute_announcement: (p) => controller.executeAnnouncement(p as ExecuteAnnouncementPayload),
    estimate_execute_announcement_fee: (p) =>
        controller.estimateExecuteAnnouncementFee(p as EstimateExecuteAnnouncementFeePayload),
    cancel_announcement: (p) => controller.cancelAnnouncement(p as CancelAnnouncementPayload),
    reject_announcement: (p) => controller.rejectAnnouncement(p as RejectAnnouncementPayload),
    cancel_announcement_multisig: (p) => controller.cancelAnnouncementMultisig(p as CancelAnnouncementMultisigPayload),
    decode_call_data: (p) => controller.decodeCallData((p as { hex: string }).hex),
    cache_call_data: (p) => controller.cacheCallData(p as CacheCallDataPayload),
    cache_announcement_call_data: async (p) => {
        await controller.cacheAnnouncementCallData(p as CacheAnnouncementCallDataPayload);
        return null;
    },
    update_fiat_currency: (p) => controller.updateFiatCurrency(p as UpdateFiatCurrencyPayload),
    get_supported_currencies: () => controller.getSupportedCurrencies(),
    add_qr_signer_account: (p) => controller.addQrSignerAccount(p as AddQrSignerAccountPayload),
    create_wallet_vault: (p) => controller.createWalletWithQrSignerAccount(p as CreateWalletVaultPayload),
    get_qr_signing_payload: (p) => controller.getQrSigningPayload(p as GetQrSigningPayloadPayload),
    regenerate_qr_payload: (p) => controller.regenerateQrPayload(p as RegenerateQrPayloadPayload),
    submit_qr_signature: (p) => controller.submitQrSignature(p as SubmitQrSignaturePayload),
    generate_vault_metadata: () => controller.generateVaultMetadata(),
    get_subnet_discover: (p) => {
        const payload = p as { priorityPeriod?: string } | undefined;
        const priorityPeriods = isSubnetPricePeriod(payload?.priorityPeriod) ? [payload.priorityPeriod] : undefined;
        return discoverOps.getSubnetDiscover(controller, priorityPeriods);
    },
    get_discover_remaining_prices: () => discoverOps.getDiscoverRemainingPrices(controller),
    get_subnet_detail: (p) => {
        controller.requireInitialized();
        const state = controller.vault.requireUnlockedState();
        const { netuid, priceTao, selectedChangePeriod, selectedChangePct, emissionPct } = p as {
            netuid: number;
            priceTao: number | null;
            selectedChangePeriod?: unknown;
            selectedChangePct: number | null;
            emissionPct?: number | null;
        };
        const { rpcEndpoint, genesisHash } = state.settings.network;
        if (!isSubnetPricePeriod(selectedChangePeriod)) throw new Error('Invalid subnet detail change period.');
        return getSubnetDetail(
            netuid,
            rpcEndpoint,
            genesisHash,
            priceTao ?? null,
            selectedChangePeriod,
            selectedChangePct ?? null,
            emissionPct ?? null,
        );
    },
    async set_ui_mode(p, sender) {
        const payload = p as SetUiModePayload;
        if (payload?.mode !== 'popup' && payload?.mode !== 'sidepanel') throw new Error('Unsupported UI mode.');
        // Mark it now, or a message arriving mid-switch restores the mode being replaced.
        uiModeRestored = true;
        // Store first: the stored mode is the truth a later reconcile applies.
        await queueUiModeWork(async () => {
            await webext.storage.local.set({ [UI_MODE_STORAGE_KEY]: payload.mode });
            await applyUiMode(payload.mode, sender);
            // Only once the panel is gone: closing it shifts window focus, which shuts a popup.
            if (payload.handoffToPopup === true) await openPopupForHandoff(sender);
        });
        return { mode: payload.mode };
    },
    return_to_popup_screen: (p, sender) => returnToPopupScreen(p as ReturnToPopupScreenPayload, sender),
    measure_endpoint_latency: async (p) => {
        const { endpoints } = p as MeasureEndpointLatencyPayload;
        try {
            const results = await measureEndpointsLatency(endpoints);
            return { results };
        } catch (err) {
            if (err instanceof LatencyAbortError) {
                return { results: {} };
            }
            throw err;
        }
    },
    abort_latency_test: () => {
        abortLatencyTest();
    },
};

/** Every action that signs for the chain: one reviewed on another network than the wallet's is refused. */
const SIGNS_ON_SHOWN_NETWORK: Record<PopupSigningAction, true> = {
    submit_recipient_registration: true,
    submit_message_authority: true,
    start_send_tao: true,
    start_multisig_operation: true,
    approve_multisig_operation: true,
    cancel_multisig_operation: true,
    submit_custom_extrinsic: true,
    create_proxy_onchain: true,
    revoke_proxy_onchain: true,
    batch_revoke_proxies_onchain: true,
    revoke_pure_proxy_types_onchain: true,
    add_proxy_type_to_pure_proxy: true,
    create_pure_proxy_onchain: true,
    kill_pure_proxy_onchain: true,
    transfer_pure_proxy_ownership: true,
    create_multisig_with_pure_proxy: true,
    add_pure_proxy_to_multisig: true,
    attach_pure_proxy_to_multisig: true,
    execute_announcement: true,
    cancel_announcement: true,
    reject_announcement: true,
    cancel_announcement_multisig: true,
    start_stake: true,
    start_unstake: true,
    start_swap_stake: true,
    start_transfer_stake: true,
    start_lock_stake: true,
    start_move_lock: true,
    start_set_perpetual_lock: true,
};

async function handlePopupMessage(
    message: Extract<BackgroundMessage, { scope: 'popup' }>,
    sender: ExtensionMessageSender,
): Promise<ApiResponse<unknown>> {
    if (message.action === 'unlock') {
        try {
            return ok(await controller.unlock(message.payload as UnlockPayload));
        } catch (err) {
            debug('[bg]', 'unlock failed', errDetail(err));
            const lockedUntil = (err as { lockedUntil?: number }).lockedUntil;
            return {
                ok: false,
                error: err instanceof Error ? err.message : 'Unlock failed.',
                ...(lockedUntil ? { lockedUntil } : {}),
            };
        }
    }

    const handler = POPUP_ROUTES[message.action];
    if (!handler) return fail(`Unsupported popup action: ${(message as { action: string }).action}`);
    if (!(message.action in SIGNS_ON_SHOWN_NETWORK)) return ok(await handler(message.payload, sender));
    try {
        controller.assertShownNetwork(message.genesisHash);
        return ok(await handler(message.payload, sender));
    } catch (error) {
        // An order that does not start has sent nothing.
        const { i18nKey, message: text } = error as { i18nKey?: string; message?: string };
        const nothingSent = NOTHING_SENT.get(i18nKey ?? text);
        if (!nothingSent) throw error;
        return fail(nothingSent);
    }
}

async function handleContentMessage(
    message: Extract<BackgroundMessage, { scope: 'content' }>,
): Promise<ApiResponse<unknown>> {
    if (message.action !== 'page_rpc') {
        return withContentVerbose(await fail(`Unsupported content action: ${(message as { action: string }).action}`));
    }

    const result = await controller.pageRpc(message.payload);
    return withContentVerbose(await ok({ result }));
}

function withContentVerbose<T>(response: ApiResponse<T>): ApiResponse<T> {
    return { ...response, verboseLogging: isVerbose() };
}

function isTrustedExtensionSender(sender: ExtensionMessageSender): boolean {
    return sender.id === webext.runtime.id;
}

function getExtensionRootUrl(): string {
    return webext.runtime.getURL('/');
}

function isPopupSender(sender: ExtensionMessageSender): boolean {
    if (!isTrustedExtensionSender(sender)) return false;
    if (!sender.url) return false;
    return sender.url.startsWith(getExtensionRootUrl());
}

function validateContentMessageSender(
    message: Extract<BackgroundMessage, { scope: 'content' }>,
    sender: ExtensionMessageSender,
): string | null {
    if (!isTrustedExtensionSender(sender)) {
        return 'Untrusted sender.';
    }

    const senderUrl = sender.url ?? sender.tab?.url ?? sender.origin ?? '';
    if (!senderUrl) {
        return 'Missing sender URL.';
    }

    const senderOrigin = normalizeOrigin(senderUrl);
    const claimedOrigin = normalizeOrigin(String(message.payload.origin || ''));

    if (!claimedOrigin) {
        return 'Missing origin.';
    }

    if (senderOrigin !== claimedOrigin) {
        return `Origin mismatch: sender=${senderOrigin} payload=${claimedOrigin}`;
    }

    return null;
}

webext.runtime.onInstalled.addListener(() => {
    void (async () => {
        await controller.init();
        await clearAlarm(LEGACY_ANNOUNCEMENT_CHECK_ALARM_NAME);
        await queueUiModeWork(restoreUiMode);
    })();
});

webext.runtime.onStartup.addListener(() => {
    void (async () => {
        await controller.init();
        await clearAlarm(LEGACY_ANNOUNCEMENT_CHECK_ALARM_NAME);
        await queueUiModeWork(restoreUiMode);
    })();
});

webext.alarms.onAlarm.addListener((alarm: { name: string }) => {
    if (alarm.name === AUTO_LOCK_ALARM_NAME) {
        void controller.handleAutoLockAlarm();
    }
    if (alarm.name === DEV_MODE_ALARM_NAME || alarm.name === DEV_MODE_NETWORK_SWITCH_ALARM_NAME) {
        void (async () => {
            try {
                // A worker that the alarm wakes has not read the open wallet yet.
                await controller.init();
                if (alarm.name === DEV_MODE_ALARM_NAME) await controller.handleDevModeAlarm();
                else await controller.handleDevModeNetworkSwitchAlarm();
            } catch (error) {
                debug('[bg]', 'developer mode alarm failed', errDetail(error));
            }
        })();
    }
    if (alarm.name === PENDING_RECONCILE_ALARM_NAME) {
        void controller.handlePendingReconcileAlarm();
    }
    if (alarm.name === PERMISSION_RECONCILE_ALARM_NAME) {
        void (async () => {
            try {
                await controller.init();
                await controller.handlePermissionReconcileAlarm();
            } catch (error) {
                debug('[bg]', 'permission reconciliation alarm failed', errDetail(error));
            }
        })();
    }
});

webext.windows.onRemoved.addListener((windowId: number) => {
    void (async () => {
        try {
            await controller.init();
            await controller.handleApprovalWindowClosed(windowId);
        } catch (err) {
            debug('[bg]', 'approval window close failed', errDetail(err));
            // no-op: window close should never crash the service worker
        }
    })();
});

webext.runtime.onMessage.addListener(
    (message: unknown, sender: ExtensionMessageSender, sendResponse: (response: unknown) => void) => {
        if (
            message &&
            typeof message === 'object' &&
            (message as Record<string, unknown>).type === 'ledger_device_authorized' &&
            isTrustedExtensionSender(sender)
        ) {
            const transport = (message as Record<string, unknown>).transport as string | undefined;
            void (async () => {
                try {
                    await controller.init();
                    await controller.requestLedgerDeviceAccess({
                        transport: transport === 'hid' ? 'hid' : 'webusb',
                        selected: true,
                    });
                    sendResponse({ ok: true });
                } catch (error) {
                    debug('[bg]', 'ledger authorization message failed', errDetail(error));
                    sendResponse(await fail(error));
                }
            })();
            return true;
        }

        if (
            message &&
            typeof message === 'object' &&
            (message as Record<string, unknown>).type === 'webauthn_result' &&
            isTrustedExtensionSender(sender)
        ) {
            const msg = message as Record<string, unknown>;
            void (async () => {
                try {
                    await controller.init();
                    if (msg.ok && msg.op === 'get' && typeof msg.prfOutput === 'string') {
                        try {
                            await controller.unlockPasskey({ prfOutput: msg.prfOutput as string });
                        } catch (err) {
                            debug('[bg]', 'passkey session data outdated', errDetail(err));
                        }
                        if (sender.tab?.id) {
                            webext.tabs.remove(sender.tab.id).catch(catchDebug('[bg]', 'remove webauthn tab failed'));
                        }
                    }
                    sendResponse({ ok: true });
                } catch (error) {
                    debug('[bg]', 'webauthn result message initialization failed', errDetail(error));
                    sendResponse(await fail(error));
                }
            })();
            return true;
        }

        if (!isMessageShape(message)) {
            sendResponse({ ok: false, error: 'Invalid message.' } as ApiResponse<unknown>);
            return;
        }

        void (async () => {
            try {
                await controller.init();
                // Reconciling re-applies the *stored* mode. Running it in front of a message that
                // is itself moving the mode would re-apply the old one over the new surface, which
                // is how a switch back to the popup lost the popup path mid-click.
                const messageMovesUiMode =
                    message.action === 'set_ui_mode' || message.action === 'return_to_popup_screen';
                if (!(message.scope === 'popup' && messageMovesUiMode)) {
                    await ensureUiModeRestored();
                }

                if (message.scope === 'popup') {
                    if (!isPopupSender(sender)) {
                        sendResponse(await fail('Popup message rejected: untrusted sender.'));
                        return;
                    }
                    const result = await handlePopupMessage(message, sender);
                    if (result.ok && !PASSIVE_ACTIONS.has(message.action)) {
                        await controller.vault.touchActivityAfterCommit();
                    }
                    sendResponse(result);
                    return;
                }

                const senderError = validateContentMessageSender(message, sender);
                if (senderError) {
                    sendResponse(withContentVerbose(await fail(`Content message rejected: ${senderError}`)));
                    return;
                }
                sendResponse(await handleContentMessage(message));
            } catch (error) {
                debug('[bg]', 'message handler failed', errDetail(error));
                const response = await fail(error);
                sendResponse(message.scope === 'content' ? withContentVerbose(response) : response);
            }
        })();
        return true;
    },
);
