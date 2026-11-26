/**
 * Unit tests for delegate-centric Proxy::Proxies discovery scan.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { DELEGATE_PROXY_DISCOVERY_PAGE_SIZE, DELEGATE_PROXY_DISCOVERY_STORAGE_BATCH } from '../../shared/constants';

const chainRequestMock = vi.fn();
const batchDecodeStorageMock = vi.fn();
const queryRealPaysFeeMock = vi.fn();

vi.mock('../chain', () => ({
    getChainHandle: vi.fn(async () => ({
        request: (...args: unknown[]) => chainRequestMock(...args),
        batchDecodeStorage: (...args: unknown[]) => batchDecodeStorageMock(...args),
        genesisHash: '0xmock',
        specVersion: 1,
    })),
    PALLETS: { Proxy: 'Proxy' },
    STORAGE: { Proxy: { Proxies: 'Proxies' } },
}));

vi.mock('@polkadot/util-crypto', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@polkadot/util-crypto')>();
    return {
        ...actual,
        encodeAddress: vi.fn((bytes: Uint8Array, prefix: number) => `5Real_${bytes[0]}_p${prefix}`),
    };
});

vi.mock('../proxy-filter', () => ({
    getProxyFilterData: vi.fn(async () => undefined),
    getProxyTypeName: vi.fn((index: number) => (index === 8 ? 'Staking' : 'Any')),
}));

vi.mock('../proxy-chain', () => ({
    queryRealPaysFee: (...args: unknown[]) => queryRealPaysFeeMock(...args),
}));

import { proxyProxiesKey } from '../chain-utils';
import { scanDelegateProxyRelationshipsForWallet } from '../delegate-proxy-discovery';

const WALLET_DELEGATE_ADDR = '5Real_170_p42';

type ProxyEntry = { delegate: string; proxy_type: { type: string }; delay: number };
type DecodedProxiesValue = [ProxyEntry[], bigint] | undefined;

function mockChain(keys: string[], decodedByKey: Record<string, DecodedProxiesValue>): void {
    chainRequestMock.mockImplementation(async (method: string, params: unknown[]) => {
        if (method === 'state_getKeysPaged') {
            return (params as unknown[])[2] ? [] : keys;
        }
        return null;
    });
    batchDecodeStorageMock.mockImplementation(async (_pallet: string, _storage: string, batch: string[]) => {
        return batch.map((key) => decodedByKey[key]);
    });
}

function realKeyFor(fill: number): { key: string; address: string } {
    const pub = new Uint8Array(32).fill(fill);
    return { key: proxyProxiesKey(pub), address: `5Real_${fill}_p42` };
}

beforeEach(() => {
    chainRequestMock.mockReset();
    batchDecodeStorageMock.mockReset();
    queryRealPaysFeeMock.mockReset();
    queryRealPaysFeeMock.mockResolvedValue(false);
    vi.clearAllMocks();
});

describe('scanDelegateProxyRelationshipsForWallet', () => {
    it('returns empty array when wallet has no delegates to match', async () => {
        const out = await scanDelegateProxyRelationshipsForWallet('wss://test', []);
        expect(out).toEqual([]);
        expect(chainRequestMock).not.toHaveBeenCalled();
    });

    it('filters scan results to wallet delegate addresses only', async () => {
        const real = realKeyFor(0x11);
        const decoded: DecodedProxiesValue = [
            [
                { delegate: WALLET_DELEGATE_ADDR, proxy_type: { type: 'Staking' }, delay: 0 },
                { delegate: '5Other', proxy_type: { type: 'Any' }, delay: 0 },
            ],
            0n,
        ];
        mockChain([real.key], { [real.key]: decoded });

        const out = await scanDelegateProxyRelationshipsForWallet('wss://test', [WALLET_DELEGATE_ADDR]);

        expect(out).toEqual([
            {
                realAddress: real.address,
                delegates: [{ delegate: WALLET_DELEGATE_ADDR, proxyType: 'Staking', delay: 0, realPaysFee: false }],
            },
        ]);
    });

    it('follows pagination until a short page is returned', async () => {
        const page1 = Array.from({ length: DELEGATE_PROXY_DISCOVERY_PAGE_SIZE }, (_, i) => `0xkey${i}`);
        const page2 = ['0xlast'];
        chainRequestMock.mockImplementation(async (method: string, params: unknown[]) => {
            if (method === 'state_getKeysPaged') {
                return (params as unknown[])[2] ? page2 : page1;
            }
            return null;
        });
        batchDecodeStorageMock.mockResolvedValue([]);

        const out = await scanDelegateProxyRelationshipsForWallet('wss://test', [WALLET_DELEGATE_ADDR]);

        const pagedCalls = chainRequestMock.mock.calls.filter((call) => call[0] === 'state_getKeysPaged');
        expect(pagedCalls.length).toBe(2);
        expect(pagedCalls[1][1][2]).toBe(page1[page1.length - 1]);
        expect(out).toEqual([]);
    });

    it('queries storage in batches capped at the configured batch size', async () => {
        const count = DELEGATE_PROXY_DISCOVERY_STORAGE_BATCH + 1;
        const reals = Array.from({ length: count }, (_, i) => realKeyFor(i + 1));
        const decoded: DecodedProxiesValue = [
            [{ delegate: WALLET_DELEGATE_ADDR, proxy_type: { type: 'Staking' }, delay: 0 }],
            0n,
        ];
        const decodedByKey = Object.fromEntries(reals.map((real) => [real.key, decoded]));
        mockChain(
            reals.map((real) => real.key),
            decodedByKey as Record<string, DecodedProxiesValue>,
        );

        const out = await scanDelegateProxyRelationshipsForWallet('wss://test', [WALLET_DELEGATE_ADDR]);

        expect(batchDecodeStorageMock).toHaveBeenCalledTimes(2);
        expect(batchDecodeStorageMock.mock.calls[0][2].length).toBe(DELEGATE_PROXY_DISCOVERY_STORAGE_BATCH);
        expect(batchDecodeStorageMock.mock.calls[1][2].length).toBe(1);
        expect(out.length).toBe(count);
    });

    it('discards self-proxy entries where the delegate equals the real', async () => {
        const real = realKeyFor(0xaa);
        const decoded: DecodedProxiesValue = [
            [{ delegate: WALLET_DELEGATE_ADDR, proxy_type: { type: 'Staking' }, delay: 0 }],
            0n,
        ];
        mockChain([real.key], { [real.key]: decoded });

        const out = await scanDelegateProxyRelationshipsForWallet('wss://test', [WALLET_DELEGATE_ADDR]);

        expect(out).toEqual([]);
    });

    it('deduplicates identical delegate/proxyType/delay entries for the same real', async () => {
        const real = realKeyFor(0x11);
        const decoded: DecodedProxiesValue = [
            [
                { delegate: WALLET_DELEGATE_ADDR, proxy_type: { type: 'Staking' }, delay: 0 },
                { delegate: WALLET_DELEGATE_ADDR, proxy_type: { type: 'Staking' }, delay: 0 },
            ],
            0n,
        ];
        mockChain([real.key], { [real.key]: decoded });

        const out = await scanDelegateProxyRelationshipsForWallet('wss://test', [WALLET_DELEGATE_ADDR]);

        expect(out).toHaveLength(1);
        expect(out[0].delegates).toHaveLength(1);
    });

    it('skips entries whose value fails to parse and continues scanning', async () => {
        const bad = realKeyFor(0x11);
        const good = realKeyFor(0x22);
        const decoded: DecodedProxiesValue = [
            [{ delegate: WALLET_DELEGATE_ADDR, proxy_type: { type: 'Staking' }, delay: 0 }],
            0n,
        ];
        mockChain([bad.key, good.key], { [bad.key]: undefined, [good.key]: decoded });

        const out = await scanDelegateProxyRelationshipsForWallet('wss://test', [WALLET_DELEGATE_ADDR]);

        expect(out).toEqual([
            {
                realAddress: good.address,
                delegates: [{ delegate: WALLET_DELEGATE_ADDR, proxyType: 'Staking', delay: 0, realPaysFee: false }],
            },
        ]);
    });

    it('resolves realPaysFee from chain per unique (real, delegate) pair', async () => {
        const real = realKeyFor(0x11);
        const decoded: DecodedProxiesValue = [
            [
                { delegate: WALLET_DELEGATE_ADDR, proxy_type: { type: 'Staking' }, delay: 0 },
                { delegate: WALLET_DELEGATE_ADDR, proxy_type: { type: 'Any' }, delay: 5 },
            ],
            0n,
        ];
        mockChain([real.key], { [real.key]: decoded });
        queryRealPaysFeeMock.mockResolvedValue(true);

        const out = await scanDelegateProxyRelationshipsForWallet('wss://test', [WALLET_DELEGATE_ADDR]);

        expect(queryRealPaysFeeMock).toHaveBeenCalledTimes(1);
        expect(queryRealPaysFeeMock).toHaveBeenCalledWith('wss://test', real.address, WALLET_DELEGATE_ADDR);
        expect(out[0].delegates.every((delegate) => delegate.realPaysFee === true)).toBe(true);
    });

    it('defaults realPaysFee to false when the chain lookup rejects', async () => {
        const real = realKeyFor(0x11);
        const decoded: DecodedProxiesValue = [
            [{ delegate: WALLET_DELEGATE_ADDR, proxy_type: { type: 'Staking' }, delay: 0 }],
            0n,
        ];
        mockChain([real.key], { [real.key]: decoded });
        queryRealPaysFeeMock.mockRejectedValue(new Error('rpc down'));

        const out = await scanDelegateProxyRelationshipsForWallet('wss://test', [WALLET_DELEGATE_ADDR]);

        expect(out[0].delegates[0].realPaysFee).toBe(false);
    });
});
