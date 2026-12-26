import {
    RAO_PER_TAO,
    ROOT_SUBNET,
    ALPHA_SYMBOL,
    DEFAULT_SLIPPAGE_PERCENT,
    MIN_SLIPPAGE_PERCENT,
    MAX_SLIPPAGE_PERCENT,
    SLIPPAGE_DECIMALS,
} from '../../../../shared/constants';
import { stakingRouteSupportsLimitPrice } from '../../../../shared/staking-transaction-routes';
import { raoToTaoString } from '../../../../shared/utils';
import { safeTaoStringToRao } from '../../../lib/input-filters';
import type { StakingOperation } from './stakeSides';

// --- Types ---

/** A tolerance, or a price as it was typed. `accepted` once the market stood where the form takes that price. */
export type SlippageSetting =
    { mode: 'percent'; percent: number } | { mode: 'price'; price: string; accepted: boolean };

export type LimitPriceDirection = 'ceiling' | 'floor';

export interface LimitPriceDescriptor {
    available: boolean;
    currentRate: number | null;
    direction: LimitPriceDirection;
    unitSymbol: string;
    unitLabel: string;
}

// --- Constants ---

export const DEFAULT_SLIPPAGE_SETTING: SlippageSetting = { mode: 'percent', percent: DEFAULT_SLIPPAGE_PERCENT };

// --- Descriptor ---

export interface GetLimitPriceDescriptorInput {
    operation: StakingOperation;
    selectedNetuid: number | null;
    destNetuid: number | null;
    alphaPrices: Record<string, number>;
    selectedTokenSymbol: string;
    destTokenSymbol: string;
}

/** A symbol of a script written from right to left would turn around what stands next to it. */
const isolated = (symbol: string) => (/[\u0590-\u08ff]/.test(symbol) ? `\u2068${symbol}\u2069` : symbol);

export function getLimitPriceDescriptor(input: GetLimitPriceDescriptorInput): LimitPriceDescriptor {
    const { operation, selectedNetuid, destNetuid, alphaPrices } = input;
    const selectedTokenSymbol = isolated(input.selectedTokenSymbol);
    const destTokenSymbol = isolated(input.destTokenSymbol);
    const tao = ROOT_SUBNET.tokenSymbol;

    const available = stakingRouteSupportsLimitPrice({ operation, selectedNetuid, destinationNetuid: destNetuid });

    const unavailable: LimitPriceDescriptor = {
        available: false,
        currentRate: null,
        direction: 'ceiling',
        unitSymbol: tao,
        unitLabel: tao,
    };

    if (!available) return unavailable;

    if (operation === 'stake') {
        const sym = selectedTokenSymbol || ALPHA_SYMBOL;
        return {
            available: true,
            currentRate: alphaPrices[String(selectedNetuid)] ?? null,
            direction: 'ceiling',
            unitSymbol: tao,
            unitLabel: `${tao}/${sym}`,
        };
    }

    if (operation === 'unstake') {
        const sym = selectedTokenSymbol || ALPHA_SYMBOL;
        return {
            available: true,
            currentRate: alphaPrices[String(selectedNetuid)] ?? null,
            direction: 'floor',
            unitSymbol: tao,
            unitLabel: `${tao}/${sym}`,
        };
    }

    // Swap cases
    const isSourceRoot = selectedNetuid === ROOT_SUBNET.netuid;
    const isDestRoot = destNetuid === ROOT_SUBNET.netuid;

    if (isSourceRoot) {
        const sym = destTokenSymbol || ALPHA_SYMBOL;
        return {
            available: true,
            currentRate: alphaPrices[String(destNetuid)] ?? null,
            direction: 'ceiling',
            unitSymbol: tao,
            unitLabel: `${tao}/${sym}`,
        };
    }

    if (isDestRoot) {
        const sym = selectedTokenSymbol || ALPHA_SYMBOL;
        return {
            available: true,
            currentRate: alphaPrices[String(selectedNetuid)] ?? null,
            direction: 'floor',
            unitSymbol: tao,
            unitLabel: `${tao}/${sym}`,
        };
    }

    // alpha -> alpha: floor (dest-α per source-α)
    const sourcePrice = alphaPrices[String(selectedNetuid)];
    const destPrice = alphaPrices[String(destNetuid)];
    const currentRate = sourcePrice && destPrice && destPrice > 0 ? sourcePrice / destPrice : null;
    const dstSym = destTokenSymbol || ALPHA_SYMBOL;
    const srcSym = selectedTokenSymbol || ALPHA_SYMBOL;

    return {
        available: true,
        currentRate,
        direction: 'floor',
        unitSymbol: destTokenSymbol,
        unitLabel: `${dstSym}/${srcSym}`,
    };
}

// --- Rate <-> Deviation ---

export function rateToDeviationPercent(rate: number, currentRate: number): number {
    return (rate / currentRate - 1) * 100;
}

export function deviationPercentToRate(percent: number, currentRate: number, direction: LimitPriceDirection): number {
    if (direction === 'ceiling') {
        return currentRate * (1 + percent / 100);
    }
    return currentRate * (1 - percent / 100);
}

// --- Rate <-> RAO ---

export function rateToLimitPriceRao(rate: number): string {
    return Math.floor(rate * RAO_PER_TAO).toString();
}

export function limitPriceRaoToRate(rao: string): number {
    return Number(rao) / RAO_PER_TAO;
}

/** A price as it is typed, in the unit that is signed: exact to its ninth decimal, 0 while it cannot be read. */
export function typedPriceRao(price: string): string {
    return safeTaoStringToRao(price.replace(/^\./, '0.')).toString();
}

// --- Validation ---

/** Out of the range that the form takes, or on the side of the market where the network refuses it at once. */
export type SlippageRefusal = 'range' | 'crossed';

/** The least and the most that a typed limit may be, in rao: the prices of the two ends of the tolerance. */
export function limitPriceRange(currentRate: number, direction: LimitPriceDirection): [bigint, bigint] {
    const [near, far] = [MIN_SLIPPAGE_PERCENT, MAX_SLIPPAGE_PERCENT].map((percent) =>
        BigInt(rateToLimitPriceRao(deviationPercentToRate(percent, currentRate, direction))),
    );
    return direction === 'ceiling' ? [near, far] : [far, near];
}

/** Why no order is placed with this setting. A price once accepted holds until the market crosses it. */
export function slippageRefusal(
    setting: SlippageSetting,
    { currentRate, direction }: LimitPriceDescriptor,
): SlippageRefusal | null {
    if (setting.mode === 'percent') {
        return setting.percent >= MIN_SLIPPAGE_PERCENT && setting.percent <= MAX_SLIPPAGE_PERCENT ? null : 'range';
    }
    const rao = BigInt(typedPriceRao(setting.price));
    if (rao === 0n || !currentRate) return setting.accepted ? null : 'range';
    const rate = limitPriceRaoToRate(String(rao));
    if (direction === 'ceiling' ? rate <= currentRate : rate >= currentRate) return 'crossed';
    const [least, most] = limitPriceRange(currentRate, direction);
    return setting.accepted || (rao >= least && rao <= most) ? null : 'range';
}

/** Whether an order takes the price past the limit typed for it by itself. `leftRao` is where it leaves the price. */
export function passesTypedLimit(
    setting: SlippageSetting,
    { available, direction }: LimitPriceDescriptor,
    leftRao: string | null,
): boolean {
    if (!available || setting.mode !== 'price' || !Number(leftRao)) return false;
    const [left, limit] = [BigInt(leftRao!), BigInt(typedPriceRao(setting.price))];
    return direction === 'ceiling' ? left > limit : left < limit;
}

/** The tolerance that a quote counts: none for a typed limit, which is signed as it stands, nor for one that is refused. */
export function quotedTolerance(setting: SlippageSetting, descriptor: LimitPriceDescriptor): number {
    return setting.mode === 'percent' && !slippageRefusal(setting, descriptor) ? setting.percent : 0;
}

export function priceSetting(price: string, descriptor: LimitPriceDescriptor): SlippageSetting {
    const setting = { mode: 'price' as const, price, accepted: false };
    return { ...setting, accepted: slippageRefusal(setting, descriptor) === null };
}

/** The price that a tolerance comes to, as if it had been typed. */
export function presetPrice(percent: number, descriptor: LimitPriceDescriptor): string {
    const rate = deviationPercentToRate(percent, descriptor.currentRate ?? 0, descriptor.direction);
    return raoToTaoString(BigInt(rateToLimitPriceRao(rate)));
}

// --- Resolve ---

export interface ResolvedSlippage {
    /** null for a price whose market is not known. */
    slippagePercent: number | null;
    limitPriceRaoOverride: string | null;
}

export function resolveSlippage(setting: SlippageSetting, descriptor: LimitPriceDescriptor): ResolvedSlippage {
    if (setting.mode === 'percent') {
        return {
            slippagePercent: parseFloat(setting.percent.toFixed(SLIPPAGE_DECIMALS)),
            limitPriceRaoOverride: null,
        };
    }

    const limitPriceRaoOverride = typedPriceRao(setting.price);
    if (!descriptor.currentRate) return { slippagePercent: null, limitPriceRaoOverride };

    const deviation = rateToDeviationPercent(limitPriceRaoToRate(limitPriceRaoOverride), descriptor.currentRate);
    return { slippagePercent: parseFloat(Math.abs(deviation).toFixed(SLIPPAGE_DECIMALS)), limitPriceRaoOverride };
}

// --- Route Change Reset ---

export function resetPriceSlippageOnRouteChange(setting: SlippageSetting): SlippageSetting {
    if (setting.mode === 'price') {
        return DEFAULT_SLIPPAGE_SETTING;
    }
    return setting;
}

// --- Mode Conversion ---

export function convertSlippageMode(
    setting: SlippageSetting,
    targetMode: 'percent' | 'price',
    descriptor: LimitPriceDescriptor,
): SlippageSetting {
    if (!descriptor.currentRate || descriptor.currentRate <= 0) {
        return DEFAULT_SLIPPAGE_SETTING;
    }

    if (targetMode === 'price') {
        const percent = quotedTolerance(setting, descriptor) || DEFAULT_SLIPPAGE_PERCENT;
        return priceSetting(presetPrice(percent, descriptor), descriptor);
    }

    // price -> percent
    if (setting.mode === 'price') {
        if (slippageRefusal(setting, descriptor)) return DEFAULT_SLIPPAGE_SETTING;
        const { slippagePercent } = resolveSlippage(setting, descriptor);
        return {
            mode: 'percent',
            percent: Math.min(MAX_SLIPPAGE_PERCENT, Math.max(MIN_SLIPPAGE_PERCENT, slippagePercent ?? 0)),
        };
    }

    return setting;
}
