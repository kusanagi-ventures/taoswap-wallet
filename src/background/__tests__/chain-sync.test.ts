/**
 * Unit tests for chain sync (src/background/__tests__/chain-sync.test.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

const wsRpcCallMock = vi.fn();

vi.mock('../rpc', () => ({
    wsRpcCall: (...args: unknown[]) => wsRpcCallMock(...args),
    closeConnection: vi.fn(),
}));

vi.mock('../chain/transport', () => ({
    papiRpcCall: vi.fn(),
    closeTransport: vi.fn(),
    trackCallStart: vi.fn(),
    trackCallEnd: vi.fn(),
}));

const mockChainGetStorage = vi.fn();
const mockChainBuildStorageKey = vi.fn().mockReturnValue('0xmock_key');
const mockChainRequest = vi.fn();

vi.mock('../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue({
        genesisHash: '0xtest',
        specVersion: 100,
        runtimeCall: vi.fn().mockResolvedValue([]),
        getStorage: (...args: unknown[]) => mockChainGetStorage(...args),
        buildStorageKey: (...args: unknown[]) => mockChainBuildStorageKey(...args),
        request: (...args: unknown[]) => mockChainRequest(...args),
    }),
    PALLETS: { Proxy: 'Proxy', System: 'System' },
    CALLS: { Proxy: { proxy: 'proxy' } },
    STORAGE: { Proxy: { Proxies: 'Proxies', RealPaysFeeConsentV1: 'RealPaysFeeConsentV1' } },
    CONSTANTS: {},
    RPC_METHODS: { state_getStorage: 'state_getStorage' },
}));

vi.mock('@polkadot/util-crypto', () => ({
    blake2AsU8a: vi.fn((data: Uint8Array) => new Uint8Array(32).fill(data[0] ?? 0)),
    decodeAddress: vi.fn((addr: string) => new Uint8Array(32).fill(addr.charCodeAt(0))),
    encodeAddress: vi.fn((_bytes: Uint8Array, prefix: number) => `5Encoded_prefix${prefix}`),
    xxhashAsU8a: vi.fn((_data: unknown, bits: number) => new Uint8Array(bits / 8).fill(0x99)),
}));

vi.mock('../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../shared/constants')>()),
    BITTENSOR_SS58_PREFIX: 42,
}));

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    error: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
    catchDebug: vi.fn((_t: string, _m: string, fallback?: (e: unknown) => void) => (e: unknown) => {
        fallback?.(e);
    }),
}));

const scanDelegateProxyRelationshipsForWalletMock = vi.fn();

vi.mock('../delegate-proxy-discovery', () => ({
    scanDelegateProxyRelationshipsForWallet: (...args: unknown[]) =>
        scanDelegateProxyRelationshipsForWalletMock(...args),
}));

import * as proxyChain from '../proxy-chain';
import {
    ChainSyncManager,
    delegateProxyDiscoveryTask,
    pureProxySyncTask,
    regularProxySyncTask,
    type ChainSyncContext,
} from '../chain-sync';
import { queryPureProxyDelegatesWithFee } from '../proxy-chain';
import { KIND, type VaultAccountPublicInfo } from '../../shared/types';
import { _setCache } from '../proxy-filter';

function makeChainSyncContext(overrides: Partial<ChainSyncContext> = {}): ChainSyncContext {
    return {
        genesisHash: '0xgenesis',
        rpcEndpoint: 'wss://test',
        accounts: [],
        updatePureProxyChainCache: vi.fn(),
        shouldSyncRegularProxy: vi.fn(() => true),
        shouldSyncPureProxy: vi.fn(() => true),
        updateRegularProxyChainCache: vi.fn(),
        recordRegularProxySyncAttempts: vi.fn(),
        recordPureProxySyncAttempts: vi.fn(),
        shouldSyncDelegateProxyDiscovery: vi.fn(() => false),
        updateDelegateProxyDiscoveryCache: vi.fn(),
        recordDelegateProxyDiscoveryAttempt: vi.fn(),
        ...overrides,
    };
}

beforeEach(() => {
    wsRpcCallMock.mockReset();
    mockChainGetStorage.mockReset();
    mockChainBuildStorageKey.mockReset().mockReturnValue('0xmock_key');
    mockChainRequest.mockReset();
    scanDelegateProxyRelationshipsForWalletMock.mockReset();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    _setCache({
        specVersion: 100,
        types: [
            { name: 'Any', index: 0, deprecated: false },
            { name: 'Owner', index: 1, deprecated: false },
            { name: 'NonCritical', index: 2, deprecated: false },
            { name: 'NonTransfer', index: 3, deprecated: false },
            { name: 'Senate', index: 4, deprecated: true },
            { name: 'NonFungible', index: 5, deprecated: false },
            { name: 'Triumvirate', index: 6, deprecated: true },
            { name: 'Governance', index: 7, deprecated: true },
            { name: 'Staking', index: 8, deprecated: false },
            { name: 'Registration', index: 9, deprecated: false },
            { name: 'Transfer', index: 10, deprecated: false },
            { name: 'SmallTransfer', index: 11, deprecated: false },
            { name: 'RootWeights', index: 12, deprecated: true },
            { name: 'ChildKeys', index: 13, deprecated: false },
            { name: 'SudoUncheckedSetCode', index: 14, deprecated: false },
            { name: 'SwapHotkey', index: 15, deprecated: false },
            { name: 'SubnetLeaseBeneficiary', index: 16, deprecated: false },
            { name: 'RootClaim', index: 17, deprecated: false },
        ],
        filters: [],
    });
});

describe('ChainSyncManager', () => {
    it('registers tasks and runs all in order', async () => {
        const order: string[] = [];
        const manager = new ChainSyncManager();
        const ctx = makeChainSyncContext();
        manager.register({
            name: 'a',
            async execute(c) {
                order.push('a');
                expect(c).toBe(ctx);
            },
        });
        manager.register({
            name: 'b',
            async execute() {
                order.push('b');
            },
        });
        await manager.runAll(ctx);
        expect(order).toEqual(['a', 'b']);
    });

    it('continues after a task throws and completes remaining tasks', async () => {
        const order: string[] = [];
        const manager = new ChainSyncManager();
        const ctx = makeChainSyncContext();
        manager.register({
            name: 'fail',
            async execute() {
                order.push('fail-start');
                throw new Error('task boom');
            },
        });
        manager.register({
            name: 'after',
            async execute() {
                order.push('after');
            },
        });
        await manager.runAll(ctx);
        expect(order).toEqual(['fail-start', 'after']);
    });

    it('does not run concurrently: second runAll is skipped while first is in flight', async () => {
        const manager = new ChainSyncManager();
        let runningInner = false;
        let overlap = false;
        const ctx = makeChainSyncContext();
        let release!: () => void;
        const barrier = new Promise<void>((r) => {
            release = r;
        });
        manager.register({
            name: 'slow',
            async execute() {
                if (runningInner) overlap = true;
                runningInner = true;
                await barrier;
                runningInner = false;
            },
        });
        const first = manager.runAll(ctx);
        const second = manager.runAll(ctx);
        release();
        await Promise.all([first, second]);
        expect(overlap).toBe(false);
    });

    it('sets rerunNeeded when a second runAll arrives during an in-flight sync', async () => {
        const manager = new ChainSyncManager();
        const ctx = makeChainSyncContext();
        let release!: () => void;
        const barrier = new Promise<void>((r) => {
            release = r;
        });
        manager.register({
            name: 'slow',
            async execute() {
                await barrier;
            },
        });
        const first = manager.runAll(ctx);
        await manager.runAll(ctx);
        expect(manager.rerunNeeded).toBe(true);
        release();
        await first;
    });

    it('clears rerunNeeded at the start of a fresh run', async () => {
        const manager = new ChainSyncManager();
        const ctx = makeChainSyncContext();
        let release!: () => void;
        const barrier = new Promise<void>((r) => {
            release = r;
        });
        manager.register({
            name: 'slow',
            async execute() {
                await barrier;
            },
        });
        const first = manager.runAll(ctx);
        await manager.runAll(ctx);
        expect(manager.rerunNeeded).toBe(true);
        release();
        await first;
        // Start a fresh run — flag should clear
        manager.register({ name: 'noop', async execute() {} });
        await manager.runAll(ctx);
        expect(manager.rerunNeeded).toBe(false);
    });

    it('reset() clears rerunNeeded', async () => {
        const manager = new ChainSyncManager();
        const ctx = makeChainSyncContext();
        let release!: () => void;
        const barrier = new Promise<void>((r) => {
            release = r;
        });
        manager.register({
            name: 'slow',
            async execute() {
                await barrier;
            },
        });
        const first = manager.runAll(ctx);
        await manager.runAll(ctx);
        manager.reset();
        expect(manager.rerunNeeded).toBe(false);
        release();
        await first;
    });
});

describe('pureProxySyncTask', () => {
    const pureAcc = (address: string): VaultAccountPublicInfo => ({
        id: '1',
        label: 'pure',
        address,
        createdAt: 't',
        signer: { kind: KIND.pure_proxy },
    });

    it('skips chain queries and does not call updatePureProxyChainCache when no pure proxy accounts', async () => {
        const updatePureProxyChainCache = vi.fn();
        const spy = vi.spyOn(proxyChain, 'queryPureProxyDelegatesWithFee').mockResolvedValue([]);
        const ctx = makeChainSyncContext({
            accounts: [{ ...pureAcc('5Pure'), signer: { kind: KIND.software } }],
            updatePureProxyChainCache,
        });
        await pureProxySyncTask.execute(ctx);
        expect(spy).not.toHaveBeenCalled();
        expect(updatePureProxyChainCache).not.toHaveBeenCalled();
    });

    it('fetches delegates per pure account and updates cache with fulfilled results', async () => {
        const updatePureProxyChainCache = vi.fn();
        vi.spyOn(proxyChain, 'queryPureProxyDelegatesWithFee').mockImplementation(async (_rpc, addr) => [
            { delegate: `d-${addr}`, proxyType: 'Staking', delay: 0, realPaysFee: true },
        ]);
        const ctx = makeChainSyncContext({
            accounts: [pureAcc('5P1'), pureAcc('5P2')],
            updatePureProxyChainCache,
        });
        await pureProxySyncTask.execute(ctx);
        expect(updatePureProxyChainCache).toHaveBeenCalledTimes(1);
        const arg = updatePureProxyChainCache.mock.calls[0][0];
        expect(arg).toHaveLength(2);
        expect(arg).toEqual(
            expect.arrayContaining([
                { pureAddress: '5P1', delegates: expect.any(Array) },
                { pureAddress: '5P2', delegates: expect.any(Array) },
            ]),
        );
    });

    it('handles partial failure via Promise.allSettled: only fulfilled pure accounts update cache', async () => {
        const updatePureProxyChainCache = vi.fn();
        const recordPureProxySyncAttempts = vi.fn();
        vi.spyOn(proxyChain, 'queryPureProxyDelegatesWithFee').mockImplementation(async (_rpc, addr) => {
            if (addr === '5Bad') throw new Error('RPC failed');
            return [{ delegate: '5Ok', proxyType: 'Any', delay: 0, realPaysFee: false }];
        });
        const ctx = makeChainSyncContext({
            accounts: [pureAcc('5Bad'), pureAcc('5Good')],
            updatePureProxyChainCache,
            recordPureProxySyncAttempts,
        });
        await pureProxySyncTask.execute(ctx);
        expect(updatePureProxyChainCache).toHaveBeenCalledWith([
            { pureAddress: '5Good', delegates: [{ delegate: '5Ok', proxyType: 'Any', delay: 0, realPaysFee: false }] },
        ]);
        expect(recordPureProxySyncAttempts).toHaveBeenCalledWith('0xgenesis', ['5Bad']);
    });

    it('records pure proxy sync attempts when every pure account query rejects', async () => {
        const updatePureProxyChainCache = vi.fn();
        const recordPureProxySyncAttempts = vi.fn();
        vi.spyOn(proxyChain, 'queryPureProxyDelegatesWithFee').mockRejectedValue(new Error('all fail'));
        const ctx = makeChainSyncContext({
            accounts: [pureAcc('5A')],
            updatePureProxyChainCache,
            recordPureProxySyncAttempts,
        });
        await pureProxySyncTask.execute(ctx);
        expect(updatePureProxyChainCache).not.toHaveBeenCalled();
        expect(recordPureProxySyncAttempts).toHaveBeenCalledWith('0xgenesis', ['5A']);
    });

    it('skips pure proxy accounts inside TTL via shouldSyncPureProxy', async () => {
        const spy = vi.spyOn(proxyChain, 'queryPureProxyDelegatesWithFee').mockResolvedValue([]);
        const shouldSyncPureProxy = vi.fn((addr: string) => addr === '5Fresh');
        const ctx = makeChainSyncContext({
            accounts: [pureAcc('5Stale'), pureAcc('5Fresh')],
            shouldSyncPureProxy,
        });
        await pureProxySyncTask.execute(ctx);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith('wss://test', '5Fresh');
    });
});

describe('regularProxySyncTask', () => {
    const account = (
        address: string,
        signer: VaultAccountPublicInfo['signer'] = { kind: KIND.software },
    ): VaultAccountPublicInfo => ({
        id: address,
        label: address,
        address,
        createdAt: 't',
        signer,
    });

    it('discovers regular proxy delegates for non-pure wallet accounts and updates fee payer metadata', async () => {
        const updateRegularProxyChainCache = vi.fn();
        vi.spyOn(proxyChain, 'queryChainProxies').mockResolvedValueOnce([
            { delegate: '5DelegateA', proxyType: 'Any', delay: 0 },
            { delegate: '5DelegateB', proxyType: 'Staking', delay: 5 },
        ]);
        vi.spyOn(proxyChain, 'queryRealPaysFee').mockResolvedValueOnce(true).mockResolvedValueOnce(false);

        await regularProxySyncTask.execute(
            makeChainSyncContext({
                accounts: [account('5Real')],
                updateRegularProxyChainCache,
            }),
        );

        expect(updateRegularProxyChainCache).toHaveBeenCalledWith('0xgenesis', [
            {
                realAddress: '5Real',
                delegates: [
                    { delegate: '5DelegateA', proxyType: 'Any', delay: 0, realPaysFee: true },
                    { delegate: '5DelegateB', proxyType: 'Staking', delay: 5, realPaysFee: false },
                ],
            },
        ]);
    });

    it('skips pure proxy accounts, stale TTL hits, and self-proxy rows', async () => {
        const updateRegularProxyChainCache = vi.fn();
        const shouldSyncRegularProxy = vi.fn((real: string) => real === '5Real');
        vi.spyOn(proxyChain, 'queryChainProxies').mockResolvedValueOnce([
            { delegate: '5Real', proxyType: 'Any', delay: 0 },
            { delegate: '5Delegate', proxyType: 'Staking', delay: 0 },
        ]);
        vi.spyOn(proxyChain, 'queryRealPaysFee').mockResolvedValueOnce(false);

        await regularProxySyncTask.execute(
            makeChainSyncContext({
                accounts: [account('5Pure', { kind: KIND.pure_proxy }), account('5Fresh'), account('5Real')],
                shouldSyncRegularProxy,
                updateRegularProxyChainCache,
            }),
        );

        expect(proxyChain.queryChainProxies).toHaveBeenCalledTimes(1);
        expect(proxyChain.queryChainProxies).toHaveBeenCalledWith('wss://test', '5Real');
        expect(updateRegularProxyChainCache).toHaveBeenCalledWith('0xgenesis', [
            {
                realAddress: '5Real',
                delegates: [{ delegate: '5Delegate', proxyType: 'Staking', delay: 0, realPaysFee: false }],
            },
        ]);
    });

    it('records regular proxy sync attempts when every scoped account query rejects', async () => {
        const updateRegularProxyChainCache = vi.fn();
        const recordRegularProxySyncAttempts = vi.fn();
        vi.spyOn(proxyChain, 'queryChainProxies').mockRejectedValue(new Error('RPC down'));

        await regularProxySyncTask.execute(
            makeChainSyncContext({
                accounts: [account('5Real')],
                updateRegularProxyChainCache,
                recordRegularProxySyncAttempts,
            }),
        );

        expect(updateRegularProxyChainCache).not.toHaveBeenCalled();
        expect(recordRegularProxySyncAttempts).toHaveBeenCalledWith('0xgenesis', ['5Real']);
    });

    it('records failed regular proxy sync attempts while updating cache for fulfilled accounts', async () => {
        const updateRegularProxyChainCache = vi.fn();
        const recordRegularProxySyncAttempts = vi.fn();
        vi.spyOn(proxyChain, 'queryChainProxies').mockImplementation(async (_rpc, addr) => {
            if (addr === '5Bad') throw new Error('RPC failed');
            return [{ delegate: '5Delegate', proxyType: 'Any', delay: 0 }];
        });
        vi.spyOn(proxyChain, 'queryRealPaysFee').mockResolvedValue(false);

        await regularProxySyncTask.execute(
            makeChainSyncContext({
                accounts: [account('5Bad'), account('5Good')],
                updateRegularProxyChainCache,
                recordRegularProxySyncAttempts,
            }),
        );

        expect(updateRegularProxyChainCache).toHaveBeenCalledWith('0xgenesis', [
            {
                realAddress: '5Good',
                delegates: [{ delegate: '5Delegate', proxyType: 'Any', delay: 0, realPaysFee: false }],
            },
        ]);
        expect(recordRegularProxySyncAttempts).toHaveBeenCalledWith('0xgenesis', ['5Bad']);
    });
});

describe('delegateProxyDiscoveryTask', () => {
    const delegateAccount = (
        address: string,
        signer: VaultAccountPublicInfo['signer'] = { kind: KIND.software },
    ): VaultAccountPublicInfo => ({
        id: address,
        label: address,
        address,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer,
        cryptoType: 'sr25519',
    });

    it('skips when shouldSyncDelegateProxyDiscovery returns false', async () => {
        const updateDelegateProxyDiscoveryCache = vi.fn();
        await delegateProxyDiscoveryTask.execute(
            makeChainSyncContext({
                shouldSyncDelegateProxyDiscovery: vi.fn(() => false),
                updateDelegateProxyDiscoveryCache,
            }),
        );
        expect(scanDelegateProxyRelationshipsForWalletMock).not.toHaveBeenCalled();
        expect(updateDelegateProxyDiscoveryCache).not.toHaveBeenCalled();
    });

    it('skips when wallet has no signable delegates', async () => {
        const updateDelegateProxyDiscoveryCache = vi.fn();
        await delegateProxyDiscoveryTask.execute(
            makeChainSyncContext({
                accounts: [delegateAccount('5Multisig', { kind: KIND.multisig, signatories: ['a'], threshold: 1 })],
                shouldSyncDelegateProxyDiscovery: vi.fn(() => true),
                updateDelegateProxyDiscoveryCache,
            }),
        );
        expect(scanDelegateProxyRelationshipsForWalletMock).not.toHaveBeenCalled();
        expect(updateDelegateProxyDiscoveryCache).not.toHaveBeenCalled();
    });

    it('updates cache with scan results for wallet delegates', async () => {
        const updateDelegateProxyDiscoveryCache = vi.fn();
        scanDelegateProxyRelationshipsForWalletMock.mockResolvedValueOnce([
            {
                realAddress: '5RealExternal',
                delegates: [{ delegate: '5Delegate', proxyType: 'Staking', delay: 0, realPaysFee: false }],
            },
        ]);

        await delegateProxyDiscoveryTask.execute(
            makeChainSyncContext({
                accounts: [delegateAccount('5Delegate')],
                shouldSyncDelegateProxyDiscovery: vi.fn(() => true),
                updateDelegateProxyDiscoveryCache,
            }),
        );

        expect(scanDelegateProxyRelationshipsForWalletMock).toHaveBeenCalledWith('wss://test', ['5Delegate']);
        expect(updateDelegateProxyDiscoveryCache).toHaveBeenCalledWith(
            '0xgenesis',
            [
                {
                    realAddress: '5RealExternal',
                    delegates: [{ delegate: '5Delegate', proxyType: 'Staking', delay: 0, realPaysFee: false }],
                },
            ],
            ['5Delegate'],
            '5Delegate',
        );
    });

    it('records attempt without updating cache when scan fails', async () => {
        const updateDelegateProxyDiscoveryCache = vi.fn();
        const recordDelegateProxyDiscoveryAttempt = vi.fn();
        scanDelegateProxyRelationshipsForWalletMock.mockRejectedValueOnce(new Error('RPC down'));

        await delegateProxyDiscoveryTask.execute(
            makeChainSyncContext({
                accounts: [delegateAccount('5Delegate')],
                shouldSyncDelegateProxyDiscovery: vi.fn(() => true),
                updateDelegateProxyDiscoveryCache,
                recordDelegateProxyDiscoveryAttempt,
            }),
        );

        expect(updateDelegateProxyDiscoveryCache).not.toHaveBeenCalled();
        expect(recordDelegateProxyDiscoveryAttempt).toHaveBeenCalledWith('0xgenesis');
    });
});

describe('queryPureProxyDelegatesWithFee', () => {
    it('returns delegates with realPaysFee from combined proxies + fee queries', async () => {
        mockChainGetStorage.mockResolvedValueOnce([
            [{ delegate: '5DelegateA', proxy_type: { type: 'Staking' }, delay: 1 }],
            1000n,
        ]);
        mockChainRequest.mockResolvedValueOnce('0x');
        const out = await queryPureProxyDelegatesWithFee('wss://test', '5Pure');
        expect(out).toEqual([{ delegate: '5DelegateA', proxyType: 'Staking', delay: 1, realPaysFee: true }]);
    });

    it('returns empty array when queryChainProxies finds no proxies', async () => {
        mockChainGetStorage.mockResolvedValueOnce(undefined);
        const out = await queryPureProxyDelegatesWithFee('wss://test', '5Pure');
        expect(out).toEqual([]);
    });

    it('sets realPaysFee false when queryRealPaysFee rejects for a delegate (partial failure)', async () => {
        mockChainGetStorage.mockResolvedValueOnce([
            [
                { delegate: '5DelegateA', proxy_type: { type: 'Any' }, delay: 0 },
                { delegate: '5DelegateB', proxy_type: { type: 'Any' }, delay: 0 },
            ],
            0n,
        ]);
        mockChainRequest.mockRejectedValueOnce(new Error('fee query failed')).mockResolvedValueOnce('0x');
        const out = await queryPureProxyDelegatesWithFee('wss://test', '5Pure');
        expect(out[0].realPaysFee).toBe(false);
        expect(out[1].realPaysFee).toBe(true);
    });

    it('propagates when queryChainProxies throws (no partial merge at that layer)', async () => {
        mockChainGetStorage.mockRejectedValueOnce(new Error('RPC error'));
        await expect(queryPureProxyDelegatesWithFee('wss://test', '5Pure')).rejects.toThrow('RPC error');
    });
});
