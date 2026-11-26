/**
 * Unit tests for VaultManager pure-proxy chain cache (vault-manager-cache.test.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(),
    setLocalStorageValue: vi.fn(),
    removeLocalStorageValue: vi.fn(),
    clearLocalStorage: vi.fn(),
    clearSessionStorage: vi.fn(),
    getSessionStorageValue: vi.fn(),
    setSessionStorageValue: vi.fn(),
}));

vi.mock('../../platform/alarms', () => ({
    scheduleAlarm: vi.fn(),
    clearAlarm: vi.fn(),
}));

vi.mock('../proxy-chain', () => ({
    queryPureProxyDelegatesWithFee: vi.fn(),
}));

import { VaultManager } from '../vault-manager';
import {
    KIND,
    type ProxyRelationship,
    type PureProxyChainDelegate,
    type RegularProxyChainDelegate,
    type VaultPlaintext,
} from '../../shared/types';
import { EMPTY_NETWORK_DATA } from '../../domain/vault';

const GENESIS_A = '0x1111111111111111111111111111111111111111111111111111111111111111';
const GENESIS_B = '0x2222222222222222222222222222222222222222222222222222222222222222';

function watchAccount(address: string, id = 'a1'): VaultPlaintext['accounts'][0] {
    return {
        id,
        label: 'w',
        address,
        createdAt: '2020-01-01',
        signer: { kind: KIND.watch_only },
    };
}

function softwareAccount(address: string, id = 'sw1'): VaultPlaintext['accounts'][0] {
    return {
        id,
        label: 'delegate',
        address,
        createdAt: '2020-01-01',
        cryptoType: 'sr25519',
        signer: {
            kind: KIND.software,
            mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
        },
    };
}

function baseVault(
    overrides: Partial<VaultPlaintext> & { networkData?: VaultPlaintext['networkData'] } = {},
): VaultPlaintext {
    const genesisHash = overrides.settings?.network.genesisHash ?? GENESIS_A;
    return {
        version: 1,
        updatedAt: '2020-01-01',
        settings: {
            autoLockMinutes: 15,
            network: {
                name: 't',
                rpcEndpoint: 'wss://x',
                genesisHash,
                chainId: 'c',
            },
            ...overrides.settings,
        },
        accounts: overrides.accounts ?? [watchAccount('5Main')],
        permissions: {},
        networkData: overrides.networkData ?? {
            [genesisHash]: { ...EMPTY_NETWORK_DATA },
        },
    };
}

type VmInternals = {
    proxyRelationshipsCacheByGenesis: Record<string, ProxyRelationship[]>;
    networkConfigCache: VaultPlaintext['settings']['network'] | null;
    pureProxyChainCache: Map<string, PureProxyChainDelegate[]>;
    regularProxyRelationships: ProxyRelationship[];
    regularProxyChainCheckedAt: Map<string, number>;
};

function vmInternals(vm: VaultManager): VmInternals {
    return vm as unknown as VmInternals;
}

beforeEach(() => {
    vi.clearAllMocks();
});

describe('VaultManager pure-proxy cache', () => {
    it('buildMergedRelationships merges regular vault relationships with pureProxyChainCache', () => {
        const vm = new VaultManager();
        const regular: ProxyRelationship = {
            id: 'reg-1',
            kind: KIND.proxy,
            delegateAddress: '5Del',
            realAddress: '5Real',
            proxyType: 'Any',
            delay: 0,
            createdAt: 't',
            realPaysFee: false,
        };
        vmInternals(vm).regularProxyRelationships = [regular];
        vmInternals(vm).pureProxyChainCache.set('5Pure', [
            { delegate: '5D1', proxyType: 'Staking', delay: 0, realPaysFee: true },
        ]);
        const merged = vm.buildMergedRelationships(new Set(['5Pure']));
        expect(merged).toHaveLength(2);
        expect(merged[0]).toEqual(regular);
        expect(merged[1].kind).toBe(KIND.pure_proxy);
        expect(merged[1].realAddress).toBe('5Pure');
        expect(merged[1].delegateAddress).toBe('5D1');
        expect(merged[1].id).toMatch(/^chain:5Pure:5D1:Staking:0$/);
    });

    it('buildMergedRelationships excludes chain entries when pure address is not in scope set', () => {
        const vm = new VaultManager();
        vmInternals(vm).regularProxyRelationships = [];
        vmInternals(vm).pureProxyChainCache.set('5Pure', [
            { delegate: '5D1', proxyType: 'Any', delay: 0, realPaysFee: false },
        ]);
        const merged = vm.buildMergedRelationships(new Set(['5Other']));
        expect(merged).toHaveLength(0);
    });

    it('seedPureProxyCacheFromPersistedCache loads delegates from persisted proxyRelationshipsCache on unlock', () => {
        const vm = new VaultManager();
        const persisted: ProxyRelationship = {
            id: 'p1',
            kind: KIND.pure_proxy,
            delegateAddress: '5Del',
            realAddress: '5Pure',
            proxyType: 'Any',
            delay: 0,
            createdAt: 't',
            realPaysFee: true,
        };
        vmInternals(vm).proxyRelationshipsCacheByGenesis = { [GENESIS_A]: [persisted] };

        const vault = baseVault({
            accounts: [watchAccount('5Main'), { ...watchAccount('5Pure', 'p'), signer: { kind: KIND.pure_proxy } }],
            networkData: {
                [GENESIS_A]: {
                    ...EMPTY_NETWORK_DATA,
                    pureProxyMetas: [
                        {
                            address: '5Pure',
                            spawner: '5S',
                            proxyType: 'Any',
                            spawnerIndex: 0,
                            creationHeight: 1,
                            creationExtrinsicIndex: 0,
                        },
                    ],
                },
            },
        });

        vm.buildUnlockedMemory(vault);
        expect(
            vm.unlockedState?.proxyRelationships.some(
                (r) => r.kind === KIND.pure_proxy && r.delegateAddress === '5Del',
            ),
        ).toBe(true);
    });

    it('does not seed a replacement wallet from the previous wallet derived caches', () => {
        const vm = new VaultManager();
        const persisted: ProxyRelationship = {
            id: 'p1',
            kind: KIND.pure_proxy,
            delegateAddress: '5OldDelegate',
            realAddress: '5Pure',
            proxyType: 'Any',
            delay: 0,
            createdAt: 't',
            realPaysFee: true,
        };
        vmInternals(vm).proxyRelationshipsCacheByGenesis = { [GENESIS_A]: [persisted] };

        const replacement = baseVault({
            accounts: [watchAccount('5Main'), { ...watchAccount('5Pure', 'p'), signer: { kind: KIND.pure_proxy } }],
            networkData: {
                [GENESIS_A]: {
                    ...EMPTY_NETWORK_DATA,
                    pureProxyMetas: [
                        {
                            address: '5Pure',
                            spawner: '5S',
                            proxyType: 'Any',
                            spawnerIndex: 0,
                            creationHeight: 1,
                            creationExtrinsicIndex: 0,
                        },
                    ],
                },
            },
        });

        vm.acceptCommittedWalletReplacement(
            {
                version: 1,
                updatedAt: '2026-01-01T00:00:00.000Z',
                kdf: { algorithm: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: 'AA==' },
                cipher: { algorithm: 'AES-GCM', iv: 'AA==' },
                ciphertext: 'AA==',
            },
            replacement,
        );

        expect(vm.unlockedState?.proxyRelationships).toEqual([]);
        expect(vmInternals(vm).proxyRelationshipsCacheByGenesis).toEqual({});
    });

    it('updatePureProxyChainCache updates in-memory cache and rebuilds merged proxyRelationships', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({
            networkData: {
                [GENESIS_A]: {
                    ...EMPTY_NETWORK_DATA,
                    pureProxyMetas: [
                        {
                            address: '5Pure',
                            spawner: '5S',
                            proxyType: 'Any',
                            spawnerIndex: 0,
                            creationHeight: 1,
                            creationExtrinsicIndex: 0,
                        },
                    ],
                },
            },
            accounts: [watchAccount('5Main'), { ...watchAccount('5Pure', 'p'), signer: { kind: KIND.pure_proxy } }],
        });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);
        const before = vm.unlockedState!.proxyRelationships.length;

        await vm.updatePureProxyChainCache([
            {
                pureAddress: '5Pure',
                delegates: [{ delegate: '5New', proxyType: 'Staking', delay: 1, realPaysFee: false }],
            },
        ]);

        expect(vm.unlockedState?.proxyRelationships.length).toBeGreaterThanOrEqual(before + 1);
        const chainRel = vm.unlockedState?.proxyRelationships.find(
            (r) => r.kind === KIND.pure_proxy && r.delegateAddress === '5New',
        );
        expect(chainRel?.proxyType).toBe('Staking');
        expect(chainRel?.delay).toBe(1);
    });

    it('reports pure proxy chain status from successful chain cache results', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({
            networkData: {
                [GENESIS_A]: {
                    ...EMPTY_NETWORK_DATA,
                    pureProxyMetas: [
                        {
                            address: '5VerifiedPure',
                            spawner: '5S',
                            proxyType: 'Any',
                            spawnerIndex: 0,
                            creationHeight: 1,
                            creationExtrinsicIndex: 0,
                        },
                        {
                            address: '5MissingPure',
                            spawner: '5S',
                            proxyType: 'Any',
                            spawnerIndex: 0,
                            creationHeight: 2,
                            creationExtrinsicIndex: 0,
                        },
                        {
                            address: '5UnknownPure',
                            spawner: '5S',
                            proxyType: 'Any',
                            spawnerIndex: 0,
                            creationHeight: 3,
                            creationExtrinsicIndex: 0,
                        },
                    ],
                },
            },
            accounts: [
                { ...watchAccount('5VerifiedPure', 'v'), signer: { kind: KIND.pure_proxy } },
                { ...watchAccount('5MissingPure', 'm'), signer: { kind: KIND.pure_proxy } },
                { ...watchAccount('5UnknownPure', 'u'), signer: { kind: KIND.pure_proxy } },
            ],
        });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);

        await vm.updatePureProxyChainCache([
            {
                pureAddress: '5VerifiedPure',
                delegates: [{ delegate: '5D', proxyType: 'Any', delay: 0, realPaysFee: false }],
            },
            { pureAddress: '5MissingPure', delegates: [] },
        ]);

        const statuses = vm.getPureProxyChainStatuses(GENESIS_A);
        expect(statuses['5VerifiedPure'].status).toBe('verified');
        expect(statuses['5MissingPure'].status).toBe('not_found');
        expect(statuses['5UnknownPure'].status).toBe('unknown');
    });

    it('clearPureProxyChainCache clears pureProxyChainCache and regularProxyRelationships', () => {
        const vm = new VaultManager();
        vmInternals(vm).regularProxyRelationships = [
            {
                id: 'r',
                kind: KIND.proxy,
                delegateAddress: 'd',
                realAddress: 'r',
                proxyType: 'Any',
                delay: 0,
                createdAt: 't',
                realPaysFee: false,
            },
        ];
        vmInternals(vm).pureProxyChainCache.set('5P', [
            { delegate: 'd', proxyType: 'Any', delay: 0, realPaysFee: false },
        ]);
        vm.clearPureProxyChainCache();
        expect(vmInternals(vm).pureProxyChainCache.size).toBe(0);
        expect(vmInternals(vm).regularProxyRelationships).toEqual([]);
    });

    it('clears pure proxy chain cache when genesis hash changes on buildUnlockedMemory', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({ networkData: { [GENESIS_A]: { ...EMPTY_NETWORK_DATA } } });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);

        await vm.updatePureProxyChainCache([
            { pureAddress: '5Pure', delegates: [{ delegate: '5D', proxyType: 'Any', delay: 0, realPaysFee: true }] },
        ]);
        expect(vmInternals(vm).pureProxyChainCache.has('5Pure')).toBe(true);

        const vaultB = baseVault({
            settings: {
                autoLockMinutes: 15,
                network: {
                    name: 't',
                    rpcEndpoint: 'wss://x',
                    genesisHash: GENESIS_B,
                    chainId: 'c',
                },
            },
            networkData: { [GENESIS_B]: { ...EMPTY_NETWORK_DATA } },
        });
        vm.buildUnlockedMemory(vaultB);

        expect(vmInternals(vm).pureProxyChainCache.size).toBe(0);
    });
});

describe('VaultManager regular-proxy chain cache', () => {
    function proxyRel(
        id: string,
        realAddress: string,
        delegateAddress: string,
        proxyType = 'Any',
        delay = 0,
    ): ProxyRelationship {
        return {
            id,
            kind: KIND.proxy,
            realAddress,
            delegateAddress,
            proxyType,
            delay,
            createdAt: '2020-01-01',
            realPaysFee: false,
        };
    }

    function delegate(delegate: string, proxyType = 'Any', delay = 0, realPaysFee = false): RegularProxyChainDelegate {
        return { delegate, proxyType, delay, realPaysFee };
    }

    it('replaces synced regular relationships for scoped real accounts and preserves external-real rows', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({
            accounts: [watchAccount('5Real')],
            networkData: {
                [GENESIS_A]: {
                    ...EMPTY_NETWORK_DATA,
                    proxyRelationships: [
                        proxyRel('stale', '5Real', '5OldDelegate'),
                        proxyRel('external', '5ExternalReal', '5Real'),
                    ],
                },
            },
        });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);

        await vm.updateRegularProxyChainCache(GENESIS_A, [
            {
                realAddress: '5Real',
                delegates: [delegate('5NewDelegate', 'Staking', 0, true), delegate('5Real', 'Any', 0, false)],
            },
        ]);

        const rels = vm.getCachedProxyRelationships();
        expect(rels.some((rel) => rel.id === 'stale')).toBe(false);
        expect(rels.find((rel) => rel.id === 'external')).toMatchObject({
            realAddress: '5ExternalReal',
            delegateAddress: '5Real',
        });
        expect(rels.find((rel) => rel.delegateAddress === '5NewDelegate')).toMatchObject({
            kind: KIND.proxy,
            realAddress: '5Real',
            proxyType: 'Staking',
            realPaysFee: true,
            verified: true,
            verifiedAt: expect.any(Number),
        });
        expect(rels.some((rel) => rel.realAddress === rel.delegateAddress)).toBe(false);
    });

    it('uses genesis-scoped TTL state for regular proxy sync decisions', () => {
        const vm = new VaultManager();
        expect(vm.shouldSyncRegularProxy('5Real', GENESIS_A)).toBe(true);
        vm.markRegularProxySynced(GENESIS_A, '5Real', 1000);
        expect(vm.shouldSyncRegularProxy('5Real', GENESIS_A, 1001)).toBe(false);
        expect(vm.shouldSyncRegularProxy('5Real', GENESIS_B, 1001)).toBe(true);
    });

    it('persists regular proxy checkedAt so empty proxy results are not refetched after reload inside TTL', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({ accounts: [watchAccount('5Real')] });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);

        await vm.updateRegularProxyChainCache(GENESIS_A, [{ realAddress: '5Real', delegates: [] }]);

        const checkedAt = persistedVault.networkData[GENESIS_A].regularProxySyncCheckedAt?.['5Real'];
        expect(checkedAt).toEqual(expect.any(Number));

        const reloaded = new VaultManager();
        reloaded.buildUnlockedMemory(persistedVault);
        expect(reloaded.shouldSyncRegularProxy('5Real', GENESIS_A, checkedAt! + 1)).toBe(false);
    });

    it('recordRegularProxySyncAttempts persists TTL without changing proxy relationships', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({
            accounts: [watchAccount('5Real')],
            networkData: {
                [GENESIS_A]: {
                    ...EMPTY_NETWORK_DATA,
                    proxyRelationships: [proxyRel('existing', '5Real', '5Delegate')],
                },
            },
        });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);
        const relsBefore = vm.getCachedProxyRelationships();

        await vm.recordRegularProxySyncAttempts(GENESIS_A, ['5Real']);

        expect(persistedVault.networkData[GENESIS_A].regularProxySyncCheckedAt?.['5Real']).toEqual(expect.any(Number));
        expect(vm.getCachedProxyRelationships()).toEqual(relsBefore);
        expect(vm.shouldSyncRegularProxy('5Real', GENESIS_A, Date.now())).toBe(false);

        const reloaded = new VaultManager();
        reloaded.buildUnlockedMemory(persistedVault);
        const checkedAt = persistedVault.networkData[GENESIS_A].regularProxySyncCheckedAt?.['5Real'];
        expect(reloaded.shouldSyncRegularProxy('5Real', GENESIS_A, checkedAt! + 1)).toBe(false);
    });

    it('recordPureProxySyncAttempts persists TTL without changing proxy relationships', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({
            networkData: {
                [GENESIS_A]: {
                    ...EMPTY_NETWORK_DATA,
                    pureProxyMetas: [
                        {
                            address: '5Pure',
                            spawner: '5S',
                            proxyType: 'Any',
                            spawnerIndex: 0,
                            creationHeight: 1,
                            creationExtrinsicIndex: 0,
                        },
                    ],
                },
            },
            accounts: [watchAccount('5Main'), { ...watchAccount('5Pure', 'p'), signer: { kind: KIND.pure_proxy } }],
        });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);
        const relsBefore = vm.getCachedProxyRelationships();

        await vm.recordPureProxySyncAttempts(GENESIS_A, ['5Pure']);

        expect(persistedVault.networkData[GENESIS_A].pureProxySyncCheckedAt?.['5Pure']).toEqual(expect.any(Number));
        expect(vm.getCachedProxyRelationships()).toEqual(relsBefore);
        expect(vm.shouldSyncPureProxy('5Pure', GENESIS_A, Date.now())).toBe(false);

        const reloaded = new VaultManager();
        reloaded.buildUnlockedMemory(persistedVault);
        const checkedAt = persistedVault.networkData[GENESIS_A].pureProxySyncCheckedAt?.['5Pure'];
        expect(reloaded.shouldSyncPureProxy('5Pure', GENESIS_A, checkedAt! + 1)).toBe(false);
    });

    it('updatePureProxyChainCache persists pureProxySyncCheckedAt on success', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({
            networkData: {
                [GENESIS_A]: {
                    ...EMPTY_NETWORK_DATA,
                    pureProxyMetas: [
                        {
                            address: '5Pure',
                            spawner: '5S',
                            proxyType: 'Any',
                            spawnerIndex: 0,
                            creationHeight: 1,
                            creationExtrinsicIndex: 0,
                        },
                    ],
                },
            },
            accounts: [watchAccount('5Main'), { ...watchAccount('5Pure', 'p'), signer: { kind: KIND.pure_proxy } }],
        });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);

        await vm.updatePureProxyChainCache([
            { pureAddress: '5Pure', delegates: [{ delegate: '5D', proxyType: 'Any', delay: 0, realPaysFee: false }] },
        ]);

        expect(persistedVault.networkData[GENESIS_A].pureProxySyncCheckedAt?.['5Pure']).toEqual(expect.any(Number));
    });

    it('uses genesis-scoped TTL state for pure proxy sync decisions', () => {
        const vm = new VaultManager();
        expect(vm.shouldSyncPureProxy('5Pure', GENESIS_A)).toBe(true);
        vm.markPureProxySynced(GENESIS_A, '5Pure', 1000);
        expect(vm.shouldSyncPureProxy('5Pure', GENESIS_A, 1001)).toBe(false);
        expect(vm.shouldSyncPureProxy('5Pure', GENESIS_B, 1001)).toBe(true);
    });

    it('uses delegate-set hash and TTL for delegate proxy discovery decisions', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({ accounts: [softwareAccount('5Delegate')] });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);
        const accounts = vm.unlockedState!.accounts;

        expect(vm.shouldSyncDelegateProxyDiscovery(accounts)).toBe(true);

        await vm.updateDelegateProxyDiscoveryCache(GENESIS_A, [], ['5Delegate'], '5Delegate');
        const checkedAt = persistedVault.networkData[GENESIS_A].delegateProxyDiscoveryCheckedAt!;
        expect(vm.shouldSyncDelegateProxyDiscovery(accounts, checkedAt + 1)).toBe(false);
        expect(vm.shouldSyncDelegateProxyDiscovery(accounts, checkedAt + 30 * 60 * 1000 + 1)).toBe(true);
    });

    it('forces delegate proxy discovery when wallet delegate set changes', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({ accounts: [softwareAccount('5DelegateA')] });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);

        await vm.updateDelegateProxyDiscoveryCache(GENESIS_A, [], ['5DelegateA'], '5DelegateA');
        expect(vm.shouldSyncDelegateProxyDiscovery(vm.unlockedState!.accounts, 1000)).toBe(false);

        persistedVault = baseVault({ accounts: [softwareAccount('5DelegateA'), softwareAccount('5DelegateB', 'sw2')] });
        vm.buildUnlockedMemory(persistedVault);
        expect(vm.shouldSyncDelegateProxyDiscovery(vm.unlockedState!.accounts, 1000)).toBe(true);
    });

    it('throttles delegate proxy discovery retries after a failed attempt', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({ accounts: [softwareAccount('5Delegate')] });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);
        const accounts = vm.unlockedState!.accounts;

        // A failed scan records `attemptedAt` but never `checkedAt`, so the delegate-set hash stays
        // unset (mismatched). The failure backoff must still throttle the retry.
        await vm.recordDelegateProxyDiscoveryAttempt(GENESIS_A);
        const attemptedAt = persistedVault.networkData[GENESIS_A].delegateProxyDiscoveryAttemptedAt!;
        const failureTtlMs = 5 * 60 * 1000;
        expect(vm.shouldSyncDelegateProxyDiscovery(accounts, attemptedAt + 1)).toBe(false);
        expect(vm.shouldSyncDelegateProxyDiscovery(accounts, attemptedAt + failureTtlMs + 1)).toBe(true);
    });

    it('re-runs delegate proxy discovery on set change after success without failure backoff', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({ accounts: [softwareAccount('5DelegateA')] });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);

        // A successful scan sets `checkedAt === attemptedAt`, so a subsequent delegate-set change
        // must trigger a rescan immediately — the failure backoff must not apply to a success.
        await vm.updateDelegateProxyDiscoveryCache(GENESIS_A, [], ['5DelegateA'], '5DelegateA');
        const checkedAt = persistedVault.networkData[GENESIS_A].delegateProxyDiscoveryCheckedAt!;

        persistedVault = baseVault({ accounts: [softwareAccount('5DelegateA'), softwareAccount('5DelegateB', 'sw2')] });
        vm.buildUnlockedMemory(persistedVault);
        expect(vm.shouldSyncDelegateProxyDiscovery(vm.unlockedState!.accounts, checkedAt + 1)).toBe(true);
    });

    it('replaces only wallet-delegate relationships during delegate discovery cache update', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({
            accounts: [softwareAccount('5Delegate'), watchAccount('5Real')],
            networkData: {
                [GENESIS_A]: {
                    ...EMPTY_NETWORK_DATA,
                    proxyRelationships: [
                        {
                            id: 'external-delegate',
                            kind: KIND.proxy,
                            realAddress: '5Real',
                            delegateAddress: '5ExternalDelegate',
                            proxyType: 'Any',
                            delay: 0,
                            createdAt: '2020-01-01',
                            realPaysFee: false,
                        },
                        {
                            id: 'stale-wallet-delegate',
                            kind: KIND.proxy,
                            realAddress: '5OldReal',
                            delegateAddress: '5Delegate',
                            proxyType: 'Any',
                            delay: 0,
                            createdAt: '2020-01-01',
                            realPaysFee: false,
                        },
                    ],
                },
            },
        });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);

        await vm.updateDelegateProxyDiscoveryCache(
            GENESIS_A,
            [
                {
                    realAddress: '5ExternalReal',
                    delegates: [{ delegate: '5Delegate', proxyType: 'Staking', delay: 0, realPaysFee: false }],
                },
            ],
            ['5Delegate'],
            '5Delegate',
        );

        const rels = vm.getCachedProxyRelationships();
        expect(rels.find((rel) => rel.id === 'stale-wallet-delegate')).toBeUndefined();
        expect(rels.find((rel) => rel.id === 'external-delegate')).toMatchObject({
            delegateAddress: '5ExternalDelegate',
        });
        expect(rels.find((rel) => rel.delegateAddress === '5Delegate')).toMatchObject({
            realAddress: '5ExternalReal',
            proxyType: 'Staking',
            verified: true,
        });
        expect(persistedVault.networkData[GENESIS_A].delegateProxyDiscoveryDelegateSetHash).toBe('5Delegate');
    });

    it('updates realPaysFee for external-real rows across discovery runs', async () => {
        const vm = new VaultManager();
        let persistedVault = baseVault({ accounts: [softwareAccount('5Delegate')] });
        vi.spyOn(vm, 'patchAndPersistVault').mockImplementation(async (patchFn: any) => {
            const { patched, result } = await patchFn(persistedVault);
            persistedVault = patched;
            vm.buildUnlockedMemory(persistedVault);
            return result;
        });
        vm.buildUnlockedMemory(persistedVault);

        // First scan reports real pays fee; only discovery writes this external-real row.
        await vm.updateDelegateProxyDiscoveryCache(
            GENESIS_A,
            [
                {
                    realAddress: '5ExternalReal',
                    delegates: [{ delegate: '5Delegate', proxyType: 'Staking', delay: 0, realPaysFee: true }],
                },
            ],
            ['5Delegate'],
            '5Delegate',
        );
        expect(vm.getCachedProxyRelationships().find((rel) => rel.delegateAddress === '5Delegate')?.realPaysFee).toBe(
            true,
        );

        // Chain flips: the next scan must overwrite the stored flag, not pin the first value.
        await vm.updateDelegateProxyDiscoveryCache(
            GENESIS_A,
            [
                {
                    realAddress: '5ExternalReal',
                    delegates: [{ delegate: '5Delegate', proxyType: 'Staking', delay: 0, realPaysFee: false }],
                },
            ],
            ['5Delegate'],
            '5Delegate',
        );
        expect(vm.getCachedProxyRelationships().find((rel) => rel.delegateAddress === '5Delegate')?.realPaysFee).toBe(
            false,
        );
    });

    it('keeps locked proxy relationship snapshots scoped per genesis hash', async () => {
        const vm = new VaultManager();
        const finneyRels: ProxyRelationship[] = [
            {
                id: 'finney-rel',
                kind: KIND.proxy,
                delegateAddress: '5Delegate',
                realAddress: '5FinneyReal',
                proxyType: 'Any',
                delay: 0,
                createdAt: '2020-01-01',
                realPaysFee: false,
            },
        ];
        const testnetRels: ProxyRelationship[] = [
            {
                id: 'testnet-rel',
                kind: KIND.proxy,
                delegateAddress: '5Delegate',
                realAddress: '5TestnetReal',
                proxyType: 'Staking',
                delay: 0,
                createdAt: '2020-01-01',
                realPaysFee: false,
            },
        ];

        await vm.persistProxyRelationshipsCache(finneyRels, GENESIS_A);
        await vm.persistProxyRelationshipsCache(testnetRels, GENESIS_B);
        vmInternals(vm).networkConfigCache = {
            name: 'testnet',
            rpcEndpoint: 'wss://test',
            genesisHash: GENESIS_B,
            chainId: 'testnet',
        };

        expect(vm.getCachedProxyRelationships()).toEqual(testnetRels);
        vmInternals(vm).networkConfigCache = {
            name: 'finney',
            rpcEndpoint: 'wss://finney',
            genesisHash: GENESIS_A,
            chainId: 'finney',
        };
        expect(vm.getCachedProxyRelationships()).toEqual(finneyRels);
    });
});

describe('VaultManager legacy proxy cache migration', () => {
    it('migrates a legacy flat-array proxy cache under the cached network genesis hash', async () => {
        const { getLocalStorageValue } = await import('../../platform/storage');
        const legacyRels: ProxyRelationship[] = [
            {
                id: 'legacy_1',
                kind: KIND.proxy,
                delegateAddress: '5Del',
                realAddress: '5Real',
                proxyType: 'Any',
                delay: 0,
                createdAt: '2020-01-01',
                realPaysFee: false,
            },
        ];
        const networkConfig = {
            name: 'finney',
            rpcEndpoint: 'wss://finney',
            genesisHash: GENESIS_A,
            chainId: 'finney',
        };

        vi.mocked(getLocalStorageValue).mockImplementation(async (key: string) => {
            if (key === 'tao_wallet_accounts_public_v1') return null;
            if (key === 'tao_wallet_network_config_cache_v1') return networkConfig;
            if (key === 'tao_wallet_proxy_relationships_cache_v1') return legacyRels;
            return null;
        });

        const vm = new VaultManager();
        await vm.loadAccountsPublicCacheFromStorage();

        expect(vm.getCachedProxyRelationships()).toEqual(legacyRels);
        expect(vmInternals(vm).proxyRelationshipsCacheByGenesis).toEqual({ [GENESIS_A]: legacyRels });
    });

    it('returns empty when legacy array is empty', async () => {
        const { getLocalStorageValue } = await import('../../platform/storage');
        vi.mocked(getLocalStorageValue).mockImplementation(async (key: string) => {
            if (key === 'tao_wallet_network_config_cache_v1') return null;
            if (key === 'tao_wallet_proxy_relationships_cache_v1') return [];
            return null;
        });

        const vm = new VaultManager();
        await vm.loadAccountsPublicCacheFromStorage();

        expect(vm.getCachedProxyRelationships()).toEqual([]);
        expect(vmInternals(vm).proxyRelationshipsCacheByGenesis).toEqual({});
    });

    it('parses the new per-genesis format unchanged', async () => {
        const { getLocalStorageValue } = await import('../../platform/storage');
        const newFormatData = {
            [GENESIS_A]: [
                {
                    id: 'new_1',
                    kind: KIND.proxy,
                    delegateAddress: '5D',
                    realAddress: '5R',
                    proxyType: 'Staking',
                    delay: 0,
                    createdAt: '2020-01-01',
                    realPaysFee: true,
                },
            ],
        };
        vi.mocked(getLocalStorageValue).mockImplementation(async (key: string) => {
            if (key === 'tao_wallet_network_config_cache_v1')
                return { name: 'f', rpcEndpoint: 'wss://x', genesisHash: GENESIS_A, chainId: 'c' };
            if (key === 'tao_wallet_proxy_relationships_cache_v1') return newFormatData;
            return null;
        });

        const vm = new VaultManager();
        await vm.loadAccountsPublicCacheFromStorage();

        expect(vmInternals(vm).proxyRelationshipsCacheByGenesis).toEqual(newFormatData);
    });
});
