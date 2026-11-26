/**
 * Simulation-based limit price calculations.
 *
 * Formulas match taoapp PR #1371 — use effective price from simSwap
 * with a quadratic correction factor (effPrice / spotPrice) that accounts
 * for price impact on large swaps.
 *
 * Fallback functions use spot price only (old behavior) for when
 * simulation fails.
 */
import { RAO_PER_TAO } from '../../../../shared/constants';

/**
 * Limit price for TAO→Alpha (stake / buy).
 * effPrice = TAO spent per Alpha received (TAO/α).
 * Formula: effPrice × (effPrice / spot) × (1 + slippage%) × RAO_PER_TAO
 */
export function calcLimitPriceStake(
    amountRao: number,
    alphaReceivedRao: number,
    spotPrice: number,
    slippagePercent: number,
): string {
    if (!spotPrice || spotPrice <= 0) return '0';
    const amountTao = amountRao / RAO_PER_TAO;
    const alphaReceived = alphaReceivedRao / RAO_PER_TAO;
    const effPrice = alphaReceived > 0 ? amountTao / alphaReceived : spotPrice;
    const limitPriceFloat = effPrice * (effPrice / spotPrice) * (1 + slippagePercent / 100);
    return Math.floor(limitPriceFloat * RAO_PER_TAO).toString();
}

/**
 * Limit price for Alpha→TAO (unstake / sell).
 * effPrice = TAO received per Alpha spent (TAO/α).
 * Formula: effPrice × (effPrice / spot) × (1 - slippage%) × RAO_PER_TAO
 */
export function calcLimitPriceUnstake(
    amountRao: number,
    taoReceivedRao: number,
    spotPrice: number,
    slippagePercent: number,
): string {
    if (!spotPrice || spotPrice <= 0) return '0';
    const amountAlpha = amountRao / RAO_PER_TAO;
    const taoReceived = taoReceivedRao / RAO_PER_TAO;
    const effPrice = amountAlpha > 0 && taoReceived > 0 ? taoReceived / amountAlpha : spotPrice;
    const limitPriceFloat = effPrice * (effPrice / spotPrice) * (1 - slippagePercent / 100);
    return Math.floor(limitPriceFloat * RAO_PER_TAO).toString();
}

/**
 * Limit price for Alpha→Alpha (cross-subnet swap).
 * crossEffPrice = dest alpha received per source alpha spent.
 * Formula: crossEffPrice × (1 - slippage%) × RAO_PER_TAO
 *
 * Runtime compares moved_alpha / unstaked_alpha against this value.
 */
export function calcLimitPriceSwap(
    sourceAlphaRao: number,
    destAlphaReceivedRao: number,
    slippagePercent: number,
): string {
    const sourceAlpha = sourceAlphaRao / RAO_PER_TAO;
    const destAlpha = destAlphaReceivedRao / RAO_PER_TAO;
    if (sourceAlpha <= 0) return '0';
    const crossEffPrice = destAlpha / sourceAlpha;
    const limitPriceFloat = crossEffPrice * (1 - slippagePercent / 100);
    return Math.floor(limitPriceFloat * RAO_PER_TAO).toString();
}

/** Spot-based fallback for TAO→Alpha when simulation fails. */
export function calcLimitPriceFallbackStake(spotPrice: number, slippagePercent: number): string {
    if (!spotPrice || spotPrice <= 0) return '0';
    return Math.floor(spotPrice * (1 + slippagePercent / 100) * RAO_PER_TAO).toString();
}

/** Spot-based fallback for Alpha→TAO when simulation fails. */
export function calcLimitPriceFallbackUnstake(spotPrice: number, slippagePercent: number): string {
    if (!spotPrice || spotPrice <= 0) return '0';
    return Math.floor(spotPrice * (1 - slippagePercent / 100) * RAO_PER_TAO).toString();
}

/** Spot-based fallback for Alpha→Alpha swap when simulation fails. */
export function calcLimitPriceFallbackSwap(sourcePrice: number, destPrice: number, slippagePercent: number): string {
    if (!sourcePrice || sourcePrice <= 0 || !destPrice || destPrice <= 0) return '0';
    return Math.floor((sourcePrice / destPrice) * (1 - slippagePercent / 100) * RAO_PER_TAO).toString();
}
