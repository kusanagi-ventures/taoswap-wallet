import { toPublicAccounts } from '../../domain/accounts';
import type {
    AuthorizedSiteEntry,
    AuthorizedSitesCache,
    OriginPermission,
    VaultAccountPublicInfo,
    WalletSettings,
    WalletAccountPublic,
} from '../../shared/types';
import { normalizeOrigin } from '../../shared/utils';
import { canonicalizeAccountAddress, type CanonicalAccountId } from './identity';

export interface PermissionRevocation {
    origin: string;
    accountIds: CanonicalAccountId[] | null;
}

export type ApprovalCancellationPolicy = 'matching_pending' | 'all_pending';

export interface PendingPermissionMutationV1 {
    version: 1;
    operationId: string;
    baseRevision: number;
    targetRevision: number;
    restrictiveSites: AuthorizedSitesCache;
    revocations: PermissionRevocation[];
    approvalPolicy: ApprovalCancellationPolicy;
    /** SHA-256 of the canonical pre-operation encrypted-vault envelope; null when no vault existed. */
    baseVaultFingerprint: string | null;
    /** SHA-256 of the exact committed encrypted-vault candidate; null when deletion is the commit point. */
    targetVaultFingerprint: string | null;
}

export interface PermissionStateEnvelopeV2 {
    version: 2;
    revision: number;
    sites: AuthorizedSitesCache;
    pending: PendingPermissionMutationV1 | null;
}

function indexAccountsByInternalId(accounts: readonly VaultAccountPublicInfo[]): Map<string, VaultAccountPublicInfo> {
    return new Map(accounts.map((account) => [account.id, account]));
}

export function buildAuthorizedSitesProjection(vault: {
    accounts: VaultAccountPublicInfo[];
    permissions: Record<string, OriginPermission>;
    settings: WalletSettings;
}): AuthorizedSitesCache {
    const accountsById = indexAccountsByInternalId(vault.accounts);
    const genesisHash = vault.settings.network.genesisHash;
    const sites: AuthorizedSitesCache = {};

    for (const [permissionKey, permission] of Object.entries(vault.permissions)) {
        const origin = normalizeOrigin(permission.origin);
        if (!origin || permissionKey !== origin || permission.origin !== origin) {
            throw new Error('Invalid permission origin.');
        }
        const matchedAccounts = permission.accountIds
            .map((id) => accountsById.get(id))
            .filter((account): account is VaultAccountPublicInfo => Boolean(account));
        const accounts = toPublicAccounts(matchedAccounts, genesisHash, {
            developerMode: vault.settings.developerMode,
        }).filter((account) => canonicalizeAccountAddress(account.address) !== null);
        if (accounts.length === 0) continue;

        sites[origin] = {
            origin,
            accounts,
            appName: permission.appName?.trim() || undefined,
            updatedAt: permission.updatedAt,
        };
    }

    return sites;
}

function accountMap(accounts: readonly WalletAccountPublic[]): Map<CanonicalAccountId, WalletAccountPublic> {
    const result = new Map<CanonicalAccountId, WalletAccountPublic>();
    for (const account of accounts) {
        const accountId = canonicalizeAccountAddress(account.address);
        if (accountId && !result.has(accountId)) result.set(accountId, account);
    }
    return result;
}

export function intersectAuthorizedSites(
    left: AuthorizedSitesCache,
    right: AuthorizedSitesCache,
): AuthorizedSitesCache {
    const result: AuthorizedSitesCache = {};

    for (const [origin, leftEntry] of Object.entries(left)) {
        const rightEntry = right[origin];
        if (!rightEntry) continue;
        const rightAccounts = accountMap(rightEntry.accounts);
        const accounts = leftEntry.accounts.filter((account) => {
            const accountId = canonicalizeAccountAddress(account.address);
            return accountId !== null && rightAccounts.has(accountId);
        });
        if (accounts.length === 0) continue;
        result[origin] = { ...leftEntry, accounts };
    }

    return result;
}

export function computePermissionRevocations(
    previous: AuthorizedSitesCache,
    target: AuthorizedSitesCache,
): PermissionRevocation[] {
    const revocations: PermissionRevocation[] = [];

    for (const [origin, previousEntry] of Object.entries(previous)) {
        const targetEntry = target[origin];
        if (!targetEntry) {
            revocations.push({ origin, accountIds: null });
            continue;
        }
        const targetAccounts = accountMap(targetEntry.accounts);
        const removed = [...accountMap(previousEntry.accounts).keys()].filter(
            (accountId) => !targetAccounts.has(accountId),
        );
        if (removed.length > 0) revocations.push({ origin, accountIds: removed });
    }

    return revocations;
}

function effectiveIdentityMap(sites: AuthorizedSitesCache): Map<string, Set<CanonicalAccountId>> {
    const result = new Map<string, Set<CanonicalAccountId>>();
    for (const [origin, entry] of Object.entries(sites)) {
        const identities = new Set(accountMap(entry.accounts).keys());
        if (identities.size > 0) result.set(origin, identities);
    }
    return result;
}

export function haveEqualEffectivePermissions(left: AuthorizedSitesCache, right: AuthorizedSitesCache): boolean {
    const leftMap = effectiveIdentityMap(left);
    const rightMap = effectiveIdentityMap(right);
    if (leftMap.size !== rightMap.size) return false;
    for (const [origin, leftIds] of leftMap) {
        const rightIds = rightMap.get(origin);
        if (!rightIds || leftIds.size !== rightIds.size) return false;
        for (const accountId of leftIds) {
            if (!rightIds.has(accountId)) return false;
        }
    }
    return true;
}

export function haveEqualAuthorizedSites(left: AuthorizedSitesCache, right: AuthorizedSitesCache): boolean {
    const leftOrigins = Object.keys(left);
    const rightOrigins = Object.keys(right);
    if (leftOrigins.length !== rightOrigins.length) return false;

    for (const origin of leftOrigins) {
        const leftEntry = left[origin];
        const rightEntry = right[origin];
        if (!rightEntry) return false;
        if (
            leftEntry.origin !== rightEntry.origin ||
            leftEntry.appName !== rightEntry.appName ||
            leftEntry.updatedAt !== rightEntry.updatedAt
        ) {
            return false;
        }

        const leftAccounts = accountMap(leftEntry.accounts);
        const rightAccounts = accountMap(rightEntry.accounts);
        if (leftAccounts.size !== rightAccounts.size) return false;
        for (const [accountId, leftAccount] of leftAccounts) {
            const rightAccount = rightAccounts.get(accountId);
            if (
                !rightAccount ||
                leftAccount.address !== rightAccount.address ||
                leftAccount.name !== rightAccount.name ||
                leftAccount.type !== rightAccount.type ||
                leftAccount.genesisHash !== rightAccount.genesisHash ||
                leftAccount.signerKind !== rightAccount.signerKind
            ) {
                return false;
            }
        }
    }

    return true;
}

export function cloneAuthorizedSites(sites: AuthorizedSitesCache): AuthorizedSitesCache {
    return Object.fromEntries(
        Object.entries(sites).map(([origin, entry]): [string, AuthorizedSiteEntry] => [
            origin,
            { ...entry, accounts: entry.accounts.map((account) => ({ ...account })) },
        ]),
    );
}
