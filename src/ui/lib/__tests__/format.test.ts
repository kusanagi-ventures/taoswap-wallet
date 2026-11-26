/**
 * Unit tests for format (src/ui/lib/__tests__/format.test.ts).
 */
import { describe, expect, it } from 'vitest';
import {
    formatAmount,
    formatSignedPercentChange,
    formatTao,
    formatFiat,
    formatFiatZero,
    formatFiatWithSymbol,
    formatFiatWithSymbolZero,
    formatTaoAbbreviated,
    formatTaoPriceCompact,
    truncateMiddle,
    timeAgo,
} from '../format';

describe('formatAmount', () => {
    it('returns "0" for zero', () => {
        expect(formatAmount(0)).toBe('0');
    });

    it('shows 9 decimal places by default', () => {
        expect(formatAmount(123.456)).toBe('123.456000000');
    });

    it('shows 9 decimal places for small values', () => {
        expect(formatAmount(0.005)).toBe('0.005000000');
    });

    it('shows 9 decimal places with thousands separator for large values', () => {
        expect(formatAmount(1234567.89)).toBe('1,234,567.890000000');
    });

    it('respects custom decimals parameter', () => {
        expect(formatAmount(1.5, 4)).toBe('1.5000');
    });
});

describe('formatTao', () => {
    it('returns null for null', () => {
        expect(formatTao(null)).toBeNull();
    });

    it('returns null for undefined', () => {
        expect(formatTao(undefined)).toBeNull();
    });

    it('returns "0" for zero', () => {
        expect(formatTao(0)).toBe('0');
    });

    it('delegates to formatAmount with 9 decimals', () => {
        expect(formatTao(123.45)).toBe('123.450000000');
    });
});

describe('formatTaoPriceCompact', () => {
    it('keeps regular compact TAO price formatting for non-tiny prices', () => {
        expect(formatTaoPriceCompact(0.053975)).toBe('0.053975');
        expect(formatTaoPriceCompact(1.23456)).toBe('1.2346');
    });

    it('uses subscript zero count for tiny prices', () => {
        expect(formatTaoPriceCompact(0.000000646)).toBe('0.0₆646');
        expect(formatTaoPriceCompact(0.000000022)).toBe('0.0₇22');
    });

    it('handles zero and invalid numeric values without leaking NaN or Infinity', () => {
        expect(formatTaoPriceCompact(0)).toBe('0');
        expect(formatTaoPriceCompact(Number.NaN)).toBe('0');
        expect(formatTaoPriceCompact(Number.POSITIVE_INFINITY)).toBe('0');
    });
});

describe('formatFiat', () => {
    it('returns null for null TAO', () => {
        expect(formatFiat(null, 200, 'usd')).toBeNull();
    });

    it('returns null for undefined TAO', () => {
        expect(formatFiat(undefined, 200, 'usd')).toBeNull();
    });

    it('returns null for null price', () => {
        expect(formatFiat(10, null, 'usd')).toBeNull();
    });

    it('returns null for undefined price', () => {
        expect(formatFiat(10, undefined, 'usd')).toBeNull();
    });

    it('returns null for zero price (falsy)', () => {
        expect(formatFiat(10, 0, 'usd')).toBeNull();
    });

    it('formats correct USD value', () => {
        expect(formatFiat(10, 200, 'usd')).toBe('2,000.00');
    });

    it('handles fractional TAO in USD', () => {
        expect(formatFiat(0.5, 100, 'usd')).toBe('50.00');
    });

    it('formats EUR as decimal with 2 fraction digits', () => {
        expect(formatFiat(1, 100, 'eur')).toBe('100.00');
    });

    it('formats JPY as decimal with zero fraction digits', () => {
        expect(formatFiat(1, 50000, 'jpy')).toBe('50,000');
    });
});

describe('formatFiatZero', () => {
    it('formats USD zero', () => {
        expect(formatFiatZero('usd')).toBe('0.00');
    });

    it('formats JPY zero without decimals', () => {
        expect(formatFiatZero('jpy')).toBe('0');
    });
});

describe('formatFiatWithSymbol', () => {
    it('returns null for null TAO', () => {
        expect(formatFiatWithSymbol(null, 200, 'usd')).toBeNull();
    });

    it('returns null for undefined TAO', () => {
        expect(formatFiatWithSymbol(undefined, 200, 'usd')).toBeNull();
    });

    it('returns null for null price', () => {
        expect(formatFiatWithSymbol(10, null, 'usd')).toBeNull();
    });

    it('returns null for zero price (falsy)', () => {
        expect(formatFiatWithSymbol(10, 0, 'usd')).toBeNull();
    });

    it('formats USD with dollar sign', () => {
        expect(formatFiatWithSymbol(10, 200, 'usd')).toBe('$2,000.00');
    });

    it('formats EUR with euro sign', () => {
        expect(formatFiatWithSymbol(1, 100, 'eur')).toBe('€100.00');
    });

    it('formats JPY with yen sign and no decimals', () => {
        expect(formatFiatWithSymbol(1, 50000, 'jpy')).toBe('¥50,000');
    });
});

describe('formatFiatWithSymbolZero', () => {
    it('formats USD zero with symbol', () => {
        expect(formatFiatWithSymbolZero('usd')).toBe('$0.00');
    });

    it('formats JPY zero with symbol', () => {
        expect(formatFiatWithSymbolZero('jpy')).toBe('¥0');
    });

    it('formats EUR zero with symbol', () => {
        expect(formatFiatWithSymbolZero('eur')).toBe('€0.00');
    });
});

describe('truncateMiddle', () => {
    it('returns short strings unchanged', () => {
        expect(truncateMiddle('abc')).toBe('abc');
    });

    it('truncates long address', () => {
        const addr = '5GTZtWVdDjSMaFVasE3t7BYxBbpPhNLUxS3cHTNYMDKvRg2X';
        const result = truncateMiddle(addr, 6, 6);
        expect(result).toBe('5GTZtW...KvRg2X');
        expect(result.length).toBeLessThan(addr.length);
    });

    it('handles empty string', () => {
        expect(truncateMiddle('')).toBe('');
    });
});

describe('formatTaoAbbreviated', () => {
    it('abbreviates each magnitude tier', () => {
        expect(formatTaoAbbreviated(1_500_000_000_000)).toBe('1.5T');
        expect(formatTaoAbbreviated(151_343_750_000)).toBe('151.34B');
        expect(formatTaoAbbreviated(2_500_000)).toBe('2.5M');
        expect(formatTaoAbbreviated(97_363.8)).toBe('97.36K');
    });

    it('carries the sign into the abbreviation', () => {
        expect(formatTaoAbbreviated(-2_000_000)).toBe('-2M');
    });

    it('keeps small balances precise instead of rounding them away', () => {
        // Below the smallest tier the graded precision of the compact formatter applies: a wallet
        // that shows 0.1 where the balance is 0.053975 has lost the user's money on screen.
        expect(formatTaoAbbreviated(0)).toBe('0');
        expect(formatTaoAbbreviated(0.053975)).toBe('0.053975');
        expect(formatTaoAbbreviated(12.345)).toBe('12.345');
    });
});

describe('formatSignedPercentChange', () => {
    it('keeps the sign on values the two-decimal rounding would erase', () => {
        expect(formatSignedPercentChange(-0.005)).toBe('-<0.01%');
        expect(formatSignedPercentChange(0.005)).toBe('+<0.01%');
    });

    it('formats normal values with an explicit sign', () => {
        expect(formatSignedPercentChange(-1.234)).toBe('-1.23%');
        expect(formatSignedPercentChange(2.5)).toBe('+2.50%');
        expect(formatSignedPercentChange(-0.01)).toBe('-0.01%');
    });

    it('never signs a value that has no direction', () => {
        expect(formatSignedPercentChange(0)).toBe('0.00%');
        expect(formatSignedPercentChange(-0)).toBe('0.00%');
        expect(formatSignedPercentChange(Number.NaN)).toBe('0.00%');
    });
});

describe('timeAgo', () => {
    it('returns "just now" for recent timestamp', () => {
        expect(timeAgo(Date.now())).toBe('just now');
    });

    it('returns minutes for >60s', () => {
        expect(timeAgo(Date.now() - 120_000)).toBe('2m ago');
    });

    it('returns hours for >60m', () => {
        expect(timeAgo(Date.now() - 7_200_000)).toBe('2h ago');
    });
});
