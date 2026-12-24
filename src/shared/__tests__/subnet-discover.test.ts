import { describe, expect, it } from 'vitest';
import {
    DEFAULT_SUBNET_PRICE_PERIOD,
    SUBNET_PRICE_PERIOD_BLOCKS,
    SUBNET_PRICE_PERIOD_TTL_MS,
    computePriceChangePct,
    computeSubnetEmissionPct,
    computeSubnetMarketCapTao,
    computeSubnetVolume,
    computeTaoInPool,
    createEmptySubnetChangeMap,
    isActiveDiscoverSubnet,
    isSubnetPricePeriod,
    parseRao,
} from '../subnet-discover';

describe('subnet discover periods', () => {
    it('defines explicit supported periods and default', () => {
        expect(DEFAULT_SUBNET_PRICE_PERIOD).toBe('24h');
        expect(isSubnetPricePeriod('1h')).toBe(true);
        expect(isSubnetPricePeriod('24h')).toBe(true);
        expect(isSubnetPricePeriod('7d')).toBe(true);
        expect(isSubnetPricePeriod('30d')).toBe(true);
        expect(isSubnetPricePeriod('90d')).toBe(true);
        expect(isSubnetPricePeriod('12h')).toBe(false);
    });

    it('defines block offsets for 12-second Bittensor blocks', () => {
        expect(SUBNET_PRICE_PERIOD_BLOCKS).toEqual({
            '1h': 300,
            '24h': 7200,
            '7d': 50400,
            '30d': 216000,
            '90d': 648000,
        });
    });

    it('defines per-period historical cache TTLs', () => {
        expect(SUBNET_PRICE_PERIOD_TTL_MS).toEqual({
            '1h': 5 * 60 * 1000,
            '24h': 60 * 60 * 1000,
            '7d': 6 * 60 * 60 * 1000,
            '30d': 12 * 60 * 60 * 1000,
            '90d': 24 * 60 * 60 * 1000,
        });
    });

    it('creates a fresh nullable change map', () => {
        const first = createEmptySubnetChangeMap();
        const second = createEmptySubnetChangeMap();
        first['24h'] = 1;
        expect(second['24h']).toBeNull();
        expect(second['90d']).toBeNull();
    });
});

describe('parseRao', () => {
    it('parses non-negative integer strings and rejects malformed values', () => {
        expect(parseRao('1000000000')).toBe(1000000000n);
        expect(parseRao(' 42 ')).toBe(42n);
        expect(parseRao('')).toBeNull();
        expect(parseRao('-1')).toBeNull();
        expect(parseRao('1.5')).toBeNull();
        expect(parseRao(Number.NaN)).toBeNull();
    });
});

describe('computeSubnetMarketCapTao', () => {
    const subnet = {
        netuid: 64,
        alphaIn: '2000000000',
        alphaOut: '10000000000',
        alphaBurned: '1500000000',
        protocolAlpha: '500000000',
        movingPrice: 0.05,
    };

    it('prices the alpha in circulation, not what was burned or what the chain holds, at the moving price', () => {
        expect(computeSubnetMarketCapTao(subnet, 0.08)).toBeCloseTo(0.5, 12);
    });

    it('takes the spot price until the subnet has a moving one', () => {
        expect(computeSubnetMarketCapTao({ ...subnet, movingPrice: 0 }, 0.08)).toBeCloseTo(0.8, 12);
        expect(computeSubnetMarketCapTao({ ...subnet, movingPrice: 0 }, null)).toBeNull();
    });

    it('counts root by its alpha, which is TAO', () => {
        expect(computeSubnetMarketCapTao({ ...subnet, netuid: 0, movingPrice: 0 }, null)).toBe(10);
    });

    it.each(['alphaIn', 'alphaOut', 'alphaBurned', 'protocolAlpha'] as const)('is unknown without %s', (part) => {
        expect(computeSubnetMarketCapTao({ ...subnet, [part]: null }, 0.08)).toBeNull();
    });
});

describe('computeSubnetEmissionPct', () => {
    it('computes share from taoInEmission plus excessTao and excludes root', () => {
        const result = computeSubnetEmissionPct([
            { netuid: 0, taoInEmission: '999', excessTao: '999' },
            { netuid: 1, taoInEmission: '100', excessTao: '50' },
            { netuid: 2, taoInEmission: '50', excessTao: '0' },
        ]);
        expect(result.get(1)).toBe(75);
        expect(result.get(2)).toBe(25);
        expect(result.has(0)).toBe(false);
    });

    it('is unknown for all when what the chain bought could not be read', () => {
        const result = computeSubnetEmissionPct([
            { netuid: 1, taoInEmission: '8', excessTao: null },
            { netuid: 2, taoInEmission: '192', excessTao: null },
        ]);
        expect([...result]).toEqual([
            [1, null],
            [2, null],
        ]);
    });

    it('returns null shares when total emission is zero', () => {
        const result = computeSubnetEmissionPct([
            { netuid: 1, taoInEmission: '0', excessTao: '0' },
            { netuid: 2, taoInEmission: '0', excessTao: '0' },
        ]);
        expect(result.get(1)).toBeNull();
        expect(result.get(2)).toBeNull();
    });

    it('returns zero for a zero-emission subnet when total emission is non-zero', () => {
        const result = computeSubnetEmissionPct([
            { netuid: 1, taoInEmission: '0', excessTao: '0' },
            { netuid: 2, taoInEmission: '100', excessTao: '0' },
        ]);
        expect(result.get(1)).toBe(0);
        expect(result.get(2)).toBe(100);
    });
});

describe('computePriceChangePct', () => {
    it('computes positive, negative, and zero price changes', () => {
        expect(computePriceChangePct(1.5, 1)).toBe(50);
        expect(computePriceChangePct(0.75, 1)).toBe(-25);
        expect(computePriceChangePct(1, 1)).toBe(0);
    });

    it('returns null for missing, invalid, or zero historical prices', () => {
        expect(computePriceChangePct(null, 1)).toBeNull();
        expect(computePriceChangePct(1, null)).toBeNull();
        expect(computePriceChangePct(1, 0)).toBeNull();
        expect(computePriceChangePct(Number.NaN, 1)).toBeNull();
    });
});

describe('computeTaoInPool', () => {
    it('converts non-zero taoIn RAO to TAO and returns null for zero or malformed values', () => {
        expect(computeTaoInPool('2500000000')).toBe(2.5);
        expect(computeTaoInPool('0')).toBeNull();
        expect(computeTaoInPool('bad')).toBeNull();
    });
});

describe('computeSubnetVolume', () => {
    it('converts RAO string to TAO number, including zero', () => {
        expect(computeSubnetVolume('5000000000')).toBe(5);
        expect(computeSubnetVolume('0')).toBe(0);
    });

    it('returns null for malformed inputs', () => {
        expect(computeSubnetVolume('bad')).toBeNull();
        expect(computeSubnetVolume(null)).toBeNull();
        expect(computeSubnetVolume(undefined)).toBeNull();
    });
});

describe('isActiveDiscoverSubnet', () => {
    it('excludes root and requires tempo plus taoIn or alphaIn liquidity', () => {
        expect(isActiveDiscoverSubnet({ netuid: 0, tempo: 100, taoIn: '1', alphaIn: '0' })).toBe(false);
        expect(isActiveDiscoverSubnet({ netuid: 1, tempo: 0, taoIn: '1', alphaIn: '0' })).toBe(false);
        expect(isActiveDiscoverSubnet({ netuid: 1, tempo: 100, taoIn: '0', alphaIn: '0' })).toBe(false);
        expect(isActiveDiscoverSubnet({ netuid: 1, tempo: 100, taoIn: '1', alphaIn: '0' })).toBe(true);
        expect(isActiveDiscoverSubnet({ netuid: 1, tempo: 100, taoIn: '0', alphaIn: '1' })).toBe(true);
    });
});
