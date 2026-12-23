// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { taoStringToRao } from '../../../shared/utils';
import {
    filterDecimalInput,
    filterSlippageInput,
    isCommittableSlippageInput,
    safeTaoStringToRao,
} from '../input-filters';
import {
    DEFAULT_SLIPPAGE_PERCENT,
    MAX_SLIPPAGE_PERCENT,
    MIN_SLIPPAGE_PERCENT,
    TAO_DECIMALS,
} from '../../../shared/constants';

function makeEvent(value: string): { event: Event; input: HTMLInputElement } {
    const input = document.createElement('input');
    input.value = value;
    const event = new Event('input');
    Object.defineProperty(event, 'target', { value: input });
    return { event, input };
}

describe('filterSlippageInput', () => {
    it('passes through valid decimal input', () => {
        const setter = vi.fn();
        const { event } = makeEvent('3.5');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith('3.5');
    });

    it('strips non-numeric characters', () => {
        const setter = vi.fn();
        const { event } = makeEvent('a2b');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith('2');
    });

    it('removes duplicate dots', () => {
        const setter = vi.fn();
        const { event } = makeEvent('1..2');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith('1.2');
    });

    it('limits to 2 decimal places', () => {
        const setter = vi.fn();
        const { event } = makeEvent('3.141');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith('3.14');
    });

    it('strips leading zeros', () => {
        const setter = vi.fn();
        const { event } = makeEvent('007');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith('7');
    });

    it('preserves trailing dot for intermediate input', () => {
        const setter = vi.fn();
        const { event } = makeEvent('0.');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith('0.');
    });

    it('clamps values exceeding MAX_SLIPPAGE_PERCENT', () => {
        const setter = vi.fn();
        const { event, input } = makeEvent('55');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith(String(MAX_SLIPPAGE_PERCENT));
        expect(input.value).toBe(String(MAX_SLIPPAGE_PERCENT));
    });

    it('clamps large decimal values to MAX', () => {
        const setter = vi.fn();
        const { event } = makeEvent('99.99');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith(String(MAX_SLIPPAGE_PERCENT));
    });

    it('allows the exact MAX boundary', () => {
        const setter = vi.fn();
        const { event } = makeEvent('10');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith('10');
    });

    it('passes empty string through', () => {
        const setter = vi.fn();
        const { event } = makeEvent('');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith('');
    });

    it('clamps pasted large values', () => {
        const setter = vi.fn();
        const { event } = makeEvent('222');
        filterSlippageInput(event, setter);
        expect(setter).toHaveBeenCalledWith(String(MAX_SLIPPAGE_PERCENT));
    });

    it('syncs input.value with the filtered result', () => {
        const setter = vi.fn();
        const { event, input } = makeEvent('a3.141b');
        filterSlippageInput(event, setter);
        expect(input.value).toBe('3.14');
        expect(setter).toHaveBeenCalledWith('3.14');
    });
});

describe('isCommittableSlippageInput', () => {
    it('uses the wallet slippage contract', () => {
        expect(DEFAULT_SLIPPAGE_PERCENT).toBe(0.1);
        expect(MIN_SLIPPAGE_PERCENT).toBe(0.1);
        expect(MAX_SLIPPAGE_PERCENT).toBe(10);
    });

    it('rejects empty, trailing-dot, zero, below-minimum, invalid, and above-maximum input', () => {
        expect(isCommittableSlippageInput('')).toBe(false);
        expect(isCommittableSlippageInput('1.')).toBe(false);
        expect(isCommittableSlippageInput('0')).toBe(false);
        expect(isCommittableSlippageInput('0.01')).toBe(false);
        expect(isCommittableSlippageInput('abc')).toBe(false);
        expect(isCommittableSlippageInput('10.01')).toBe(false);
    });

    it('accepts the inclusive configured range', () => {
        expect(isCommittableSlippageInput('0.1')).toBe(true);
        expect(isCommittableSlippageInput('10')).toBe(true);
    });
});

describe('filterDecimalInput precision', () => {
    it('preserves unrestricted precision for existing callers', () => {
        const { event, input } = makeEvent('1.123456789123456789');
        const setter = vi.fn();
        filterDecimalInput(event, setter);
        expect(input.value).toBe('1.123456789123456789');
        expect(setter).toHaveBeenCalledExactlyOnceWith(input.value);
    });

    it.each([
        ['', ''],
        ['.', '.'],
        ['0.', '0.'],
        ['123', '123'],
        ['1.123456789', '1.123456789'],
        ['1.1234567891', '1.123456789'],
        ['0.0000000019', '0.000000001'],
        ['0.0000000009', '0.000000000'],
        ['0001.2300000009', '0001.230000000'],
        ['a1.123456789123b', '1.123456789'],
        ['9007199254740993.1234567899', '9007199254740993.123456789'],
    ])('bounds %j to %j without rounding', (raw, expected) => {
        const { event, input } = makeEvent(raw);
        const setter = vi.fn();
        filterDecimalInput(event, setter, TAO_DECIMALS);
        expect(input.value).toBe(expected);
        expect(setter).toHaveBeenCalledExactlyOnceWith(expected);
    });
});

describe('bounded decimal input stress', () => {
    it('preserves exact rao and is idempotent for 1024 amounts with up to 31 fractional digits', () => {
        for (let index = 0; index < 1024; index++) {
            const whole = `${index + 1}${'7'.repeat(index % 24)}`;
            const fraction = Array.from({ length: index % 32 }, (_, digit) => String((index + digit) % 10)).join('');
            const raw = whole + (fraction ? `.${fraction}` : '');
            const expectedFraction = fraction.slice(0, TAO_DECIMALS);
            const expected = whole + (expectedFraction ? `.${expectedFraction}` : '');
            const { event, input } = makeEvent(raw);
            const setter = vi.fn();
            filterDecimalInput(event, setter, TAO_DECIMALS);
            expect(input.value).toBe(expected);
            expect(setter).toHaveBeenCalledExactlyOnceWith(expected);
            expect(taoStringToRao(input.value)).toBe(BigInt(whole + expectedFraction.padEnd(TAO_DECIMALS, '0')));
            filterDecimalInput(event, setter, TAO_DECIMALS);
            expect(input.value).toBe(expected);
        }
    });

    it('bounds a long paste without changing the integer or rounding the last rao', () => {
        const { event, input } = makeEvent(`12345678901234567890.${'9'.repeat(10000)}`);
        filterDecimalInput(event, vi.fn(), TAO_DECIMALS);
        expect(input.value).toBe('12345678901234567890.999999999');
        expect(taoStringToRao(input.value)).toBe(12345678901234567890999999999n);
    });
});

describe('a figure typed with a comma or pasted with an exponent', () => {
    const typed = (value: string, filter: (e: Event, setter: (v: string) => void) => void) => {
        const setter = vi.fn();
        const { event, input } = makeEvent(value);
        filter(event, setter);
        expect(input.value).toBe(setter.mock.calls[0][0]);
        return input.value;
    };

    it.each([
        ['1,5', '1.5'],
        ['1,', '1.'],
        ['0,000000001', '0.000000001'],
        ['1.5', '1.5'],
        [' 12 345,6 ', '12345.6'],
        ['1.234.567', '1.234567'],
        ['1,000.5', '1000.5'],
        ['1.000,5', '1000.5'],
        ['12,345,678.901', '12345678.901'],
        ['1,234,567', '1234567'],
        ['1,234', '1.234'],
        ['1.234,', '1.234'],
        ['1e-7', '0.0000001'],
        ['2.5E-3', '0.0025'],
        ['1.5e3', '1500'],
        ['.5e1', '5'],
        ['0e5', '0'],
        ['12 TAO', '12'],
        ['', ''],
        ['1,234.56 TAO', '1234.56'],
        ['1,000.5 τ', '1000.5'],
        ['1.234,56 τ', '1234.56'],
        ['$1,234,567', '1234567'],
        ['5EUR', '5'],
        ['1e-7 TAO', '0.0000001'],
        ['1,234.5e3', '1234500'],
        ['1e-007', '0.0000001'],
        ['1.000000e+00', '1'],
        ['1e-100', '0.000000000'],
        ['1e99', `1${'0'.repeat(99)}`],
        ['1e400', `1${'0'.repeat(99)}`],
        ['12a5', '125'],
    ])('reads the amount %j as %j', (value, read) => {
        expect(typed(value, (e, setter) => filterDecimalInput(e, setter, TAO_DECIMALS))).toBe(read);
    });

    it.each([
        ['1e-7', ['1', '1e', '1e-', '0.0000001']],
        ['1e-07', ['1', '1e', '1e-', '1e-0', '0.0000001']],
        ['1.5E3', ['1', '1.', '1.5', '1.5e', '1500']],
        ['1,5', ['1', '1.', '1.5']],
        ['e5', ['', '5']],
    ])('reads %j typed key by key, an exponent once it has its digit', (keys, shown) => {
        const read = [...keys].reduce<string[]>(
            (seen, key) => [
                ...seen,
                typed((seen.at(-1) ?? '') + key, (e, setter) => filterDecimalInput(e, setter, TAO_DECIMALS)),
            ],
            [],
        );
        expect(read).toEqual(shown);
    });

    it('takes no amount from an exponent still being typed', () => {
        expect(safeTaoStringToRao('1e-')).toBe(0n);
        expect(isCommittableSlippageInput('1e')).toBe(false);
    });

    it.each([
        ['0,1', '0.1'],
        ['0,55', '0.55'],
        ['1e-1', '0.1'],
    ])('reads the slippage %j as %j', (value, read) => {
        expect(typed(value, filterSlippageInput)).toBe(read);
    });
});
