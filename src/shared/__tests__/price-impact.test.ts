import { describe, it, expect } from 'vitest';
import { formatPriceImpact, getPriceImpactTone } from '../price-impact';

describe('formatPriceImpact', () => {
    const SPOT_PRICE = 0.001; // 1 Alpha = 0.001 TAO

    it('returns empty string for zero input', () => {
        expect(formatPriceImpact(1000n, 0n, SPOT_PRICE, false)).toBe('');
    });

    it('returns empty string for zero output', () => {
        expect(formatPriceImpact(0n, 1000n, SPOT_PRICE, false)).toBe('');
    });

    it('returns empty string for zero spot price', () => {
        expect(formatPriceImpact(1000n, 1000n, 0, false)).toBe('');
    });

    it('returns empty string for NaN spot price', () => {
        expect(formatPriceImpact(1000n, 1000n, NaN, false)).toBe('');
    });

    it('computes small impact for staking (tao→alpha)', () => {
        // Input: 1_000_000_000 taoRao, spot = 0.001 (TAO/Alpha)
        // Expected alpha = 1e9 / 0.001 = 1e12
        // Actual alpha = 998_000_000_000 (0.2% slippage)
        const result = formatPriceImpact(998_000_000_000n, 1_000_000_000n, 0.001, false);
        expect(result).toMatch(/^\d+\.\d+%$/);
        const val = parseFloat(result);
        expect(val).toBeGreaterThan(0);
        expect(val).toBeLessThan(1);
    });

    it('computes impact for unstaking (alpha→tao)', () => {
        // Input: 1_000_000_000_000 alphaRao, spot = 0.001 (TAO/Alpha)
        // Expected tao = 1e12 * 0.001 = 1e9
        // Actual tao = 970_000_000 (~3% slippage)
        const result = formatPriceImpact(970_000_000n, 1_000_000_000_000n, 0.001, true);
        const val = parseFloat(result);
        expect(val).toBeGreaterThan(2);
        expect(val).toBeLessThan(4);
    });

    it('returns <0.01% for negligible impact', () => {
        // Expected output at spot = 1e12, actual = 1e12 - 1 rao difference
        const result = formatPriceImpact(999_999_999_999n, 1_000_000_000n, 0.001, false);
        expect(result).toBe('<0.01%');
    });

    it('shows 3 decimal places for small impacts', () => {
        // Slight slippage: expected 1e12, actual ~999.95e9 → 0.05% impact
        const result = formatPriceImpact(999_500_000_000n, 1_000_000_000n, 0.001, false);
        expect(result).toMatch(/^\d+\.\d{3}%$/);
    });
});

describe('getPriceImpactTone', () => {
    it('returns no tone for empty string', () => {
        expect(getPriceImpactTone('')).toBeUndefined();
    });

    it('returns success for 0%', () => {
        expect(getPriceImpactTone('0.00%')).toBe('success');
    });

    it('returns success below 0.5%', () => {
        expect(getPriceImpactTone('0.49%')).toBe('success');
    });

    it('returns caution from 0.5% up to 1%', () => {
        expect(getPriceImpactTone('0.50%')).toBe('caution');
        expect(getPriceImpactTone('0.99%')).toBe('caution');
    });

    it('returns warning from 1% through 5%', () => {
        expect(getPriceImpactTone('1.00%')).toBe('warning');
        expect(getPriceImpactTone('4.50%')).toBe('warning');
        expect(getPriceImpactTone('5.00%')).toBe('warning');
    });

    it('returns danger above 5%', () => {
        expect(getPriceImpactTone('5.01%')).toBe('danger');
    });

    it('handles <0.01% format', () => {
        expect(getPriceImpactTone('<0.01%')).toBe('success');
    });

    it('returns no tone for NaN', () => {
        expect(getPriceImpactTone('N/A')).toBeUndefined();
    });
});
