// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
    calcLimitPriceStake,
    calcLimitPriceSwap,
    calcLimitPriceUnstake,
    orderPools,
    spotLimitPrice,
} from '../limitPrice';

// Held to the staking pallet's own figures in background/__tests__/swap-pools.test.ts.
describe('price limits', () => {
    it('rounds a ceiling up and a floor down', () => {
        expect(calcLimitPriceStake(0.0000000011, 0)).toBe('2');
        expect(calcLimitPriceUnstake(0.0000000019, 0)).toBe('1');
        expect(calcLimitPriceStake(0.25, 1)).toBe('252500000');
        expect(calcLimitPriceUnstake(0.25, 1)).toBe('247500000');
    });

    it('signs nothing over a price nobody knows', () => {
        for (const price of [0, -1, NaN]) {
            expect(calcLimitPriceStake(price, 1)).toBe('0');
            expect(calcLimitPriceUnstake(price, 1)).toBe('0');
        }
        const empty = { price: 0, taoReserveRao: '0', alphaReserveRao: '0' };
        expect(calcLimitPriceSwap(empty, empty, '1', 1)).toBe('0');
    });

    it.each([
        ['stake', 5, null, { sold: null, bought: 5 }],
        ['stake', 0, null, { sold: null, bought: null }],
        ['unstake', 5, null, { sold: 5, bought: null }],
        ['swap', 0, 5, { sold: null, bought: 5 }],
        ['swap', 5, 0, { sold: 5, bought: null }],
        ['transfer', 5, 7, { sold: 5, bought: 7 }],
        ['transfer', 5, 5, { sold: null, bought: null }],
        ['swap', 0, 0, { sold: null, bought: null }],
    ] as const)('a %s from %s to %s goes through its pools only', (operation, from, to, pools) => {
        expect(orderPools(operation, from, to)).toEqual(pools);
    });

    it('counts the tolerance from the spot price when no simulation answers', () => {
        const prices = { '0': 1, '5': 0.005, '7': 0.02 };
        expect(spotLimitPrice({ sold: null, bought: 5 }, prices, 1)).toBe('5050000');
        expect(spotLimitPrice({ sold: 5, bought: null }, prices, 1)).toBe('4950000');
        expect(spotLimitPrice({ sold: 5, bought: 7 }, prices, 1)).toBe('247500000');
        expect(spotLimitPrice({ sold: 5, bought: 9 }, prices, 1)).toBe('0');
    });
});
