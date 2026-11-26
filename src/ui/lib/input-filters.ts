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

export function filterDecimalInput(e: Event, setter: (v: string) => void, maxDecimals?: number): void {
    const raw = (e.target as HTMLInputElement).value;
    let filtered = raw.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
    const dotIdx = filtered.indexOf('.');
    if (maxDecimals !== undefined && dotIdx >= 0) filtered = filtered.slice(0, dotIdx + 1 + maxDecimals);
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
    let val = input.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
    const dotIdx = val.indexOf('.');
    if (dotIdx >= 0) val = val.slice(0, dotIdx + 3);
    val = val.replace(/^0+(?=\d)/, '');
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
