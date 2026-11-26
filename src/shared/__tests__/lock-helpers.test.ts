/**
 * TDD tests for lock decay projection and conviction formatting helpers.
 * Expected values derived from subtensor blockchain formula: exp(-dt/tau).
 * Half-life = tau * ln(2). General: days = -ln(targetFraction) * tau * blockTime / 86400.
 */
import { describe, expect, it } from 'vitest';
import { estimateDecayDays, formatConviction } from '../lock-helpers';

describe('estimateDecayDays', () => {
    it('computes half-life correctly for tau=648000 at 12s blocks', () => {
        const days = estimateDecayDays(648_000, 12, 0.5);
        expect(days).toBeCloseTo(62.4, 0);
    });

    it('computes quarter-life as double the half-life', () => {
        const days = estimateDecayDays(648_000, 12, 0.25);
        expect(days).toBeCloseTo(124.8, 0);
    });

    it('returns 0 when unlockRate is 0', () => {
        expect(estimateDecayDays(0, 12, 0.5)).toBe(0);
    });

    it('returns 0 when unlockRate is negative', () => {
        expect(estimateDecayDays(-100, 12, 0.5)).toBe(0);
    });

    it('returns 0 when blockTimeSeconds is 0', () => {
        expect(estimateDecayDays(648_000, 0, 0.5)).toBe(0);
    });

    it('uses default blockTime=12 when not provided', () => {
        const withDefault = estimateDecayDays(648_000);
        const withExplicit = estimateDecayDays(648_000, 12, 0.5);
        expect(withDefault).toBe(withExplicit);
    });

    it('scales linearly with tau', () => {
        const days1 = estimateDecayDays(648_000, 12, 0.5);
        const days2 = estimateDecayDays(1_296_000, 12, 0.5);
        expect(days2).toBeCloseTo(days1 * 2, 1);
    });
});

describe('formatConviction', () => {
    const RAO = 1_000_000_000n;

    it('formats 0 as "0.0000"', () => {
        expect(formatConviction('0')).toBe('0.0000');
    });

    it('formats 1 alpha conviction correctly', () => {
        const oneAlpha = (RAO << 64n).toString();
        expect(formatConviction(oneAlpha)).toBe('1.0000');
    });

    it('formats 10 alpha conviction correctly', () => {
        const tenAlpha = ((10n * RAO) << 64n).toString();
        expect(formatConviction(tenAlpha)).toBe('10.0000');
    });

    it('formats 0.5 alpha conviction correctly', () => {
        const halfAlpha = (500_000_000n << 64n).toString();
        expect(formatConviction(halfAlpha)).toBe('0.5000');
    });

    it('formats sub-alpha conviction', () => {
        const tiny = (1000n << 64n).toString();
        expect(formatConviction(tiny)).toBe('0.0000');
    });
});
