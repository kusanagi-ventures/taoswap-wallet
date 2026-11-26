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
import type { StakingOperation } from './stakeSides';

// --- Types ---

export type SlippageSetting = { mode: 'percent'; percent: number } | { mode: 'price'; limitPriceRao: string };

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

export function getLimitPriceDescriptor(input: GetLimitPriceDescriptorInput): LimitPriceDescriptor {
    const { operation, selectedNetuid, destNetuid, alphaPrices, selectedTokenSymbol, destTokenSymbol } = input;
    const tao = ROOT_SUBNET.tokenSymbol;

    const route = buildMinimalRoute(operation, selectedNetuid, destNetuid);
    const available = stakingRouteSupportsLimitPrice(route);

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

// --- Validation ---

export function isCommittableLimitRate(rate: number, currentRate: number, direction: LimitPriceDirection): boolean {
    if (rate <= 0 || currentRate <= 0) return false;

    const deviation = rateToDeviationPercent(rate, currentRate);

    if (direction === 'ceiling' && deviation < 0) return false;
    if (direction === 'floor' && deviation > 0) return false;

    const absDeviation = Math.abs(deviation);
    return absDeviation >= MIN_SLIPPAGE_PERCENT && absDeviation <= MAX_SLIPPAGE_PERCENT;
}

// --- Rate <-> RAO ---

export function rateToLimitPriceRao(rate: number): string {
    return Math.floor(rate * RAO_PER_TAO).toString();
}

export function limitPriceRaoToRate(rao: string): number {
    return Number(rao) / RAO_PER_TAO;
}

// --- Resolve ---

export interface ResolvedSlippage {
    slippagePercent: number;
    limitPriceRaoOverride: string | null;
}

export function resolveSlippage(setting: SlippageSetting, descriptor: LimitPriceDescriptor): ResolvedSlippage {
    if (setting.mode === 'percent') {
        return {
            slippagePercent: parseFloat(setting.percent.toFixed(SLIPPAGE_DECIMALS)),
            limitPriceRaoOverride: null,
        };
    }

    if (!descriptor.currentRate || descriptor.currentRate <= 0) {
        return { slippagePercent: DEFAULT_SLIPPAGE_PERCENT, limitPriceRaoOverride: setting.limitPriceRao };
    }

    const rate = limitPriceRaoToRate(setting.limitPriceRao);
    const deviation = rateToDeviationPercent(rate, descriptor.currentRate);

    return {
        slippagePercent: parseFloat(Math.abs(deviation).toFixed(SLIPPAGE_DECIMALS)),
        limitPriceRaoOverride: setting.limitPriceRao,
    };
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
        const percent = setting.mode === 'percent' ? setting.percent : DEFAULT_SLIPPAGE_PERCENT;
        const rate = deviationPercentToRate(percent, descriptor.currentRate, descriptor.direction);
        return { mode: 'price', limitPriceRao: rateToLimitPriceRao(rate) };
    }

    // price -> percent
    if (setting.mode === 'price') {
        const rate = limitPriceRaoToRate(setting.limitPriceRao);
        const deviation = Math.abs(rateToDeviationPercent(rate, descriptor.currentRate));
        const clamped = Math.min(MAX_SLIPPAGE_PERCENT, Math.max(MIN_SLIPPAGE_PERCENT, deviation));
        return { mode: 'percent', percent: parseFloat(clamped.toFixed(SLIPPAGE_DECIMALS)) };
    }

    return setting;
}

// --- Helpers ---

function buildMinimalRoute(operation: StakingOperation, selectedNetuid: number | null, destNetuid: number | null) {
    if (operation === 'stake') {
        return { operation: 'stake' as const, selectedNetuid };
    }
    if (operation === 'unstake') {
        return { operation: 'unstake' as const, selectedNetuid };
    }
    return { operation: 'swap' as const, selectedNetuid, destinationNetuid: destNetuid };
}
