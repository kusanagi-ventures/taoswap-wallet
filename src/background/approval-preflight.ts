/**
 * Approval preflight: query fresh proxy relationships from chain before signing.
 * Two variants: unlocked (mutates VaultManager caches) and locked (returns ad-hoc relationships).
 */
import type { VaultManager } from './vault-manager';
import type { ProxyRelationship, VaultAccount, VaultAccountPublicInfo } from '../shared/types';
import { isPureProxy, KIND } from '../shared/types';
import { queryChainProxies, queryPureProxyDelegatesWithFee } from './proxy-chain';
import { buildChainPureProxyRelationship, normalizeProxyTypeName } from '../domain/proxy';
import type { ProxyForPayload } from '../domain/proxy-signing-plan';
import { withTimeout } from './utils';
import { debug, errDetail } from '../shared/logger';
import { accountAddressesEqual } from '../shared/identity';
import { APPROVAL_ERROR_MESSAGES } from '../shared/tx-messages';

const REGULAR_PROXY_REVALIDATION_ERROR_CODE = 'REGULAR_PROXY_REVALIDATION_FAILED' as const;

export const REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION = {
    nonRegular: 'non-regular',
    regular: 'regular',
} as const;

export type RegularProxyRelationshipClassification =
    (typeof REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION)[keyof typeof REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION];

export class RegularProxyRevalidationError extends Error {
    readonly code = REGULAR_PROXY_REVALIDATION_ERROR_CODE;

    constructor() {
        super(APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable);
        this.name = 'RegularProxyRevalidationError';
    }
}

export function isRegularProxyRevalidationError(error: unknown): error is RegularProxyRevalidationError {
    return (
        error instanceof RegularProxyRevalidationError ||
        (Boolean(error) &&
            typeof error === 'object' &&
            (error as { code?: unknown }).code === REGULAR_PROXY_REVALIDATION_ERROR_CODE)
    );
}

function relationshipMatchesSelection(
    relationship: Pick<ProxyRelationship, 'realAddress' | 'delegateAddress' | 'proxyType' | 'delay'>,
    proxyFor: ProxyForPayload,
    delegateAddress: string,
): boolean {
    return (
        accountAddressesEqual(relationship.realAddress, proxyFor.realAddress) &&
        accountAddressesEqual(relationship.delegateAddress, delegateAddress) &&
        normalizeProxyTypeName(relationship.proxyType) === normalizeProxyTypeName(proxyFor.proxyType) &&
        relationship.delay === proxyFor.delay
    );
}

/**
 * Revalidate the exact selected regular-proxy tuple against live chain state.
 * Pure Proxy relationships are already refreshed by the existing approval preflight.
 * The chain stores one proxy entry per tuple, but the wallet can hold two rows for it:
 * the pure proxy cache and the regular proxy sync both describe a controller of an owned
 * pure proxy. The pure row wins, so importing a rotated controller does not read as
 * ambiguous provenance.
 */
export async function assertCurrentRegularProxyRelationship(
    proxyFor: ProxyForPayload | undefined,
    relationships: readonly ProxyRelationship[],
    delegateAddress: string,
    rpcEndpoint: string,
    timeoutMs: number,
): Promise<RegularProxyRelationshipClassification> {
    if (!proxyFor) return REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION.nonRegular;

    const selectedRelationships = relationships.filter((relationship) =>
        relationshipMatchesSelection(relationship, proxyFor, delegateAddress),
    );
    if (selectedRelationships.some((relationship) => relationship.kind === KIND.pure_proxy)) {
        return REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION.nonRegular;
    }
    if (selectedRelationships.length !== 1) {
        debug('[approval-preflight]', 'regular proxy selection has invalid local provenance', {
            realAddress: proxyFor.realAddress,
            delegateAddress,
            proxyType: proxyFor.proxyType,
            delay: proxyFor.delay,
            matchCount: selectedRelationships.length,
        });
        throw new RegularProxyRevalidationError();
    }

    let chainRelationships: Awaited<ReturnType<typeof queryChainProxies>>;
    try {
        chainRelationships = await withTimeout(
            queryChainProxies(rpcEndpoint, proxyFor.realAddress),
            timeoutMs,
            'approval-regular-proxy-revalidation',
        );
    } catch (err) {
        debug('[approval-preflight]', 'regular proxy chain revalidation failed', {
            realAddress: proxyFor.realAddress,
            detail: errDetail(err),
        });
        throw new RegularProxyRevalidationError();
    }

    const isCurrent = chainRelationships.some((relationship) =>
        relationshipMatchesSelection(
            {
                realAddress: proxyFor.realAddress,
                delegateAddress: relationship.delegate,
                proxyType: relationship.proxyType,
                delay: relationship.delay,
            },
            proxyFor,
            delegateAddress,
        ),
    );
    if (!isCurrent) {
        debug('[approval-preflight]', 'selected regular proxy relationship is absent from current chain state', {
            realAddress: proxyFor.realAddress,
            delegateAddress,
            proxyType: proxyFor.proxyType,
            delay: proxyFor.delay,
        });
        throw new RegularProxyRevalidationError();
    }

    return REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION.regular;
}

/**
 * Unlocked preflight: refresh pure proxy delegates through VaultManager caches.
 * After this call, `vault.requireUnlockedState().proxyRelationships` is up-to-date.
 */
export async function preflightUnlockedProxyRelationships(
    vault: VaultManager,
    rpcEndpoint: string,
    pureAddresses: string[],
    timeoutMs: number,
): Promise<void> {
    if (pureAddresses.length === 0) return;
    const settled = await Promise.allSettled(
        pureAddresses.map((addr) =>
            withTimeout(
                vault.updatePureProxyCacheForAddress(addr, rpcEndpoint),
                timeoutMs,
                `preflight-unlocked:${addr}`,
            ),
        ),
    );
    for (let i = 0; i < settled.length; i++) {
        if (settled[i].status === 'rejected') {
            debug('[approval-preflight]', 'unlocked preflight failed', {
                pureAddress: pureAddresses[i],
                detail: errDetail((settled[i] as PromiseRejectedResult).reason),
            });
        }
    }
}

/**
 * Locked preflight: query chain directly and return fresh relationships.
 * Falls back to cached data per-address on timeout/failure.
 */
export async function preflightLockedProxyRelationships(
    cachedRelationships: ProxyRelationship[],
    pureAddresses: string[],
    rpcEndpoint: string,
    timeoutMs: number,
): Promise<ProxyRelationship[]> {
    if (pureAddresses.length === 0) return cachedRelationships;
    const regularRels = cachedRelationships.filter((r) => r.kind !== KIND.pure_proxy);
    const freshPure: ProxyRelationship[] = [];
    const settled = await Promise.allSettled(
        pureAddresses.map((addr) =>
            withTimeout(queryPureProxyDelegatesWithFee(rpcEndpoint, addr), timeoutMs, `preflight-locked:${addr}`),
        ),
    );
    for (let i = 0; i < settled.length; i++) {
        const result = settled[i];
        const addr = pureAddresses[i];
        if (result.status === 'fulfilled') {
            for (const d of result.value) {
                freshPure.push(buildChainPureProxyRelationship(addr, d));
            }
        } else {
            debug('[approval-preflight]', 'locked preflight failed, using cached data', {
                pureAddress: addr,
                detail: errDetail(result.reason),
            });
            freshPure.push(...cachedRelationships.filter((r) => r.kind === KIND.pure_proxy && r.realAddress === addr));
        }
    }
    return [...regularRels, ...freshPure];
}

/** Extract pure proxy addresses from a mixed account list. */
export function extractPureProxyAddresses(accounts: readonly (VaultAccount | VaultAccountPublicInfo)[]): string[] {
    return accounts.filter(isPureProxy).map((a) => a.address);
}
