/**
 * Popup client utilities: input filters.
 */
import { taoStringToRao } from '../../shared/utils';
import { MAX_SLIPPAGE_PERCENT, MIN_SLIPPAGE_PERCENT } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';

/**
 * Safe wrapper: returns 0n for incomplete/zero/invalid input instead of throwing.
 * Use in reactive contexts (useEffect, validation guards) where the user is still typing.
 */
export function safeTaoStringToRao(input: string): bigint {
    try {
        const trimmed = input.trim();
        const dotIdx = trimmed.indexOf('.');
        const normalized = dotIdx >= 0 ? trimmed.slice(0, dotIdx + 10) : trimmed;
        return taoStringToRao(normalized);
    } catch (err) {
        debug('[input-filters]', 'parse in-progress TAO amount failed', errDetail(err));
        return 0n;
    }
}

/** Thousands set apart, in a figure pasted whole: 1,234.5 or 1.234,5 or 1,234,567. */
const GROUPED = /^\d{1,3}(?:(?:,\d{3})+\.\d+|(?:\.\d{3})+,\d+|(?:,\d{3}){2,})$/;

/** A figure and its exponent, between what a paste may bring around them: a currency, a unit. */
const FIGURE = /^[^\d.,]*(.*?)(?:e([+-]?(?:\d+|$)))?[^\d.,]*$/is;

/** An exponent still being typed: no digit yet, or the zero that may lead them. */
const UNFINISHED_EXPONENT = /^[+-]?0?$/;

/** Past any amount, on either side. */
const MAX_EXPONENT = 99;

/** A figure as digits and one point: a comma is a point, and an exponent is spelled out, for without its letter 1e-7 is 17. */
function plainDecimal(raw: string, maxDecimals = Infinity): string {
    const [, written, exponent] = FIGURE.exec(raw)!;
    let text = written;
    if (GROUPED.test(text)) {
        const whole = text.includes('.') ? text.slice(0, text.search(/[,.]\d*$/)) : text;
        text = whole.replace(/[,.]/g, '') + text.slice(whole.length);
    }
    const [whole, ...rest] = text
        .replace(/,/g, '.')
        .replace(/[^0-9.]/g, '')
        .split('.');
    const fraction = rest.join('');
    let figure = rest.length > 0 ? `${whole}.${fraction}` : whole;
    if (exponent !== undefined && whole + fraction) {
        if (UNFINISHED_EXPONENT.test(exponent)) return `${figure}e${exponent}`;
        const zeros = '0'.repeat(MAX_EXPONENT + 1);
        const digits = zeros + whole + fraction + zeros;
        const shift = Math.max(-MAX_EXPONENT, Math.min(MAX_EXPONENT, Number(exponent)));
        const point = zeros.length + whole.length + shift;
        figure = `${digits.slice(0, point)}.${digits.slice(point)}`.replace(/^0+(?=\d)/, '').replace(/\.?0+$/, '');
    }
    const dotIdx = figure.indexOf('.');
    return dotIdx < 0 ? figure : figure.slice(0, dotIdx + 1 + maxDecimals);
}

export function filterDecimalInput(e: Event, setter: (v: string) => void, maxDecimals?: number): void {
    const filtered = plainDecimal((e.target as HTMLInputElement).value, maxDecimals);
    (e.target as HTMLInputElement).value = filtered;
    setter(filtered);
}

export function filterIntegerInput(e: Event, setter: (v: string) => void): void {
    const raw = (e.target as HTMLInputElement).value;
    const filtered = raw.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
    (e.target as HTMLInputElement).value = filtered;
    setter(filtered);
}

export function filterIndexListInput(e: Event, setter: (v: string) => void): void {
    const raw = (e.target as HTMLInputElement).value;
    const filtered = raw.replace(/[^0-9,\s]/g, '');
    (e.target as HTMLInputElement).value = filtered;
    setter(filtered);
}

export function filterSlippageInput(e: Event, setter: (v: string) => void): void {
    const input = e.target as HTMLInputElement;
    let val = plainDecimal(input.value, 2).replace(/^0+(?=\d)/, '');
    const num = parseFloat(val);
    if (!isNaN(num) && num > MAX_SLIPPAGE_PERCENT) {
        val = String(MAX_SLIPPAGE_PERCENT);
    }
    input.value = val;
    setter(val);
}

export function isCommittableSlippageInput(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed || trimmed.endsWith('.')) return false;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= MIN_SLIPPAGE_PERCENT && parsed <= MAX_SLIPPAGE_PERCENT;
}
