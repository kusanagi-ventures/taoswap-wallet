/**
 * Proxy/pure-proxy types and vault mutations for proxy relationships.
 */
import { isValidSS58Address, nowIso, createId } from '../shared/utils';
import type { ProxyRelationship, VaultAccountPublicInfo, VaultPlaintext } from '../shared/types';
import { isMultisig, isPureProxy, isWatchOnly, KIND } from '../shared/types';
import { hasCapability } from './capabilities';
import { getNetworkData, withNetworkData } from './vault';

function bumpUpdatedAt(vault: VaultPlaintext): VaultPlaintext {
    return { ...vault, updatedAt: nowIso() };
}

import { ANY_PROXY_TYPE } from '../shared/proxy-filter';

/** Only this proxy type is used for wallet-managed pure proxies. */
export const WALLET_MANAGED_PURE_PROXY_TYPE = ANY_PROXY_TYPE;

export function normalizeProxyTypeName(proxyType: string): string {
    return proxyType === 'Unknown(0)' ? WALLET_MANAGED_PURE_PROXY_TYPE : proxyType;
}

export function assertWalletManagedPureProxyType(proxyType: string): void {
    if (proxyType !== WALLET_MANAGED_PURE_PROXY_TYPE) {
        throw new Error(
            `Pure Proxy type must be '${WALLET_MANAGED_PURE_PROXY_TYPE}'. ` +
                `Received '${proxyType}'. The wallet only supports creating and destroying ` +
                `Pure Proxies with the '${WALLET_MANAGED_PURE_PROXY_TYPE}' type.`,
        );
    }
}

/**
 * UI descriptions only for known non-deprecated proxy types.
 * Runtime API / metadata remains the source of truth for available proxy types.
 */
export const PROXY_TYPE_DESCRIPTIONS: Record<string, string> = {
    Any: 'Full access — can perform any operation',
    Owner: 'Manage subnet identity and settings',
    NonCritical: 'Everything except critical operations',
    NonTransfer: 'Everything except token transfers',
    NonFungible: 'Everything except tokens and registrations',
    Staking: 'Add, remove, swap, and move stake',
    Registration: 'Register neurons on subnets',
    Transfer: 'Transfer TAO between accounts',
    SmallTransfer: 'Transfer small amounts of TAO',
    ChildKeys: 'Manage child key relationships',
    SudoUncheckedSetCode: 'Runtime code updates',
    SwapHotkey: 'Swap hotkeys',
    SubnetLeaseBeneficiary: 'Subnet management and configuration',
    RootClaim: 'Root claim operations',
    BasketTrading: 'Rebalance a validator’s own beta basket',
    Validate: 'Manage validator weights, serving endpoints, EVM key association, and commitments',
    Weights: 'Set, commit, and reveal weights only',
};

/**
 * Stable prefix for chain-sourced pure proxy relationship IDs.
 * Used by VaultManager and preflight helpers to build deterministic relationship IDs
 * so that the same on-chain delegation always maps to the same ID.
 */
export const CHAIN_PURE_PROXY_REL_PREFIX = 'chain';

/** Builds a ProxyRelationship object from an on-chain pure proxy delegate record. */
export function buildChainPureProxyRelationship(
    pureAddr: string,
    delegate: { delegate: string; proxyType: string; delay: number; realPaysFee: boolean },
): ProxyRelationship {
    const normalizedType = normalizeProxyTypeName(delegate.proxyType);
    return {
        id: `${CHAIN_PURE_PROXY_REL_PREFIX}:${pureAddr}:${delegate.delegate}:${normalizedType}:${delegate.delay}`,
        kind: KIND.pure_proxy,
        delegateAddress: delegate.delegate,
        realAddress: pureAddr,
        proxyType: normalizedType,
        delay: delegate.delay,
        createdAt: new Date().toISOString(),
        realPaysFee: delegate.realPaysFee,
    };
}

export function formatProxyBadge(type: string, delay: number): string {
    return `${normalizeProxyTypeName(type)} · ${delay} blk`;
}

export function addProxyRelationship(
    vault: VaultPlaintext,
    params: {
        kind: typeof KIND.proxy | typeof KIND.pure_proxy;
        delegateAddress: string;
        realAddress: string;
        proxyType: string;
        delay: number;
        realPaysFee?: boolean;
        skipCapabilityCheck?: boolean;
    },
): VaultPlaintext {
    const delegate = vault.accounts.find((a) => a.address === params.delegateAddress);
    if (!delegate) throw new Error('Delegate account not found in wallet.');
    // Multisig accounts are valid on-chain proxy delegates but can't sign directly,
    // so internal flows (e.g. pure proxy setup) pass skipCapabilityCheck to bypass this.
    if (!params.skipCapabilityCheck && !hasCapability(delegate, 'can_be_proxy_delegate')) {
        throw new Error('This account cannot be used as a proxy delegate.');
    }

    if (!params.proxyType?.trim()) {
        throw new Error('Proxy type is required.');
    }

    const realAddr = params.realAddress.trim();
    if (!isValidSS58Address(realAddr)) {
        throw new Error('Invalid SS58 address for real account.');
    }
    if (realAddr === params.delegateAddress) {
        throw new Error('Delegate and real account cannot be the same address.');
    }
    if (params.delay < 0 || !Number.isInteger(params.delay)) {
        throw new Error('Delay must be a non-negative integer.');
    }

    const currentRels = getNetworkData(vault).proxyRelationships;
    if (
        currentRels.some(
            (r) =>
                r.realAddress === realAddr &&
                r.delegateAddress === params.delegateAddress &&
                r.proxyType === params.proxyType &&
                r.delay === params.delay,
        )
    ) {
        throw new Error('This proxy relationship already exists.');
    }

    const newRel: ProxyRelationship = {
        id: createId('proxy'),
        kind: params.kind,
        delegateAddress: params.delegateAddress,
        realAddress: realAddr,
        proxyType: params.proxyType,
        delay: params.delay,
        createdAt: nowIso(),
        realPaysFee: params.realPaysFee ?? false,
    };
    return bumpUpdatedAt(
        withNetworkData(vault, (nd) => ({
            ...nd,
            proxyRelationships: [...nd.proxyRelationships, newRel],
        })),
    );
}

export function removeProxyRelationship(vault: VaultPlaintext, relationshipId: string): VaultPlaintext {
    const currentRels = getNetworkData(vault).proxyRelationships;
    if (!currentRels.some((r) => r.id === relationshipId)) {
        throw new Error('Proxy relationship not found.');
    }
    return bumpUpdatedAt(
        withNetworkData(vault, (nd) => ({
            ...nd,
            proxyRelationships: nd.proxyRelationships.filter((r) => r.id !== relationshipId),
        })),
    );
}

export function getRelationshipsForAddress(relationships: ProxyRelationship[], address: string): ProxyRelationship[] {
    return relationships.filter((r) => r.delegateAddress === address);
}

export function getAllProxyRelationships(relationships: ProxyRelationship[]): ProxyRelationship[] {
    return relationships;
}

/** Addresses of pure proxies that are bound to any multisig via pure_proxy relationship. */
export function getMultisigBoundPureAddresses(
    accounts: Array<{ signer: { kind: string }; address: string }>,
    relationships: ProxyRelationship[],
): Set<string> {
    const multisigAddrs = new Set(accounts.filter((a) => a.signer.kind === KIND.multisig).map((a) => a.address));
    return new Set(
        relationships
            .filter((r) => r.kind === KIND.pure_proxy && multisigAddrs.has(r.delegateAddress))
            .map((r) => r.realAddress),
    );
}

export function getLinkedPureProxies<T extends { address: string }>(
    controllerAddress: string,
    allAccounts: T[],
    relationships: ProxyRelationship[],
): Array<{ account: T; relationship: ProxyRelationship }> {
    if (!controllerAddress) return [];
    return relationships
        .filter((r) => r.kind === KIND.pure_proxy && r.delegateAddress === controllerAddress)
        .map((r) => {
            const acc = allAccounts.find((a) => a.address === r.realAddress);
            return acc ? { account: acc, relationship: r } : null;
        })
        .filter((x): x is { account: T; relationship: ProxyRelationship } => x !== null);
}

/**
 * Scenario 1: who is a delegate for this real account (KIND.proxy).
 * Unlike getLinkedPureProxies, `account` can be null — the delegate may be external.
 */
export function getProxyDelegatesForReal<T extends { address: string }>(
    realAddress: string,
    allAccounts: T[],
    relationships: ProxyRelationship[],
): Array<{ account: T | null; relationship: ProxyRelationship }> {
    if (!realAddress) return [];
    return relationships
        .filter((r) => r.kind === KIND.proxy && r.realAddress === realAddress)
        .map((r) => ({
            account: allAccounts.find((a) => a.address === r.delegateAddress) ?? null,
            relationship: r,
        }));
}

/**
 * Scenario 2: for which real accounts is this address a delegate (KIND.proxy).
 * Only returns entries where the real account is in the wallet.
 */
export function getLinkedRegularProxies<T extends { address: string }>(
    delegateAddress: string,
    allAccounts: T[],
    relationships: ProxyRelationship[],
): Array<{ account: T; relationship: ProxyRelationship }> {
    if (!delegateAddress) return [];
    return relationships
        .filter((r) => r.kind === KIND.proxy && r.delegateAddress === delegateAddress)
        .map((r) => {
            const acc = allAccounts.find((a) => a.address === r.realAddress);
            return acc ? { account: acc, relationship: r } : null;
        })
        .filter((x): x is { account: T; relationship: ProxyRelationship } => x !== null);
}

/** Signable wallet accounts that can act as on-chain proxy delegates. */
export function getWalletDelegateAddresses(accounts: readonly VaultAccountPublicInfo[]): string[] {
    return accounts
        .filter(
            (account) =>
                !isPureProxy(account) &&
                !isMultisig(account) &&
                !isWatchOnly(account) &&
                hasCapability(account, 'can_sign'),
        )
        .map((account) => account.address)
        .sort();
}

/** Stable fingerprint of the wallet delegate set for discovery cache invalidation. */
export function computeWalletDelegateSetHash(delegateAddresses: readonly string[]): string {
    return [...delegateAddresses].sort().join('|');
}

/** Fingerprint of proxy relationship rows for approval plan invalidation. */
export function proxyRelationshipsFingerprint(relationships: readonly ProxyRelationship[]): string {
    return relationships.map((r) => `${r.id}:${r.realPaysFee ? 1 : 0}`).join(',');
}
