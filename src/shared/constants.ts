/**
 * chrome.storage keys, timeouts, chain presets, and dApp RPC allowlists.
 */
import type { AccountType, NetworkConfig, PageRpcMethod } from './types';
import { CRYPTO_TYPE, KIND } from './types';
import { i18n } from '../i18n';
import type { SubnetPricePeriod } from './subnet-discover';
export { STORAGE_KEYS } from './storage-keys';

/** UI-only review invitation preferences in extension-origin localStorage. */
export const REVIEW_PROMPT_STORAGE_KEY = 'tao_wallet_review_prompt';
export const PASSKEY_OFFER_CLOSED_KEY = 'tao_wallet_passkey_offer_closed';
export const PASSKEY_PROMPT_UP_KEY = 'tao_wallet_passkey_prompt_up';
export const REVIEW_PROMPT_SUCCESS_INTERVAL = 3;

// Session storage keys: memory-backed, not written to disk, cleared on browser close.
// Used for transient sensitive data (approval request payloads, cached prices).
export const SESSION_KEYS = {
    approvalRequests: 'tao_wallet_approval_requests_v1',
    txOperations: 'tao_wallet_tx_operations_v1',
    pendingReturnRoute: 'tao_wallet_pending_return_route_v1',
    taoPrice: 'tao_wallet_tao_price_v1',
    unlockLockout: 'tao_wallet_unlock_lockout_v1',
    unlockSession: 'tao_wallet_unlock_session_v1',
    passwordRememberedAt: 'tao_wallet_password_remembered_at',
    lastNetwork: 'tao_wallet_last_network_v1',
    devModeExpiredNotice: 'tao_wallet_dev_mode_expired_notice',
    supportedCurrencies: 'tao_wallet_supported_currencies_v1',
    deferredAnnouncements: 'tao_wallet_deferred_announcements_v1',
    deferredMultisigCallData: 'tao_wallet_deferred_multisig_call_data_v1',
    deferredPureProxies: 'tao_wallet_deferred_pure_proxies_v1',
    callMeanings: 'tao_wallet_call_meanings_v1',
} as const;

export const PENDING_RETURN_ROUTE_TTL_MS = 30_000;

export const DEFAULT_CRYPTO_TYPE: AccountType = CRYPTO_TYPE.sr25519;

export const CRYPTO_TYPE_OPTIONS: readonly { value: AccountType; label: string }[] = [
    { value: CRYPTO_TYPE.sr25519, label: CRYPTO_TYPE.sr25519 },
    { value: CRYPTO_TYPE.ed25519, label: CRYPTO_TYPE.ed25519 },
] as const;

export const BITTENSOR_SS58_PREFIX = 42;
export const RAO_PER_TAO = 1_000_000_000;
/** Every TAO there will be: no price nor cost reaches it, and a caller without a limit sends more. */
export const TAO_SUPPLY_RAO = 21_000_000n * BigInt(RAO_PER_TAO);

/** A pool's fee rate is a share of this. */
export const POOL_FEE_SCALE = 65_535n;
/** What a pool without a rate of its own keeps, out of `POOL_FEE_SCALE`. */
export const DEFAULT_POOL_FEE_RATE = 33;
export const TAO_DECIMALS = 9;

export const METADATA_HASH_TOKEN_SYMBOL = 'TAO';

/** Canonical display metadata for the root subnet (netuid 0). */
export const ROOT_SUBNET = {
    netuid: 0,
    name: 'Root subnet',
    tokenName: 'TAO',
    tokenSymbol: '\u03C4',
} as const;

/** Generic alpha token symbol for non-root subnets. */
export const ALPHA_SYMBOL = '\u03B1';

export const METADATA_HASH_DECIMALS = 9;

export const DEFAULT_AUTO_LOCK_MINUTES = 15;
export const DEFAULT_FIAT_CURRENCY = 'usd';

/** A relay service that signs and pays the MEV Shield wrapper, paid `feeRao` to `feeRecipient` inside the batch it relays. */
export interface ExternalRelayService {
    submitUrl: string;
    feeRecipient: string;
    feeRao: string;
}

/** None ships with this build: MEV Shield is signed by the account itself or by a personal relay account. */
export const EXTERNAL_RELAY: ExternalRelayService | null = null;

/** Fallback fee reserve when RPC estimate is unavailable (0.0005 TAO). */
export const FEE_RESERVE_FALLBACK_RAO = 500_000;

/** Probe stake amount (1 TAO) for form-side estimate_stake_fee; extrinsic fee is largely amount-independent. */
export const STAKE_FEE_ESTIMATE_PROBE_RAO = '1000000000';

/** Minimum relay balance for wrapper fee coverage (0.0001 TAO). */
export const MIN_RELAY_BALANCE_RAO = 100_000;

/** Bound fee convergence across SCALE compact amount/length widths. */
export const MEV_FEE_QUOTE_MAX_ITERATIONS = 8;

/** Recent blocks read for a receipt that does not say where its transaction may be. */
export const INNER_TX_SCAN_BLOCKS = 3;

/** How often the next block is looked for while an order is followed. */
export const INNER_TX_LOOK_MS = 3_000;

/** How long to wait for that block: past it, a node that stopped answering leaves the outcome unknown. */
export const INNER_TX_WAIT_MS = 60_000;

/** Delay before closing the popup after handing off to the side panel, so the panel can open first. */
export const SIDEPANEL_HANDOFF_CLOSE_MS = 80;
export const POPUP_UI_PATH = 'ui/popup/index.html';
export const SIDEPANEL_UI_PATH = 'ui/sidepanel/index.html';
export const TAB_UI_PATH = 'ui/tab/index.html';

export const PENDING_REQUEST_TTL_MS = 10 * 60 * 1000;
/** How long a call keeps the meaning it was last read with: far longer than any review of it stays open. */
export const CALL_MEANING_TTL_MS = 60 * 60 * 1000;
export const RESOLVED_REQUEST_TTL_MS = 5 * 60 * 1000;
export const LEDGER_APPROVAL_TIMEOUT_MS = 2 * 60 * 1000;
export const SOFTWARE_SIGNING_TIMEOUT_MS = 30_000;
export const PASSKEY_AUTH_TIMEOUT_MS = 30_000;
export const PASSKEY_TAB_TIMEOUT_MS = 120_000;
export const PASSKEY_TAB_CREATE_TIMEOUT_MS = 60_000;
export const PASSKEY_TAB_EVAL_TIMEOUT_MS = 60_000;
export const TX_OPERATION_PENDING_TTL_MS = 15 * 60 * 1000;
export const TX_OPERATION_RESOLVED_TTL_MS = 5 * 60 * 1000;
export const TX_INCLUSION_TIMEOUT_MS = 2 * 60 * 1000;
export const RPC_TIMEOUT_MS = 30_000;
/** Time before a screen asks again for what its node did not give. */
export const READ_AGAIN_MS = 5_000;
/** How long the popup waits for the answer to a message. */
export const POPUP_ANSWER_TIMEOUT_MS = RPC_TIMEOUT_MS * 3;
/** How long an order may take to be sent once a person has asked for it: less than the popup waits. */
export const ORDER_TIME_MS = RPC_TIMEOUT_MS * 2;
export const WS_CONNECT_TIMEOUT_MS = 10_000;
export const LATENCY_MEASURE_TIMEOUT_MS = 12_000;
export const LATENCY_THRESHOLD_GOOD_MS = 200;
export const LATENCY_THRESHOLD_WARN_MS = 500;
export const TX_NOTIFY_RATE_LIMIT_WINDOW_MS = 10_000;
export const TX_NOTIFY_RATE_LIMIT_MAX_EVENTS = 30;
export const REGULAR_PROXY_SYNC_TTL_MS = 5 * 60 * 1000;
export const REGULAR_PROXY_SYNC_CONCURRENCY = 4;
/** TTL after a successful full-map delegate proxy discovery scan. */
export const DELEGATE_PROXY_DISCOVERY_TTL_MS = 30 * 60 * 1000;
/** Cooldown after a failed delegate proxy discovery attempt. */
export const DELEGATE_PROXY_DISCOVERY_FAILURE_TTL_MS = 5 * 60 * 1000;
export const DELEGATE_PROXY_DISCOVERY_PAGE_SIZE = 500;
export const DELEGATE_PROXY_DISCOVERY_STORAGE_BATCH = 50;

/** Max parallel per-account chain reads during a pending reconcile pass. */
export const PENDING_RECONCILE_CONCURRENCY = 3;

export const LEDGER_SIGNING_BUFFER_MS = 30_000;
export const QR_SIGNING_TIMEOUT_MS = 5 * 60 * 1000;
export const RELAY_SIGNING_GATE_TIMEOUT_MS = 5 * 60 * 1000;
export const QR_HASH_THRESHOLD = 5000;

/** Wallet backup over a series of QR codes: frame header `tawbqr:<version>:...`, read by the mobile app. */
export const QR_TRANSFER_PREFIX = 'tawbqr';
export const QR_TRANSFER_VERSION = 1;
/** The digest each frame names its message by (WebCrypto's name for SHA-256). */
export const QR_TRANSFER_HASH_ALGORITHM = 'SHA-256';
/** Sanity ceilings the mobile collector enforces (not a backup budget): a larger series would be dropped there. */
export const QR_TRANSFER_MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
export const QR_TRANSFER_MAX_FRAMES = 16_384;
/**
 * How the backup series is shown. Bytes per frame, error correction and module size keep each code
 * sparser than the animated signing QR that Polkadot Vault already reads off this screen (1024-byte
 * frames, level L). Frames change as fast as the metadata QR Vault reads (67 ms, about 15 per second):
 * the phone takes parts in any order, so a missed frame costs one more short loop, not a restart.
 * One QR version for the whole series, integer pixels per module.
 */
export const QR_TRANSFER_CHUNK_BYTES = 512;
/**
 * One account goes in smaller frames: its QR (version 14, 243 px) leaves the sheet room for its
 * texts and actions inside the 600 px popup. The size of a module stays the same; a few more
 * frames loop in a fraction of a second, and the phone takes any chunk size.
 */
export const ACCOUNT_TRANSFER_CHUNK_BYTES = 256;
export const QR_TRANSFER_FRAME_INTERVAL_MS = 67;
/**
 * The interval when the system asks for reduced motion (as `ParticleNetwork` honours it): fewer
 * than three changes a second. The phone still collects every part, only over a longer loop.
 */
export const QR_TRANSFER_REDUCED_MOTION_INTERVAL_MS = 400;
export const QR_TRANSFER_ERROR_CORRECTION = 'L';
export const QR_TRANSFER_MODULE_PX = 3;
export const QR_TRANSFER_QUIET_ZONE_MODULES = 4;
/**
 * One account sent to the mobile app: the backup envelope's shape under its own format, sealed
 * with a one-time confirmation code instead of a password. The code is digits only — typed on the
 * phone's keypad, shown here in groups — and long enough that a recorded QR cannot be opened by
 * guessing it.
 */
export const ACCOUNT_TRANSFER_FORMAT = 'taoapp-account-transfer';
export const TRANSFER_CODE_DIGITS = 16;
export const TRANSFER_CODE_GROUP = 4;
/**
 * A multisig's shared setup sent to the mobile app as QR codes: the envelope carries the
 * `taomsig:v1:` string exactly as Copy gives it. It stays sealed with its own passphrase, which
 * travels apart (docs/technical/qr-transfer.md).
 */
export const MULTISIG_SETUP_QR_FORMAT = 'taoapp-multisig-setup';
export const MULTISIG_SETUP_QR_VERSION = 1;

export const INNER_ERA_PERIOD = 16;
export const WRAPPER_ERA_PERIOD = 8;
/** The block that takes the wrapper, then the one that opens it: the inner order must outlive both. */
export const MEV_EXECUTION_BLOCKS = 2;

export const SIGN_RATE_LIMIT_MAX_REQUESTS = 10;
export const SIGN_RATE_LIMIT_WINDOW_MS = 60_000;

export const UNLOCK_LOCKOUT_TIERS = [
    { minAttempts: 20, lockMs: 30 * 60_000 },
    { minAttempts: 10, lockMs: 5 * 60_000 },
    { minAttempts: 5, lockMs: 30_000 },
] as const;
export const MAX_U64 = '18446744073709551615';

export const AUTO_LOCK_ALARM_NAME = 'tao_wallet_auto_lock';
export const DEV_MODE_ALARM_NAME = 'tao_wallet_dev_mode_expire';
export const DEV_MODE_NETWORK_SWITCH_ALARM_NAME = 'tao_wallet_dev_mode_network_switch';
export const DEV_MODE_NETWORK_SWITCH_DELAY_MINUTES = 1;
export const PENDING_RECONCILE_ALARM_NAME = 'tao_wallet_pending_reconcile';
export const PERMISSION_RECONCILE_ALARM_NAME = 'tao_wallet_permission_reconcile';
/** Pre-rename alarm name; cleared once on install/startup so it stops firing into a no-op. */
export const LEGACY_ANNOUNCEMENT_CHECK_ALARM_NAME = 'tao_wallet_announcement_check';
/** Single cadence for backend pending reconciliation (announcements + multisig). */
export const PENDING_RECONCILE_INTERVAL_MINUTES = 1;
/** Passive reconcile triggers (screen opens, alarms) are skipped within this window after a successful pass. */
export const RECONCILE_PASSIVE_COOLDOWN_MS = 10_000;
/** Grace window during which a locally-completed multisig op stays hidden from the snapshot. */
export const MULTISIG_OP_OPTIMISTIC_REMOVAL_GRACE_MS = PENDING_RECONCILE_INTERVAL_MINUTES * 60_000 * 2;
/**
 * as_multi max_weight for opening approvals. The multisig pallet adds max_weight to the declared
 * (prepaid) weight but checks it only when the call executes, so opening approvals send zero.
 * Verified on RaoFoundation polkadot-sdk cacb431 (pallet-multisig as_multi weight and operate).
 */
export const MULTISIG_OPENING_MAX_WEIGHT = { refTime: 0, proofSize: 0 } as const;
export const ANNOUNCEMENT_GRACE_PERIOD_MS = 10 * 60 * 1000; // 10 minutes
/** Max scheduled chain refreshes after countdown hits zero while status stays pending. */
export const ANNOUNCEMENT_COUNTDOWN_MAX_RETRIES = 2;
export const DEFAULT_BLOCK_TIME_SECONDS = 12;
export const POST_EXECUTE_SYNC_DELAY_MS = 3_000;
export const CHAIN_ERROR_PREFIX = 'Transaction failed on-chain:';
export const UNKNOWN_CALL_DESCRIPTION = 'Unknown call';
export const NOTIFICATION_TITLE = 'Taoswap Wallet';
export const NOTIFICATION_ID_ANNOUNCEMENT_READY = 'ann-ready';
export const NOTIFICATION_ID_ANNOUNCEMENT_FOUND = 'ann-found';
export const NOTIFICATION_ID_DEV_MODE_EXPIRED = 'dev-mode-expired';
export const NOTIFICATION_BODY_DEV_MODE_EXPIRED = 'Developer Mode was automatically disabled.';
export const DEFAULT_DEV_MODE_AUTO_DISABLE_HOURS = 4;
export const MAX_SIGN_RAW_BYTES = 16 * 1024;
export const MAX_SIGN_PAYLOAD_METHOD_BYTES = 64 * 1024;
export const MAX_SIGNED_EXTENSIONS = 32;

export const PAGE_RPC_METHODS: ReadonlySet<PageRpcMethod> = new Set([
    'wallet_enable',
    'wallet_getAccounts',
    'wallet_signRaw',
    'wallet_signPayload',
    'wallet_pollRequest',
    'wallet_notify_tx_submitted',
    'wallet_disconnect',
    'wallet_disconnectAccounts',
]);

export const BITTENSOR_SIGNED_EXTENSIONS_ALLOWLIST: ReadonlySet<string> = new Set([
    'CheckNonZeroSender',
    'CheckSpecVersion',
    'CheckTxVersion',
    'CheckGenesis',
    'CheckMortality',
    'CheckNonce',
    'CheckShieldedTxValidity',
    'CheckWeight',
    'ChargeTransactionPayment',
    'SudoTransactionExtension',
    'SubtensorTransactionExtension',
    'DrandPriority',
    'CheckPqBinding',
    'CheckMetadataHash',
]);

export const FINNEY_GENESIS_HASH = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
export const TESTNET_GENESIS_HASH = '0x8f9cf856bf558a14440e75569c9e58594757048d7b3a84b5d25f6bd978263105';
/** Genesis hashes whose network-scoped data is preserved in backups. */
export const KNOWN_GENESIS_HASHES: ReadonlySet<string> = new Set([FINNEY_GENESIS_HASH, TESTNET_GENESIS_HASH]);

export interface NetworkPreset {
    id: string;
    label: string;
    rpcEndpoint: string;
    genesisHash: string;
    chainId: string;
}

export const NETWORK_PRESETS: NetworkPreset[] = [
    {
        id: 'finney',
        label: 'OTF',
        rpcEndpoint: 'wss://entrypoint-finney.opentensor.ai:443',
        genesisHash: FINNEY_GENESIS_HASH,
        chainId: 'bittensor-finney',
    },
    {
        id: 'archive',
        label: 'Archive (OTF)',
        rpcEndpoint: 'wss://archive.chain.opentensor.ai:443',
        genesisHash: FINNEY_GENESIS_HASH,
        chainId: 'bittensor-finney',
    },
    {
        id: 'archive-kusanagi',
        label: 'Archive (Kusanagi)',
        rpcEndpoint: 'wss://archive.kusanagi.ventures',
        genesisHash: FINNEY_GENESIS_HASH,
        chainId: 'bittensor-finney',
    },
    {
        id: 'testnet',
        label: 'Testnet',
        rpcEndpoint: 'wss://test.finney.opentensor.ai:443',
        genesisHash: TESTNET_GENESIS_HASH,
        chainId: 'bittensor-testnet',
    },
];

export const DEFAULT_NETWORK: NetworkConfig = {
    name: 'OTF',
    rpcEndpoint: NETWORK_PRESETS[0].rpcEndpoint,
    genesisHash: FINNEY_GENESIS_HASH,
    chainId: 'bittensor-finney',
};

export function getNetworkPreset(rpcEndpoint: string): NetworkPreset | null {
    return NETWORK_PRESETS.find((p) => p.rpcEndpoint === rpcEndpoint) ?? null;
}

export function getNetworkDisplayName(rpcEndpoint: string): string {
    const preset = getNetworkPreset(rpcEndpoint);
    return preset ? preset.label : 'Custom';
}

/** A chain is known by its genesis, whatever endpoint serves it. */
export function getNetworkChainLabel(genesisHash: string): string {
    if (genesisHash === FINNEY_GENESIS_HASH) return 'Finney';
    if (genesisHash === TESTNET_GENESIS_HASH) return 'Testnet';
    return 'Custom';
}

/** Testnet and Custom RPC are only selectable when Developer Mode is on (Settings → Network UI). */
export function presetRequiresDeveloperMode(presetId: string): boolean {
    return presetId === 'testnet' || presetId === 'custom';
}

/** Returns true when the given RPC endpoint is only reachable with Developer Mode enabled. */
export function endpointRequiresDevMode(rpcEndpoint: string): boolean {
    const preset = getNetworkPreset(rpcEndpoint);
    return preset === null || presetRequiresDeveloperMode(preset.id);
}

export const DEV_MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';

export interface DevAccountDef {
    name: string;
    label: string;
    address: string;
}

export const DEV_ACCOUNTS: readonly DevAccountDef[] = [
    { name: 'alice', label: 'Alice', address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY' },
    { name: 'bob', label: 'Bob', address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty' },
    { name: 'charlie', label: 'Charlie', address: '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y' },
    { name: 'dave', label: 'Dave', address: '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy' },
    { name: 'eve', label: 'Eve', address: '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw' },
] as const;

export const DEV_ACCOUNTS_STORAGE_KEY = 'tao_wallet_enabled_dev_accounts';

export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';

export const APPROVAL_KIND_LABEL: Record<string, string> = {
    connect: 'Connect',
    sign_raw: 'Sign message',
    sign_payload: 'Sign transaction',
};

export const AUTHENTICATOR_TYPE = {
    PLATFORM: 'platform',
    CROSS_PLATFORM: 'cross-platform',
} as const;

export type AuthenticatorType = (typeof AUTHENTICATOR_TYPE)[keyof typeof AUTHENTICATOR_TYPE];

/** What stands for the password, under the name that the user's device gives it. */
export function passkeyMethodName(type?: AuthenticatorType | null): string {
    if (type === AUTHENTICATOR_TYPE.CROSS_PLATFORM) return i18n.t('auth:method.securityKey');
    const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
    if (ua.includes('Mac')) return 'Touch ID';
    if (ua.includes('Windows')) return 'Windows Hello';
    return i18n.t('auth:method.passkey');
}

export const AUTH_COPY = {
    get divider() {
        return i18n.t('auth:divider');
    },
    get dividerNoPasskey() {
        return i18n.t('auth:dividerNoPasskey');
    },
    get verifying() {
        return i18n.t('auth:verifying');
    },
    get verifyingCountdown() {
        return i18n.t('auth:verifyingCountdown');
    },
    get verifyingInTab() {
        return i18n.t('auth:verifyingInTab');
    },
    get passkeyTimedOut() {
        return i18n.t('auth:passkeyTimedOut');
    },
    get passkeyFailed() {
        return i18n.t('auth:passkeyFailed');
    },
    get defaultPlaceholder() {
        return i18n.t('auth:defaultPlaceholder');
    },
    get unlockPlaceholder() {
        return i18n.t('auth:unlockPlaceholder');
    },
    get incorrectPassword() {
        return i18n.t('auth:incorrectPassword');
    },
    get unlockFailed() {
        return i18n.t('auth:unlockFailed');
    },
    get tooManyAttempts() {
        return i18n.t('auth:tooManyAttempts');
    },
    get setupCancelled() {
        return i18n.t('auth:setupCancelled');
    },
    get enableFailed() {
        return i18n.t('auth:enableFailed');
    },
    get reconfigureFailed() {
        return i18n.t('auth:reconfigureFailed');
    },
    get disableFailed() {
        return i18n.t('auth:disableFailed');
    },
};

export const PASSKEY_ERROR = {
    get creationCancelled() {
        return i18n.t('auth:passkey.creationCancelled');
    },
    get verificationCancelled() {
        return i18n.t('auth:passkey.verificationCancelled');
    },
    get verificationFailed() {
        return i18n.t('auth:passkey.verificationFailed');
    },
    get setupCancelled() {
        return i18n.t('auth:passkey.setupCancelled');
    },
    get setupFailed() {
        return i18n.t('auth:passkey.setupFailed');
    },
    get tabOpenFailed() {
        return i18n.t('auth:passkey.tabOpenFailed');
    },
    get unlockFailed() {
        return i18n.t('auth:passkey.unlockFailed');
    },
};

/** Shake animation duration (ms), must match CSS `animation: shake 0.4s` in global.css */
export const SHAKE_DURATION_MS = 400;

/** In-memory TTL for cached subnet metadata (5 minutes). */
export const SUBNET_METADATA_TTL_MS = 5 * 60 * 1000;

/** Disk TTL for persisted subnet metadata (1 hour). */
export const SUBNET_METADATA_DISK_TTL_MS = 60 * 60 * 1000;

/** Disk TTL for persisted Substrate chain metadata (7 days). */
export const CHAIN_METADATA_DISK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** TTL for cached runtime proxy filter metadata (5 minutes). */
export const PROXY_FILTER_CACHE_TTL_MS = 5 * 60 * 1000;

/** Canonical polkadot.js pallet name for SubtensorModule extrinsics. */
export const SUBTENSOR_MODULE_PALLET = 'subtensorModule' as const;

/**
 * Slowest poll for the approval window, and its fallback when the network's block time is unknown.
 * Nothing the window watches for — a plan recompute, a delegate change — moves faster than a block,
 * so the live interval follows `blockTimeSeconds` from the wallet state, clamped to this ceiling so
 * a slow chain still updates the screen at a human pace.
 */
export const APPROVAL_PROXY_PLAN_POLL_MS = 12_000;
/** Fastest poll for the approval window: a dev chain's sub-second blocks must not become a hammer. */
export const APPROVAL_PROXY_PLAN_POLL_MIN_MS = 2_000;
/** Seconds to milliseconds, for intervals derived from chain timings. */
export const MS_PER_SECOND = 1_000;
/**
 * Least time between chain refreshes while an approval sits on a blocked signing plan. The window
 * polls every {@link APPROVAL_PROXY_PLAN_POLL_MS} for up to the request TTL, so an unthrottled
 * refresh would query the chain hundreds of times for one request.
 */
export const APPROVAL_INCOMPLETE_PLAN_REFRESH_MIN_MS = 10_000;

/** Default slippage tolerance for staking operations (%). */
export const DEFAULT_SLIPPAGE_PERCENT = 0.1;

/** How much less than reviewed a claim of root dividends may pay when it is signed (%): the chain takes no minimum. */
export const CLAIM_TOLERANCE_PERCENT = 1;

/** How far the network fee may rise between a review and its signature (%): the chain moves it by less than 0.4% a block. */
export const FEE_RISE_PERCENT = 10;

/** Minimum allowed custom slippage tolerance (%). */
export const MIN_SLIPPAGE_PERCENT = 0.1;

/** Maximum allowed custom slippage tolerance (%). */
export const MAX_SLIPPAGE_PERCENT = 10;

/** Preset options for slippage tolerance UI. */
export const SLIPPAGE_PRESETS = [0.1, 0.5, 1, 3] as const;

/** Decimal precision for displaying slippage deviation percentages. */
export const SLIPPAGE_DECIMALS = 2;

/** Polling interval (ms) for alpha price refresh in the staking UI. */
export const ALPHA_PRICE_POLL_MS = 30_000;

/** Debounce delay (ms) for swap simulation calls in the staking UI. */
export const SIMULATE_DEBOUNCE_MS = 300;

/** Debounce delay (ms) before deriving an address from mnemonic/secret input. */
export const DERIVE_ADDRESS_DEBOUNCE_MS = 400;

/** In-memory TTL for cached validator/delegate data (15 minutes). */
export const VALIDATOR_CACHE_TTL_MS = 15 * 60 * 1000;

/** In-memory TTL for cached validator identity names (24 hours). */
export const VALIDATOR_NAME_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** Kusanagi's validator hotkey, recommended on Finney: it validates on nearly every subnet, as taoswap.org's default. */
export const RECOMMENDED_VALIDATOR = '5CszMVts9ueMUSKdAwLFSLT7u4oyxN7fUBpo8Z3ETw1ggMUV';

/** Display label for the recommended validator shown in the UI. */
export const RECOMMENDED_VALIDATOR_LABEL = 'Kusanagi';

interface RecommendedIdentity {
    name: string;
    hotkey: string;
    coldkey: string;
    /** Accounts of theirs that neither key names on chain. */
    others?: string[];
}

/** The validators that every Taoswap product recommends, and Taoswap, by their names on chain. */
export const RECOMMENDED_IDENTITIES: readonly RecommendedIdentity[] = [
    {
        name: 'Kusanagi',
        hotkey: RECOMMENDED_VALIDATOR,
        coldkey: '5CqsgERpW6dJn4AtTkfckcUd7Ab6JNVa2Hb2MhyjApYVXMUV',
    },
    {
        name: 'Taoswap',
        hotkey: RECOMMENDED_VALIDATOR,
        coldkey: '5CqsgERpW6dJn4AtTkfckcUd7Ab6JNVa2Hb2MhyjApYVXMUV',
    },
    {
        name: 'Opentensor Foundation',
        hotkey: '5G3wMP3g3d775hauwmAZioYFVZYnvw6eY46wkFy8hEWD5KP3',
        coldkey: '5EBuUXD6eXSSWVaT1NqaUQoAACUkAmEogzAfPQvDXTEQZ8Ff',
    },
    {
        name: 'Kraken',
        hotkey: '5Ckaoft1B1CQ9zBV2FLVju4KPuMQzJVn7QUf3JeTvTq1uUes',
        coldkey: '5FHxxe8ZKYaNmGcSLdG5ekxXeZDhQnk9cbpHdsJW8RunGpSs',
        others: [
            '5E2b2DcMd5W8MBhzTCFt63t2ZEN8RsRgL7oDd7BFYL9aMQux',
            '5C5FQQSfuxgJc5sHjjAL9RKAzR98qqCV2YN5xAm2wVf1ctGR',
        ],
    },
];

/** Polkadot Vault badge display — two uppercase lines for account cards. */
export const POLKADOT_VAULT_BADGE = {
    lines: ['POLKADOT', 'VAULT'] as const,
    label: 'POLKADOT VAULT',
} as const;

/** Account signer kinds that cannot serve as a personal relay. */
export const RELAY_EXCLUDED_KINDS: ReadonlySet<string> = new Set([
    KIND.watch_only,
    KIND.multisig,
    KIND.pure_proxy,
    KIND.proxy,
    KIND.pure_proxy_setup,
    KIND.pure,
]);

/** Chrome port name used by StateBroadcaster for reactive state pushes. */
export const STATE_PORT_NAME = 'tao-wallet-state';

/** Fallback poll interval (ms) for popup get_state when port push is active. */
export const STATE_POLL_FALLBACK_MS = 30_000;
/** Delay (ms) before the popup asks again for a state that failed to load. */
export const STATE_OPEN_RETRY_MS = 1_000;

/** Delay (ms) before reconnecting the state subscription port after disconnect. */
export const STATE_PORT_RECONNECT_MS = 2_000;

/** Timeout (ms) for approval preflight chain queries per pure proxy address. */
export const APPROVAL_PREFLIGHT_TIMEOUT_MS = 8_000;
export const DAPP_REQUEST_EXPIRED_ERROR = 'Request expired.';
export const INVALID_OR_AMBIGUOUS_ACCOUNT_SELECTION_ERROR = 'Invalid or ambiguous account selection.';

/** How many characters to show at the start/end of a hash in result screens. */
export const HASH_DISPLAY = { truncateHead: 10, truncateTail: 10 } as const;

/** Icon size (px) for operation result screens. */
export const RESULT_ICON_SIZE = 24;

/**
 * Chain event carrying the actual fee paid for an extrinsic.
 * Verified on Finney (node-subtensor spec 424): `transactionPayment.TransactionFeePaid`
 * with data `[who: AccountId32, actualFee: u64, tip: u64]` — emitted for both
 * successful and failed extrinsics; `actualFee` is post-refund (authoritative).
 */
export const FEE_PAID_EVENT = { section: 'transactionPayment', method: 'TransactionFeePaid' } as const;

/** Named data field of `TransactionFeePaid` carrying the post-refund fee (Substrate metadata, snake_case). */
export const FEE_PAID_ACTUAL_FEE_FIELD = 'actual_fee';

/**
 * Chain event emitted when a pure proxy is created: `proxy.PureCreated`
 * with named data fields (Substrate metadata, snake_case):
 * `pure`, `who`, `proxy_type` (enum variant), `disambiguation_index` (u16).
 */
export const PURE_CREATED_EVENT = { section: 'proxy', method: 'PureCreated' } as const;

/** frame_system event section — its per-extrinsic bookkeeping events are collapsed by default. */
export const SYSTEM_EVENT_SECTION = 'system';
export const EXTRINSIC_FAILED_EVENT = 'ExtrinsicFailed';

/** TTL for current subnet prices cache (15 minutes). */
export const SUBNET_PRICES_CURRENT_TTL_MS = 15 * 60 * 1000;

/** Storage key prefixes for subnet price caches (per genesisHash). */
export const PRICE_CACHE_KEYS = {
    historical: (genesisHash: string, period: SubnetPricePeriod) =>
        `subnet_prices_historical_v2_${genesisHash}_${period}`,
} as const;

/** Default archive endpoint for historical RPC queries (Finney only). */
export const DEFAULT_ARCHIVE_ENDPOINT = 'wss://archive.chain.opentensor.ai:443';

/** Another node of the chain that `rpcEndpoint` serves, or null when the wallet knows none. */
export function getOtherNode(rpcEndpoint: string, genesisHash: string): OtherNode | null {
    if (genesisHash.toLowerCase() !== FINNEY_GENESIS_HASH) return null;
    if (rpcEndpoint === DEFAULT_ARCHIVE_ENDPOINT)
        return { endpoint: DEFAULT_NETWORK.rpcEndpoint, isSameOperator: true };
    return { endpoint: DEFAULT_ARCHIVE_ENDPOINT, isSameOperator: rpcEndpoint === DEFAULT_NETWORK.rpcEndpoint };
}

export interface OtherNode {
    endpoint: string;
    /** Who runs it runs the node in use too, and sees its accounts already. */
    isSameOperator: boolean;
}

/** How long an order waits for what the other node says of an earlier one. */
export const OTHER_NODE_WAIT_MS = 5_000;

/** How long before each look for a block on the other node, which may be a block late. */
export const OTHER_NODE_LOOKS_MS = [0, 6_000, 12_000];

/** Archive endpoints that support historical block queries. */
export const ARCHIVE_ENDPOINTS = new Set(['wss://archive.chain.opentensor.ai:443', 'wss://archive.kusanagi.ventures']);

/** TTL for subnet detail cache (5 minutes). */
export const SUBNET_DETAIL_CACHE_TTL_MS = 5 * 60 * 1000;

/** Storage key for per-subnet detail cache. */
export const SUBNET_DETAIL_CACHE_KEY = (genesisHash: string, netuid: number) =>
    `subnet_detail_${genesisHash}_${netuid}`;

/** Storage key for staking account picker filter toggles (not backed up). */
export const STAKING_ACCOUNT_FILTERS_KEY = 'staking_account_picker_filters';

/** Storage key for subnet picker "staked only" toggle (not backed up). */
export const STAKING_SUBNET_STAKED_KEY = 'staking_subnet_picker_staked';

/** Storage key for the staked positions "skip dust" toggle (not backed up). */
export const STAKING_POSITIONS_FILTERS_KEY = 'staking_positions_filters';

/**
 * Fallback for the chain's minimum stake, in rao.
 *
 * The wallet reads `InitialMinStake` from runtime metadata and that value always wins. This is
 * what it falls back to before the first successful chain sync, or while the endpoint is
 * unreachable: without it the dust rule silently judges nothing and every leftover is shown as a
 * position. Subtensor's runtime has set `SubtensorInitialMinStake` to 2_000_000 rao, 0.002 TAO.
 */
export const DEFAULT_MIN_STAKE_RAO = '2000000';

/** TTL for persisted picker filter preferences (24 hours). */
export const PICKER_FILTER_TTL_MS = 24 * 60 * 60 * 1000;

/** Storage key for the persistent negative cache of on-chain subnet and owner image URLs that failed to load. */
export const FAILED_LOGO_URLS_KEY = 'failed_logo_urls';

/** TTL for failed on-chain image URL entries: a logo fixed on chain comes back within hours, not a day. */
export const FAILED_LOGO_URL_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * Minimum string length for a potentially valid SCALE-encoded call data hex.
 * A call is at least 2 bytes (pallet index + call variant index) → 4 hex chars + "0x" prefix = 6.
 */
export const MIN_CALL_DATA_HEX_LEN = 6;

/** Returns true when `hex` looks like a structurally plausible SCALE-encoded call data string. */
export function isPlausibleCallDataHex(hex: string): boolean {
    return hex.startsWith('0x') && hex.length >= MIN_CALL_DATA_HEX_LEN && hex.length % 2 === 0;
}

/** Exact integer and metadata bounds at the SDK signing boundary. */
export const SDK_U64_MAX = (1n << 64n) - 1n;
export const SDK_U32_MAX = (1n << 32n) - 1n;
export const SDK_U128_LIMIT = 1n << 128n;
export const SDK_INITIAL_GENERATION = 0n;
export const SDK_EXTRINSIC_VERSION = 4;
export const SDK_METADATA_HASH_DISABLED = 0;
export const SDK_METADATA_HASH_ENABLED = 1;

/** Active storage and compatible legacy export plaintext versions; cipher remains v1. */
export const VAULT_PLAINTEXT_VERSION = 2;
export const LEGACY_VAULT_PLAINTEXT_VERSION = 1;
export const PQ_MNEMONIC_WORDS = 24;

/** SCALE u64 generation field in pinned HashedAccounts registration records. */
export const SDK_GENERATION_BYTES = 8;
export const SDK_PQ_MESSAGE_UNSUPPORTED = 'Post-quantum arbitrary message signing is not supported.';
