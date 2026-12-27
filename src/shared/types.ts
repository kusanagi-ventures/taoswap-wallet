/**
 * Shared domain types: vault, accounts, dApp RPC, approvals, Ledger, and tx operations.
 */
import type { CryptoProfile, Recovery } from '../domain/subtensor-crypto/types';
import type { AuthenticatorType } from './constants';
import type { LendingAmountName, LendingCallName, LendingSide } from './lending';
import type { OrderSummary } from './order-summary';
import type { TranslatableString } from './translatable';

export const KIND = {
    software: 'software',
    ledger: 'ledger',
    qr_signer: 'qr_signer',
    multisig: 'multisig',
    pure_proxy: 'pure_proxy',
    watch_only: 'watch_only',
    dev: 'dev',
    proxy: 'proxy',
    pure_proxy_setup: 'pure_proxy_setup',
    direct: 'direct',
    pure: 'pure',
} as const;

/** Account crypto profile. Hardware and legacy keypairs use only LegacyAccountType. */
export type LegacyAccountType = 'sr25519' | 'ed25519';
export type AccountType = LegacyAccountType | CryptoProfile;

export const CRYPTO_TYPE = {
    sr25519: 'sr25519',
    ed25519: 'ed25519',
} as const satisfies Record<string, AccountType>;

/** RPC + genesis identity for the active chain. */
export interface NetworkConfig {
    name: string;
    rpcEndpoint: string;
    genesisHash: string;
    chainId: string;
}

/** Persistent infrastructure preferences for staking operations. */
export interface StakingPreferences {
    mevShield: boolean;
    relayEnabled: boolean;
    relayMode: 'external' | 'personal';
    personalRelayAddress?: string;
    compensateRelayFee: boolean;
}

/** User preferences persisted inside the vault. */
export interface WalletSettings {
    autoLockMinutes: number;
    network: NetworkConfig;
    developerMode?: boolean;
    devModeAutoDisableHours?: number;
    devModeEnabledAt?: string;
    verboseLogging?: boolean;
    showTxCountdown?: boolean;
    stakingPreferences?: StakingPreferences;
}

/** Software-backed recovery in encrypted plaintext; never exposed in public caches. */
export type SoftwareSigner =
    | { kind: typeof KIND.software; mnemonic: string; recovery?: never }
    | { kind: typeof KIND.software; recovery: Recovery; mnemonic?: never };

/** Ledger-backed account: public key + derivation metadata. */
export interface LedgerSigner {
    kind: typeof KIND.ledger;
    publicKeyHex: string;
    derivationPath: string;
    ledgerAccountIndex: number;
    ledgerAddressOffset: number;
    ledgerDeviceName?: string;
    ledgerKeyHint?: string;
}

/** On-chain multisig account (signatories + threshold). */
export interface MultisigSigner {
    kind: typeof KIND.multisig;
    signatories: string[];
    threshold: number;
}

/** Pure proxy discriminator tag (meta stored in networkData). */
export interface PureProxySigner {
    kind: typeof KIND.pure_proxy;
}

/** Watch-only placeholder (no signing material). */
export interface WatchOnlySigner {
    kind: typeof KIND.watch_only;
}

/** Deterministic dev/test account (developer mode). */
export interface DevSigner {
    kind: typeof KIND.dev;
    name: string;
}

/** QR-based offline signer (Polkadot Vault / Parity Signer). */
export interface QrSignerSigner {
    kind: typeof KIND.qr_signer;
    publicKeyHex: string;
}

/** Full signer material for any account kind. */
export type AccountSigner =
    SoftwareSigner | LedgerSigner | QrSignerSigner | MultisigSigner | PureProxySigner | WatchOnlySigner | DevSigner;

/** Signer info safe to expose to UI (no mnemonics). */
export type PublicSigner =
    | { kind: typeof KIND.software }
    | LedgerSigner
    | QrSignerSigner
    | MultisigSigner
    | PureProxySigner
    | WatchOnlySigner
    | DevSigner;

/** On-chain pure proxy identity (spawner, type, creation point). */
export interface PureProxyMeta {
    spawner: string;
    proxyType: string;
    spawnerIndex: number;
    creationHeight: number;
    creationExtrinsicIndex: number;
}

/** Delegation link between a real account and a delegate (proxy or pure proxy). */
export interface ProxyRelationship {
    id: string;
    kind: typeof KIND.proxy | typeof KIND.pure_proxy;
    delegateAddress: string;
    realAddress: string;
    proxyType: string;
    delay: number;
    createdAt: string;
    verified?: boolean;
    verifiedAt?: number;
    realPaysFee: boolean;
}

/** Pure proxy delegate as read from the chain (source of truth). */
export interface PureProxyChainDelegate {
    delegate: string;
    proxyType: string;
    delay: number;
    realPaysFee: boolean;
}

export interface RegularProxyChainDelegate {
    delegate: string;
    proxyType: string;
    delay: number;
    realPaysFee: boolean;
}

/** A delayed proxy transaction announced on-chain and tracked in the vault. */
export interface PendingAnnouncement {
    id: string;
    callHash: string;
    callDataHex: string;
    description: string;
    announcedAtBlock: number;
    delay: number;
    realAddress: string;
    delegateAddress: string;
    proxyType: string;
    status: 'pending' | 'ready' | 'invalidated' | 'executed' | 'cancelled';
    createdAt: string;
    multisigAddress?: string;
    announcementDepositRao?: string;
    decodedArgs?: Array<{ name: string; value: string }>;
    confirmedOnChain?: boolean;
    mevShield?: boolean;
}

/** Data for an in-progress multisig + pure proxy onboarding operation. */
export interface PureProxySetupData {
    multisigAddress: string;
    pureAddress: string;
    meta: PureProxyMeta;
    proxyType: string;
    delay: number;
    controllerAddress: string;
}

/** Tracked multi-step operation stored in the vault. */
export interface PendingOperation {
    id: string;
    kind: typeof KIND.pure_proxy_setup;
    data: PureProxySetupData;
    createdAt: string;
}

/** One row in the vault: label, address, and signer. */
export interface VaultAccount {
    id: string;
    label: string;
    address: string;
    createdAt: string;
    pinned?: boolean;
    cryptoType?: AccountType;
    signer: AccountSigner;
}

/** Which accounts a dApp origin may use. */
export interface OriginPermission {
    origin: string;
    accountIds: string[];
    updatedAt: string;
    appName?: string;
}

/** PureProxyMeta with owning address for network-scoped storage. */
export interface PureProxyMetaEntry extends PureProxyMeta {
    address: string;
}

export interface PureProxyChainStatus {
    status: 'unknown' | 'verified' | 'not_found';
    genesisHash: string;
    checkedAt: number;
    error?: string;
}

/** Network-specific data stored per genesisHash in the vault. */
export interface NetworkScopedData {
    proxyRelationships: ProxyRelationship[];
    pendingAnnouncements: PendingAnnouncement[];
    pendingOperations: PendingOperation[];
    pureProxyMetas: PureProxyMetaEntry[];
    multisigCallDataCache?: Record<string, string>;
    announcementCallDataCache?: Record<string, string>;
    regularProxySyncCheckedAt?: Record<string, number>;
    pureProxySyncCheckedAt?: Record<string, number>;
    /** Last successful delegate-centric Proxy::Proxies map scan (ms). */
    delegateProxyDiscoveryCheckedAt?: number;
    /** Wallet signable-delegate set fingerprint at last successful discovery scan. */
    delegateProxyDiscoveryDelegateSetHash?: string;
    /** Last discovery attempt (success or failure) for failure backoff. */
    delegateProxyDiscoveryAttemptedAt?: number;
}

/** Decrypted vault snapshot: active v2, compatible legacy reader input v1. */
export interface VaultPlaintext {
    version: 1 | 2;
    updatedAt: string;
    settings: WalletSettings;
    accounts: VaultAccount[];
    permissions: Record<string, OriginPermission>;
    networkData: Record<string, NetworkScopedData>;
}

/** PBKDF2 parameters stored next to ciphertext. */
export interface KdfParams {
    algorithm: 'PBKDF2';
    hash: 'SHA-256';
    iterations: number;
    salt: string;
}

/** AES-GCM IV for vault encryption. */
export interface CipherParams {
    algorithm: 'AES-GCM';
    iv: string;
}

/** Persisted vault blob (KDF + AES-GCM ciphertext). */
export interface EncryptedVault {
    version: 1;
    updatedAt: string;
    kdf: KdfParams;
    cipher: CipherParams;
    ciphertext: string;
}

/** Exported backup file wrapper around `EncryptedVault`. */
export interface WalletBackupEnvelope {
    format: 'taoapp-wallet-backup';
    version: 1 | 2;
    createdAt: string;
    accountCount: number;
    vault: EncryptedVault;
    hint?: string;
}

/**
 * What a single-account transfer seals: the vault's account list, holding exactly one account,
 * and — for a Pure Proxy — its creation metadata on every network the vault keeps one for: without
 * it the phone could neither prove the account is a Pure Proxy nor ever destroy it.
 */
export interface AccountTransferPlaintext {
    version: 1 | 2;
    accounts: [VaultAccount];
    networkData?: Record<string, Pick<NetworkScopedData, 'pureProxyMetas'>>;
}

/** One account for the mobile app (docs/technical/qr-transfer.md), sealed with its confirmation code. */
export interface AccountTransferEnvelope {
    format: 'taoapp-account-transfer';
    version: 1 | 2;
    createdAt: string;
    accountCount: 1;
    vault: EncryptedVault;
}

/** Account exposed to dApps (`wallet_getAccounts`). */
export interface WalletAccountPublic {
    address: string;
    name: string;
    type: AccountType;
    genesisHash: string | null;
    signerKind?: string;
}

/** Cached connect info for one origin (addresses + app name). */
export interface AuthorizedSiteEntry {
    origin: string;
    accounts: WalletAccountPublic[];
    appName?: string;
    updatedAt: string;
}

/** Map origin → authorized site entry. */
export type AuthorizedSitesCache = Record<string, AuthorizedSiteEntry>;

export type CanonicalAccountId = string & {
    readonly __canonicalAccountId: unique symbol;
};

/** Account row shown in popup (no secrets). */
export interface VaultAccountPublicInfo {
    id: string;
    label: string;
    address: string;
    createdAt: string;
    pinned?: boolean;
    cryptoType?: AccountType;
    signer: PublicSigner;
}

/** Decoded keypair for software signing (sr25519 or ed25519). */
export interface AccountSigningKey {
    address: string;
    publicKey: Uint8Array;
    secretKey: Uint8Array;
    cryptoType: LegacyAccountType;
}

/** In-memory state while vault is unlocked (accounts + permissions + flat collections). */
export interface VaultUnlockedState {
    version: 1 | 2;
    updatedAt: string;
    settings: WalletSettings;
    accounts: VaultAccountPublicInfo[];
    permissions: Record<string, OriginPermission>;
    proxyRelationships: ProxyRelationship[];
    pendingAnnouncements: PendingAnnouncement[];
    pendingOperations: PendingOperation[];
    pureProxyMetas: PureProxyMetaEntry[];
    multisigCallDataCache: Record<string, string>;
    announcementCallDataCache: Record<string, string>;
}

export interface SignRawRequest {
    id?: number | string;
    address: string;
    data: string;
    type: 'bytes' | 'payload';
}

/** `wallet_signPayload` request body from a page. */
export interface SignPayloadRequest {
    id?: number | string;
    address: string;
    blockHash: string;
    blockNumber: string | number;
    era: string;
    genesisHash: string;
    method: string;
    nonce: string | number;
    specVersion: string | number;
    tip: string | number;
    transactionVersion: string | number;
    version: number;
    signedExtensions?: string[];
    assetId?: string | null;
    metadataHash?: string | null;
    mode?: number;
    withSignedTransaction?: boolean;
    payloadToSignHex?: string;
    metadataBytesHex?: string;
    /** Raw metadata hex (PAPI): set by engine, used by adapters for ExtrinsicPayload construction without ApiPromise. */
    metadataRpc?: string;
}

/** Public result shapes keep legacy responses unchanged. */
export interface AuthorizationSignResult {
    id?: number | string;
    signature: import('../domain/subtensor-crypto/types').Hex;
    signedTransaction: import('../domain/subtensor-crypto/types').Hex;
    signatureFormat: import('../domain/subtensor-crypto/types').AuthorizationFormat;
}
export interface MessageSignResult {
    id?: number | string;
    signature: import('../domain/subtensor-crypto/types').Hex;
    genesisHash: import('../domain/subtensor-crypto/types').Hex;
    signatureFormat: import('../domain/subtensor-crypto/types').MessageFormat;
}
export interface LegacyPayloadSignResult {
    id?: number | string;
    signature: string;
    signedTransaction?: string;
    signatureFormat?: undefined;
}
export interface LegacyRawSignResult {
    id?: number | string;
    signature: string;
    signatureFormat?: undefined;
}
export type PayloadSignResult = LegacyPayloadSignResult | AuthorizationSignResult;
export type RawSignResult = LegacyRawSignResult | MessageSignResult;

/** Browser support for Ledger transports. */
export interface LedgerCapabilities {
    hid: boolean;
    usb: boolean;
    ledgerSupported: boolean;
    reason?: string;
}

/** USB/HID device descriptor after enumeration. */
export interface LedgerConnectedDevice {
    vendorId: number;
    productId: number;
    productName: string;
    opened: boolean;
}

/** One derived Ledger address during account pick/import. */
export interface LedgerAccountCandidate {
    address: string;
    publicKeyHex: string;
    derivationPath: string;
    accountIndex: number;
    addressOffset: number;
    exists: boolean;
    watchOnly: boolean;
}

export const APPROVAL_KIND = {
    connect: 'connect',
    sign_raw: 'sign_raw',
    sign_payload: 'sign_payload',
} as const;

/** Approval window flow type. */
export type ApprovalRequestKind = (typeof APPROVAL_KIND)[keyof typeof APPROVAL_KIND];

/** Lifecycle of a user-visible approval. */
export type ApprovalRequestStatus = 'pending' | 'approved' | 'rejected' | 'error';

export type CallDecodeStatus = 'ok' | 'pallet_unknown' | 'method_unknown' | 'args_failed' | 'metadata_missing';

/** Payload for a connect approval. */
export interface ConnectRequestData {
    appName?: string;
    connectedAddresses?: string[];
}

/** Payload for sign-raw approval (includes optional signer hint). */
export interface SignRawRequestData {
    verificationContext?: { genesisHash: string; rpcEndpoint: string };
    request: SignRawRequest;
    signerKind?: TxSignerKind;
}

/** Payload for sign-extrinsic approval (includes optional signer hint). */
export interface SignPayloadRequestData {
    request: SignPayloadRequest;
    signerKind?: TxSignerKind;
}

/** Union of approval payloads by kind. */
export type ApprovalRequestData = ConnectRequestData | SignRawRequestData | SignPayloadRequestData;

/** Decoded transfer call fields pre-computed by the background for UI consumption. */
export interface DecodedTransferInfo {
    recipientAddress: string;
    amountTao: string;
    amountRao: string;
}

/** Decoded staking call fields pre-computed by the background for UI consumption. */
export interface DecodedStakingInfo {
    callName: string;
    label: string;
    amountTao: string;
    amountRao: string;
    hotkeyAddress: string;
    netuid: number;
    destinationHotkeyAddress?: string;
    destinationNetuid?: number;
    destinationColdkeyAddress?: string;
    /** Absent for a call that takes no limit, null for one that takes it and leaves it out. */
    limitPriceRao?: string | null;
}

/** Decoded lending call fields pre-computed by the background for UI consumption. */
export interface DecodedLendingInfo {
    callName: LendingCallName;
    netuid: number;
    /** In the order the approval shows them: an open's collateral first. */
    amounts: Array<{ name: LendingAmountName; rao: string }>;
    hotkeyAddress?: string;
    /** The account a proxy acts for: the position and its collateral are that account's, not the signer's. */
    realAddress?: string;
}

/** Pre-computed transaction description attached to approval records. */
export interface TransactionDescription {
    /** The payment or the stake the signature covers, null when it covers more than one call. */
    transfer: DecodedTransferInfo | null;
    staking: DecodedStakingInfo | null;
    /** Every lending call the signature covers, wherever it sits. */
    lending: DecodedLendingInfo[];
    mevShield: boolean;
    batchLabel: string | null;
    /** The account a proxy or a multisig acts for: what the call moves is that account's, not the signer's. */
    realAddress?: string;
}

/** What a Pure Proxy holds on chain, lost for good once it is destroyed. */
export interface PureProxyHoldings {
    address: string;
    /** Free and reserved TAO. */
    taoRao: string;
    /** Stake by subnet, in the subnet's alpha (TAO on root). */
    stakes: Array<{ netuid: number; amountRao: string }>;
    /** Shorts and longs still open. */
    lendingPositions: number;
}

/** What a partial sale leaves of a stake when it is worth too little for the chain, which then sells it too. */
export interface SweptRest {
    netuid: number;
    /** In the subnet's alpha (TAO on root). */
    amountRao: string;
    /** The least TAO the chain lets a nominator leave staked. */
    minimumRao: string;
}

/** A subnet where a call sells stake that a lock holds, in part or `isWhole`. */
export interface LockedSale {
    netuid: number;
    isWhole: boolean;
}

/** What the chain says of a limit order, for whoever is asked to sign it. */
export interface LimitOrderFacts {
    subnetName?: string;
    validatorName?: string;
    /** Whether its sale leaves next to nothing of the position. */
    sellsWholePosition: boolean;
}

/** Persisted pending approval shown in UI and approval window. */
export interface ApprovalRequestRecord {
    id: string;
    kind: ApprovalRequestKind;
    origin: string;
    /** Canonical AccountId requested by the dApp, before proxy or multisig signer resolution. */
    logicalAccountId?: CanonicalAccountId;
    status: ApprovalRequestStatus;
    approvalWindowId?: number | null;
    createdAt: number;
    updatedAt: number;
    expiresAt: number;
    data: ApprovalRequestData;
    result?: unknown;
    error?: string;
    decodedCall?: { palletName: string; callName: string | null } | null;
    callDecodeStatus?: CallDecodeStatus;
    /** The runtime that read the call: the same bytes may ask for something else once it is upgraded. */
    describedSpecVersion?: number;
    description?: TransactionDescription | null;
    proxyPlan?: import('../domain/proxy-signing-plan').ProxySigningPlan | null;
    /** Relationship ids used when `proxyPlan` was last computed. */
    proxyPlanSourceFingerprint?: string;
    conditionContext?: import('./proxy-filter').ProxyFilterCallContext | null;
    /** Where a lock holds stake that this call sells; absent until read. */
    lockedSales?: LockedSale[];
    /** What the Pure Proxies this call destroys still hold; absent until read. */
    destroyedHoldings?: PureProxyHoldings[];
    /** What its partial sales leave for the chain to sell too; absent until read. */
    sweptRests?: SweptRest[];
    /** What the chain says of its limit orders, as `limitOrdersIn` lists them; absent until read. */
    orderFacts?: LimitOrderFacts[];
}

/** Background-tracked tx operation category. */
export type TxOperationKind =
    'approval' | 'transfer' | 'stake' | 'multisig_initiate' | 'multisig_approve' | 'multisig_cancel';

/** Canonical signer kinds persisted in transaction and permission projections. */
export const TX_SIGNER_KINDS = ['ledger', 'software', 'qr_signer', 'multisig', 'watch_only'] as const;

/** Who signs this operation. */
export type TxSignerKind = (typeof TX_SIGNER_KINDS)[number];

/** High-level progress for UI banners. */
export type TxOperationPhase = 'idle' | 'waiting_user' | 'signing' | 'submitting' | 'in_block' | 'done' | 'error';

/** On-chain finality state when known. */
export type TxFinalizationStatus = 'submitted' | 'in_block' | 'finalized' | 'failed';

/** One row in the tx-operation store (transfer, multisig, etc.). */
export interface TxOperationStatus {
    /** Public registration terms retained for verification-only restart recovery. */
    registration?: { recipient: string; sponsorAddress: string; depositRao: string };
    /** Original prepared checkpoint through the mortal submission lifetime (inclusive). */
    submissionWindow?: { fromBlock: number; toBlock: number };
    dispatchOutcome?: 'success' | 'failure' | 'unknown';
    verificationContext?: { genesisHash: string; rpcEndpoint: string };
    operationId: string;
    kind: TxOperationKind;
    signerKind: TxSignerKind;
    requestId?: string;
    phase: TxOperationPhase;
    createdAt: number;
    updatedAt: number;
    deadlineAt?: number;
    message?: TranslatableString;
    txHash?: string;
    finalizationStatus?: TxFinalizationStatus;
    blockHash?: string;
    blockNumber?: string;
    error?: string;
    innerError?: string;
    viaPureProxy?: boolean;
    innerTxHash?: string;
    viaMevShield?: boolean;
    signingTarget?: 'main' | 'relay';
    totalSteps?: number;
    stepsDone?: number;
    /** When a person asked for it, in a window that was open then. */
    askedAt?: number;
    summary?: OrderSummary;
    /** A window was told how it ended. */
    isSeen?: boolean;
}

export function isTerminalTxOperationPhase(phase: TxOperationPhase): boolean {
    return phase === 'done' || phase === 'error';
}

/** One pending multisig call as returned from chain queries. */
export interface PendingMultisigOp {
    callHash: string;
    when: { height: number; index: number };
    depositRao: string;
    depositor: string;
    approvals: string[];
    callDataHex: string | null;
    decodedCall: { palletName: string; callName: string | null } | null;
    decodedProxyWrapper?: {
        realAddress: string;
        innerCall: { palletName: string; callName: string | null } | null;
    } | null;
    decodedAnnounceWrapper?: {
        realAddress: string;
        callHash: string;
        /**
         * The announced call's own bytes, when this wallet keeps them (its announcement cache, or
         * under this multisig when it opened the operation): copied to give another device the
         * call it announces, before the announcement runs.
         */
        callDataHex: string | null;
    } | null;
}

/** Coarse classification for multisig UI. */
export type MultisigOperationType =
    | 'transfer'
    | 'stake'
    | 'unstake'
    | 'transferStake'
    | 'swapStake'
    | 'raw'
    | 'kill_pure_proxy'
    | 'transfer_pure_proxy_ownership'
    | 'add_proxy_type'
    | 'revoke_proxy_type';

/** dApp permission row without internal ids. */
export interface OriginPermissionPublic {
    origin: string;
    accountAddresses: string[];
}

/** Snapshot pushed to popup/sidepanel on subscribe. */
export interface PopupState {
    hasVault: boolean;
    isLocked: boolean;
    accounts: VaultAccountPublicInfo[];
    network: NetworkConfig;
    autoLockMinutes: number;
    passwordRememberedAt?: number;
    permissions: OriginPermissionPublic[];
    pendingRequests: ApprovalRequestRecord[];
    developerMode: boolean;
    devModeAutoDisableHours: number;
    devModeEnabledAt: string | null;
    devModeExpiredNotice: boolean;
    verboseLogging: boolean;
    showTxCountdown: boolean;
    passkeyEnabled: boolean;
    passkeyAuthenticatorType?: AuthenticatorType;
    pendingPureProxySetup?: { multisigAddress: string; pureAddress: string } | null;
    enabledDevAccounts: string[];
    proxyRelationships: ProxyRelationship[];
    pendingAnnouncements: PendingAnnouncement[];
    pureProxyMetas: PureProxyMetaEntry[];
    pureProxyChainStatuses?: Record<string, PureProxyChainStatus>;
    taoPriceInFiat: number | null;
    fiatCurrency: string;
    blockTimeSeconds: number;
    stakingPreferences: StakingPreferences;
    minStakeRao: string | null;
    /** Backend-verified count of pending items (announcements + actionable multisig ops). */
    pendingCount?: number;
    /** True once the backend has produced a chain-verified pending snapshot for this network. */
    pendingVerified?: boolean;
    /** Chain-verified actionable multisig ops keyed by multisig address. */
    pendingMultisigOps?: Record<string, PendingMultisigOp[]>;
    /** Finalized block height from the last reconcile (countdown reference). */
    currentBlock?: number | null;
    /** The transactions asked for in the wallet itself that no window was told the end of, the last one first. */
    unseenOrders?: { operationId: string; askedAt: number }[];
}

/** Cached balance + price summary for home UI. */
export interface PortfolioSummary extends AccountHoldings {
    address: string;
    taoPriceInFiat: number | null;
    fiatCurrency: string;
    source: string | null;
    fetchedAt: number;
    error?: string;
}

/** Lock state for a (coldkey, netuid) pair. */
export interface LockInfo {
    lockedMassRao: string; // u64 as string
    conviction: string; // U64F64 as string
    lastUpdate: number; // block number
    perpetual: boolean;
    hotkey?: string; // resolved from Lock storage key
}

/** What a claim of root dividends would do with one validator, as the chain simulates it (rao as strings). */
export interface RootClaim {
    hotkey: string;
    /** As its owner wrote it on chain, or empty. */
    name: string;
    /** The value of what the account holds in the validator's basket. */
    accruedRao: string;
    /** What a claim would stake on root, '0' while it would take nothing. */
    claimableRao: string;
    /** The value it would leave to the basket's other holders, in positions too small to sell. */
    forfeitedRao: string;
    /** The claim as a call, for a multisig to propose. */
    callDataHex: string;
}

/** Per-subnet stake availability breakdown (all values in rao as string). */
export interface SubnetStakeAvailability {
    totalRao: string;
    lockedRao: string;
    availableRao: string;
}

/** Per-subnet stake position with TAO value for UI display. */
export interface StakePositionEntry {
    netuid: number;
    hotkey: string;
    alphaAmount: number;
    taoValue: number | null;
    /** Raw alpha amount in rao (string to preserve u64 precision). */
    alphaAmountRao: string;
    lock?: LockInfo | null;
}

/** One open short or long on the chain's Lending pallet. */
export interface LendingPosition {
    side: Exclude<LendingSide, 'borrow'>;
    netuid: number;
    /**
     * What closing it now would return, the alpha of a long at the spot price. A short backed by root stake leaves out
     * that stake, which the staked balance counts, so a losing one is negative.
     */
    taoValue: number;
    rootBacked: boolean;
}

/** Response for get_stake_positions. */
export interface StakePositionsResult {
    address: string;
    positions: StakePositionEntry[];
    taoPriceInFiat: number | null;
    fiatCurrency: string;
    fetchedAt: number;
    error?: string;
}

/** Subnet identity metadata from chain runtime API. */
export interface SubnetMeta {
    netuid: number;
    name: string;
    description: string;
    logoUrl: string;
    tokenSymbol: string;
    tempo: number;
    taoIn: string;
    alphaIn: string;
    alphaOut: string;
    taoInEmission: string;
    subnetVolume: string;
    isActive: boolean;
    /** The chain's moving price of its alpha in TAO, zero until the subnet has one. */
    movingPrice: number;
    /** The block it took its number at: an earlier price under that number is another subnet's. */
    registeredAt: number;
    /** The alpha burned and the alpha the chain itself holds, in rao; null when unread. */
    alphaBurned: string | null;
    protocolAlpha: string | null;
    /** The TAO the chain bought alpha with this block, beside what it injected, in rao; null when unread. */
    excessTao: string | null;
}

/** What an account holds in TAO, each part null when it could not be read. */
export interface AccountHoldings {
    available: number | null;
    /** Held by the chain as a deposit. */
    reserved: number | null;
    /** On root at par, on a subnet at the spot price of its alpha. */
    staked: number | null;
    /** The dividends its root stake is owed. */
    rewards: number | null;
    lending: LendingPosition[] | null;
}

/** Per-account balance entry in aggregate portfolio. */
export interface PortfolioAccountEntry extends AccountHoldings {
    address: string;
}

/** Aggregate portfolio response for multiple accounts. */
export interface PortfolioAggregate {
    accounts: PortfolioAccountEntry[];
    taoPriceInFiat: number | null;
    fiatCurrency: string;
    fetchedAt: number;
    error?: string;
}

/** Methods exposed from page via content script bridge. */
export type PageRpcMethod =
    | 'wallet_enable'
    | 'wallet_getAccounts'
    | 'wallet_signRaw'
    | 'wallet_signPayload'
    | 'wallet_pollRequest'
    | 'wallet_notify_tx_submitted'
    | 'wallet_disconnect'
    | 'wallet_disconnectAccounts';

/** Phase reported to the page for `wallet_notify_tx_submitted`. */
export type WalletNotifyTxPhase = 'submitted' | 'in_block' | 'finalized';

/** Params for tx lifecycle notification to dApps. */
export interface WalletNotifyTxSubmittedParams {
    txHash: string;
    phase: WalletNotifyTxPhase;
    address?: string;
    kind?: 'transfer' | 'staking' | 'other';
}

/** One inbound RPC from an injected page. */
export interface PageRpcEnvelope {
    origin: string;
    method: PageRpcMethod;
    params?: unknown;
}

/** RPC still waiting on user approval. */
export interface PageRpcPendingResult {
    status: 'pending';
    requestId: string;
}

/** RPC resolved successfully. */
export interface PageRpcApprovedResult<T = unknown> {
    status: 'approved';
    result: T;
}

/** User or wallet rejected the RPC. */
export interface PageRpcRejectedResult {
    status: 'rejected';
    error: string;
}

/** RPC failed with an error string. */
export interface PageRpcErrorResult {
    status: 'error';
    error: string;
}

/** Union of page RPC outcomes. */
export type PageRpcResult<T = unknown> =
    PageRpcPendingResult | PageRpcApprovedResult<T> | PageRpcRejectedResult | PageRpcErrorResult;

// --- Account helpers (UI + background) ---

/** Resolves the crypto type for an account. Priority: account-level field > signer-kind inference. */
export function getCryptoType(a: { cryptoType?: AccountType; signer: { kind: string } }): AccountType {
    if (a.cryptoType) return a.cryptoType;
    if (a.signer.kind === KIND.ledger) return CRYPTO_TYPE.ed25519;
    return CRYPTO_TYPE.sr25519;
}

/** True for non-signing watch-only accounts. */
export function isWatchOnly(a: { signer: { kind: string } }): boolean {
    return a.signer.kind === KIND.watch_only;
}

/** True when the account row represents a pure proxy on-chain identity. */
export function isPureProxy(a: { signer: { kind: string } }): boolean {
    return a.signer.kind === KIND.pure_proxy;
}

/** Looks up PureProxyMeta from the network-scoped pureProxyMetas array. */
export function getPureProxyMeta(
    account: { address: string; signer: { kind: string } },
    pureProxyMetas: PureProxyMetaEntry[],
): PureProxyMeta | undefined {
    if (account.signer.kind !== KIND.pure_proxy) return undefined;
    return pureProxyMetas.find((m) => m.address === account.address);
}

/** Signer kind checks for list rows and gating. */
export function isLedger(a: { signer: { kind: string } }): boolean {
    return a.signer.kind === KIND.ledger;
}

export function isMultisig(a: { signer: { kind: string } }): boolean {
    return a.signer.kind === KIND.multisig;
}

export function isSoftware(a: { signer: { kind: string } }): boolean {
    return a.signer.kind === KIND.software;
}

export function isDev(a: { signer: { kind: string } }): boolean {
    return a.signer.kind === KIND.dev;
}

export function isQrSigner(a: { signer: { kind: string } }): boolean {
    return a.signer.kind === KIND.qr_signer;
}

/** True for device-based signers that don't hold secrets in the extension (Ledger, QR/Vault). */
export function isDeviceSigner(a: { signer: { kind: string } }): boolean {
    return a.signer.kind === KIND.ledger || a.signer.kind === KIND.qr_signer;
}

/** Maps account signer kind to TxSignerKind for operation tracking. */
export function resolveSignerKind(a: { signer: { kind: string } }): TxSignerKind {
    const k = a.signer.kind;
    if (k === KIND.ledger) return 'ledger';
    if (k === KIND.qr_signer) return 'qr_signer';
    if (k === KIND.multisig) return 'multisig';
    if (k === KIND.watch_only) return 'watch_only';
    return 'software';
}
