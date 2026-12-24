import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SUBNET_PRICES_CURRENT_TTL_MS, PRICE_CACHE_KEYS } from '../../shared/constants';
import { SUBNET_PRICE_PERIOD_TTL_MS } from '../../shared/subnet-discover';

const mockStorage: Record<string, unknown> = {};

vi.stubGlobal('chrome', {
    storage: {
        local: {
            get: vi.fn(async (key: string) => ({ [key]: mockStorage[key] })),
            set: vi.fn(async (items: Record<string, unknown>) => {
                Object.assign(mockStorage, items);
            }),
        },
    },
});

vi.mock('../archive-rpc', () => ({
    withArchiveConnection: vi.fn(),
}));

const chainRequestMock = vi.fn();
const chainRuntimeCallMock = vi.fn();
const chainDecodeRuntimeCallResultMock = vi.fn();

vi.mock('../chain', () => ({
    getChainHandle: vi.fn(async () => ({
        request: (...args: unknown[]) => chainRequestMock(...args),
        runtimeCall: (...args: unknown[]) => chainRuntimeCallMock(...args),
        decodeRuntimeCallResult: (...args: unknown[]) => chainDecodeRuntimeCallResultMock(...args),
    })),
    RUNTIME_APIS: { SwapRuntimeApi: 'SwapRuntimeApi' },
    RUNTIME_API_METHODS: { SwapRuntimeApi: { currentAlphaPriceAll: 'current_alpha_price_all' } },
}));

vi.mock('../chain-utils', () => ({
    PRICE_SCALE_FACTOR: 1_000_000_000,
}));

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((e: unknown) => String(e)),
}));

import {
    getCachedCurrentPrices,
    saveCurrentPrices,
    getCachedHistoricalPrices,
    getHistoricalPricesByPeriodWithCache,
    saveHistoricalPrices,
} from '../subnet-price-history';

const GENESIS = '0xabc123';

beforeEach(() => {
    for (const k of Object.keys(mockStorage)) delete mockStorage[k];
    chainRequestMock.mockReset();
    chainRuntimeCallMock.mockReset();
    chainDecodeRuntimeCallResultMock.mockReset();
});

describe('getCachedCurrentPrices', () => {
    it('returns null when no cache exists', async () => {
        const result = await getCachedCurrentPrices(GENESIS);
        expect(result).toBeNull();
    });

    it('returns prices with stale=false within TTL', async () => {
        const key = PRICE_CACHE_KEYS.current(GENESIS);
        mockStorage[key] = { fetchedAt: Date.now() - 1000, prices: { '1': 0.5 } };

        const result = await getCachedCurrentPrices(GENESIS);
        expect(result).not.toBeNull();
        expect(result!.stale).toBe(false);
        expect(result!.prices['1']).toBe(0.5);
    });

    it('returns stale=true when TTL expired', async () => {
        const key = PRICE_CACHE_KEYS.current(GENESIS);
        mockStorage[key] = { fetchedAt: Date.now() - SUBNET_PRICES_CURRENT_TTL_MS - 1, prices: { '1': 0.3 } };

        const result = await getCachedCurrentPrices(GENESIS);
        expect(result).not.toBeNull();
        expect(result!.stale).toBe(true);
    });
});

describe('saveCurrentPrices', () => {
    it('saves prices to chrome.storage.local', async () => {
        await saveCurrentPrices(GENESIS, { '1': 0.7, '2': 1.1 });

        const key = PRICE_CACHE_KEYS.current(GENESIS);
        const stored = mockStorage[key] as { fetchedAt: number; prices: Record<string, number> };
        expect(stored.prices).toEqual({ '1': 0.7, '2': 1.1 });
        expect(stored.fetchedAt).toBeGreaterThan(0);
    });
});

describe('getCachedHistoricalPrices', () => {
    it('returns null when no cache exists', async () => {
        const result = await getCachedHistoricalPrices(GENESIS, '1h');
        expect(result).toBeNull();
    });

    it('returns prices with stale=false within TTL', async () => {
        const key = PRICE_CACHE_KEYS.historical(GENESIS, '1h');
        mockStorage[key] = { fetchedAt: Date.now() - 1000, blockNumber: 10000, prices: { '1': 0.4 } };

        const result = await getCachedHistoricalPrices(GENESIS, '1h');
        expect(result).not.toBeNull();
        expect(result!.stale).toBe(false);
        expect(result!.prices['1']).toBe(0.4);
    });

    it('returns stale=true when period TTL expired', async () => {
        const key = PRICE_CACHE_KEYS.historical(GENESIS, '90d');
        mockStorage[key] = {
            fetchedAt: Date.now() - SUBNET_PRICE_PERIOD_TTL_MS['90d'] - 1,
            blockNumber: 5000,
            prices: { '1': 0.2 },
        };

        const result = await getCachedHistoricalPrices(GENESIS, '90d');
        expect(result).not.toBeNull();
        expect(result!.stale).toBe(true);
    });

    it('isolates cache entries by period', async () => {
        mockStorage[PRICE_CACHE_KEYS.historical(GENESIS, '1h')] = {
            fetchedAt: Date.now(),
            blockNumber: 100,
            prices: { '1': 0.9 },
        };
        mockStorage[PRICE_CACHE_KEYS.historical(GENESIS, '24h')] = {
            fetchedAt: Date.now(),
            blockNumber: 200,
            prices: { '1': 0.4 },
        };

        const oneHour = await getCachedHistoricalPrices(GENESIS, '1h');
        const day = await getCachedHistoricalPrices(GENESIS, '24h');

        expect(oneHour!.prices['1']).toBe(0.9);
        expect(day!.prices['1']).toBe(0.4);
    });
});

describe('saveHistoricalPrices', () => {
    it('saves prices with block number', async () => {
        await saveHistoricalPrices(GENESIS, '1h', { '1': 0.3 }, 50000);

        const key = PRICE_CACHE_KEYS.historical(GENESIS, '1h');
        const stored = mockStorage[key] as { fetchedAt: number; blockNumber: number; prices: Record<string, number> };
        expect(stored.prices).toEqual({ '1': 0.3 });
        expect(stored.blockNumber).toBe(50000);
        expect(stored.fetchedAt).toBeGreaterThan(0);
    });
});

describe('getHistoricalPricesByPeriodWithCache', () => {
    it('fetches current block once and refreshes each requested period independently', async () => {
        chainRequestMock.mockImplementation(async (method: string, params: unknown[]) => {
            if (method === 'chain_getHeader') return { number: '0x2710' };
            if (method === 'chain_getBlockHash') return `0xhash${String((params as number[])[0])}`;
            return null;
        });
        chainRuntimeCallMock.mockImplementation(
            async (_api: string, _method: string, _args: unknown[], blockHash?: string) => {
                if (blockHash) return [{ netuid: 1, price: 500_000_000n }];
                return undefined;
            },
        );

        const result = await getHistoricalPricesByPeriodWithCache('wss://test', GENESIS, ['1h', '24h', '30d', '90d']);

        expect(result['1h']).toEqual({ blockNumber: 10_000 - 300, prices: { '1': 0.5 } });
        expect(result['24h']).toEqual({ blockNumber: 10_000 - 7_200, prices: { '1': 0.5 } });
        expect(result['30d']).toBeNull();
        expect(result['90d']).toBeNull();
        expect(chainRequestMock.mock.calls.filter((call) => call[0] === 'chain_getHeader')).toHaveLength(1);
        expect(mockStorage[PRICE_CACHE_KEYS.historical(GENESIS, '1h')]).toBeDefined();
        expect(mockStorage[PRICE_CACHE_KEYS.historical(GENESIS, '24h')]).toBeDefined();
        expect(mockStorage[PRICE_CACHE_KEYS.historical(GENESIS, '30d')]).toBeUndefined();
        expect(mockStorage[PRICE_CACHE_KEYS.historical(GENESIS, '90d')]).toBeUndefined();
    });

    it('keeps a base for a while when refresh fails, but never one that would pass for another period', async () => {
        const saved = (age: number) => ({ fetchedAt: Date.now() - age, blockNumber: 100, prices: { '1': 0.25 } });
        const ttl = SUBNET_PRICE_PERIOD_TTL_MS['24h'];
        const key = PRICE_CACHE_KEYS.historical(GENESIS, '24h');
        chainRequestMock.mockRejectedValue(new Error('rpc unavailable'));

        mockStorage[key] = saved(ttl + 1);
        const soon = await getHistoricalPricesByPeriodWithCache('wss://test', GENESIS, ['24h']);
        expect(soon['24h']).toEqual({ blockNumber: 100, prices: { '1': 0.25 } });

        // Yesterday's base for "24h" is the price of two days ago.
        mockStorage[key] = saved(2 * ttl + 1_000);
        const later = await getHistoricalPricesByPeriodWithCache('wss://test', GENESIS, ['24h']);
        expect(later['24h']).toBeNull();
    });
});
