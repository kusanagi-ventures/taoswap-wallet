/**
 * Unit tests for proxy (src/domain/__tests__/proxy.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FINNEY_GENESIS_HASH } from '../../shared/constants';
import { KIND, type VaultPlaintext } from '../../shared/types';
import { getNetworkData } from '../vault';
import {
    addProxyRelationship,
    removeProxyRelationship,
    getRelationshipsForAddress,
    getAllProxyRelationships,
    assertWalletManagedPureProxyType,
    WALLET_MANAGED_PURE_PROXY_TYPE,
    getMultisigBoundPureAddresses,
    getProxyDelegatesForReal,
    getLinkedRegularProxies,
    formatProxyBadge,
} from '../proxy';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const ADDR_DELEGATE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_REAL = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_REAL_2 = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

function baseVault(overrides?: Partial<VaultPlaintext>): VaultPlaintext {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: {
            autoLockMinutes: 15,
            network: {
                name: 'Test',
                rpcEndpoint: 'wss://test',
                genesisHash: FINNEY_GENESIS_HASH,
                chainId: 'test',
            },
        },
        accounts: [
            {
                id: 'acct_delegate',
                label: 'Delegate',
                address: ADDR_DELEGATE,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: {
                    kind: KIND.software,
                    mnemonic:
                        'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
                },
            },
        ],
        permissions: {},
        networkData: {},
        ...overrides,
    };
}

function addProxy(
    vault: VaultPlaintext,
    params: {
        realAddress: string;
        proxyType: string;
        delay: number;
        kind?: typeof KIND.proxy | typeof KIND.pure_proxy;
    },
): VaultPlaintext {
    return addProxyRelationship(vault, {
        kind: params.kind ?? KIND.proxy,
        delegateAddress: ADDR_DELEGATE,
        realAddress: params.realAddress,
        proxyType: params.proxyType,
        delay: params.delay,
    });
}

describe('addProxyRelationship', () => {
    it('adds a proxy relationship', () => {
        const result = addProxy(baseVault(), {
            realAddress: ADDR_REAL,
            proxyType: 'Staking',
            delay: 0,
        });
        expect(getNetworkData(result).proxyRelationships).toHaveLength(1);
        const rel = getNetworkData(result).proxyRelationships[0];
        expect(rel.id).toMatch(/^proxy_/);
        expect(rel.realAddress).toBe(ADDR_REAL);
        expect(rel.proxyType).toBe('Staking');
        expect(rel.delay).toBe(0);
        expect(rel.kind).toBe(KIND.proxy);
        expect(result.updatedAt).not.toBe('2026-01-01T00:00:00.000Z');
    });

    it('allows multiple types for same delegate+real', () => {
        let vault = baseVault();
        vault = addProxy(vault, { realAddress: ADDR_REAL, proxyType: 'Staking', delay: 0 });
        vault = addProxy(vault, { realAddress: ADDR_REAL, proxyType: 'Transfer', delay: 0 });
        expect(getNetworkData(vault).proxyRelationships).toHaveLength(2);
    });

    it('allows same delegate with different real accounts', () => {
        let vault = baseVault();
        vault = addProxy(vault, { realAddress: ADDR_REAL, proxyType: 'Staking', delay: 0 });
        vault = addProxy(vault, { realAddress: ADDR_REAL_2, proxyType: 'Staking', delay: 0 });
        expect(getNetworkData(vault).proxyRelationships).toHaveLength(2);
    });

    it('rejects duplicate relationship', () => {
        const vault = addProxy(baseVault(), { realAddress: ADDR_REAL, proxyType: 'Staking', delay: 0 });
        expect(() => addProxy(vault, { realAddress: ADDR_REAL, proxyType: 'Staking', delay: 0 })).toThrow(
            'already exists',
        );
    });

    it('rejects self-proxy', () => {
        expect(() =>
            addProxyRelationship(baseVault(), {
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_DELEGATE,
                proxyType: 'Any',
                delay: 0,
            }),
        ).toThrow('cannot be the same');
    });

    it('rejects invalid SS58 address', () => {
        expect(() =>
            addProxyRelationship(baseVault(), {
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: 'not-an-address',
                proxyType: 'Any',
                delay: 0,
            }),
        ).toThrow('Invalid SS58');
    });

    it('rejects nonexistent delegate', () => {
        expect(() =>
            addProxyRelationship(baseVault(), {
                kind: KIND.proxy,
                delegateAddress: '5NonexistentAddress',
                realAddress: ADDR_REAL,
                proxyType: 'Any',
                delay: 0,
            }),
        ).toThrow('not found');
    });

    it('rejects watch-only delegate', () => {
        const vault = baseVault({
            accounts: [
                {
                    id: 'acct_watch',
                    label: 'Watch',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.watch_only },
                },
            ],
        });
        expect(() =>
            addProxyRelationship(vault, {
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
                proxyType: 'Any',
                delay: 0,
            }),
        ).toThrow('cannot be used');
    });

    it('accepts multisig delegate', () => {
        const vault = baseVault({
            accounts: [
                {
                    id: 'acct_multi',
                    label: 'Multi',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.multisig, signatories: [], threshold: 2 },
                },
            ],
        });
        const updated = addProxyRelationship(vault, {
            kind: KIND.proxy,
            delegateAddress: ADDR_DELEGATE,
            realAddress: ADDR_REAL,
            proxyType: 'Any',
            delay: 0,
        });
        const rels = getNetworkData(updated).proxyRelationships;
        expect(rels.some((r) => r.delegateAddress === ADDR_DELEGATE && r.proxyType === 'Any')).toBe(true);
    });

    it('rejects negative delay', () => {
        expect(() => addProxy(baseVault(), { realAddress: ADDR_REAL, proxyType: 'Any', delay: -1 })).toThrow(
            'non-negative',
        );
    });

    it('rejects fractional delay', () => {
        expect(() =>
            addProxyRelationship(baseVault(), {
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
                proxyType: 'Any',
                delay: 1.5,
            }),
        ).toThrow('non-negative integer');
    });
});

describe('removeProxyRelationship', () => {
    it('removes specific relationship', () => {
        let vault = baseVault();
        vault = addProxy(vault, { realAddress: ADDR_REAL, proxyType: 'Staking', delay: 0 });
        vault = addProxy(vault, { realAddress: ADDR_REAL, proxyType: 'Transfer', delay: 0 });
        const idToRemove = getNetworkData(vault).proxyRelationships[0].id;
        const result = removeProxyRelationship(vault, idToRemove);
        expect(getNetworkData(result).proxyRelationships).toHaveLength(1);
        expect(getNetworkData(result).proxyRelationships[0].proxyType).toBe('Transfer');
    });

    it('throws for nonexistent ID', () => {
        const vault = baseVault();
        expect(() => removeProxyRelationship(vault, 'proxy_nonexistent')).toThrow('not found');
    });
});

describe('getRelationshipsForAddress', () => {
    it('returns only matching relationships', () => {
        let vault = baseVault();
        vault = addProxy(vault, { realAddress: ADDR_REAL, proxyType: 'Staking', delay: 0 });
        const defs = getRelationshipsForAddress(getNetworkData(vault).proxyRelationships, ADDR_DELEGATE);
        expect(defs).toHaveLength(1);
        expect(defs[0].proxyType).toBe('Staking');
    });

    it('returns empty for unrelated account', () => {
        const vault = baseVault();
        expect(getRelationshipsForAddress(getNetworkData(vault).proxyRelationships, '5Other')).toHaveLength(0);
    });
});

describe('getAllProxyRelationships', () => {
    it('returns the relationships array unchanged', () => {
        let vault = baseVault();
        vault = addProxy(vault, { realAddress: ADDR_REAL, proxyType: 'Staking', delay: 0 });
        const all = getAllProxyRelationships(getNetworkData(vault).proxyRelationships);
        expect(all).toHaveLength(1);
        expect(all[0].delegateAddress).toBe(ADDR_DELEGATE);
        expect(all[0].proxyType).toBe('Staking');
    });
});

describe('assertWalletManagedPureProxyType', () => {
    it('passes for Any', () => {
        expect(() => assertWalletManagedPureProxyType('Any')).not.toThrow();
    });

    it('constant equals Any', () => {
        expect(WALLET_MANAGED_PURE_PROXY_TYPE).toBe('Any');
    });

    it('throws for Staking', () => {
        expect(() => assertWalletManagedPureProxyType('Staking')).toThrow('Pure Proxy type must be');
    });

    it('throws for Transfer', () => {
        expect(() => assertWalletManagedPureProxyType('Transfer')).toThrow("Received 'Transfer'");
    });

    it('throws for empty string', () => {
        expect(() => assertWalletManagedPureProxyType('')).toThrow('Pure Proxy type must be');
    });
});

describe('getMultisigBoundPureAddresses', () => {
    const PURE_ADDR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
    const PURE_ADDR_2 = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
    const MSIG = '5MultisigAddrTest1111111111111111111111111111';

    it('returns empty set when no multisigs', () => {
        const accounts = [{ signer: { kind: KIND.software }, address: '5A' }];
        expect(getMultisigBoundPureAddresses(accounts, []).size).toBe(0);
    });

    it('collects pure addresses from multisig pure_proxy relationships', () => {
        const accounts = [{ signer: { kind: KIND.multisig }, address: MSIG }];
        const relationships = [
            {
                id: 'r1',
                kind: KIND.pure_proxy,
                delegateAddress: MSIG,
                realAddress: PURE_ADDR,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2026-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
            {
                id: 'r2',
                kind: KIND.proxy,
                delegateAddress: MSIG,
                realAddress: PURE_ADDR_2,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2026-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        const result = getMultisigBoundPureAddresses(accounts, relationships);
        expect(result.size).toBe(1);
        expect(result.has(PURE_ADDR)).toBe(true);
        expect(result.has(PURE_ADDR_2)).toBe(false);
    });

    it('ignores non-multisig delegates with pure_proxy relationships', () => {
        const accounts = [{ signer: { kind: KIND.software }, address: '5Soft' }];
        const relationships = [
            {
                id: 'r1',
                kind: KIND.pure_proxy,
                delegateAddress: '5Soft',
                realAddress: PURE_ADDR,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2026-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        expect(getMultisigBoundPureAddresses(accounts, relationships).size).toBe(0);
    });

    it('deduplicates across multiple multisigs', () => {
        const accounts = [
            { signer: { kind: KIND.multisig }, address: '5M1' },
            { signer: { kind: KIND.multisig }, address: '5M2' },
        ];
        const relationships = [
            {
                id: 'r1',
                kind: KIND.pure_proxy,
                delegateAddress: '5M1',
                realAddress: PURE_ADDR,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2026-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
            {
                id: 'r2',
                kind: KIND.pure_proxy,
                delegateAddress: '5M2',
                realAddress: PURE_ADDR,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2026-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        const result = getMultisigBoundPureAddresses(accounts, relationships);
        expect(result.size).toBe(1);
    });
});

describe('getProxyDelegatesForReal', () => {
    const ADDR_EXTERNAL = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

    it('returns delegate entries for a given real address', () => {
        const accounts = [{ address: ADDR_DELEGATE }, { address: ADDR_REAL }];
        const relationships = [
            {
                id: 'r1',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'r2',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        const result = getProxyDelegatesForReal(ADDR_REAL, accounts, relationships);
        expect(result).toHaveLength(1);
        expect(result[0].account).not.toBeNull();
        expect(result[0].account!.address).toBe(ADDR_DELEGATE);
        expect(result[0].relationship.proxyType).toBe('Staking');
    });

    it('returns null account for external delegate', () => {
        const accounts = [{ address: ADDR_REAL }];
        const relationships = [
            {
                id: 'r1',
                kind: KIND.proxy,
                delegateAddress: ADDR_EXTERNAL,
                realAddress: ADDR_REAL,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        const result = getProxyDelegatesForReal(ADDR_REAL, accounts, relationships);
        expect(result).toHaveLength(1);
        expect(result[0].account).toBeNull();
    });

    it('returns empty for empty address', () => {
        expect(getProxyDelegatesForReal('', [], [])).toHaveLength(0);
    });

    it('filters by KIND.proxy only', () => {
        const accounts = [{ address: ADDR_DELEGATE }];
        const relationships = [
            {
                id: 'r1',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        expect(getProxyDelegatesForReal(ADDR_REAL, accounts, relationships)).toHaveLength(0);
    });
});

describe('getLinkedRegularProxies', () => {
    it('returns real accounts for a given delegate', () => {
        const accounts = [{ address: ADDR_DELEGATE }, { address: ADDR_REAL }];
        const relationships = [
            {
                id: 'r1',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'r2',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        const result = getLinkedRegularProxies(ADDR_DELEGATE, accounts, relationships);
        expect(result).toHaveLength(1);
        expect(result[0].account.address).toBe(ADDR_REAL);
        expect(result[0].relationship.kind).toBe(KIND.proxy);
    });

    it('excludes real accounts not in wallet', () => {
        const accounts = [{ address: ADDR_DELEGATE }];
        const relationships = [
            {
                id: 'r1',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        expect(getLinkedRegularProxies(ADDR_DELEGATE, accounts, relationships)).toHaveLength(0);
    });

    it('returns empty for empty address', () => {
        expect(getLinkedRegularProxies('', [], [])).toHaveLength(0);
    });

    it('handles multiple real accounts', () => {
        const accounts = [{ address: ADDR_DELEGATE }, { address: ADDR_REAL }, { address: ADDR_REAL_2 }];
        const relationships = [
            {
                id: 'r1',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'r2',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL_2,
                proxyType: 'Any',
                delay: 5,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        const result = getLinkedRegularProxies(ADDR_DELEGATE, accounts, relationships);
        expect(result).toHaveLength(2);
    });
});

describe('formatProxyBadge', () => {
    it('formats type and delay', () => {
        expect(formatProxyBadge('Any', 0)).toBe('Any · 0 blk');
        expect(formatProxyBadge('Transfer', 5)).toBe('Transfer · 5 blk');
    });
});
