import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ROOT_SUBNET } from '../../../shared/constants';
import type { SubnetMeta } from '../../../shared/types';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn(async () => ({})), set: vi.fn() } },
    runtime: { connect: vi.fn() },
});

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn(async () => ({
        request: vi.fn(),
        genesisHash: '0xmock',
        specVersion: 1,
    })),
}));

vi.mock('../../balance', () => ({
    fetchAlphaPrices: vi.fn(async () => ({})),
}));

vi.mock('../../subnet-metadata', () => ({
    getSubnetMetadataAll: vi.fn(async () => []),
}));

vi.mock('../../subnet-price-history', () => ({
    getHistoricalPricesByPeriodWithCache: vi.fn(async () => ({
        '1h': null,
        '24h': null,
        '7d': null,
        '30d': null,
        '90d': null,
    })),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((e: unknown) => String(e)),
}));

import { getSubnetDiscover, getDiscoverRemainingPrices } from '../discover';
import { fetchAlphaPrices } from '../../balance';
import { getSubnetMetadataAll } from '../../subnet-metadata';
import { getHistoricalPricesByPeriodWithCache } from '../../subnet-price-history';
import type { ControllerContext } from '../context';

function makeCtx(overrides?: Partial<ControllerContext>): ControllerContext {
    return {
        vault: {
            requireUnlockedState: () => ({
                settings: { network: { rpcEndpoint: 'wss://test.node', genesisHash: '0x123' } },
            }),
        },
        requireInitialized: vi.fn(),
        ...overrides,
    } as unknown as ControllerContext;
}

beforeEach(() => {
    vi.clearAllMocks();
});

function meta(overrides: Partial<SubnetMeta>): SubnetMeta {
    return {
        netuid: 1,
        name: 'SN1',
        description: '',
        logoUrl: '',
        tokenSymbol: 'α',
        tempo: 100,
        taoIn: '1000000000',
        alphaIn: '1000000000',
        alphaOut: '1000000000',
        taoInEmission: '0',
        subnetVolume: '0',
        isActive: true,
        movingPrice: 0,
        registeredAt: 0,
        alphaBurned: '0',
        protocolAlpha: '0',
        excessTao: '0',
        ...overrides,
    };
}

function base(prices: Record<string, number>, blockNumber = 9_000_000) {
    return { blockNumber, prices };
}

describe('getSubnetDiscover', () => {
    it('excludes root subnet from the response', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([
            meta({
                netuid: ROOT_SUBNET.netuid,
                name: 'Root subnet',
                tokenSymbol: 'τ',
                tempo: 0,
                taoIn: '0',
                alphaIn: '0',
                alphaOut: '0',
            }),
            meta({
                netuid: 1,
                name: 'SN1',
                logoUrl: 'logo1',
                tokenSymbol: 'α',
            }),
        ]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 0.5 });

        const result = await getSubnetDiscover(makeCtx());
        expect(result.map((entry) => entry.netuid)).toEqual([1]);
    });

    it('filters out inactive subnets (non-root)', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([
            meta({
                netuid: ROOT_SUBNET.netuid,
                name: 'Root',
                tokenSymbol: 'τ',
                tempo: 0,
                taoIn: '0',
                alphaIn: '0',
                alphaOut: '0',
            }),
            meta({
                netuid: 1,
                name: 'Active',
                tokenSymbol: 'α',
            }),
            meta({
                netuid: 2,
                name: 'Inactive',
                tokenSymbol: 'β',
                tempo: 0,
                taoIn: '0',
                alphaIn: '0',
                alphaOut: '0',
                isActive: false,
            }),
        ]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 0.5, '2': 0.3 });

        const result = await getSubnetDiscover(makeCtx());
        expect(result.find((e) => e.netuid === 2)).toBeUndefined();
        expect(result.find((e) => e.netuid === 1)).toBeDefined();
    });

    it('returns null period changes when historical data is unavailable', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([meta({ netuid: 1, name: 'SN1' })]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 0.5 });
        vi.mocked(getHistoricalPricesByPeriodWithCache).mockResolvedValue({
            '1h': null,
            '24h': null,
            '7d': null,
            '30d': null,
            '90d': null,
        });

        const result = await getSubnetDiscover(makeCtx());
        expect(result[0].changePct).toEqual({ '1h': null, '24h': null, '7d': null, '30d': null, '90d': null });
    });

    it('computes period changes from historical prices', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([meta({ netuid: 1, name: 'SN1' })]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 1.5 });
        vi.mocked(getHistoricalPricesByPeriodWithCache).mockResolvedValue({
            '1h': base({ '1': 1.25 }),
            '24h': base({ '1': 1.0 }),
            '7d': null,
            '30d': null,
            '90d': null,
        });

        const result = await getSubnetDiscover(makeCtx());
        expect(result[0].changePct['1h']).toBe(20);
        expect(result[0].changePct['24h']).toBe(50);
        expect(result[0].changePct['7d']).toBeNull();
        expect(result[0].changePct['30d']).toBeNull();
        expect(result[0].changePct['90d']).toBeNull();
    });

    it('computes Discover metrics with excess TAO emission', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([
            meta({
                netuid: 1,
                name: 'SN1',
                taoIn: '1000000000',
                alphaIn: '2000000000',
                alphaOut: '3000000000',
                alphaBurned: '1000000000',
                movingPrice: 0.5,
                taoInEmission: '100',
                excessTao: '100',
            }),
            meta({ netuid: 2, name: 'SN2', taoInEmission: '300' }),
        ]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 2.0, '2': 1.0 });

        const result = await getSubnetDiscover(makeCtx());
        const first = result.find((entry) => entry.netuid === 1)!;
        expect(first.marketCapTao).toBe(2);
        // Beside a live price, a copy from the disk would be up to an hour old.
        expect(getSubnetMetadataAll).toHaveBeenCalledWith('wss://test.node', { figures: true });
        expect(first.taoInPool).toBe(1);
        expect(first.emissionPct).toBe(40);
    });

    it('does not measure a subnet against the one that had its number before', async () => {
        const recycled = meta({ netuid: 1, registeredAt: 8_900_000 });
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([recycled]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 0.008 });
        const bases = {
            '1h': null,
            '24h': base({ '1': 0.01 }, 8_900_000),
            '7d': null,
            '30d': base({ '1': 0.04 }, 8_899_999),
            '90d': base({ '1': 0.04 }, 8_300_000),
        };
        vi.mocked(getHistoricalPricesByPeriodWithCache).mockResolvedValue(bases);

        const [entry] = await getSubnetDiscover(makeCtx());
        expect(entry.changePct).toMatchObject({ '30d': null, '90d': null });
        expect(entry.changePct['24h']).toBeCloseTo(-20, 9);
        await expect(getDiscoverRemainingPrices(makeCtx())).resolves.toEqual({ 1: entry.changePct });
    });

    it('returns period change null when past price is 0', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([meta({ netuid: 1, name: 'SN1' })]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 0.5 });
        vi.mocked(getHistoricalPricesByPeriodWithCache).mockResolvedValue({
            '1h': null,
            '24h': base({ '1': 0 }),
            '7d': null,
            '30d': null,
            '90d': null,
        });

        const result = await getSubnetDiscover(makeCtx());
        expect(result[0].changePct['24h']).toBeNull();
    });

    it('passes priorityPeriods to historical price fetch', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([meta({ netuid: 1, name: 'SN1' })]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 0.5 });

        await getSubnetDiscover(makeCtx(), ['24h']);

        expect(getHistoricalPricesByPeriodWithCache).toHaveBeenCalledWith('wss://test.node', '0x123', ['24h']);
    });

    it('fetches all periods when priorityPeriods is omitted', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([meta({ netuid: 1, name: 'SN1' })]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 0.5 });

        await getSubnetDiscover(makeCtx());

        expect(getHistoricalPricesByPeriodWithCache).toHaveBeenCalledWith(
            'wss://test.node',
            '0x123',
            expect.arrayContaining(['1h', '24h', '7d', '30d', '90d']),
        );
    });

    it('sorts by netuid ascending', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([
            meta({
                netuid: 5,
                name: 'SN5',
                tokenSymbol: 'α',
            }),
            meta({
                netuid: 1,
                name: 'SN1',
                tokenSymbol: 'β',
            }),
            meta({
                netuid: ROOT_SUBNET.netuid,
                name: 'Root',
                tokenSymbol: 'τ',
                tempo: 0,
                taoIn: '0',
                alphaIn: '0',
                alphaOut: '0',
            }),
        ]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 0.5, '5': 0.3 });

        const result = await getSubnetDiscover(makeCtx());
        const netuids = result.map((e) => e.netuid);
        expect(netuids).toEqual([1, 5]);
    });
});

describe('getDiscoverRemainingPrices', () => {
    it('returns changePct for each subnet keyed by netuid', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([meta({ netuid: 1 }), meta({ netuid: 3 })]);
        vi.mocked(fetchAlphaPrices).mockResolvedValue({ '1': 1.5, '3': 2.0 });
        vi.mocked(getHistoricalPricesByPeriodWithCache).mockResolvedValue({
            '1h': base({ '1': 1.25, '3': 1.8 }),
            '24h': base({ '1': 1.0, '3': 1.5 }),
            '7d': null,
            '30d': null,
            '90d': null,
        });

        const result = await getDiscoverRemainingPrices(makeCtx());
        expect(result[1]['1h']).toBe(20);
        expect(result[1]['24h']).toBe(50);
        expect(result[1]['7d']).toBeNull();
        expect(result[3]['1h']).toBeCloseTo(11.11, 1);
        expect(result[3]['24h']).toBeCloseTo(33.33, 1);
    });

    it('returns empty result when alpha prices are unavailable', async () => {
        vi.mocked(getSubnetMetadataAll).mockResolvedValue([meta({ netuid: 1 })]);
        vi.mocked(fetchAlphaPrices).mockRejectedValue(new Error('rpc down'));

        const result = await getDiscoverRemainingPrices(makeCtx());
        expect(Object.keys(result)).toHaveLength(0);
    });

    it('fetches all periods without priorityPeriods param', async () => {
        vi.mocked(fetchAlphaPrices).mockResolvedValue({});

        await getDiscoverRemainingPrices(makeCtx());

        expect(getHistoricalPricesByPeriodWithCache).toHaveBeenCalledWith('wss://test.node', '0x123');
    });
});
