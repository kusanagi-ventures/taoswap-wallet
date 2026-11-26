import { isCryptoProfile } from '../../domain/subtensor-crypto/types';
import { getLocalStorageValue, removeLocalStorageValue, setLocalStorageValue } from '../../platform/storage';
import { STORAGE_KEYS } from '../../shared/constants';
import type { AuthorizedSiteEntry, AuthorizedSitesCache, WalletAccountPublic } from '../../shared/types';
import { CRYPTO_TYPE, TX_SIGNER_KINDS } from '../../shared/types';
import { debug, errDetail } from '../../shared/logger';
import { normalizeOrigin } from '../../shared/utils';
import { canonicalizeAccountAddress, isCanonicalAccountId, type CanonicalAccountId } from './identity';
import {
    cloneAuthorizedSites,
    haveEqualEffectivePermissions,
    intersectAuthorizedSites,
    type PendingPermissionMutationV1,
    type PermissionRevocation,
    type PermissionStateEnvelopeV2,
} from './model';

const EMPTY_PERMISSION_STATE: PermissionStateEnvelopeV2 = {
    version: 2,
    revision: 0,
    sites: {},
    pending: null,
};

function clonePermissionStateEnvelope(envelope: PermissionStateEnvelopeV2): PermissionStateEnvelopeV2 {
    return {
        ...envelope,
        sites: cloneAuthorizedSites(envelope.sites),
        pending: envelope.pending
            ? {
                  ...envelope.pending,
                  restrictiveSites: cloneAuthorizedSites(envelope.pending.restrictiveSites),
                  revocations: envelope.pending.revocations.map((revocation) => ({
                      ...revocation,
                      accountIds: revocation.accountIds ? [...revocation.accountIds] : null,
                  })),
              }
            : null,
    };
}

const PUBLIC_SIGNER_KINDS = new Set<string>(TX_SIGNER_KINDS);
const GENESIS_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const VAULT_FINGERPRINT_RE = /^0x[0-9a-f]{64}$/;

export interface PermissionStorageAdapter {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
}

export interface PermissionStateWriter {
    prepare(baseSites: AuthorizedSitesCache, pending: PendingPermissionMutationV1): Promise<void>;
    markRestrictive(sites: AuthorizedSitesCache): void;
    markCommitted(targetSites: AuthorizedSitesCache): void;
    publishCommitted(targetSites: AuthorizedSitesCache, pending: PendingPermissionMutationV1): Promise<void>;
    clearPending(operationId: string): Promise<void>;
    replaceFromVault(sites: AuthorizedSitesCache, revision?: number): Promise<void>;
    refreshDerivedSites(sites: AuthorizedSitesCache): Promise<void>;
    resetLivePhase(): void;
}

export interface PermissionStateAccess {
    reader: PermissionStateStore;
    writer: PermissionStateWriter;
}

const browserPermissionStorage: PermissionStorageAdapter = {
    get: (key) => getLocalStorageValue<unknown>(key),
    set: (key, value) => setLocalStorageValue(key, value),
    remove: (key) => removeLocalStorageValue(key),
};

export class PermissionStorageError extends Error {
    readonly i18nKey = 'common:operationFailed';

    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'PermissionStorageError';
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isWalletAccountPublic(value: unknown): value is WalletAccountPublic {
    if (!isRecord(value)) return false;
    return (
        typeof value.address === 'string' &&
        canonicalizeAccountAddress(value.address) !== null &&
        typeof value.name === 'string' &&
        (value.type === CRYPTO_TYPE.sr25519 ||
            value.type === CRYPTO_TYPE.ed25519 ||
            (isCryptoProfile(value.type) && value.signerKind === 'software')) &&
        (value.genesisHash === null ||
            (typeof value.genesisHash === 'string' && GENESIS_HASH_RE.test(value.genesisHash))) &&
        (value.signerKind === undefined ||
            (typeof value.signerKind === 'string' && PUBLIC_SIGNER_KINDS.has(value.signerKind)))
    );
}

function isIsoTimestamp(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
        return false;
    }
    const parsed = new Date(value);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

function parseSiteEntry(originKey: string, value: unknown, strict: boolean): AuthorizedSiteEntry | null {
    if (!isRecord(value)) return null;
    const normalizedKey = normalizeOrigin(originKey);
    const normalizedOrigin = typeof value.origin === 'string' ? normalizeOrigin(value.origin) : '';
    if (!normalizedKey || normalizedOrigin !== normalizedKey) return null;
    if (strict && (originKey !== normalizedKey || value.origin !== normalizedOrigin)) return null;
    if (!Array.isArray(value.accounts) || !value.accounts.every(isWalletAccountPublic)) return null;
    if (!isIsoTimestamp(value.updatedAt)) return null;
    if (value.appName !== undefined && typeof value.appName !== 'string') return null;

    const unique = new Map<CanonicalAccountId, WalletAccountPublic>();
    for (const account of value.accounts) {
        const accountId = canonicalizeAccountAddress(account.address);
        if (!accountId || unique.has(accountId)) return null;
        unique.set(accountId, { ...account });
    }
    if (unique.size === 0) return null;
    return {
        origin: normalizedOrigin,
        accounts: [...unique.values()],
        appName: value.appName?.trim() || undefined,
        updatedAt: value.updatedAt,
    };
}

function parseSites(value: unknown, strict: boolean): AuthorizedSitesCache | null {
    if (!isRecord(value)) return null;
    const sites: AuthorizedSitesCache = {};
    const collidedOrigins = new Set<string>();
    for (const [origin, rawEntry] of Object.entries(value)) {
        const entry = parseSiteEntry(origin, rawEntry, strict);
        if (!entry) {
            if (strict) return null;
            continue;
        }
        if (collidedOrigins.has(entry.origin)) continue;
        if (sites[entry.origin]) {
            if (strict) return null;
            delete sites[entry.origin];
            collidedOrigins.add(entry.origin);
            continue;
        }
        sites[entry.origin] = entry;
    }
    return sites;
}

function isRevision(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function parseRevocation(value: unknown): PermissionRevocation | null {
    if (!isRecord(value) || typeof value.origin !== 'string') return null;
    const origin = normalizeOrigin(value.origin);
    if (!origin || origin !== value.origin) return null;
    if (value.accountIds === null) return { origin, accountIds: null };
    if (!Array.isArray(value.accountIds) || !value.accountIds.every(isCanonicalAccountId)) return null;
    const accountIds = [...new Set(value.accountIds)];
    if (accountIds.length !== value.accountIds.length || accountIds.length === 0) return null;
    return { origin, accountIds };
}

function parsePending(value: unknown): PendingPermissionMutationV1 | null | undefined {
    if (value === null) return null;
    if (!isRecord(value) || value.version !== 1 || typeof value.operationId !== 'string' || !value.operationId) {
        return undefined;
    }
    if (!isRevision(value.baseRevision) || !isRevision(value.targetRevision)) return undefined;
    if (value.targetRevision !== value.baseRevision + 1) return undefined;
    const restrictiveSites = parseSites(value.restrictiveSites, true);
    if (!restrictiveSites || !Array.isArray(value.revocations)) return undefined;
    const revocations = value.revocations.map(parseRevocation);
    if (revocations.some((revocation) => revocation === null)) return undefined;
    if (value.approvalPolicy !== 'matching_pending' && value.approvalPolicy !== 'all_pending') return undefined;
    const parseVaultFingerprint = (fingerprint: unknown): string | null | undefined =>
        fingerprint === null || (typeof fingerprint === 'string' && VAULT_FINGERPRINT_RE.test(fingerprint))
            ? fingerprint
            : undefined;
    const baseVaultFingerprint = parseVaultFingerprint(value.baseVaultFingerprint);
    const targetVaultFingerprint = parseVaultFingerprint(value.targetVaultFingerprint);
    if (baseVaultFingerprint === undefined || targetVaultFingerprint === undefined) return undefined;
    return {
        version: 1,
        operationId: value.operationId,
        baseRevision: value.baseRevision,
        targetRevision: value.targetRevision,
        restrictiveSites,
        revocations: revocations as PermissionRevocation[],
        approvalPolicy: value.approvalPolicy,
        baseVaultFingerprint,
        targetVaultFingerprint,
    };
}

export function parsePermissionStateEnvelope(value: unknown): PermissionStateEnvelopeV2 | null {
    if (!isRecord(value) || value.version !== 2 || !isRevision(value.revision)) return null;
    const sites = parseSites(value.sites, true);
    const pending = parsePending(value.pending);
    if (!sites || pending === undefined) return null;
    if (pending && pending.baseRevision !== value.revision && pending.targetRevision !== value.revision) return null;
    return { version: 2, revision: value.revision, sites, pending };
}

export function assertValidAuthorizedSites(sites: AuthorizedSitesCache): void {
    if (!parseSites(sites, true)) {
        throw new PermissionStorageError('Invalid permission projection.');
    }
}

function parseLegacySites(value: unknown): AuthorizedSitesCache {
    return parseSites(value, false) ?? {};
}

export class PermissionStateStore {
    private state: PermissionStateEnvelopeV2 = EMPTY_PERMISSION_STATE;
    private restrictiveSites: AuthorizedSitesCache | null = null;
    private committedSites: AuthorizedSitesCache | null = null;

    private constructor(private readonly storage: PermissionStorageAdapter) {}

    static create(storage: PermissionStorageAdapter = browserPermissionStorage): PermissionStateAccess {
        const reader = new PermissionStateStore(storage);
        return {
            reader,
            writer: {
                prepare: (baseSites, pending) => reader.prepare(baseSites, pending),
                markRestrictive: (sites) => reader.markRestrictive(sites),
                markCommitted: (targetSites) => reader.markCommitted(targetSites),
                publishCommitted: (targetSites, pending) => reader.publishCommitted(targetSites, pending),
                clearPending: (operationId) => reader.clearPending(operationId),
                replaceFromVault: (sites, revision) => reader.replaceFromVault(sites, revision),
                refreshDerivedSites: (sites) => reader.refreshDerivedSites(sites),
                resetLivePhase: () => reader.resetLivePhase(),
            },
        };
    }

    async initialize(): Promise<void> {
        let rawV2: unknown;
        try {
            rawV2 = await this.storage.get(STORAGE_KEYS.permissionState);
        } catch (error) {
            debug('[permission-state]', 'read permission state failed', errDetail(error));
            this.state = EMPTY_PERMISSION_STATE;
            this.restrictiveSites = {};
            this.committedSites = null;
            return;
        }

        if (rawV2 !== null && rawV2 !== undefined) {
            const parsed = parsePermissionStateEnvelope(rawV2);
            if (!parsed) {
                debug('[permission-state]', 'permission state validation failed', undefined);
                this.state = EMPTY_PERMISSION_STATE;
                this.restrictiveSites = {};
                this.committedSites = null;
                return;
            }
            this.state = parsed;
            this.committedSites = null;
            return;
        }

        let legacy: unknown;
        try {
            legacy = await this.storage.get(STORAGE_KEYS.authorizedSites);
            const migrated: PermissionStateEnvelopeV2 = {
                version: 2,
                revision: 0,
                sites: parseLegacySites(legacy),
                pending: null,
            };
            await this.storage.set(STORAGE_KEYS.permissionState, migrated);
            this.state = migrated;
        } catch (error) {
            debug('[permission-state]', 'migrate legacy permission state failed', errDetail(error));
            this.state = EMPTY_PERMISSION_STATE;
            this.restrictiveSites = {};
            this.committedSites = null;
            return;
        }

        try {
            await this.storage.remove(STORAGE_KEYS.authorizedSites);
        } catch (error) {
            debug('[permission-state]', 'remove legacy permission state failed', errDetail(error));
        }
    }

    getSnapshot(): PermissionStateEnvelopeV2 {
        return clonePermissionStateEnvelope(this.state);
    }

    async readPersistedSnapshot(): Promise<PermissionStateEnvelopeV2> {
        let raw: unknown;
        try {
            raw = await this.storage.get(STORAGE_KEYS.permissionState);
        } catch (error) {
            debug('[permission-state]', 'reread permission state failed', errDetail(error));
            throw new PermissionStorageError('Unable to read persisted permission state.', { cause: error });
        }
        const parsed = parsePermissionStateEnvelope(raw);
        if (!parsed) {
            debug('[permission-state]', 'reread permission state validation failed', undefined);
            throw new PermissionStorageError('Invalid persisted permission state.');
        }
        return clonePermissionStateEnvelope(parsed);
    }

    getPublishedSites(): AuthorizedSitesCache {
        return cloneAuthorizedSites(this.state.sites);
    }

    getEffectiveSites(): AuthorizedSitesCache {
        if (this.committedSites) return cloneAuthorizedSites(this.committedSites);
        if (this.restrictiveSites) return cloneAuthorizedSites(this.restrictiveSites);
        if (!this.state.pending) return cloneAuthorizedSites(this.state.sites);
        return intersectAuthorizedSites(this.state.sites, this.state.pending.restrictiveSites);
    }

    getEffectiveAccounts(origin: string): WalletAccountPublic[] | null {
        const normalizedOrigin = normalizeOrigin(origin);
        if (!normalizedOrigin) return null;
        const entry = this.getEffectiveSites()[normalizedOrigin];
        return entry ? entry.accounts : null;
    }

    isBlockedByPending(origin: string, accountId: CanonicalAccountId | null): boolean {
        const normalizedOrigin = normalizeOrigin(origin);
        const pending = this.state.pending;
        if (!normalizedOrigin || !pending) return false;
        if (pending.approvalPolicy === 'all_pending') return true;
        return pending.revocations.some((revocation) => {
            if (revocation.origin !== normalizedOrigin) return false;
            return revocation.accountIds === null || (accountId !== null && revocation.accountIds.includes(accountId));
        });
    }

    private async prepare(baseSites: AuthorizedSitesCache, pending: PendingPermissionMutationV1): Promise<void> {
        this.markRestrictive(pending.restrictiveSites);
        const next: PermissionStateEnvelopeV2 = {
            version: 2,
            revision: pending.baseRevision,
            sites: cloneAuthorizedSites(baseSites),
            pending,
        };
        await this.persist(next, 'prepare permission mutation');
        this.committedSites = null;
    }

    private markRestrictive(sites: AuthorizedSitesCache): void {
        this.restrictiveSites = cloneAuthorizedSites(sites);
        this.committedSites = null;
    }

    private markCommitted(targetSites: AuthorizedSitesCache): void {
        this.restrictiveSites = null;
        this.committedSites = cloneAuthorizedSites(targetSites);
    }

    private async publishCommitted(
        targetSites: AuthorizedSitesCache,
        pending: PendingPermissionMutationV1,
    ): Promise<void> {
        const next: PermissionStateEnvelopeV2 = {
            version: 2,
            revision: pending.targetRevision,
            sites: cloneAuthorizedSites(targetSites),
            pending,
        };
        await this.persist(next, 'publish committed permission state');
        this.committedSites = cloneAuthorizedSites(targetSites);
    }

    private async clearPending(operationId: string): Promise<void> {
        if (!this.state.pending || this.state.pending.operationId !== operationId) {
            throw new PermissionStorageError('Permission mutation changed before finalization.');
        }
        const next: PermissionStateEnvelopeV2 = { ...this.state, pending: null };
        await this.persist(next, 'clear pending permission mutation');
        this.restrictiveSites = null;
        this.committedSites = null;
    }

    private async replaceFromVault(sites: AuthorizedSitesCache, revision = this.state.revision): Promise<void> {
        const next: PermissionStateEnvelopeV2 = {
            version: 2,
            revision,
            sites: cloneAuthorizedSites(sites),
            pending: null,
        };
        await this.persist(next, 'replace permission state from vault');
        this.restrictiveSites = null;
        this.committedSites = null;
    }

    private async refreshDerivedSites(sites: AuthorizedSitesCache): Promise<void> {
        if (!haveEqualEffectivePermissions(this.state.sites, sites)) {
            throw new PermissionStorageError('Permission set changes must use PermissionCoordinator.');
        }
        const next: PermissionStateEnvelopeV2 = {
            ...this.state,
            sites: cloneAuthorizedSites(sites),
        };
        await this.persist(next, 'refresh permission metadata');
    }

    private resetLivePhase(): void {
        this.restrictiveSites = null;
        this.committedSites = null;
    }

    private async persist(next: PermissionStateEnvelopeV2, operation: string): Promise<void> {
        const validated = parsePermissionStateEnvelope(next);
        if (!validated) {
            debug('[permission-state]', `${operation} validation failed`, undefined);
            throw new PermissionStorageError('Invalid permission state.');
        }
        try {
            await this.storage.set(STORAGE_KEYS.permissionState, validated);
            this.state = validated;
        } catch (error) {
            debug('[permission-state]', `${operation} failed`, errDetail(error));
            throw new PermissionStorageError('Unable to persist permission state.', { cause: error });
        }
    }
}
