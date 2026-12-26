import type { CryptoProfile, Recovery } from '../domain/subtensor-crypto/types';
import type { AuthenticatorType } from './constants';
import type {
    AccountType,
    ApprovalRequestRecord,
    MultisigOperationType,
    LedgerAccountCandidate,
    LedgerCapabilities,
    LedgerConnectedDevice,
    LockInfo,
    SubnetStakeAvailability,
    PendingAnnouncement,
    PendingMultisigOp,
    PureProxyHoldings,
    PureProxyMeta,
    SubnetMeta,
    WalletNotifyTxSubmittedParams,
    PageRpcEnvelope,
    PageRpcResult,
    PopupState,
    PortfolioAggregate,
    StakingPreferences,
    PortfolioSummary,
    StakePositionsResult,
    SweptRest,
    TxOperationStatus,
    WalletBackupEnvelope,
    AccountTransferEnvelope,
} from './types';
import { KIND } from './types';
import type { SubnetChangeMap, SubnetPricePeriod } from './subnet-discover';
import type { LedgerErrorCode } from './ledger-errors';
import type { StakingExecutionModel, StakingExecutionModelInput } from '../domain/staking-proxy-routes';

/**
 * Typed messages between popup/content and background: actions, payloads, and API results.
 */

/** Standard envelope for background responses (data or error + optional Ledger metadata). */
export interface ApiResponse<T> {
    ok: boolean;
    data?: T;
    error?: string;
    /** i18n key for UI translation of the error message. Background sends English `error` + this key. */
    i18nKey?: string;
    /** Current background-controlled verbosity, included only for content-script responses. */
    verboseLogging?: boolean;
    errorCode?: LedgerErrorCode;
    ledgerOpId?: string;
    retryable?: boolean;
}

/** Every `action` string the popup may send to the background. */
export type PopupAction =
    | 'prepare_recipient_registration'
    | 'submit_recipient_registration'
    | 'prepare_message_authority'
    | 'get_receiving_address'
    | 'get_available_crypto_profiles'
    | 'submit_message_authority'
    | 'get_state'
    | 'get_portfolio'
    | 'create_wallet'
    | 'unlock'
    | 'lock'
    | 'add_account_import'
    | 'import_key_json'
    | 'preview_generate_account'
    | 'derive_address'
    | 'rename_account'
    | 'remove_account'
    | 'update_network'
    | 'update_auto_lock'
    | 'set_ui_mode'
    | 'return_to_popup_screen'
    | 'revoke_origin'
    | 'get_request'
    | 'reopen_request'
    | 'approve_request'
    | 'reject_request'
    | 'export_mnemonic'
    | 'verify_auth'
    | 'estimate_fee'
    | 'start_send_tao'
    | 'get_tx_operation_status'
    | 'change_password'
    | 'export_backup'
    | 'export_account_transfer'
    | 'delete_wallet'
    | 'restore_backup'
    | 'ledger_get_capabilities'
    | 'ledger_request_device_access'
    | 'ledger_list_devices'
    | 'ledger_is_app_open'
    | 'ledger_fetch_accounts'
    | 'add_account_ledger'
    | 'create_wallet_ledger'
    | 'create_wallet_vault'
    | 'add_multisig_account'
    | 'derive_multisig_preview'
    | 'get_multisig_pending_ops'
    | 'get_all_multisig_pending_ops'
    | 'start_multisig_operation'
    | 'approve_multisig_operation'
    | 'cancel_multisig_operation'
    | 'estimate_multisig_fee'
    | 'estimate_multisig_action_fee'
    | 'add_watch_only_account'
    | 'toggle_pin_account'
    | 'update_origin_accounts'
    | 'update_developer_mode'
    | 'extend_dev_mode'
    | 'dismiss_dev_mode_notice'
    | 'estimate_custom_extrinsic_fee'
    | 'submit_custom_extrinsic'
    | 'estimate_sign_request_fee'
    | 'add_proxy_relationship'
    | 'remove_proxy_relationship'
    | 'query_chain_proxies'
    | 'verify_proxy_relationships'
    | 'create_proxy_onchain'
    | 'revoke_proxy_onchain'
    | 'batch_revoke_proxies_onchain'
    | 'estimate_batch_revoke_proxy_fee'
    | 'revoke_pure_proxy_types_onchain'
    | 'add_proxy_type_to_pure_proxy'
    | 'estimate_proxy_fee'
    | 'create_pure_proxy_onchain'
    | 'kill_pure_proxy_onchain'
    | 'get_destroyed_holdings'
    | 'get_swept_rests'
    | 'estimate_pure_proxy_fee'
    | 'import_pure_proxy'
    | 'verify_pure_proxy_meta'
    | 'sync_pure_proxy_delegates'
    | 'estimate_execute_announcement_fee'
    | 'transfer_pure_proxy_ownership'
    | 'update_verbose_logging'
    | 'update_show_tx_countdown'
    | 'enable_passkey'
    | 'disable_passkey'
    | 'unlock_passkey'
    | 'get_passkey_info'
    | 'create_multisig_with_pure_proxy'
    | 'add_pure_proxy_to_multisig'
    | 'attach_pure_proxy_to_multisig'
    | 'estimate_attach_pure_proxy_fee'
    | 'estimate_pure_proxy_setup_fee'
    | 'verify_multisig_pure_proxy'
    | 'remove_pure_proxy_record'
    | 'export_multisig_setup'
    | 'import_multisig_setup'
    | 'get_account_balances'
    | 'get_portfolio_aggregate'
    | 'get_block_details'
    | 'get_block_by_number'
    | 'get_stake_positions'
    | 'toggle_dev_account'
    | 'touch_activity'
    | 'refresh_announcements'
    | 'refresh_pending'
    | 'execute_announcement'
    | 'cancel_announcement'
    | 'reject_announcement'
    | 'cancel_announcement_multisig'
    | 'decode_call_data'
    | 'cache_call_data'
    | 'cache_announcement_call_data'
    | 'update_fiat_currency'
    | 'get_supported_currencies'
    | 'add_qr_signer_account'
    | 'get_qr_signing_payload'
    | 'regenerate_qr_payload'
    | 'submit_qr_signature'
    | 'generate_vault_metadata'
    | 'estimate_stake_fee'
    | 'get_staking_execution_model'
    | 'start_stake'
    | 'start_unstake'
    | 'estimate_swap_stake_fee'
    | 'start_swap_stake'
    | 'estimate_transfer_stake_fee'
    | 'start_transfer_stake'
    | 'get_subnet_metadata'
    | 'get_alpha_prices'
    | 'simulate_swap'
    | 'check_subtoken_enabled'
    | 'get_validators_for_subnet'
    | 'get_validator_names'
    | 'get_order_validator_name'
    | 'get_coldkey_names'
    | 'get_hotkey_owners'
    | 'save_staking_preferences'
    | 'relay_sign_ready'
    | 'cancel_relay_signing'
    | 'retry_wrapper_signing'
    | 'get_proxy_types'
    | 'get_position_locks'
    | 'get_stake_availability'
    | 'start_lock_stake'
    | 'start_move_lock'
    | 'start_set_perpetual_lock'
    | 'estimate_lock_stake_fee'
    | 'estimate_move_lock_fee'
    | 'estimate_set_perpetual_lock_fee'
    | 'get_unlock_rate'
    | 'get_locks_with_hotkeys'
    | 'get_subnet_discover'
    | 'get_discover_remaining_prices'
    | 'get_subnet_detail'
    | 'measure_endpoint_latency'
    | 'abort_latency_test';

/** Actions the content script sends (today: bridge page RPC only). */
export type ContentAction = 'page_rpc';

/** Message from the popup to the service worker. */
export interface PopupMessage {
    channel: 'tao-wallet';
    scope: 'popup';
    action: PopupAction;
    payload?: unknown;
    /** The network of the screen that sends it. */
    genesisHash?: string;
}

/** The popup actions that sign for the chain. */
export type PopupSigningAction = {
    [A in PopupAction]: PopupActionResultMap[A] extends StartSendTaoResult ? A : never;
}[PopupAction];

/** Message from the content script to the service worker. */
export interface ContentMessage {
    channel: 'tao-wallet';
    scope: 'content';
    action: ContentAction;
    payload: PageRpcEnvelope;
}

/** Popup or content-script message to the background. */
export type BackgroundMessage = PopupMessage | ContentMessage;

/** Input for `create_wallet` (popup action / controller). */
export interface CreateWalletPayload {
    mode: 'generate' | 'import';
    password: string;
    label?: string;
    mnemonic?: string;
    cryptoType?: AccountType;
    recovery?: Recovery;
}

/** Input for `get_portfolio` (popup action / controller). */
export interface GetPortfolioPayload {
    address: string;
}

/** Success response for `create_wallet`. */
export interface CreateWalletResult {
    mnemonic?: string;
}

/** Input for `unlock` (popup action / controller). */
export interface UnlockPayload {
    password: string;
}

/** Input for `add_account_import` (popup action / controller). */
export interface AddAccountImportPayload {
    mnemonic?: string;
    label?: string;
    cryptoType?: AccountType;
    recovery?: Recovery;
}

/** Input for `import_key_json` (popup action / controller). */
export interface ImportKeyJsonPayload {
    encryptedJson: string;
    password: string;
    label?: string;
}

/** Success response for `import_key_json`. */
export interface ImportKeyJsonResult {
    state: PopupState;
    importedAddress: string;
}

/** Input for `preview_generate_account` (popup action / controller). */
export interface PreviewGenerateAccountPayload {
    wordCount?: 12 | 15 | 18 | 21 | 24;
    cryptoType?: AccountType;
}

/** Success response for `preview_generate_account`. */
export interface PreviewGenerateAccountResult {
    mnemonic: string;
    address: string;
}

/** Input for `derive_address` (popup action / controller). */
export interface DeriveAddressPayload {
    mnemonic?: string;
    cryptoType?: AccountType;
    recovery?: Recovery;
}

/** Success response for `derive_address`. */
export interface DeriveAddressResult {
    address: string;
}

/** Input for `rename_account` (popup action / controller). */
export interface RenameAccountPayload {
    address: string;
    newLabel: string;
}

/** Input for `remove_account` (popup action / controller). */
export interface RemoveAccountPayload {
    address: string;
    force?: boolean;
    forceIgnorePureProxy?: boolean;
}

/** Input for `update_network` (popup action / controller). */
export interface UpdateNetworkPayload {
    name: string;
    rpcEndpoint: string;
    genesisHash: string;
    chainId: string;
}

/** Input for `update_auto_lock` (popup action / controller). */
export interface UpdateAutoLockPayload {
    minutes: number;
}

/** Wallet UI surface: toolbar popup vs side panel. */
export type UiMode = 'popup' | 'sidepanel';

/** Input for `set_ui_mode` (popup action / controller). */
export interface SetUiModePayload {
    mode: UiMode;
    /** The side panel is handing over: close the panel, then open the popup, both in the background. */
    handoffToPopup?: boolean;
}

/** Success response for `set_ui_mode`. */
export interface SetUiModeResult {
    mode: UiMode;
}

export type ReturnToPopupScreenName = 'account-ledger' | 'account-vault';

export interface ReturnToPopupScreenPayload {
    screen: ReturnToPopupScreenName;
    sidePanelOpened?: boolean;
}

export interface PendingReturnRoute {
    screen: ReturnToPopupScreenName;
    windowId: number;
    createdAtMs: number;
}

/** Input for `revoke_origin` (popup action / controller). */
export interface RevokeOriginPayload {
    origin: string;
}

/** Input for `get_request` (popup action / controller). */
export interface GetRequestPayload {
    requestId: string;
}

/** Input for `resolve_request` (popup action / controller). */
export interface ResolveRequestPayload {
    requestId: string;
    password?: string;
    passkeyPrfOutput?: string;
    selectedAddresses?: string[];
    rememberPassword?: boolean;
    proxyFor?: { realAddress: string; proxyType: string; delay: number };
    signatoryAddress?: string;
    delegateAddress?: string;
}

/** Input for `export_mnemonic` (popup action / controller). */
export interface ExportMnemonicPayload {
    address: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Success response for `export_mnemonic`. */
export type ExportMnemonicResult =
    | { mnemonic: string; cryptoType?: never; recovery?: never }
    | { cryptoType: CryptoProfile; recovery: Recovery; mnemonic?: never };

/** Input for `verify_auth` (popup action / controller). */
export interface VerifyAuthPayload {
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `estimate_fee` (popup action / controller). */
export interface EstimateFeePayload {
    fromAddress: string;
    toAddress: string;
    amountRao: string;
    /** When true, estimate fee for `balances.transferAll` instead of `transferKeepAlive`. */
    isMaxSend?: boolean;
    /** When set, fee is for `proxy.proxy` as `fromAddress` (controller) acting for the pure proxy. */
    viaPureProxy?: { pureAddress: string; proxyType: string };
}

/** Public approved terms; executable bytes are always rebuilt and compared by the controller. */
export interface PreparedTransferQuote {
    signerId: string;
    signerKind: string;
    signerProfile?: string;
    recipient: string;
    recipientAddress: string;
    recipientAccountId: string;
    recipientStatus: 'not_required' | 'registered' | 'registration_required';
    requiredRegistration?: string;
    fromAddress: string;
    fundsOwner: string;
    feePayer: string;
    registrationSponsor?: string;
    amountRao: string;
    isMaxSend: boolean;
    /** Current-state estimate; deferred execution does not predict future fees or receipt. */
    estimatedAmountRao?: string;
    retainedBalanceRao?: string;
    ownerReserveReleaseRao?: string;
    transfersNow?: boolean;
    proxyAddress?: string;
    proxyType?: string;
    proxyDelay: number;
    multisigAddress?: string;
    threshold?: number;
    signatories?: string;
    genesisHash: string;
    rpcEndpoint: string;
    sessionRevision: number;
    quoteSession: string;
    nonce?: string;
    authority?: string;
    specVersion?: string;
    transactionVersion?: string;
    innerCallHex: string;
    innerCallHash: string;
    wrappedCallHex: string;
    callDataHex: string;
    feeRao: string;
    registrationDepositRao: string;
    announcementDepositRao: string;
    multisigDepositRao: string;
}

/** Reviewed pure creation costs and exact call; no persisted account/setup schema. */
export interface PureProxyCreationQuote {
    protected: boolean;
    genesisHash: string;
    controllerAddress: string;
    callDataHex: string;
    feeRao: string;
    depositRao: string;
    permanentDepositRao: string;
}

/** Success response for `estimate_fee`. */
export interface EstimateFeeResult {
    pureCreationQuote?: PureProxyCreationQuote;
    transferQuote?: PreparedTransferQuote;
    estimatedFeeRao: string;
    /** What the account acted for reserves. */
    depositRao?: string;
    /** What it gets back; of a pure proxy destroyed, what its spawner does. */
    depositRefundRao?: string;
    /** Extra tx fee when creating a pure proxy with “real pays fee” (second `proxy.proxy` + `setRealPaysFee`). */
    realPaysFeeEstimateRao?: string;
}

/** Input for `send_tao` (popup action / controller). */
export interface SendTaoPayload {
    transferQuote?: PreparedTransferQuote;
    fromAddress: string;
    toAddress: string;
    amountRao: string;
    isMaxSend?: boolean;
    password?: string;
    passkeyPrfOutput?: string;
    /** When set, inner balance call is wrapped in `proxy.proxy` signed by `fromAddress` (controller). */
    viaPureProxy?: { pureAddress: string; proxyType: string };
}

/** Async tx handle: `operationId` for `get_tx_operation_status` (transfer, multisig, proxies, …). */
export interface StartSendTaoResult {
    operationId: string;
}

/** An order is only signed on the network it was reviewed on. */
export interface ReviewedOrder {
    genesisHash: string;
}

/** Input for `estimate_stake_fee` (popup action / controller). */
export interface BatchEntry {
    hotkey: string;
    amountRao: string;
}

export interface EstimateStakeFeePayload {
    fromAddress: string;
    stakingAccountAddress?: string;
    executionSignerAddress?: string;
    selectedExecutionRouteId?: string;
    proxyFor?: { realAddress: string; proxyType: string; delay: number };
    hotkey?: string;
    netuid: number;
    amountRao: string;
    operation: 'stake' | 'unstake';
    limitPrice?: string;
    unstakeAll?: boolean;
    allowPartial?: boolean;
    mevShield?: boolean;
    useRelay?: boolean;
    relayAddress?: string;
    compensateRelayFee?: boolean;
    batchEntries?: BatchEntry[];
}
export interface EstimateStakeFeeResult {
    estimatedFeeRao: string;
    estimatedWrapperFeeRao?: string;
    /** What a proxy with a delay reserves to announce the operation. */
    announcementDepositRao?: string;
    callJson?: Record<string, unknown>;
}

export type GetStakingExecutionModelPayload = StakingExecutionModelInput;
export type GetStakingExecutionModelResult = StakingExecutionModel;

/** Input for `start_stake` (popup action / controller). */
export interface StartStakePayload extends ReviewedOrder {
    fromAddress: string;
    stakingAccountAddress?: string;
    executionSignerAddress?: string;
    selectedExecutionRouteId?: string;
    proxyFor?: { realAddress: string; proxyType: string; delay: number };
    hotkey: string;
    netuid: number;
    amountRao: string;
    limitPrice?: string;
    allowPartial?: boolean;
    mevShield?: boolean;
    useRelay?: boolean;
    relayAddress?: string;
    compensateRelayFee?: boolean;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `start_unstake` (popup action / controller). */
export interface StartUnstakePayload extends ReviewedOrder {
    fromAddress: string;
    stakingAccountAddress?: string;
    executionSignerAddress?: string;
    selectedExecutionRouteId?: string;
    proxyFor?: { realAddress: string; proxyType: string; delay: number };
    hotkey?: string;
    netuid: number;
    amountRao: string;
    unstakeAll?: boolean;
    limitPrice?: string;
    allowPartial?: boolean;
    mevShield?: boolean;
    useRelay?: boolean;
    relayAddress?: string;
    compensateRelayFee?: boolean;
    password?: string;
    passkeyPrfOutput?: string;
    batchEntries?: BatchEntry[];
}

/** Input for `start_swap_stake` / `estimate_swap_stake_fee` (popup action / controller). */
export interface StartSwapStakePayload extends ReviewedOrder {
    fromAddress: string;
    stakingAccountAddress?: string;
    executionSignerAddress?: string;
    selectedExecutionRouteId?: string;
    proxyFor?: { realAddress: string; proxyType: string; delay: number };
    hotkey?: string;
    destinationHotkey?: string;
    originNetuid: number;
    destinationNetuid: number;
    amountRao: string;
    limitPrice?: string;
    allowPartial?: boolean;
    mevShield?: boolean;
    useRelay?: boolean;
    relayAddress?: string;
    compensateRelayFee?: boolean;
    password?: string;
    passkeyPrfOutput?: string;
    batchEntries?: BatchEntry[];
}

/** Input for `start_transfer_stake` / `estimate_transfer_stake_fee` (popup action / controller). */
export interface TransferStakePayload {
    fromAddress: string;
    stakingAccountAddress?: string;
    executionSignerAddress?: string;
    selectedExecutionRouteId?: string;
    proxyFor?: { realAddress: string; proxyType: string; delay: number };
    destinationColdkey: string;
    hotkey: string;
    originNetuid: number;
    destinationNetuid: number;
    amountRao: string;
    mevShield?: boolean;
    useRelay?: boolean;
    relayAddress?: string;
    compensateRelayFee?: boolean;
    password?: string;
    passkeyPrfOutput?: string;
}

export interface StartTransferStakePayload extends TransferStakePayload, ReviewedOrder {}

/** Result of `get_alpha_prices` (popup action / controller). */
export interface GetAlphaPricesResult {
    prices: Record<string, number>;
}

/** Input for `simulate_swap` (popup action / controller). */
export interface SimulateSwapPayload {
    netuid: number;
    amountRao: string;
    direction: 'tao_to_alpha' | 'alpha_to_tao';
    /** The purchase half of a swap between two subnets: the fee was paid on the pool it left. */
    feePaid?: boolean;
    /** `amountRao` is what must come out: the answer holds the least amount that returns it, zero where none does. */
    exactOutput?: boolean;
}

/** Result of `simulate_swap`. */
export interface SimulateSwapResult {
    taoAmountRao: string;
    alphaAmountRao: string;
    /** The price of the pool's alpha in TAO before the swap, and once it is in: null where the runtime refuses it. */
    price: number;
    priceAfter: number | null;
    /** What the pool keeps of what goes in, out of `POOL_FEE_SCALE`. */
    feeRate: number;
    /** What the pool held before the swap. */
    taoReserveRao: string;
    alphaReserveRao: string;
}

/** Input for `check_subtoken_enabled`. */
export interface CheckSubtokenEnabledPayload {
    netuid: number;
}

/** Result of `check_subtoken_enabled`. */
export interface CheckSubtokenEnabledResult {
    enabled: boolean;
}

/** Input for `get_validators_for_subnet`. */
export interface GetValidatorsForSubnetPayload {
    netuid: number;
}

/** Result for get_validators_for_subnet — list of validator SS58 hotkeys. */
export interface GetValidatorsForSubnetResult {
    validators: string[];
}

/** Input for `get_validator_names`. */
export interface GetValidatorNamesPayload {
    hotkeys: string[];
}

/** Input for `get_order_validator_name`: a validator, and the account that the order acts for. */
export interface GetOrderValidatorNamePayload {
    hotkey: string;
    account: string;
}

/** Input for `get_coldkey_names`. */
export interface GetColdkeyNamesPayload {
    coldkeys: string[];
}

/** Input for `get_hotkey_owners`. */
export interface GetHotkeyOwnersPayload {
    hotkeys: string[];
}

/** Input for `save_staking_preferences`. */
export interface SaveStakingPreferencesPayload {
    preferences: StakingPreferences;
}

export interface RelaySignReadyPayload {
    operationId: string;
}
export interface CancelRelaySigningPayload {
    operationId: string;
}
export interface RetryWrapperSigningPayload {
    operationId: string;
}

/** Async tx handle for staking operations. */
export interface StartStakeResult {
    operationId: string;
}

export interface StartLockStakePayload extends ReviewedOrder {
    fromAddress: string;
    hotkey: string;
    netuid: number;
    amountRao: string;
    /** When defined, append a `setPerpetualLock(netuid, value)` call (mode change). */
    setPerpetual?: boolean;
    /** When true, prepend a `moveLock(hotkey, netuid)` to relocate the existing lock to `hotkey`. */
    moveExistingLock?: boolean;
    password?: string;
    passkeyPrfOutput?: string;
}

export interface StartMoveLockPayload extends ReviewedOrder {
    fromAddress: string;
    destinationHotkey: string;
    netuid: number;
    password?: string;
    passkeyPrfOutput?: string;
}

export interface StartSetPerpetualLockPayload extends ReviewedOrder {
    fromAddress: string;
    netuid: number;
    enabled: boolean;
    password?: string;
    passkeyPrfOutput?: string;
}

export interface EstimateLockStakeFeePayload {
    fromAddress: string;
    hotkey: string;
    netuid: number;
    amountRao: string;
    setPerpetual?: boolean;
    moveExistingLock?: boolean;
}

/** Input for `get_tx_operation_status` (popup action / controller). */
export interface GetTxOperationStatusPayload {
    refresh?: true;
    operationId?: string;
    requestId?: string;
}

/** Input for `change_password` (popup action / controller). */
export interface ChangePasswordPayload {
    currentPassword: string;
    newPassword: string;
}

/** Input for `export_backup` (popup action / controller). */
export interface ExportBackupPayload {
    password: string;
    customPassword?: string;
    hint?: string;
}

/** Input for `export_account_transfer` (popup action / controller). */
export interface ExportAccountTransferPayload {
    address: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Success response for `export_account_transfer`: the sealed account and the code that opens it. */
export interface ExportAccountTransferResult {
    envelope: AccountTransferEnvelope;
    code: string;
}

/** Input for `delete_wallet` (popup action / controller). */
export interface DeleteWalletPayload {
    password?: string;
}

/** Input for `restore_backup` (popup action / controller). */
export interface RestoreBackupPayload {
    backup: WalletBackupEnvelope;
    password: string;
    newPassword?: string;
}

/** Outcome of `ledger_is_app_open`: Polkadot app open vs locked vs wrong app. */
export interface LedgerIsAppOpenResult {
    /** True when `getVersion()` succeeded and the device is not in the locked PIN screen. */
    open: boolean;
    /** Present after a successful `getVersion()`; mirrors Ledger `isLocked`. */
    deviceLocked?: boolean;
    version?: string;
}

/** Ledger account scan: walk indices in order or fetch by explicit list. */
export type LedgerFetchMode = 'sequential' | 'by_index';

/** Input for `ledger_fetch_accounts` (popup action / controller). */
export interface LedgerFetchAccountsPayload {
    mode: LedgerFetchMode;
    count?: number;
    startAccountIndex?: number;
    accountIndices?: number[];
    addressOffset?: number;
}

/** Success response for `ledger_fetch_accounts`. */
export interface LedgerFetchAccountsResult {
    accounts: LedgerAccountCandidate[];
    deviceName?: string;
}

/** Input for `ledger_request_device_access` (popup action / controller). */
export interface LedgerRequestDeviceAccessPayload {
    transport?: 'hid' | 'webusb';
    selected?: boolean;
}

/** Input for `add_ledger_account` (popup action / controller). */
export interface AddLedgerAccountPayload {
    label?: string;
    address: string;
    publicKeyHex: string;
    derivationPath: string;
    ledgerAccountIndex: number;
    ledgerAddressOffset: number;
    ledgerDeviceName?: string;
    ledgerKeyHint?: string;
}

/** Input for `create_wallet_ledger` (popup action / controller). */
export interface CreateWalletLedgerPayload extends AddLedgerAccountPayload {
    password: string;
}

/** Input for `create_wallet_vault` (popup action / controller). */
export interface CreateWalletVaultPayload {
    password: string;
    address: string;
    publicKeyHex: string;
    cryptoType: AccountType;
    label?: string;
}

/** Input for `reopen_request` (popup action / controller). */
export interface ReopenRequestPayload {
    requestId: string;
}

/** Input for `add_multisig_account` (popup action / controller). */
export interface AddMultisigAccountPayload {
    signatories: string[];
    threshold: number;
    label?: string;
}

/** Input for `derive_multisig_preview` (popup action / controller). */
export interface DeriveMultisigPreviewPayload {
    signatories: string[];
    threshold: number;
}

/** Success response for `derive_multisig_preview`. */
export interface DeriveMultisigPreviewResult {
    address: string;
}

/** Input for `get_multisig_pending_ops` (popup action / controller). */
export interface GetMultisigPendingOpsPayload {
    multisigAddress: string;
}

/** Input for `get_all_multisig_pending_ops` — batch fetch for all multisig accounts. */
export interface GetAllMultisigPendingOpsPayload {
    multisigAddresses: string[];
}

/** Shared params type used by both start and estimate multisig payloads. */
export interface MultisigOperationParams {
    toAddress?: string;
    amountRao?: string;
    hotkey?: string;
    netuid?: number;
    callDataHex?: string;
    pureAddress?: string;
    spawner?: string;
    proxyType?: string;
    spawnerIndex?: number;
    creationHeight?: number;
    creationExtrinsicIndex?: number;
    origNetuid?: number;
    destNetuid?: number;
    destinationHotkey?: string;
    destColdkey?: string;
    unstakeAll?: boolean;
    limitPrice?: string;
    allowPartial?: boolean;
    pureProxyAddress?: string;
    newOwnerAddress?: string;
    multisigAddress?: string;
    delay?: number;
    delegateAddress?: string;
    /** To revoke; for an ownership transfer, every delegate the pure proxy has. */
    definitions?: Array<{ delegate: string; proxyType: string; delay: number }>;
}

/** Input for `start_multisig_operation` (popup action / controller). */
export interface StartMultisigOperationPayload {
    transferQuote?: PreparedTransferQuote;
    multisigAddress: string;
    signatoryAddress: string;
    operationType: MultisigOperationType;
    params: MultisigOperationParams;
    /** Proxy address (pure or regular) on whose behalf the operation is executed. */
    viaPureProxy?: string;
    /** For a pure proxy destroyed: what the signer was shown it still holds, and gives up. */
    givenUp?: PureProxyHoldings[];
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `approve_multisig_operation` (popup action / controller). */
export interface ApproveMultisigOperationPayload {
    transferQuote?: PreparedTransferQuote;
    multisigAddress: string;
    signatoryAddress: string;
    callHash: string;
    timepoint: { height: number; index: number };
    isFinalApproval: boolean;
    innerCallHex?: string;
    /** For a call that destroys a pure proxy: what the signer was shown it still holds, and gives up. */
    givenUp?: PureProxyHoldings[];
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `cancel_multisig_operation` (popup action / controller). */
export interface CancelMultisigOperationPayload {
    multisigAddress: string;
    signatoryAddress: string;
    callHash: string;
    timepoint: { height: number; index: number };
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `estimate_multisig_action_fee` (popup action / controller). */
export interface EstimateMultisigActionFeePayload {
    multisigAddress: string;
    signatoryAddress: string;
    callHash: string;
    timepoint: { height: number; index: number };
    kind: 'approve' | 'execute' | 'cancel';
    innerCallHex?: string;
}

/** Input for `cache_announcement_call_data` (popup action / controller). */
export interface CacheAnnouncementCallDataPayload {
    callHash: string;
    callDataHex: string;
}

/** Input for `update_fiat_currency` (popup action / controller). */
export interface UpdateFiatCurrencyPayload {
    currency: string;
}

/** Input for `cache_call_data` (popup action / controller). */
export interface CacheCallDataPayload {
    multisigAddress: string;
    callHash: string;
    callDataHex: string;
}

/** Input for `add_watch_only_account` (popup action / controller). */
export interface AddWatchOnlyAccountPayload {
    address: string;
    label?: string;
}

/** Input for `update_origin_accounts` (popup action / controller). */
export interface UpdateOriginAccountsPayload {
    origin: string;
    addresses: string[];
}

/** Input for `update_developer_mode` (popup action / controller). */
export interface UpdateDeveloperModePayload {
    enabled: boolean;
    autoDisableHours?: number;
}

/** Input for `update_verbose_logging` (popup action / controller). */
export interface UpdateVerboseLoggingPayload {
    enabled: boolean;
}

/** Input for `update_show_tx_countdown` (popup action / controller). */
export interface UpdateShowTxCountdownPayload {
    enabled: boolean;
}

/** Input for `extend_dev_mode` (popup action / controller). */
export interface ExtendDevModePayload {
    hours: number;
}

/** DecodedCallArg (shared message typing). */
export interface DecodedCallArg {
    name: string;
    value: string;
}

/** DecodedCallInfo (shared message typing). */
export interface DecodedCallInfo {
    section: string;
    method: string;
    args: DecodedCallArg[];
    innerCalls?: DecodedCallInfo[];
}

/** Success response for `estimate_custom_extrinsic_fee`. */
export interface EstimateCustomExtrinsicFeeResult {
    estimatedFeeRao: string;
    decodedCall?: DecodedCallInfo;
}

/**
 * Input for `get_block_details` (standalone "Inspect on chain" tab / controller).
 * Read-only: allowed while the vault is locked. Reads a single block by hash and
 * resolves the requested extrinsics within it.
 */
export interface GetBlockDetailsPayload {
    blockHash: string;
    /** Extrinsic hashes to resolve (wrapper + optional inner), in display order. */
    txHashes: string[];
    /** RPC endpoint at operation time; falls back to the controller's current network. */
    rpcEndpoint?: string;
}

/**
 * Input for `get_block_by_number` (Developer Block Explorer).
 * When `blockNumber` is omitted, fetches the latest block.
 */
export interface GetBlockByNumberPayload {
    blockNumber?: number;
    rpcEndpoint?: string;
}

/** Event phase within a block. */
export type OnChainEventPhase = 'applyExtrinsic' | 'initialization' | 'finalization';

/** A single block event tied to an extrinsic phase. */
export interface OnChainEvent {
    section: string;
    method: string;
    /** Comma-joined stringified event data for a compact summary. */
    dataSummary: string;
    /** Structured event data (BigInt-safe object for JSON rendering). */
    dataJson?: unknown;
    /** Block execution phase this event belongs to. */
    phase: OnChainEventPhase;
    /** Extrinsic index when phase is `applyExtrinsic`. */
    phaseIndex?: number;
    /** True for frame_system per-extrinsic bookkeeping events (collapsed by default). */
    isSystem: boolean;
}

/** One requested extrinsic resolved from the block (or `found: false` when absent). */
export interface OnChainExtrinsic {
    found: boolean;
    hash: string;
    index?: number;
    /** Canonical `${blockNumber}-${index}` identifier. */
    extrinsicId?: string;
    section?: string;
    method?: string;
    signer?: string;
    authorizationProfile?: CryptoProfile;
    /** Exact u64 decimal, never a JavaScript number. */
    authorizationGeneration?: string;
    execution?: 'executed' | 'approval';
    nonce?: number;
    tip?: string;
    /** Actual fee paid (rao) from `transactionPayment.TransactionFeePaid`. */
    feeRao?: string;
    /** Mortality era hex from the signed extrinsic, when present. */
    eraHex?: string;
    success?: boolean;
    /** Decoded dispatch error (`section.name: docs`) when the extrinsic failed. */
    errorText?: string;
    decodedCall?: DecodedCallInfo;
    events?: OnChainEvent[];
}

/** Success response for `get_block_details`. */
export interface BlockDetailsResult {
    blockNumber: number;
    blockHash: string;
    parentHash: string;
    extrinsicsRoot: string;
    stateRoot: string;
    specVersion: number;
    /** Block timestamp in ms from `timestamp.now`, when available. */
    timestampMs?: number;
    extrinsicsCount: number;
    eventsCount: number;
    finalized: boolean;
    /** Latest finalized block number at time of request. */
    latestBlockNumber?: number;
    /** Resolved extrinsics, one per requested hash, in request order. */
    extrinsics: OnChainExtrinsic[];
}

/** Input for `estimate_custom_extrinsic_fee` (popup action / controller). */
export interface EstimateCustomExtrinsicFeePayload {
    fromAddress: string;
    callDataHex: string;
}

/** Input for `submit_custom_extrinsic` (popup action / controller). */
export interface SubmitCustomExtrinsicPayload {
    fromAddress: string;
    callDataHex: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/**
 * Input for `estimate_sign_request_fee` (popup action / controller).
 * `fromAddress` must be the account that pays fees / signs the outer extrinsic (delegate or pure controller),
 * not necessarily the dApp-selected “signing” address when using proxy or pure proxy.
 */
export interface EstimateSignRequestFeePayload {
    fromAddress: string;
    callDataHex: string;
    proxyFor?: { realAddress: string; proxyType: string; delay: number };
    multisigFor?: import('../domain/proxy-signing-plan').MultisigForPayload;
    /** Who announces for a delayed proxy, when another account pays the fee. */
    delegateAddress?: string;
}

/** Input for `add_proxy_relationship` (popup action / controller). */
export interface AddProxyRelationshipPayload {
    kind: typeof KIND.proxy | typeof KIND.pure_proxy;
    delegateAddress: string;
    realAddress: string;
    proxyType: string;
    delay: number;
    genesisHash: string;
    realPaysFee?: boolean;
}

/** Input for `remove_proxy_relationship` (popup action / controller). */
export interface RemoveProxyRelationshipPayload {
    delegateAddress: string;
    relationshipId: string;
}

/** Input for `query_chain_proxies` (popup action / controller). */
export interface QueryChainProxiesPayload {
    delegateAddress?: string;
    realAddress: string;
}

/** Success response for `query_chain_proxies`. */
export interface QueryChainProxiesResult {
    proxies: Array<{ delegate: string; proxyType: string; delay: number }>;
}

/** Input for `create_proxy_on_chain` (popup action / controller). */
export interface CreateProxyOnChainPayload {
    realAddress: string;
    delegateAddress: string;
    proxyType: string;
    delay: number;
    withRealPaysFee: boolean;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `revoke_proxy_on_chain` (popup action / controller). */
export interface RevokeProxyOnChainPayload {
    definitionId: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `batch_revoke_proxies` (popup action / controller). */
export interface BatchRevokeProxiesPayload {
    definitionIds: string[];
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `estimate_batch_revoke_proxy_fee` (popup action / controller). */
export interface EstimateBatchRevokeProxyFeePayload {
    definitionIds: string[];
}

/** Input for `verify_proxy_relationships` (popup action / controller). */
export interface VerifyProxyRelationshipsPayload {
    relationshipIds?: string[];
}

/** Input for `estimate_proxy_fee` (popup action / controller). */
export interface EstimateProxyFeePayload {
    kind: 'create' | 'revoke' | 'transfer' | 'add-pure-type' | 'revoke-pure-types' | 'kill-pure';
    realAddress: string;
    delegateAddress: string;
    proxyType?: string;
    delay?: number;
    withRealPaysFee?: boolean;
    toAddress?: string;
    amountRao?: string;
    definitions?: Array<{ delegate: string; proxyType: string; delay: number }>;
    spawner?: string;
    spawnerIndex?: number;
    creationHeight?: number;
    creationExtrinsicIndex?: number;
}

/** Input for `estimate_multisig_fee` (popup action / controller). */
export interface EstimateMultisigFeePayload {
    multisigAddress: string;
    signatoryAddress: string;
    operationType: MultisigOperationType;
    params: MultisigOperationParams;
    /** Proxy address (pure or regular) on whose behalf the operation is executed. */
    viaPureProxy?: string;
}

/** Input for `create_pure_proxy` (popup action / controller). */
export interface CreatePureProxyPayload {
    pureCreationQuote?: PureProxyCreationQuote;
    controllerAddress: string;
    proxyType: string;
    delay: number;
    label?: string;
    realPaysFee?: boolean;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `kill_pure_proxy` (popup action / controller). */
export interface TransferPureProxyOwnershipPayload {
    pureProxyAddress: string;
    multisigAddress: string;
    newOwnerAddress: string;
    signatoryAddress: string;
    password?: string;
    passkeyPrfOutput?: string;
}

export interface KillPureProxyPayload {
    pureProxyAddress: string;
    /** What the signer was shown the account still holds, and gives up. */
    givenUp?: PureProxyHoldings[];
    password?: string;
    passkeyPrfOutput?: string;
}

export interface RevokePureProxyTypesPayload {
    pureProxyAddress: string;
    definitions: Array<{ delegate: string; proxyType: string; delay: number }>;
    password?: string;
    passkeyPrfOutput?: string;
}

export interface SyncPureProxyDelegatesPayload {
    pureAddresses: string[];
}

export interface AddProxyTypeToPureProxyPayload {
    pureProxyAddress: string;
    proxyType: string;
    delay?: number;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `import_pure_proxy` (popup action / controller). */
export interface ImportPureProxyPayload {
    pureProxyAddress: string;
    controllers: Array<{
        controllerAddress: string;
        proxyType: string;
        delay: number;
    }>;
    meta: PureProxyMeta;
    label?: string;
}

/** Input for `verify_pure_proxy_meta` (popup action / controller). */
export interface VerifyPureProxyMetaPayload {
    pureProxyAddress: string;
    spawner: string;
    proxyType: string;
    spawnerIndex: number;
    creationHeight: number;
    creationExtrinsicIndex: number;
}

/** Success response for `verify_pure_proxy_meta`. */
export interface VerifyPureProxyMetaResult {
    valid: boolean;
    derivedAddress: string;
}

/** Input for `estimate_pure_proxy_fee` (popup action / controller). */
export interface EstimatePureProxyFeePayload {
    controllerAddress: string;
    proxyType: string;
    delay: number;
    /** When true, include fee for the follow-up `proxy.proxy` + `setRealPaysFee` (pure address unknown → dummy used for weight). */
    withRealPaysFee?: boolean;
}

/** Input for `enable_passkey` (popup action / controller). */
export interface EnablePasskeyPayload {
    password?: string;
    credentialId: string;
    prfOutput: string;
    prfSalt: string;
    authenticatorType: AuthenticatorType;
}

/** Input for `unlock_passkey` (popup action / controller). */
export interface UnlockPasskeyPayload {
    prfOutput: string;
}

/** Success response for `passkey_info`. */
export interface PasskeyInfoResult {
    enabled: boolean;
    credentialId?: string;
    prfSalt?: string;
    authenticatorType?: AuthenticatorType;
}

/** Input for `create_multisig_with_pure_proxy` (popup action / controller). */
export interface CreateMultisigWithPureProxyPayload {
    pureCreationQuote?: PureProxyCreationQuote;
    signatories: string[];
    threshold: number;
    label?: string;
    controllerAddress: string;
    proxyType: string;
    delay: number;
    pureProxyLabel?: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `add_pure_proxy_to_multisig` (popup action / controller). */
export interface AddPureProxyToMultisigPayload {
    pureCreationQuote?: PureProxyCreationQuote;
    multisigAddress: string;
    controllerAddress: string;
    proxyType: string;
    delay: number;
    label?: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `attach_pure_proxy_to_multisig` (popup action / controller). */
export interface AttachPureProxyToMultisigPayload {
    multisigAddress: string;
    pureProxyAddress: string;
    controllerAddress: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `estimate_attach_pure_proxy_fee`. */
export interface EstimateAttachPureProxyFeePayload {
    controllerAddress: string;
    pureProxyAddress: string;
    multisigAddress: string;
}

/** Input for `estimate_pure_proxy_setup_fee` (popup action / controller). */
export interface EstimatePureProxySetupFeePayload {
    controllerAddress: string;
    proxyType: string;
    delay: number;
    multisigAddress?: string;
}

/** Input for `verify_multisig_pure_proxy` (popup action / controller). */
export interface VerifyMultisigPureProxyPayload {
    multisigAddress: string;
    pureProxyAddress: string;
}

/** Success response for `verify_multisig_pure_proxy`. */
export interface VerifyMultisigPureProxyResult {
    exists: boolean;
    controllers: Array<{ delegate: string; proxyType: string; delay: number }>;
    isOwnedByMultisig: boolean;
}

/** Input for `export_multisig_setup` (popup action / controller). */
export interface ExportMultisigSetupPayload {
    multisigAddress: string;
    passphrase: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `import_multisig_setup` (popup action / controller). */
export interface ImportMultisigSetupPayload {
    encryptedData: string;
    passphrase: string;
}

/** A pure proxy that a shared setup names and the wallet left out. */
export interface LeftOutPureProxy {
    address: string;
    /** Its creation makes another address, the multisig does not control it, or its network could not be read. */
    reason: 'terms' | 'controller' | 'unread';
}

/** The accounts that act for a pure proxy beside the multisig whose setup named it. */
export interface OtherControllers {
    address: string;
    controllers: string[];
}

export interface ImportMultisigSetupResult {
    state: PopupState;
    /** The network of the setup, when the wallet is on another. */
    importedForNetwork?: string;
    leftOut?: LeftOutPureProxy[];
    otherControllers?: OtherControllers[];
}

/** Input for `get_account_balances` (popup action / controller). */
export interface GetAccountBalancesPayload {
    addresses: string[];
}

/** Input for `get_portfolio_aggregate` (popup action / controller). */
export interface GetPortfolioAggregatePayload {
    addresses: string[];
    rpcEndpoint?: string;
}

/** Input for `get_stake_positions` (popup action / controller). */
export interface GetStakePositionsPayload {
    address: string;
}

/** Input for `get_position_locks` (popup action / controller). */
export interface GetPositionLocksPayload {
    address: string;
    netuids: number[];
}

/** Input for `get_stake_availability` (popup action / controller). */
export interface GetStakeAvailabilityPayload {
    address: string;
}

/** Input for `toggle_dev_account` (popup action / controller). */
export interface ToggleDevAccountPayload {
    name: string;
    enabled: boolean;
}

/** Input for `refresh_announcements` (popup action / controller). */
export interface RefreshAnnouncementsPayload {
    accountAddress: string;
}

/**
 * Input for `refresh_pending` (popup action / controller). When `multisigAddress` is set,
 * only that multisig's pending ops are reconciled (scoped, cheap); otherwise a full
 * all-accounts reconcile runs.
 */
export interface RefreshPendingPayload {
    multisigAddress?: string;
}

/** Success response for `refresh_announcements`. */
export interface RefreshAnnouncementsResult {
    announcements: PendingAnnouncement[];
    currentBlock: number;
    removedIds: string[];
}

/** Input for `execute_announcement` (popup action / controller). */
export interface ExecuteAnnouncementPayload {
    transferQuote?: PreparedTransferQuote;
    accountAddress: string;
    announcementId: string;
    signatoryAddress?: string;
    executorAddress?: string;
    /** For a call that destroys a pure proxy: what the signer was shown it still holds, and gives up. */
    givenUp?: PureProxyHoldings[];
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `get_destroyed_holdings`: a pure proxy, or a call that may destroy some. */
export type GetDestroyedHoldingsPayload = { pureProxyAddress: string } | { callDataHex: string };

/** A sale out of one stake, its limit left out or zero for none. */
export interface StakeSale {
    hotkey: string;
    netuid: number;
    amountRao: string;
    limitPriceRao?: string;
}

/** Input for `get_swept_rests`: a call with the account it runs for, or a sale with the account whose stake is sold. */
export type GetSweptRestsPayload = { address: string } & ({ callDataHex: string } | StakeSale);

export interface EstimateExecuteAnnouncementFeePayload {
    accountAddress: string;
    announcementId: string;
    executorAddress?: string;
    kind?: 'execute' | 'cancel' | 'reject';
}

export interface EstimateExecuteAnnouncementFeeResult {
    transferQuote?: PreparedTransferQuote;
    estimatedFeeRao: string;
    estimatedWrapperFeeRao?: string;
}

/** Input for `cancel_announcement` (popup action / controller). */
export interface CancelAnnouncementPayload {
    accountAddress: string;
    announcementId: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `reject_announcement` (popup action / controller). */
export interface RejectAnnouncementPayload {
    accountAddress: string;
    announcementId: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `cancel_announcement_multisig` (popup action / controller). */
export interface CancelAnnouncementMultisigPayload {
    multisigAddress: string;
    pureProxyAddress: string;
    announcementId: string;
    signatoryAddress: string;
    password?: string;
    passkeyPrfOutput?: string;
}

/** Input for `add_qr_signer_account` (popup action / controller). */
export interface AddQrSignerAccountPayload {
    address: string;
    publicKeyHex: string;
    cryptoType: AccountType;
    genesisHash?: string;
    label?: string;
}

/** Input for `get_qr_signing_payload` (popup action / controller). */
export interface GetQrSigningPayloadPayload {
    requestId: string;
}

/** Success response for `get_qr_signing_payload`. */
export interface GetQrSigningPayloadResult {
    uosPayload: string;
}

/** Input for `regenerate_qr_payload` (popup action / controller). */
export interface RegenerateQrPayloadPayload {
    requestId: string;
    isV7: boolean;
}

/** Input for `submit_qr_signature` (popup action / controller). */
export interface SubmitQrSignaturePayload {
    requestId: string;
    signature: string;
}

/** Success response for `generate_vault_metadata`. */
export interface GenerateVaultMetadataResult {
    specsPayloadHex: string;
    metadataPayloadHex: string;
    metadataVersion: number;
    chainName: string;
}

export interface SubnetDiscoverEntry {
    netuid: number;
    name: string;
    logoUrl: string | null;
    tokenSymbol: string;
    priceTao: number | null;
    changePct: SubnetChangeMap;
    marketCapTao: number | null;
    emissionPct: number | null;
    taoInPool: number | null;
    subnetVolume: number | null;
}

export interface SubnetDetailData {
    netuid: number;
    name: string;
    tokenSymbol: string;
    logoUrl: string | null;
    description: string | null;
    priceTao: number | null;
    selectedChangePeriod: SubnetPricePeriod;
    selectedChangePct: number | null;
    taoInPool: number;
    marketCapTao: number | null;
    subnetVolume: number;
    emissionPct: number | null;
    tempo: number;
    numUids: number | null;
    maxUids: number | null;
    maxValidators: number | null;
    validatorCount: number | null;
    ownerColdkey: string;
    ownerHotkey: string;
    ownerName: string | null;
    ownerUrl: string | null;
    ownerGithub: string | null;
    ownerImage: string | null;
    /** A link to Discord, or a handle to show as text. */
    ownerDiscord: string | null;
    ownerDescription: string | null;
    links: {
        github: string | null;
        discord: string | null;
        website: string | null;
    };
}

/** Input for `measure_endpoint_latency` (popup action / controller). */
export interface MeasureEndpointLatencyPayload {
    endpoints: string[];
}

/** Success response for `measure_endpoint_latency`: ms per endpoint, or null on failure. */
export interface MeasureEndpointLatencyResult {
    results: Record<string, number | null>;
}

/** Maps each popup `action` to its successful response `data` type. */
export type PopupActionResultMap = {
    prepare_recipient_registration: RecipientRegistrationQuote;
    submit_recipient_registration: StartSendTaoResult;
    prepare_message_authority: MessageAuthorityQuote;
    get_receiving_address: string;
    get_available_crypto_profiles: CryptoProfile[];
    submit_message_authority: StartSendTaoResult;
    get_state: PopupState;
    get_portfolio: PortfolioSummary;
    create_wallet: CreateWalletResult;
    unlock: PopupState;
    lock: PopupState;
    add_account_import: PopupState;
    import_key_json: ImportKeyJsonResult;
    preview_generate_account: PreviewGenerateAccountResult;
    derive_address: DeriveAddressResult;
    rename_account: PopupState;
    remove_account: PopupState;
    update_network: PopupState;
    update_auto_lock: PopupState;
    set_ui_mode: SetUiModeResult;
    return_to_popup_screen: void;
    revoke_origin: PopupState;
    get_request: ApprovalRequestRecord;
    reopen_request: ApprovalRequestRecord;
    approve_request: ApprovalRequestRecord;
    reject_request: ApprovalRequestRecord;
    export_mnemonic: ExportMnemonicResult;
    verify_auth: void;
    estimate_fee: EstimateFeeResult;
    start_send_tao: StartSendTaoResult;
    get_tx_operation_status: TxOperationStatus | null;
    change_password: PopupState;
    export_backup: WalletBackupEnvelope;
    export_account_transfer: ExportAccountTransferResult;
    delete_wallet: PopupState;
    restore_backup: PopupState;
    ledger_get_capabilities: LedgerCapabilities;
    ledger_request_device_access: { authorized: boolean };
    ledger_list_devices: LedgerConnectedDevice[];
    ledger_is_app_open: LedgerIsAppOpenResult;
    ledger_fetch_accounts: LedgerFetchAccountsResult;
    add_account_ledger: PopupState;
    create_wallet_ledger: PopupState;
    create_wallet_vault: PopupState;
    add_multisig_account: PopupState;
    derive_multisig_preview: DeriveMultisigPreviewResult;
    get_multisig_pending_ops: PendingMultisigOp[];
    get_all_multisig_pending_ops: Record<string, PendingMultisigOp[]>;
    start_multisig_operation: StartSendTaoResult;
    approve_multisig_operation: StartSendTaoResult;
    cancel_multisig_operation: StartSendTaoResult;
    estimate_multisig_fee: EstimateFeeResult & {
        /** Reserved on the signatory who opens the operation, absent when it runs at once. */
        multisigDepositRao?: string;
        operationalFreeBalanceRao?: string;
        signatoryFreeBalanceRao?: string;
        multisigFreeBalanceRao?: string;
        operationalAddress?: string;
        announcementDepositRao?: string;
    };
    estimate_multisig_action_fee: EstimateFeeResult;
    add_watch_only_account: PopupState;
    toggle_pin_account: PopupState;
    update_origin_accounts: PopupState;
    update_developer_mode: PopupState;
    update_verbose_logging: PopupState;
    update_show_tx_countdown: PopupState;
    extend_dev_mode: PopupState;
    dismiss_dev_mode_notice: PopupState;
    estimate_custom_extrinsic_fee: EstimateCustomExtrinsicFeeResult;
    submit_custom_extrinsic: StartSendTaoResult;
    estimate_sign_request_fee: EstimateFeeResult & { multisigDepositRao?: string; announcementDepositRao?: string };
    add_proxy_relationship: PopupState;
    remove_proxy_relationship: PopupState;
    query_chain_proxies: QueryChainProxiesResult;
    verify_proxy_relationships: PopupState;
    create_proxy_onchain: StartSendTaoResult;
    revoke_proxy_onchain: StartSendTaoResult;
    batch_revoke_proxies_onchain: StartSendTaoResult;
    estimate_batch_revoke_proxy_fee: EstimateFeeResult;
    revoke_pure_proxy_types_onchain: StartSendTaoResult;
    add_proxy_type_to_pure_proxy: StartSendTaoResult;
    /** The announcement's deposit when the controller waits a delay to change the pure proxy. */
    estimate_proxy_fee: EstimateFeeResult & { announcementDepositRao?: string };
    create_pure_proxy_onchain: StartSendTaoResult;
    kill_pure_proxy_onchain: StartSendTaoResult;
    get_destroyed_holdings: PureProxyHoldings[];
    get_swept_rests: SweptRest[];
    transfer_pure_proxy_ownership: StartSendTaoResult;
    estimate_pure_proxy_fee: EstimateFeeResult;
    import_pure_proxy: PopupState;
    verify_pure_proxy_meta: VerifyPureProxyMetaResult;
    sync_pure_proxy_delegates: PopupState;
    estimate_execute_announcement_fee: EstimateExecuteAnnouncementFeeResult;
    enable_passkey: PopupState;
    disable_passkey: PopupState;
    unlock_passkey: PopupState;
    get_passkey_info: PasskeyInfoResult;
    create_multisig_with_pure_proxy: StartSendTaoResult;
    add_pure_proxy_to_multisig: StartSendTaoResult;
    attach_pure_proxy_to_multisig: StartSendTaoResult;
    estimate_attach_pure_proxy_fee: EstimateFeeResult & {
        transferDepositRao?: string;
        proxyTypes?: Array<{ type: string; delay: number }>;
    };
    estimate_pure_proxy_setup_fee: EstimateFeeResult & { transferDepositRao?: string };
    verify_multisig_pure_proxy: VerifyMultisigPureProxyResult;
    remove_pure_proxy_record: PopupState;
    export_multisig_setup: { encryptedData: string };
    import_multisig_setup: ImportMultisigSetupResult;
    get_account_balances: Record<string, string | null>;
    get_portfolio_aggregate: PortfolioAggregate;
    get_block_details: BlockDetailsResult;
    get_block_by_number: BlockDetailsResult;
    get_stake_positions: StakePositionsResult;
    toggle_dev_account: PopupState;
    touch_activity: null;
    refresh_announcements: RefreshAnnouncementsResult;
    refresh_pending: PopupState;
    execute_announcement: StartSendTaoResult;
    cancel_announcement: StartSendTaoResult;
    reject_announcement: StartSendTaoResult;
    cancel_announcement_multisig: StartSendTaoResult;
    decode_call_data: DecodedCallInfo | undefined;
    cache_call_data: PendingMultisigOp[];
    cache_announcement_call_data: null;
    update_fiat_currency: PopupState;
    get_supported_currencies: string[];
    add_qr_signer_account: PopupState;
    get_qr_signing_payload: GetQrSigningPayloadResult;
    regenerate_qr_payload: GetQrSigningPayloadResult;
    submit_qr_signature: null;
    generate_vault_metadata: GenerateVaultMetadataResult;
    get_staking_execution_model: GetStakingExecutionModelResult;
    estimate_stake_fee: EstimateStakeFeeResult;
    start_stake: StartStakeResult;
    start_unstake: StartStakeResult;
    estimate_swap_stake_fee: EstimateStakeFeeResult;
    start_swap_stake: StartStakeResult;
    estimate_transfer_stake_fee: EstimateStakeFeeResult;
    start_transfer_stake: StartStakeResult;
    get_subnet_metadata: SubnetMeta[];
    get_alpha_prices: GetAlphaPricesResult;
    simulate_swap: SimulateSwapResult;
    check_subtoken_enabled: CheckSubtokenEnabledResult;
    get_validators_for_subnet: GetValidatorsForSubnetResult;
    get_validator_names: Record<string, string>;
    get_order_validator_name: string;
    get_coldkey_names: Record<string, string>;
    get_hotkey_owners: Record<string, string>;
    save_staking_preferences: PopupState;
    relay_sign_ready: null;
    cancel_relay_signing: null;
    retry_wrapper_signing: { ok: boolean; fallbackToConfirm?: boolean };
    get_proxy_types: Array<{ name: string; index: number; deprecated: boolean; sendsTao: boolean }>;
    get_position_locks: Record<number, LockInfo>;
    get_stake_availability: Record<number, SubnetStakeAvailability>;
    start_lock_stake: StartStakeResult;
    start_move_lock: StartStakeResult;
    start_set_perpetual_lock: StartStakeResult;
    estimate_lock_stake_fee: EstimateFeeResult;
    estimate_move_lock_fee: EstimateFeeResult;
    estimate_set_perpetual_lock_fee: EstimateFeeResult;
    get_unlock_rate: { unlockRate: number };
    get_locks_with_hotkeys: Array<{ netuid: number; lock: LockInfo }>;
    get_subnet_discover: SubnetDiscoverEntry[];
    get_discover_remaining_prices: Record<number, SubnetChangeMap>;
    get_subnet_detail: SubnetDetailData;
    measure_endpoint_latency: MeasureEndpointLatencyResult;
    abort_latency_test: void;
};

/** Page RPC result wrapper for the inpage bridge. */
export interface PageRpcResponse {
    result: PageRpcResult;
}

/** Params forwarded to the page for `wallet_notify_tx_submitted` (same shape as core type). */
export interface NotifyTxSubmittedPayload extends WalletNotifyTxSubmittedParams {}

export interface PrepareMessageAuthorityPayload {
    address: string;
    action?: 'retire';
}
export interface MessageAuthorityQuote {
    address: string;
    profile: CryptoProfile;
    genesisHash: string;
    rpcEndpoint: string;
    status: 'ready' | 'setup_required' | 'registration_required';
    action?: 'retire';
    callDataHex?: string;
    feeRao?: string;
    generation: string;
    nonce: string;
}
export interface SubmitMessageAuthorityPayload {
    quote: MessageAuthorityQuote;
    password?: string;
    passkeyPrfOutput?: string;
}

export interface PrepareRecipientRegistrationPayload {
    recipient: string;
    sponsorAddress?: string;
}
export interface RecipientRegistrationQuote {
    recipient: string;
    address: string;
    status: 'not_required' | 'registered' | 'registration_required';
    genesisHash: string;
    rpcEndpoint: string;
    sessionRevision: number;
    quoteSession: string;
    sponsorAddress?: string;
    sponsorId?: string;
    sponsorKind?: string;
    profile?: CryptoProfile;
    nonce?: string;
    authority?: string;
    specVersion?: string;
    transactionVersion?: string;
    feeRao: string;
    depositRao: string;
    callDataHex?: string;
}
export interface SubmitRecipientRegistrationPayload {
    quote: RecipientRegistrationQuote;
    password?: string;
    passkeyPrfOutput?: string;
}
