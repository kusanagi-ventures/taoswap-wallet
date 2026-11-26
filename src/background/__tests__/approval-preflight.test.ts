/**
 * Unit tests for approval preflight (src/background/__tests__/approval-preflight.test.ts).
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';

const debugMock = vi.fn();

vi.mock('../../shared/logger', () => ({
    debug: (...args: unknown[]) => debugMock(...args),
    errDetail: vi.fn((err: unknown) => String(err)),
}));

const queryPureProxyMock = vi.fn();
const queryChainProxiesMock = vi.fn();
vi.mock('../proxy-chain', () => ({
    queryPureProxyDelegatesWithFee: (...args: unknown[]) => queryPureProxyMock(...args),
    queryChainProxies: (...args: unknown[]) => queryChainProxiesMock(...args),
}));

vi.mock('../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

import {
    preflightUnlockedProxyRelationships,
    preflightLockedProxyRelationships,
    extractPureProxyAddresses,
    assertCurrentRegularProxyRelationship,
    REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION,
} from '../approval-preflight';
import { buildChainPureProxyRelationship, CHAIN_PURE_PROXY_REL_PREFIX } from '../../domain/proxy';
import {
    KIND,
    type ProxyRelationship,
    type VaultAccountPublicInfo,
    type PureProxyChainDelegate,
} from '../../shared/types';

function makePureDelegate(delegate: string, proxyType = 'Any', delay = 0): PureProxyChainDelegate {
    return { delegate, proxyType, delay, realPaysFee: false };
}

function makeRelationship(
    overrides: Partial<ProxyRelationship> & { id: string; realAddress: string; delegateAddress: string },
): ProxyRelationship {
    return {
        kind: KIND.pure_proxy,
        proxyType: 'Any',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        realPaysFee: false,
        ...overrides,
    };
}

function makeAccount(address: string, kind: string): VaultAccountPublicInfo {
    return { address, signer: { kind } } as VaultAccountPublicInfo;
}

describe('extractPureProxyAddresses', () => {
    it('returns addresses of pure proxy accounts only', () => {
        const accounts = [
            makeAccount('addr1', KIND.pure_proxy),
            makeAccount('addr2', KIND.software),
            makeAccount('addr3', KIND.pure_proxy),
        ];
        expect(extractPureProxyAddresses(accounts)).toEqual(['addr1', 'addr3']);
    });

    it('returns empty array when no pure proxies', () => {
        const accounts = [makeAccount('addr1', KIND.software)];
        expect(extractPureProxyAddresses(accounts)).toEqual([]);
    });
});

describe('buildChainPureProxyRelationship', () => {
    it('produces correct id format with raw proxyType', () => {
        const rel = buildChainPureProxyRelationship('pureAddr', makePureDelegate('delAddr', 'Unknown(0)', 5));
        expect(rel.id).toBe(`${CHAIN_PURE_PROXY_REL_PREFIX}:pureAddr:delAddr:Any:5`);
    });

    it('normalizes proxyType field via normalizeProxyTypeName', () => {
        const rel = buildChainPureProxyRelationship('pureAddr', makePureDelegate('delAddr', 'Unknown(0)'));
        expect(rel.proxyType).toBe('Any');
    });

    it('preserves non-Unknown proxy types', () => {
        const rel = buildChainPureProxyRelationship('pureAddr', makePureDelegate('delAddr', 'Staking'));
        expect(rel.proxyType).toBe('Staking');
        expect(rel.id).toBe(`${CHAIN_PURE_PROXY_REL_PREFIX}:pureAddr:delAddr:Staking:0`);
    });

    it('sets kind to pure_proxy', () => {
        const rel = buildChainPureProxyRelationship('pureAddr', makePureDelegate('delAddr'));
        expect(rel.kind).toBe(KIND.pure_proxy);
    });
});

describe('preflightUnlockedProxyRelationships', () => {
    const mockVault = {
        updatePureProxyCacheForAddress: vi.fn(async () => {}),
    } as any;

    beforeEach(() => {
        vi.clearAllMocks();
        mockVault.updatePureProxyCacheForAddress.mockResolvedValue(undefined);
    });

    it('calls updatePureProxyCacheForAddress for each pure proxy', async () => {
        await preflightUnlockedProxyRelationships(mockVault, 'wss://test', ['addr1', 'addr2'], 8000);
        expect(mockVault.updatePureProxyCacheForAddress).toHaveBeenCalledTimes(2);
        expect(mockVault.updatePureProxyCacheForAddress).toHaveBeenCalledWith('addr1', 'wss://test');
        expect(mockVault.updatePureProxyCacheForAddress).toHaveBeenCalledWith('addr2', 'wss://test');
    });

    it('skips when no pure proxies', async () => {
        await preflightUnlockedProxyRelationships(mockVault, 'wss://test', [], 8000);
        expect(mockVault.updatePureProxyCacheForAddress).not.toHaveBeenCalled();
    });

    it('does not throw on timeout (allSettled)', async () => {
        mockVault.updatePureProxyCacheForAddress.mockImplementation(
            () => new Promise((_r, reject) => setTimeout(() => reject(new Error('timeout')), 10)),
        );
        await expect(
            preflightUnlockedProxyRelationships(mockVault, 'wss://test', ['addr1'], 5),
        ).resolves.toBeUndefined();
    });

    it('logs failures via debug()', async () => {
        mockVault.updatePureProxyCacheForAddress.mockRejectedValue(new Error('fail'));
        await preflightUnlockedProxyRelationships(mockVault, 'wss://test', ['addr1'], 8000);
        expect(debugMock).toHaveBeenCalledWith(
            '[approval-preflight]',
            'unlocked preflight failed',
            expect.objectContaining({ pureAddress: 'addr1' }),
        );
    });
});

describe('preflightLockedProxyRelationships', () => {
    const regularRel = makeRelationship({
        id: 'chain-proxy:real:del:Any:0',
        kind: KIND.proxy,
        realAddress: 'real1',
        delegateAddress: 'del1',
    });
    const cachedPureRel = makeRelationship({
        id: 'chain:pure1:del1:Any:0',
        kind: KIND.pure_proxy,
        realAddress: 'pure1',
        delegateAddress: 'del1',
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns fresh chain data when query succeeds', async () => {
        queryPureProxyMock.mockResolvedValue([makePureDelegate('freshDel')]);
        const result = await preflightLockedProxyRelationships(
            [regularRel, cachedPureRel],
            ['pure1'],
            'wss://test',
            8000,
        );
        const pureRels = result.filter((r) => r.kind === KIND.pure_proxy);
        expect(pureRels).toHaveLength(1);
        expect(pureRels[0].delegateAddress).toBe('freshDel');
    });

    it('falls back to cached data when query fails', async () => {
        queryPureProxyMock.mockRejectedValue(new Error('network'));
        const result = await preflightLockedProxyRelationships(
            [regularRel, cachedPureRel],
            ['pure1'],
            'wss://test',
            8000,
        );
        const pureRels = result.filter((r) => r.kind === KIND.pure_proxy);
        expect(pureRels).toHaveLength(1);
        expect(pureRels[0].delegateAddress).toBe('del1');
    });

    it('preserves regular proxy relationships untouched', async () => {
        queryPureProxyMock.mockResolvedValue([makePureDelegate('freshDel')]);
        const result = await preflightLockedProxyRelationships(
            [regularRel, cachedPureRel],
            ['pure1'],
            'wss://test',
            8000,
        );
        const regulars = result.filter((r) => r.kind === KIND.proxy);
        expect(regulars).toHaveLength(1);
        expect(regulars[0]).toEqual(regularRel);
    });

    it('returns cached rels unchanged when no pure proxies', async () => {
        const result = await preflightLockedProxyRelationships([regularRel, cachedPureRel], [], 'wss://test', 8000);
        expect(result).toEqual([regularRel, cachedPureRel]);
    });

    it('logs failure branches via debug()', async () => {
        queryPureProxyMock.mockRejectedValue(new Error('timeout'));
        await preflightLockedProxyRelationships([cachedPureRel], ['pure1'], 'wss://test', 8000);
        expect(debugMock).toHaveBeenCalledWith(
            '[approval-preflight]',
            'locked preflight failed, using cached data',
            expect.objectContaining({ pureAddress: 'pure1' }),
        );
    });
});

describe('assertCurrentRegularProxyRelationship', () => {
    const realAddress = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const delegateAddress = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
    const proxyFor = { realAddress, proxyType: 'Any', delay: 0 };
    const regularRelationship = makeRelationship({
        id: 'regular',
        kind: KIND.proxy,
        realAddress,
        delegateAddress,
    });

    beforeEach(() => {
        vi.clearAllMocks();
        queryChainProxiesMock.mockResolvedValue([{ delegate: delegateAddress, proxyType: 'Any', delay: 0 }]);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('does not query chain when no proxy route is selected', async () => {
        await expect(
            assertCurrentRegularProxyRelationship(undefined, [], delegateAddress, 'wss://test', 8000),
        ).resolves.toBe(REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION.nonRegular);
        expect(queryChainProxiesMock).not.toHaveBeenCalled();
    });

    it('does not query regular proxy storage for an exact pure proxy relationship', async () => {
        await expect(
            assertCurrentRegularProxyRelationship(
                proxyFor,
                [{ ...regularRelationship, id: 'pure', kind: KIND.pure_proxy }],
                delegateAddress,
                'wss://test',
                8000,
            ),
        ).resolves.toBe(REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION.nonRegular);
        expect(queryChainProxiesMock).not.toHaveBeenCalled();
    });

    it('treats a tuple stored as both a pure proxy and a regular proxy as a pure proxy', async () => {
        await expect(
            assertCurrentRegularProxyRelationship(
                proxyFor,
                [regularRelationship, { ...regularRelationship, id: 'pure', kind: KIND.pure_proxy }],
                delegateAddress,
                'wss://test',
                8000,
            ),
        ).resolves.toBe(REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION.nonRegular);
        expect(queryChainProxiesMock).not.toHaveBeenCalled();
    });

    it('accepts an exact regular proxy relationship from current chain state', async () => {
        await expect(
            assertCurrentRegularProxyRelationship(proxyFor, [regularRelationship], delegateAddress, 'wss://test', 8000),
        ).resolves.toBe(REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION.regular);
        expect(queryChainProxiesMock).toHaveBeenCalledWith('wss://test', realAddress);
    });

    it('matches equivalent AccountIds across alternate SS58 prefixes', async () => {
        const alternateReal = encodeAddress(decodeAddress(realAddress), 0);
        const alternateDelegate = encodeAddress(decodeAddress(delegateAddress), 0);
        expect(alternateReal).not.toBe(realAddress);
        expect(alternateDelegate).not.toBe(delegateAddress);
        queryChainProxiesMock.mockResolvedValue([{ delegate: alternateDelegate, proxyType: 'Any', delay: 0 }]);

        await expect(
            assertCurrentRegularProxyRelationship(
                { ...proxyFor, realAddress: alternateReal },
                [regularRelationship],
                alternateDelegate,
                'wss://test',
                8000,
            ),
        ).resolves.toBe(REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION.regular);
    });

    it.each([
        ['missing local provenance', []],
        ['ambiguous local provenance', [regularRelationship, { ...regularRelationship, id: 'duplicate' }]],
    ])('fails closed for %s', async (_label, relationships) => {
        await expect(
            assertCurrentRegularProxyRelationship(proxyFor, relationships, delegateAddress, 'wss://test', 8000),
        ).rejects.toThrow('current chain state');
        expect(queryChainProxiesMock).not.toHaveBeenCalled();
    });

    it.each([
        ['delegate', [{ delegate: realAddress, proxyType: 'Any', delay: 0 }]],
        ['proxy type', [{ delegate: delegateAddress, proxyType: 'Staking', delay: 0 }]],
        ['delay', [{ delegate: delegateAddress, proxyType: 'Any', delay: 1 }]],
        ['absence', []],
    ])('fails closed when current chain state has a different %s', async (_label, chainRelationships) => {
        queryChainProxiesMock.mockResolvedValue(chainRelationships);
        await expect(
            assertCurrentRegularProxyRelationship(proxyFor, [regularRelationship], delegateAddress, 'wss://test', 8000),
        ).rejects.toThrow('current chain state');
    });

    it('fails closed when the chain query rejects', async () => {
        queryChainProxiesMock.mockRejectedValue(new Error('RPC unavailable'));
        await expect(
            assertCurrentRegularProxyRelationship(proxyFor, [regularRelationship], delegateAddress, 'wss://test', 8000),
        ).rejects.toThrow('current chain state');
    });

    it('fails closed when the chain query times out', async () => {
        vi.useFakeTimers();
        queryChainProxiesMock.mockReturnValue(new Promise(() => undefined));
        const assertion = expect(
            assertCurrentRegularProxyRelationship(proxyFor, [regularRelationship], delegateAddress, 'wss://test', 5),
        ).rejects.toThrow('current chain state');
        await vi.advanceTimersByTimeAsync(5);
        await assertion;
    });
});
