/**
 * Client-side helpers for lock decay projections and conviction formatting.
 * Based on subtensor's exponential decay: exp(-dt/tau) where tau = UnlockRate (in blocks).
 */
import { DEFAULT_BLOCK_TIME_SECONDS, RAO_PER_TAO } from './constants';

const SECONDS_PER_DAY = 86_400;

/**
 * Estimates days until locked_mass decays to targetFraction of current value.
 * Half-life = tau * ln(2). General: days = -ln(targetFraction) * tau * blockTime / 86400.
 */
export function estimateDecayDays(
    unlockRate: number,
    blockTimeSeconds = DEFAULT_BLOCK_TIME_SECONDS,
    targetFraction = 0.5,
): number {
    if (unlockRate <= 0 || blockTimeSeconds <= 0) return 0;
    return (-Math.log(targetFraction) * unlockRate * blockTimeSeconds) / SECONDS_PER_DAY;
}

/**
 * Formats raw U64F64 conviction (u128 as decimal string) to a human-readable alpha value.
 * Upper 64 bits = integer part (in RAO), lower 64 bits = fractional part.
 * Divides by RAO_PER_TAO to convert to alpha units.
 */
export function formatConviction(rawConviction: string): string {
    const val = BigInt(rawConviction);
    const intPart = val >> 64n;
    const fracPart = val & ((1n << 64n) - 1n);
    const raoValue = Number(intPart) + Number(fracPart) / Number(1n << 64n);
    return (raoValue / RAO_PER_TAO).toFixed(4);
}
