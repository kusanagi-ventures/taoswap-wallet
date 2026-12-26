import { assertAccountRecovery } from '../domain/subtensor-crypto/recovery';
import { isCryptoProfile } from '../domain/subtensor-crypto/types';
import { deriveProfileAddress } from '../platform/subtensor-crypto/recovery';
import { canonicalizeAccountAddress } from './permissions/identity';
/**
 * Service worker module: vault manager.
 */
import {
    AUTO_LOCK_ALARM_NAME,
    DEFAULT_AUTO_LOCK_MINUTES,
    DEFAULT_NETWORK,
    DELEGATE_PROXY_DISCOVERY_FAILURE_TTL_MS,
    DELEGATE_PROXY_DISCOVERY_TTL_MS,
    REGULAR_PROXY_SYNC_TTL_MS,
    SESSION_KEYS,
    STORAGE_KEYS,
    UNLOCK_LOCKOUT_TIERS,
    AUTHENTICATOR_TYPE,
    type AuthenticatorType,
} from '../shared/constants';
import type {
    AccountSigningKey,
    AccountType,
    EncryptedVault,
    LedgerSigner,
    NetworkConfig,
    ProxyRelationship,
    PureProxyChainDelegate,
    PureProxyChainStatus,
    RegularProxyChainDelegate,
    VaultAccountPublicInfo,
    VaultPlaintext,
    VaultUnlockedState,
} from '../shared/types';
import { getCryptoType, KIND } from '../shared/types';
import { queryPureProxyDelegatesWithFee } from './proxy-chain';
import { validateEncryptedVault } from '../shared/guards';
import {
    decryptVaultWithSession,
    deserializeUnlockSession,
    needsIterationUpgrade,
    serializeUnlockSession,
    upgradeSessionIterations,
    type SerializedUnlockSession,
    type VaultUnlockSession,
} from '../domain/crypto';
import {
    EMPTY_NETWORK_DATA,
    lockVaultWithSession,
    migrateAccountCryptoTypes,
    normalizePublicAccountsCryptoTypes,
    unlockVault,
    withNetworkDataForHash,
    type UnlockVaultResult,
} from '../domain/vault';
import { buildSigningKey, toPublicAccountInfo } from '../domain/accounts';
import { SerialTaskQueue } from './concurrency';
import { PermissionStorageError } from './permissions/store';
import {
    normalizeProxyTypeName,
    buildChainPureProxyRelationship,
    computeWalletDelegateSetHash,
    getWalletDelegateAddresses,
} from '../domain/proxy';
import { clearAlarm, isAlarmArmed, scheduleAlarm } from '../platform/alarms';
import {
    getLocalStorageValue,
    setLocalStorageValue,
    removeLocalStorageValue,
    getSessionStorageValue,
    setSessionStorageValue,
} from '../platform/storage';
import { debug, errDetail } from '../shared/logger';
import { WALLET_LOCKED_ERROR } from '../shared/tx-messages';
import { buildAuthorizedSitesProjection, haveEqualEffectivePermissions } from './permissions/model';

/** WebAuthn credential + wrapped session blobs persisted for passkey unlock. */
export interface PasskeyBlob {
    credentialId: string;
    wrappedSession: string;
    iv: string;
    prfSalt: string;
    authenticatorType: AuthenticatorType;
}

type PersistedUnlockSession = SerializedUnlockSession & { expiresAt: number };

type VaultPatchFn<R> = (
    vault: VaultPlaintext,
) => Promise<{ patched: VaultPlaintext; result: R }> | { patched: VaultPlaintext; result: R };

function isPersistedUnlockSession(value: unknown): value is PersistedUnlockSession {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<PersistedUnlockSession>;
    return (
        typeof candidate.key === 'string' &&
        typeof candidate.salt === 'string' &&
        typeof candidate.iterations === 'number' &&
        Number.isFinite(candidate.iterations) &&
        typeof candidate.expiresAt === 'number' &&
        Number.isFinite(candidate.expiresAt)
    );
}

function parseProxyRelationshipsCacheFromStorage(
    raw: unknown,
    fallbackGenesisHash: string,
): Record<string, ProxyRelationship[]> {
    if (!raw || typeof raw !== 'object') return {};
    if (Array.isArray(raw)) {
        return raw.length > 0 ? { [fallbackGenesisHash]: raw } : {};
    }
    const parsed: Record<string, ProxyRelationship[]> = {};
    for (const [genesisHash, rels] of Object.entries(raw)) {
        if (Array.isArray(rels)) {
            parsed[genesisHash] = rels;
        }
    }
    return parsed;
}

/** Loads/saves encrypted vault, unlock sessions, auto-lock alarm, signing keys. */
export class VaultManager {
    /** Raised by a lock, a deletion, another wallet, another password or a move to another node as it begins, not by an unlock: it may
     *  find the wallet open. */
    signingSessionRevision = 0;
    encryptedVault: EncryptedVault | null = null;
    unlockedState: VaultUnlockedState | null = null;
    unlockSession: VaultUnlockSession | null = null;
    signingKeys: Map<string, AccountSigningKey> = new Map();
    ledgerMetadataCache: Map<string, LedgerSigner> = new Map();
    qrSignerMetadataCache: Map<string, { publicKeyHex: string; cryptoType: AccountType }> = new Map();
    /** Public account rows mirrored to storage for approval UI when `unlockedState` is null. */
    accountsPublicCache: VaultAccountPublicInfo[] | null = null;
    /** Proxy relationships per genesis hash for Ledger locked bypass. */
    private proxyRelationshipsCacheByGenesis: Record<string, ProxyRelationship[]> = {};
    /** Network config cached in durable storage for correct genesis hash when locked. */
    private networkConfigCache: NetworkConfig | null = null;
    unlockAttempts = { count: 0, lockedUntil: 0 };
    private _passkeyEnabled = false;
    private _passkeyAuthenticatorType: AuthenticatorType | null = null;
    /** Regular proxy relationships from vault (excludes pure proxy kind). */
    private regularProxyRelationships: ProxyRelationship[] = [];
    /** Chain-sourced pure proxy delegates keyed by pure proxy address. */
    private pureProxyChainCache: Map<string, PureProxyChainDelegate[]> = new Map();
    private pureProxyChainCheckedAt: Map<string, number> = new Map();
    private regularProxyChainCheckedAt: Map<string, number> = new Map();
    private delegateProxyDiscoveryCheckedAt = 0;
    private delegateProxyDiscoveryDelegateSetHash: string | undefined;
    private delegateProxyDiscoveryAttemptedAt = 0;
    private readonly vaultOperationQueue = new SerialTaskQueue();
    private vaultMaintenanceGuard: () => boolean = () => true;

    setVaultMaintenanceGuard(guard: () => boolean): void {
        this.vaultMaintenanceGuard = guard;
    }

    private assertVaultMaintenanceAllowed(): void {
        if (this.vaultMaintenanceGuard()) return;
        throw new PermissionStorageError('Permission reconciliation must finish before changing the vault.');
    }

    get hasVault(): boolean {
        return this.encryptedVault !== null;
    }

    get isLocked(): boolean {
        return this.hasVault && this.unlockedState === null;
    }

    get passkeyEnabled(): boolean {
        return this._passkeyEnabled;
    }

    get passkeyAuthenticatorType(): AuthenticatorType | null {
        return this._passkeyAuthenticatorType;
    }

    async initFromStorage(): Promise<void> {
        const [encryptedVault, lockout, localLockout, rawUnlockSession, passkeyCredId, passkeyAuthType] =
            await Promise.all([
                getLocalStorageValue<EncryptedVault>(STORAGE_KEYS.encryptedVault),
                getSessionStorageValue<{ count: number; lockedUntil: number }>(SESSION_KEYS.unlockLockout),
                getLocalStorageValue<{ count: number; lockedUntil: number }>(STORAGE_KEYS.unlockLockout),
                getSessionStorageValue<unknown>(SESSION_KEYS.unlockSession),
                getLocalStorageValue<string>(STORAGE_KEYS.passkeyCredentialId),
                getLocalStorageValue<string>(STORAGE_KEYS.passkeyAuthenticatorType),
            ]);

        this.encryptedVault = encryptedVault ? validateEncryptedVault(encryptedVault) : null;
        this._passkeyEnabled = passkeyCredId !== null && passkeyCredId !== '';
        this._passkeyAuthenticatorType = this._passkeyEnabled
            ? passkeyAuthType === AUTHENTICATOR_TYPE.CROSS_PLATFORM
                ? AUTHENTICATOR_TYPE.CROSS_PLATFORM
                : AUTHENTICATOR_TYPE.PLATFORM
            : null;
        const effectiveLockout = lockout ?? localLockout;
        if (
            effectiveLockout &&
            typeof effectiveLockout.count === 'number' &&
            typeof effectiveLockout.lockedUntil === 'number'
        ) {
            this.unlockAttempts = effectiveLockout;
        }
        if (isPersistedUnlockSession(rawUnlockSession) && this.encryptedVault) {
            await this.restoreUnlockSession(rawUnlockSession);
        } else if (rawUnlockSession !== null) {
            await this.clearPersistedUnlockSession();
        }
        await this.loadAccountsPublicCacheFromStorage();
    }

    /** Loads persisted public account metadata into memory (for locked UI). */
    async loadAccountsPublicCacheFromStorage(): Promise<void> {
        const raw = await getLocalStorageValue<VaultAccountPublicInfo[]>(STORAGE_KEYS.accountsPublicCache);
        this.accountsPublicCache = raw && Array.isArray(raw) ? normalizePublicAccountsCryptoTypes(raw) : null;
        const rawNet = await getLocalStorageValue<NetworkConfig>(STORAGE_KEYS.networkConfigCache);
        this.networkConfigCache = rawNet && typeof rawNet.rpcEndpoint === 'string' ? rawNet : null;
        const rawRels = await getLocalStorageValue<unknown>(STORAGE_KEYS.proxyRelationshipsCache);
        const fallbackGenesis = this.networkConfigCache?.genesisHash ?? DEFAULT_NETWORK.genesisHash;
        this.proxyRelationshipsCacheByGenesis = parseProxyRelationshipsCacheFromStorage(rawRels, fallbackGenesis);
    }

    /** Persists non-secret account rows for use while the vault is locked. */
    async persistAccountsPublicCache(accounts: VaultAccountPublicInfo[]): Promise<void> {
        await setLocalStorageValue(STORAGE_KEYS.accountsPublicCache, accounts);
        this.accountsPublicCache = accounts;
    }

    /** Persists proxy relationships for Ledger locked bypass (scoped by genesis hash). */
    async persistProxyRelationshipsCache(rels: ProxyRelationship[], genesisHash: string): Promise<void> {
        const next = {
            ...this.proxyRelationshipsCacheByGenesis,
            [genesisHash]: rels,
        };
        await setLocalStorageValue(STORAGE_KEYS.proxyRelationshipsCache, next);
        this.proxyRelationshipsCacheByGenesis = next;
    }

    private getLockedProxyRelationshipsCache(): ProxyRelationship[] {
        const genesisHash = this.getCachedNetworkConfig().genesisHash;
        return this.proxyRelationshipsCacheByGenesis[genesisHash] ?? [];
    }

    /** Proxy relationships from unlocked state or per-genesis cache (for Ledger locked bypass). */
    getCachedProxyRelationships(): ProxyRelationship[] {
        return this.unlockedState?.proxyRelationships ?? this.getLockedProxyRelationshipsCache();
    }

    async persistNetworkConfigCache(network: NetworkConfig): Promise<void> {
        await setLocalStorageValue(STORAGE_KEYS.networkConfigCache, network);
        this.networkConfigCache = network;
    }

    getCachedNetworkConfig(): NetworkConfig {
        return this.unlockedState?.settings.network ?? this.networkConfigCache ?? { ...DEFAULT_NETWORK };
    }

    /** Accounts shown in popup / approval when unlocked, or last snapshot when locked. */
    getAccountsPublicMetadataForUi(): VaultAccountPublicInfo[] {
        return this.unlockedState?.accounts ?? this.accountsPublicCache ?? [];
    }

    requireVault(): EncryptedVault {
        if (!this.encryptedVault) {
            throw new Error('Wallet vault not initialized. Create or import a wallet first.');
        }
        return this.encryptedVault;
    }

    requireUnlockedState(): VaultUnlockedState {
        if (!this.unlockedState) {
            throw new Error(WALLET_LOCKED_ERROR);
        }
        return this.unlockedState;
    }

    requireUnlockSession(): VaultUnlockSession {
        if (!this.unlockSession || !this.encryptedVault) {
            throw new Error(WALLET_LOCKED_ERROR);
        }
        return this.unlockSession;
    }

    buildUnlockedMemory(vault: VaultPlaintext): void {
        vault = migrateAccountCryptoTypes(vault);
        this.zeroAndClearSigningKeys();
        this.ledgerMetadataCache.clear();
        this.qrSignerMetadataCache.clear();

        const prevGenesisHash = this.unlockedState?.settings.network.genesisHash;
        const newGenesisHash = vault.settings.network.genesisHash;
        if (prevGenesisHash && prevGenesisHash !== newGenesisHash) {
            this.pureProxyChainCache.clear();
            this.pureProxyChainCheckedAt.clear();
            this.regularProxyChainCheckedAt.clear();
        }

        const nd = vault.networkData[newGenesisHash] ?? EMPTY_NETWORK_DATA;
        const pureProxyAddressesInScope = new Set(nd.pureProxyMetas.map((m) => m.address));
        const regularSyncPrefix = `${newGenesisHash}:`;
        for (const key of this.regularProxyChainCheckedAt.keys()) {
            if (key.startsWith(regularSyncPrefix)) this.regularProxyChainCheckedAt.delete(key);
        }
        for (const [realAddress, checkedAt] of Object.entries(nd.regularProxySyncCheckedAt ?? {})) {
            this.markRegularProxySynced(newGenesisHash, realAddress, checkedAt);
        }
        const pureSyncPrefix = `${newGenesisHash}:`;
        for (const key of this.pureProxyChainCheckedAt.keys()) {
            if (key.startsWith(pureSyncPrefix)) this.pureProxyChainCheckedAt.delete(key);
        }
        for (const [pureAddress, checkedAt] of Object.entries(nd.pureProxySyncCheckedAt ?? {})) {
            this.markPureProxySynced(newGenesisHash, pureAddress, checkedAt);
        }

        this.delegateProxyDiscoveryCheckedAt = nd.delegateProxyDiscoveryCheckedAt ?? 0;
        this.delegateProxyDiscoveryDelegateSetHash = nd.delegateProxyDiscoveryDelegateSetHash;
        this.delegateProxyDiscoveryAttemptedAt = nd.delegateProxyDiscoveryAttemptedAt ?? 0;

        const accounts = vault.accounts
            .filter((a) => a.signer.kind !== KIND.pure_proxy || pureProxyAddressesInScope.has(a.address))
            .map(toPublicAccountInfo);

        this.regularProxyRelationships = nd.proxyRelationships.filter((r) => r.kind !== KIND.pure_proxy);

        if (this.pureProxyChainCache.size === 0) {
            this.seedPureProxyCacheFromPersistedCache(newGenesisHash);
        }

        this.unlockedState = {
            version: vault.version,
            updatedAt: vault.updatedAt,
            settings: vault.settings,
            accounts,
            permissions: vault.permissions,
            proxyRelationships: this.buildMergedRelationships(pureProxyAddressesInScope),
            pendingAnnouncements: nd.pendingAnnouncements,
            pendingOperations: nd.pendingOperations,
            pureProxyMetas: nd.pureProxyMetas,
            multisigCallDataCache: nd.multisigCallDataCache ?? {},
            announcementCallDataCache: nd.announcementCallDataCache ?? {},
        };
        for (const account of vault.accounts) {
            if (account.signer.kind === KIND.software && !isCryptoProfile(account.cryptoType)) {
                const key = buildSigningKey(account);
                this.signingKeys.set(key.address, key);
            } else if (account.signer.kind === KIND.ledger) {
                this.ledgerMetadataCache.set(account.address, account.signer);
            } else if (account.signer.kind === KIND.qr_signer) {
                const signer = account.signer as { publicKeyHex: string };
                this.qrSignerMetadataCache.set(account.address, {
                    publicKeyHex: signer.publicKeyHex,
                    cryptoType: getCryptoType(account),
                });
            }
        }
    }

    async validateVaultRecovery(vault: VaultPlaintext): Promise<void> {
        for (const account of vault.accounts) {
            assertAccountRecovery(account, vault.version);
            if (
                isCryptoProfile(account.cryptoType) &&
                account.signer.kind === KIND.software &&
                account.signer.recovery
            ) {
                const address = await deriveProfileAddress(account.cryptoType, account.signer.recovery);
                const expected = canonicalizeAccountAddress(address);
                if (!expected || expected !== canonicalizeAccountAddress(account.address))
                    throw new Error('accounts:recovery.invalid');
            }
        }
    }

    async validateVaultCandidate(vault: VaultPlaintext): Promise<void> {
        await this.validateVaultRecovery(vault);
        const validator = new VaultManager();
        try {
            validator.buildUnlockedMemory(structuredClone(vault));
        } finally {
            validator.clearCommittedVaultMemory();
        }
    }

    // --- Pure proxy chain cache methods ---

    private static regularChainRelationshipId(
        realAddress: string,
        delegate: string,
        proxyType: string,
        delay: number,
    ): string {
        return `chain-proxy:${realAddress}:${delegate}:${proxyType}:${delay}`;
    }

    private static regularSyncKey(genesisHash: string, realAddress: string): string {
        return `${genesisHash}:${realAddress}`;
    }

    private static pureSyncKey(genesisHash: string, pureAddress: string): string {
        return `${genesisHash}:${pureAddress}`;
    }

    /**
     * Seeds the in-memory pureProxyChainCache from the persisted proxyRelationshipsCache.
     * Called on unlock to restore last-known pure proxy data before a fresh sync completes.
     */
    private seedPureProxyCacheFromPersistedCache(genesisHash: string): void {
        const pureEntries = (this.proxyRelationshipsCacheByGenesis[genesisHash] ?? []).filter(
            (r) => r.kind === KIND.pure_proxy,
        );
        if (pureEntries.length === 0) return;
        const grouped = new Map<string, PureProxyChainDelegate[]>();
        for (const r of pureEntries) {
            let arr = grouped.get(r.realAddress);
            if (!arr) {
                arr = [];
                grouped.set(r.realAddress, arr);
            }
            arr.push({
                delegate: r.delegateAddress,
                proxyType: normalizeProxyTypeName(r.proxyType),
                delay: r.delay,
                realPaysFee: r.realPaysFee,
            });
        }
        for (const [addr, delegates] of grouped) {
            if (!this.pureProxyChainCache.has(addr)) {
                this.pureProxyChainCache.set(addr, delegates);
            }
        }
    }

    /** Merges regularProxyRelationships + pureProxyChainCache into a unified ProxyRelationship array. */
    buildMergedRelationships(pureAddrsInScope?: Set<string>): ProxyRelationship[] {
        const chainEntries: ProxyRelationship[] = [];
        for (const [pureAddr, delegates] of this.pureProxyChainCache) {
            if (pureAddrsInScope && !pureAddrsInScope.has(pureAddr)) continue;
            for (const d of delegates) {
                chainEntries.push(buildChainPureProxyRelationship(pureAddr, d));
            }
        }
        return [...this.regularProxyRelationships, ...chainEntries];
    }

    /** Bulk-update pure proxy chain cache from fresh chain query results. A locked wallet keeps none: its unlock fills it. */
    async updatePureProxyChainCache(
        results: Array<{ pureAddress: string; delegates: PureProxyChainDelegate[] }>,
    ): Promise<void> {
        if (results.length === 0 || !this.unlockedState) return;
        const verifiedAt = Date.now();
        const genesisHash = this.unlockedState?.settings.network.genesisHash;

        for (const { pureAddress, delegates } of results) {
            this.pureProxyChainCache.set(pureAddress, delegates);
            if (genesisHash) {
                this.markPureProxySynced(genesisHash, pureAddress, verifiedAt);
            }
        }

        if (this.unlockedState) {
            const pureAddrsInScope = new Set(this.unlockedState.pureProxyMetas.map((m) => m.address));
            this.unlockedState = {
                ...this.unlockedState,
                proxyRelationships: this.buildMergedRelationships(pureAddrsInScope),
            };
            if (genesisHash) {
                void this.persistProxyRelationshipsCache(this.unlockedState.proxyRelationships, genesisHash).catch(
                    (err) => {
                        debug('[vault-manager]', 'proxy cache persist failed', errDetail(err));
                    },
                );
            }
        }

        if (!genesisHash) return;

        await this.patchAndPersistVault((vault) => {
            const patched = withNetworkDataForHash(vault, genesisHash, (nd) => {
                const pureProxySyncCheckedAt = { ...(nd.pureProxySyncCheckedAt ?? {}) };
                for (const { pureAddress } of results) {
                    pureProxySyncCheckedAt[pureAddress] = verifiedAt;
                }
                return { ...nd, pureProxySyncCheckedAt };
            });
            return { patched, result: undefined };
        });
    }

    shouldSyncRegularProxy(realAddress: string, genesisHash: string, now = Date.now()): boolean {
        const checkedAt = this.regularProxyChainCheckedAt.get(VaultManager.regularSyncKey(genesisHash, realAddress));
        return checkedAt === undefined || now - checkedAt >= REGULAR_PROXY_SYNC_TTL_MS;
    }

    markRegularProxySynced(genesisHash: string, realAddress: string, checkedAt = Date.now()): void {
        this.regularProxyChainCheckedAt.set(VaultManager.regularSyncKey(genesisHash, realAddress), checkedAt);
    }

    shouldSyncPureProxy(pureAddress: string, genesisHash: string, now = Date.now()): boolean {
        const checkedAt = this.pureProxyChainCheckedAt.get(VaultManager.pureSyncKey(genesisHash, pureAddress));
        return checkedAt === undefined || now - checkedAt >= REGULAR_PROXY_SYNC_TTL_MS;
    }

    markPureProxySynced(genesisHash: string, pureAddress: string, checkedAt = Date.now()): void {
        this.pureProxyChainCheckedAt.set(VaultManager.pureSyncKey(genesisHash, pureAddress), checkedAt);
    }

    async recordRegularProxySyncAttempts(genesisHash: string, realAddresses: readonly string[]): Promise<void> {
        if (realAddresses.length === 0) return;
        const verifiedAt = Date.now();

        await this.patchAndPersistVault((vault) => {
            const patched = withNetworkDataForHash(vault, genesisHash, (nd) => {
                const regularProxySyncCheckedAt = { ...(nd.regularProxySyncCheckedAt ?? {}) };
                for (const realAddress of realAddresses) {
                    regularProxySyncCheckedAt[realAddress] = verifiedAt;
                }
                return { ...nd, regularProxySyncCheckedAt };
            });
            return { patched, result: undefined };
        });

        for (const realAddress of realAddresses) {
            this.markRegularProxySynced(genesisHash, realAddress, verifiedAt);
        }
    }

    async recordPureProxySyncAttempts(genesisHash: string, pureAddresses: readonly string[]): Promise<void> {
        if (pureAddresses.length === 0) return;
        const verifiedAt = Date.now();

        await this.patchAndPersistVault((vault) => {
            const patched = withNetworkDataForHash(vault, genesisHash, (nd) => {
                const pureProxySyncCheckedAt = { ...(nd.pureProxySyncCheckedAt ?? {}) };
                for (const pureAddress of pureAddresses) {
                    pureProxySyncCheckedAt[pureAddress] = verifiedAt;
                }
                return { ...nd, pureProxySyncCheckedAt };
            });
            return { patched, result: undefined };
        });

        for (const pureAddress of pureAddresses) {
            this.markPureProxySynced(genesisHash, pureAddress, verifiedAt);
        }
    }

    /**
     * Discovery state lives in flat instance fields hydrated for the active network in
     * `buildUnlockedMemory`, so this decision is always scoped to the current network and needs no
     * `genesisHash` argument (unlike the per-network keyed `shouldSyncRegularProxy`/`Pure` maps).
     */
    shouldSyncDelegateProxyDiscovery(accounts: readonly VaultAccountPublicInfo[], now = Date.now()): boolean {
        const delegateAddresses = getWalletDelegateAddresses(accounts);
        if (delegateAddresses.length === 0) return false;

        const currentHash = computeWalletDelegateSetHash(delegateAddresses);

        // Throttle retries after a *failed* attempt. A failure advances `attemptedAt` past
        // `checkedAt` (success sets both equal), so this gate must run before the delegate-set
        // hash check — otherwise a persistently failing scan would retry on every sync tick.
        const lastAttemptFailed = this.delegateProxyDiscoveryAttemptedAt > this.delegateProxyDiscoveryCheckedAt;
        if (
            lastAttemptFailed &&
            now - this.delegateProxyDiscoveryAttemptedAt < DELEGATE_PROXY_DISCOVERY_FAILURE_TTL_MS
        ) {
            return false;
        }

        if (this.delegateProxyDiscoveryDelegateSetHash !== currentHash) return true;

        if (
            this.delegateProxyDiscoveryCheckedAt > 0 &&
            now - this.delegateProxyDiscoveryCheckedAt < DELEGATE_PROXY_DISCOVERY_TTL_MS
        ) {
            return false;
        }

        return true;
    }

    async invalidateDelegateProxyDiscovery(genesisHash: string): Promise<void> {
        await this.patchAndPersistVault((vault) => {
            const patched = withNetworkDataForHash(vault, genesisHash, (nd) => ({
                ...nd,
                delegateProxyDiscoveryCheckedAt: undefined,
                delegateProxyDiscoveryDelegateSetHash: undefined,
                delegateProxyDiscoveryAttemptedAt: undefined,
            }));
            return { patched, result: undefined };
        });
    }

    async invalidateRegularProxySyncForReal(genesisHash: string, realAddress: string): Promise<void> {
        await this.patchAndPersistVault((vault) => {
            const patched = withNetworkDataForHash(vault, genesisHash, (nd) => {
                const regularProxySyncCheckedAt = { ...(nd.regularProxySyncCheckedAt ?? {}) };
                delete regularProxySyncCheckedAt[realAddress];
                return { ...nd, regularProxySyncCheckedAt };
            });
            return { patched, result: undefined };
        });
        this.regularProxyChainCheckedAt.delete(VaultManager.regularSyncKey(genesisHash, realAddress));
    }

    async recordDelegateProxyDiscoveryAttempt(genesisHash: string): Promise<void> {
        const attemptedAt = Date.now();
        await this.patchAndPersistVault((vault) => {
            const patched = withNetworkDataForHash(vault, genesisHash, (nd) => ({
                ...nd,
                delegateProxyDiscoveryAttemptedAt: attemptedAt,
            }));
            return { patched, result: undefined };
        });
    }

    async updateDelegateProxyDiscoveryCache(
        genesisHash: string,
        results: Array<{ realAddress: string; delegates: RegularProxyChainDelegate[] }>,
        walletDelegateAddresses: readonly string[],
        delegateSetHash: string,
    ): Promise<void> {
        const verifiedAt = Date.now();
        const createdAt = new Date(verifiedAt).toISOString();
        const walletDelegateSet = new Set(walletDelegateAddresses);

        await this.patchAndPersistVault((vault) => {
            const patched = withNetworkDataForHash(vault, genesisHash, (nd) => {
                const existingRegularByKey = new Map(
                    nd.proxyRelationships
                        .filter((relationship) => relationship.kind === KIND.proxy)
                        .map((relationship) => [
                            `${relationship.realAddress}:${relationship.delegateAddress}:${normalizeProxyTypeName(relationship.proxyType)}:${relationship.delay}`,
                            relationship,
                        ]),
                );
                const preserved = nd.proxyRelationships.filter(
                    (relationship) =>
                        relationship.kind === KIND.pure_proxy || !walletDelegateSet.has(relationship.delegateAddress),
                );
                const synced: ProxyRelationship[] = [];

                for (const result of results) {
                    for (const delegate of result.delegates) {
                        if (delegate.delegate === result.realAddress) {
                            debug('[vault-manager]', 'discarded self-proxy relationship from delegate discovery', {
                                realAddress: result.realAddress,
                                proxyType: delegate.proxyType,
                            });
                            continue;
                        }
                        const proxyType = normalizeProxyTypeName(delegate.proxyType);
                        const key = `${result.realAddress}:${delegate.delegate}:${proxyType}:${delegate.delay}`;
                        const existing = existingRegularByKey.get(key);
                        synced.push({
                            id:
                                existing?.id ??
                                VaultManager.regularChainRelationshipId(
                                    result.realAddress,
                                    delegate.delegate,
                                    proxyType,
                                    delegate.delay,
                                ),
                            kind: KIND.proxy,
                            realAddress: result.realAddress,
                            delegateAddress: delegate.delegate,
                            proxyType,
                            delay: delegate.delay,
                            createdAt: existing?.createdAt ?? createdAt,
                            verified: true,
                            verifiedAt,
                            // Discovery resolves realPaysFee from chain per scan, so the freshly
                            // scanned flag is authoritative — preserving `existing` here would pin
                            // external-real rows to their first value across runs.
                            realPaysFee: delegate.realPaysFee,
                        });
                    }
                }

                return {
                    ...nd,
                    proxyRelationships: [...preserved, ...synced],
                    delegateProxyDiscoveryCheckedAt: verifiedAt,
                    delegateProxyDiscoveryDelegateSetHash: delegateSetHash,
                    delegateProxyDiscoveryAttemptedAt: verifiedAt,
                };
            });

            return { patched, result: undefined };
        });
    }

    async updateRegularProxyChainCache(
        genesisHash: string,
        results: Array<{ realAddress: string; delegates: RegularProxyChainDelegate[] }>,
    ): Promise<void> {
        if (results.length === 0) return;
        const verifiedAt = Date.now();
        const createdAt = new Date(verifiedAt).toISOString();

        await this.patchAndPersistVault((vault) => {
            const patched = withNetworkDataForHash(vault, genesisHash, (nd) => {
                const syncedRealAddresses = new Set(results.map((result) => result.realAddress));
                const regularProxySyncCheckedAt = { ...(nd.regularProxySyncCheckedAt ?? {}) };
                for (const result of results) {
                    regularProxySyncCheckedAt[result.realAddress] = verifiedAt;
                }
                const existingRegularByKey = new Map(
                    nd.proxyRelationships
                        .filter((relationship) => relationship.kind === KIND.proxy)
                        .map((relationship) => [
                            `${relationship.realAddress}:${relationship.delegateAddress}:${normalizeProxyTypeName(relationship.proxyType)}:${relationship.delay}`,
                            relationship,
                        ]),
                );
                const preserved = nd.proxyRelationships.filter(
                    (relationship) =>
                        relationship.kind === KIND.pure_proxy || !syncedRealAddresses.has(relationship.realAddress),
                );
                const synced: ProxyRelationship[] = [];

                for (const result of results) {
                    for (const delegate of result.delegates) {
                        if (delegate.delegate === result.realAddress) {
                            debug('[vault-manager]', 'discarded self-proxy relationship from regular proxy sync', {
                                realAddress: result.realAddress,
                                proxyType: delegate.proxyType,
                            });
                            continue;
                        }
                        const proxyType = normalizeProxyTypeName(delegate.proxyType);
                        const key = `${result.realAddress}:${delegate.delegate}:${proxyType}:${delegate.delay}`;
                        const existing = existingRegularByKey.get(key);
                        synced.push({
                            id:
                                existing?.id ??
                                VaultManager.regularChainRelationshipId(
                                    result.realAddress,
                                    delegate.delegate,
                                    proxyType,
                                    delegate.delay,
                                ),
                            kind: KIND.proxy,
                            realAddress: result.realAddress,
                            delegateAddress: delegate.delegate,
                            proxyType,
                            delay: delegate.delay,
                            createdAt: existing?.createdAt ?? createdAt,
                            verified: true,
                            verifiedAt,
                            realPaysFee: delegate.realPaysFee,
                        });
                    }
                }

                return {
                    ...nd,
                    proxyRelationships: [...preserved, ...synced],
                    regularProxySyncCheckedAt,
                };
            });

            return { patched, result: undefined };
        });

        for (const result of results) {
            this.markRegularProxySynced(genesisHash, result.realAddress, verifiedAt);
        }
    }

    /** Query chain for a single pure proxy's delegates and update the cache. */
    async updatePureProxyCacheForAddress(pureAddr: string, rpcEndpoint: string): Promise<void> {
        const delegates = await queryPureProxyDelegatesWithFee(rpcEndpoint, pureAddr);
        await this.updatePureProxyChainCache([{ pureAddress: pureAddr, delegates }]);
    }

    /** Ensure cache is populated for a given pure proxy address, querying chain if needed. */
    async ensurePureProxyCached(pureAddr: string, rpcEndpoint: string): Promise<void> {
        if (this.pureProxyChainCache.has(pureAddr)) return;
        await this.updatePureProxyCacheForAddress(pureAddr, rpcEndpoint);
    }

    getPureProxyChainStatuses(genesisHash: string): Record<string, PureProxyChainStatus> {
        const statuses: Record<string, PureProxyChainStatus> = {};
        const metas = this.unlockedState?.pureProxyMetas ?? [];
        for (const meta of metas) {
            if (!this.pureProxyChainCache.has(meta.address)) {
                statuses[meta.address] = {
                    status: 'unknown',
                    genesisHash,
                    checkedAt: 0,
                };
                continue;
            }
            const delegates = this.pureProxyChainCache.get(meta.address) ?? [];
            statuses[meta.address] = {
                status: delegates.length > 0 ? 'verified' : 'not_found',
                genesisHash,
                checkedAt: this.pureProxyChainCheckedAt.get(VaultManager.pureSyncKey(genesisHash, meta.address)) ?? 0,
            };
        }
        return statuses;
    }

    clearPureProxyChainCache(): void {
        this.pureProxyChainCache.clear();
        this.pureProxyChainCheckedAt.clear();
        this.regularProxyChainCheckedAt.clear();
        this.regularProxyRelationships = [];
        this.delegateProxyDiscoveryCheckedAt = 0;
        this.delegateProxyDiscoveryDelegateSetHash = undefined;
        this.delegateProxyDiscoveryAttemptedAt = 0;
    }

    zeroAndClearSigningKeys(): void {
        for (const key of this.signingKeys.values()) {
            key.secretKey.fill(0);
            key.publicKey.fill(0);
        }
        this.signingKeys.clear();
    }

    async persistEncryptedVaultCandidate(candidate: EncryptedVault): Promise<void> {
        await setLocalStorageValue(STORAGE_KEYS.encryptedVault, candidate);
    }

    async removePersistedEncryptedVault(): Promise<void> {
        await removeLocalStorageValue(STORAGE_KEYS.encryptedVault);
    }

    /** Keeps the vault just written, and opens it only while the wallet is still open. */
    acceptCommittedVault(candidate: EncryptedVault, plaintext: VaultPlaintext): void {
        this.encryptedVault = candidate;
        if (this.unlockedState) this.buildUnlockedMemory(plaintext);
    }

    acceptCommittedWalletReplacement(candidate: EncryptedVault, plaintext: VaultPlaintext): void {
        this.zeroAndClearSigningKeys();
        this.ledgerMetadataCache.clear();
        this.qrSignerMetadataCache.clear();
        this.clearPureProxyChainCache();
        this.accountsPublicCache = null;
        this.proxyRelationshipsCacheByGenesis = {};
        this.networkConfigCache = null;
        this.signingSessionRevision++;
        this.unlockedState = null;
        this.encryptedVault = candidate;
        this.buildUnlockedMemory(plaintext);
    }

    clearCommittedVaultMemory(): void {
        this.signingSessionRevision++;
        this.zeroAndClearSigningKeys();
        this.ledgerMetadataCache.clear();
        this.qrSignerMetadataCache.clear();
        this.clearPureProxyChainCache();
        this.accountsPublicCache = null;
        this.proxyRelationshipsCacheByGenesis = {};
        this.networkConfigCache = null;
        this.unlockedState = null;
        this.unlockSession = null;
        this.encryptedVault = null;
        this.unlockAttempts = { count: 0, lockedUntil: 0 };
        this._passkeyEnabled = false;
        this._passkeyAuthenticatorType = null;
    }

    discardUnlockedMemory(): void {
        this.zeroAndClearSigningKeys();
        this.ledgerMetadataCache.clear();
        this.qrSignerMetadataCache.clear();
        this.clearPureProxyChainCache();
        this.unlockedState = null;
        this.unlockSession = null;
    }

    async clearDerivedPublicCaches(): Promise<void> {
        await removeLocalStorageValue(STORAGE_KEYS.accountsPublicCache);
        await removeLocalStorageValue(STORAGE_KEYS.proxyRelationshipsCache);
        await removeLocalStorageValue(STORAGE_KEYS.networkConfigCache);
        this.accountsPublicCache = null;
        this.proxyRelationshipsCacheByGenesis = {};
        this.networkConfigCache = null;
    }

    async persistLockout(): Promise<void> {
        await Promise.all([
            setSessionStorageValue(SESSION_KEYS.unlockLockout, this.unlockAttempts),
            setLocalStorageValue(STORAGE_KEYS.unlockLockout, this.unlockAttempts),
        ]).catch((err) => {
            debug('[vault-manager]', 'operation failed', errDetail(err));
        });
    }

    async persistUnlockSession(): Promise<void> {
        if (!this.unlockedState || !this.unlockSession) {
            await this.clearPersistedUnlockSession();
            return;
        }

        const autoLockMinutes = this.unlockedState.settings.autoLockMinutes || DEFAULT_AUTO_LOCK_MINUTES;
        const serialized = await serializeUnlockSession(this.unlockSession);
        // A lock that fell meanwhile has cleared what this would write back.
        if (!this.unlockedState) return;
        const persisted: PersistedUnlockSession = {
            ...serialized,
            expiresAt: Date.now() + autoLockMinutes * 60_000,
        };
        await setSessionStorageValue(SESSION_KEYS.unlockSession, persisted).catch((err) => {
            debug('[vault-manager]', 'operation failed', errDetail(err));
        });
    }

    async clearPersistedUnlockSession(): Promise<void> {
        await setSessionStorageValue(SESSION_KEYS.unlockSession, null).catch((err) => {
            debug('[vault-manager]', 'operation failed', errDetail(err));
        });
    }

    private async restoreUnlockSession(persisted: PersistedUnlockSession): Promise<void> {
        if (!this.encryptedVault) return;
        if (persisted.expiresAt <= Date.now()) {
            await this.clearPersistedUnlockSession();
            return;
        }

        try {
            const session = await deserializeUnlockSession(persisted);
            const vault = await decryptVaultWithSession(this.encryptedVault, session);
            await this.validateVaultRecovery(vault);
            this.unlockSession = session;
            this.buildUnlockedMemory(vault);
            // A restarted worker is not activity: the alarm outlives it, and stays where the last one set it.
            if (!(await isAlarmArmed(AUTO_LOCK_ALARM_NAME)))
                await scheduleAlarm(AUTO_LOCK_ALARM_NAME, (persisted.expiresAt - Date.now()) / 60_000);
        } catch (err) {
            debug('[vault-manager]', 'restore unlock session from persistence failed', errDetail(err));
            await this.clearUnlockSession();
        }
    }

    async touchActivity(): Promise<void> {
        if (!this.unlockedState) return;

        const autoLockMinutes = this.unlockedState.settings.autoLockMinutes || DEFAULT_AUTO_LOCK_MINUTES;
        await scheduleAlarm(AUTO_LOCK_ALARM_NAME, autoLockMinutes);
        await this.persistUnlockSession();
    }

    async touchActivityAfterCommit(): Promise<void> {
        try {
            await this.touchActivity();
        } catch (error) {
            debug('[vault-manager]', 'touch activity after committed operation failed', errDetail(error));
        }
    }

    async clearUnlockSession(): Promise<void> {
        this.signingSessionRevision++;
        if (this.unlockedState) {
            try {
                await this.persistAccountsPublicCache(this.unlockedState.accounts);
            } catch (err) {
                debug('[vault-manager]', 'accounts cache persist failed', errDetail(err));
            }
            try {
                await this.persistProxyRelationshipsCache(
                    this.unlockedState.proxyRelationships,
                    this.unlockedState.settings.network.genesisHash,
                );
            } catch (err) {
                debug('[vault-manager]', 'proxy cache persist failed', errDetail(err));
            }
        }
        this.zeroAndClearSigningKeys();
        this.ledgerMetadataCache.clear();
        this.qrSignerMetadataCache.clear();
        this.clearPureProxyChainCache();
        this.unlockedState = null;
        this.unlockSession = null;
        // What was asked while the caches were written is locked out too.
        this.signingSessionRevision++;
        await this.clearPersistedUnlockSession();
        await clearAlarm(AUTO_LOCK_ALARM_NAME);
    }

    async savePasskeyBlob(blob: PasskeyBlob): Promise<void> {
        await Promise.all([
            setLocalStorageValue(STORAGE_KEYS.passkeyCredentialId, blob.credentialId),
            setLocalStorageValue(STORAGE_KEYS.passkeyWrappedSession, blob.wrappedSession),
            setLocalStorageValue(STORAGE_KEYS.passkeyIv, blob.iv),
            setLocalStorageValue(STORAGE_KEYS.passkeyPrfSalt, blob.prfSalt),
            setLocalStorageValue(STORAGE_KEYS.passkeyAuthenticatorType, blob.authenticatorType),
        ]);
        this._passkeyEnabled = true;
        this._passkeyAuthenticatorType = blob.authenticatorType;
    }

    async loadPasskeyBlob(): Promise<PasskeyBlob | null> {
        const [credentialId, wrappedSession, iv, prfSalt, authType] = await Promise.all([
            getLocalStorageValue<string>(STORAGE_KEYS.passkeyCredentialId),
            getLocalStorageValue<string>(STORAGE_KEYS.passkeyWrappedSession),
            getLocalStorageValue<string>(STORAGE_KEYS.passkeyIv),
            getLocalStorageValue<string>(STORAGE_KEYS.passkeyPrfSalt),
            getLocalStorageValue<string>(STORAGE_KEYS.passkeyAuthenticatorType),
        ]);
        if (!credentialId || !wrappedSession || !iv || !prfSalt) return null;
        const authenticatorType: AuthenticatorType =
            authType === AUTHENTICATOR_TYPE.CROSS_PLATFORM
                ? AUTHENTICATOR_TYPE.CROSS_PLATFORM
                : AUTHENTICATOR_TYPE.PLATFORM;
        return { credentialId, wrappedSession, iv, prfSalt, authenticatorType };
    }

    async clearPasskeyBlob(): Promise<void> {
        await Promise.all([
            removeLocalStorageValue(STORAGE_KEYS.passkeyCredentialId),
            removeLocalStorageValue(STORAGE_KEYS.passkeyWrappedSession),
            removeLocalStorageValue(STORAGE_KEYS.passkeyIv),
            removeLocalStorageValue(STORAGE_KEYS.passkeyPrfSalt),
            removeLocalStorageValue(STORAGE_KEYS.passkeyAuthenticatorType),
        ]).catch((err) => {
            debug('[vault-manager]', 'operation failed', errDetail(err));
        });
        this._passkeyEnabled = false;
        this._passkeyAuthenticatorType = null;
    }

    async handleAutoLockAlarm(): Promise<void> {
        await this.clearUnlockSession();
    }

    async patchAndPersistVault<R>(patchFn: VaultPatchFn<R>): Promise<R> {
        return this.patchAndPersistVaultCore(() => this.requireUnlockSession(), patchFn);
    }

    /**
     * Session-explicit vault write for flows that hold a temporary unlock session
     * (password confirmation without "remember me"). Persists the patch without
     * requiring ambient unlocked state; in-memory unlocked state is rebuilt only
     * when it already exists, so a locked wallet stays locked.
     */
    async patchAndPersistVaultWithSession<R>(session: VaultUnlockSession, patchFn: VaultPatchFn<R>): Promise<R> {
        return this.patchAndPersistVaultCore(() => session, patchFn);
    }

    private async patchAndPersistVaultCore<R>(
        resolveSession: () => VaultUnlockSession,
        patchFn: VaultPatchFn<R>,
    ): Promise<R> {
        return this.runExclusiveVaultMaintenance(async () => {
            const session = resolveSession();
            const { encryptedVault } = this;
            if (!encryptedVault) throw new Error('Encrypted vault is not set.');

            const vault = await decryptVaultWithSession(encryptedVault, session);
            const workingVault = structuredClone(vault);
            let committed = false;
            try {
                const { patched, result } = await patchFn(workingVault);
                const previousPermissions = buildAuthorizedSitesProjection(vault);
                const targetPermissions = buildAuthorizedSitesProjection(patched);
                if (!haveEqualEffectivePermissions(previousPermissions, targetPermissions)) {
                    throw new Error('Permission changes must use PermissionCoordinator.');
                }
                await this.validateVaultCandidate(patched);
                const candidate = await lockVaultWithSession(patched, session, encryptedVault);
                await this.persistEncryptedVaultCandidate(candidate);
                committed = true;
                if (this.unlockedState) {
                    this.acceptCommittedVault(candidate, patched);
                } else {
                    this.encryptedVault = candidate;
                }
                return result;
            } catch (error) {
                if (!committed && this.unlockedState) this.buildUnlockedMemory(vault);
                debug('[vault-manager]', 'vault patch failed', errDetail(error));
                throw error;
            }
        });
    }

    async runExclusiveVaultOperation<R>(operation: () => Promise<R>): Promise<R> {
        return this.vaultOperationQueue.run(operation);
    }

    async runExclusiveVaultMaintenance<R>(operation: () => Promise<R>): Promise<R> {
        return this.vaultOperationQueue.run(async () => {
            this.assertVaultMaintenanceAllowed();
            return operation();
        });
    }

    async unlockWithPasswordAndLockout(password: string): Promise<UnlockVaultResult> {
        return this.runExclusiveVaultOperation(() => this.unlockWithPasswordAndLockoutInsideQueue(password));
    }

    async runExclusiveWithPassword<R>(
        password: string,
        operation: (unlocked: UnlockVaultResult) => Promise<R>,
    ): Promise<R> {
        return this.runExclusiveVaultOperation(async () => {
            const unlocked = await this.unlockWithPasswordAndLockoutInsideQueue(password);
            return operation(unlocked);
        });
    }

    private async unlockWithPasswordAndLockoutInsideQueue(password: string): Promise<UnlockVaultResult> {
        const now = Date.now();
        if (now < this.unlockAttempts.lockedUntil) {
            const err = Object.assign(new Error('Too many failed unlock attempts. Try again later.'), {
                lockedUntil: this.unlockAttempts.lockedUntil,
            });
            throw err;
        }

        const encrypted = this.requireVault();
        try {
            const unlocked = await unlockVault(encrypted, password);
            unlocked.vault = migrateAccountCryptoTypes(unlocked.vault);
            this.unlockAttempts = { count: 0, lockedUntil: 0 };
            void this.persistLockout();

            // Activation validates recovery; validate here before any encrypted-vault rewrite.
            if (needsIterationUpgrade(unlocked.session) && this.vaultMaintenanceGuard()) {
                await this.validateVaultRecovery(unlocked.vault);
                const upgraded = await upgradeSessionIterations(password, unlocked.vault, encrypted);
                await this.persistEncryptedVaultCandidate(upgraded.encryptedVault);
                this.encryptedVault = upgraded.encryptedVault;
                return { vault: unlocked.vault, session: upgraded.session };
            }

            return unlocked;
        } catch (err) {
            if ((err as { lockedUntil?: number }).lockedUntil) throw err;
            debug('[vault-manager]', 'password unlock failed', errDetail(err));

            this.unlockAttempts.count += 1;
            const n = this.unlockAttempts.count;
            const lockMs = UNLOCK_LOCKOUT_TIERS.find((t) => n >= t.minAttempts)?.lockMs ?? 0;
            if (lockMs > 0) {
                this.unlockAttempts.lockedUntil = Date.now() + lockMs;
            }
            void this.persistLockout();
            throw err;
        }
    }

    async upgradeIterationsAfterPermissionReconciliation(password: string): Promise<void> {
        await this.runExclusiveVaultOperation(async () => {
            if (!this.vaultMaintenanceGuard()) return;
            const encrypted = this.requireVault();
            const session = this.requireUnlockSession();
            if (!needsIterationUpgrade(session)) return;

            const vault = await decryptVaultWithSession(encrypted, session);
            const upgraded = await upgradeSessionIterations(password, vault, encrypted);
            await this.persistEncryptedVaultCandidate(upgraded.encryptedVault);
            this.encryptedVault = upgraded.encryptedVault;
            if (this.unlockedState) this.unlockSession = upgraded.session;
        });
    }

    async verifyPassword(password: string): Promise<void> {
        await this.unlockWithPasswordAndLockout(password);
    }
}
