// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RAO_PER_TAO } from '../../../../../shared/constants';
import {
    calcLimitPriceStake,
    calcLimitPriceUnstake,
    calcLimitPriceSwap,
    calcLimitPriceFallbackStake,
    calcLimitPriceFallbackUnstake,
    calcLimitPriceFallbackSwap,
} from '../limitPrice';

describe('calcLimitPriceStake (TAO→Alpha)', () => {
    it('uses effPrice with quadratic correction', () => {
        const amountRao = 100e9; // 100 TAO
        const alphaReceivedRao = 200e9; // 200 alpha
        const spotPrice = 0.5; // TAO per alpha
        const slippage = 1; // 1%

        // effPrice = 100/200 = 0.5, same as spot → quadratic factor = 1.0
        const result = calcLimitPriceStake(amountRao, alphaReceivedRao, spotPrice, slippage);
        const expected = Math.floor(0.5 * (0.5 / 0.5) * (1 + 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('quadratic factor increases limit when price impact is high', () => {
        const amountRao = 100e9;
        const alphaReceivedRao = 150e9; // only 150 alpha (high impact)
        const spotPrice = 0.5;
        const slippage = 1;

        // effPrice = 100/150 ≈ 0.6667, quadratic = 0.6667/0.5 ≈ 1.333
        const result = calcLimitPriceStake(amountRao, alphaReceivedRao, spotPrice, slippage);
        const effPrice = 100 / 150;
        const expected = Math.floor(effPrice * (effPrice / spotPrice) * (1 + slippage / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('falls back to spot when alphaReceived is 0', () => {
        const result = calcLimitPriceStake(100e9, 0, 0.5, 1);
        const expected = Math.floor(0.5 * (0.5 / 0.5) * (1 + 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });
});

describe('calcLimitPriceUnstake (Alpha→TAO)', () => {
    it('uses effPrice with quadratic correction', () => {
        const amountRao = 200e9; // 200 alpha
        const taoReceivedRao = 100e9; // 100 TAO
        const spotPrice = 0.5;
        const slippage = 1;

        // effPrice = 100/200 = 0.5
        const result = calcLimitPriceUnstake(amountRao, taoReceivedRao, spotPrice, slippage);
        const expected = Math.floor(0.5 * (0.5 / 0.5) * (1 - 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('quadratic factor decreases limit when price impact is high', () => {
        const amountRao = 200e9;
        const taoReceivedRao = 80e9; // less TAO (high impact)
        const spotPrice = 0.5;
        const slippage = 1;

        const effPrice = 80 / 200; // 0.4
        const result = calcLimitPriceUnstake(amountRao, taoReceivedRao, spotPrice, slippage);
        const expected = Math.floor(effPrice * (effPrice / spotPrice) * (1 - slippage / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('falls back to spot when taoReceived is 0', () => {
        const result = calcLimitPriceUnstake(200e9, 0, 0.5, 1);
        const expected = Math.floor(0.5 * (0.5 / 0.5) * (1 - 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });
});

describe('calcLimitPriceSwap (Alpha→Alpha cross-subnet)', () => {
    it('uses cross-subnet effective ratio', () => {
        const sourceAlphaRao = 100e9; // 100 source alpha
        const destAlphaReceivedRao = 50e9; // 50 dest alpha
        const slippage = 1;

        // crossEffPrice = 50/100 = 0.5
        const result = calcLimitPriceSwap(sourceAlphaRao, destAlphaReceivedRao, slippage);
        const expected = Math.floor(0.5 * (1 - 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('falls back to 0 when sourceAlpha is 0', () => {
        const result = calcLimitPriceSwap(0, 50e9, 1);
        expect(result).toBe('0');
    });
});

describe('fallback functions (spot-based, used when simulation fails)', () => {
    it('calcLimitPriceFallbackStake matches old formula', () => {
        const spotPrice = 0.5;
        const slippage = 1;
        const result = calcLimitPriceFallbackStake(spotPrice, slippage);
        const expected = Math.floor(spotPrice * (1 + slippage / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('calcLimitPriceFallbackUnstake matches old formula', () => {
        const spotPrice = 0.5;
        const slippage = 1;
        const result = calcLimitPriceFallbackUnstake(spotPrice, slippage);
        const expected = Math.floor(spotPrice * (1 - slippage / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('calcLimitPriceFallbackSwap matches old formula', () => {
        const sourcePrice = 1.0;
        const destPrice = 0.5;
        const slippage = 1;
        const result = calcLimitPriceFallbackSwap(sourcePrice, destPrice, slippage);
        const expected = Math.floor((sourcePrice / destPrice) * (1 - slippage / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('fallback returns 0 for zero spot price', () => {
        expect(calcLimitPriceFallbackStake(0, 1)).toBe('0');
        expect(calcLimitPriceFallbackUnstake(0, 1)).toBe('0');
        expect(calcLimitPriceFallbackSwap(0, 0.5, 1)).toBe('0');
        expect(calcLimitPriceFallbackSwap(1, 0, 1)).toBe('0');
    });
});
