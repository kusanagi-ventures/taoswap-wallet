import { ROOT_SUBNET } from '../../../../shared/constants';
import type { StakingRoute } from '../../../../shared/staking-transaction-routes';
import { stakingRouteSupportsLimitPrice } from './stakingSafety';
import type { StakingOperation } from './stakeSides';
import { calcLimitPriceFallbackStake, calcLimitPriceFallbackUnstake, calcLimitPriceFallbackSwap } from './limitPrice';

/** Chain/fee sentinel when limit price is not applicable (addStake, removeStake, moveStake). */
export const STAKING_LIMIT_PRICE_NONE = '0';

export function isSwapMoveStakeRoute(operation: StakingOperation, hotkey: string, destHotkey: string): boolean {
    if (operation !== 'swap') return false;
    const destination = destHotkey.trim();
    if (!destination) return false;
    const source = hotkey.trim();
    return !source || destination !== source;
}

export interface StakingWizardRouteInput {
    operation: StakingOperation;
    selectedNetuid: number | null;
    destNetuid: number | null;
    hotkey: string;
    destHotkey: string;
    unstakeAll: boolean;
    allPositions: boolean;
}

export function buildStakingRouteFromWizard(input: StakingWizardRouteInput): StakingRoute {
    if (input.operation === 'stake') {
        return { operation: 'stake', selectedNetuid: input.selectedNetuid };
    }
    if (input.operation === 'unstake') {
        return {
            operation: 'unstake',
            selectedNetuid: input.selectedNetuid,
            unstakeAll: input.unstakeAll,
            allPositions: input.allPositions,
        };
    }
    if (input.operation === 'transfer') {
        return {
            operation: 'transfer',
            selectedNetuid: input.selectedNetuid,
            destinationNetuid: input.destNetuid,
        };
    }
    return {
        operation: 'swap',
        selectedNetuid: input.selectedNetuid,
        destinationNetuid: input.destNetuid,
        allPositions: input.allPositions,
        usesMoveStake: isSwapMoveStakeRoute(input.operation, input.hotkey, input.destHotkey),
    };
}

export interface ResolveStakingLimitPriceInput extends StakingWizardRouteInput {
    slippagePercent: number;
    quoteLimitPriceRao: string | null;
    alphaPrices: Record<string, number>;
    limitPriceRaoOverride?: string | null;
}

export function resolveStakingLimitPriceRao(input: ResolveStakingLimitPriceInput): string {
    const route = buildStakingRouteFromWizard(input);
    if (!stakingRouteSupportsLimitPrice(route)) {
        return STAKING_LIMIT_PRICE_NONE;
    }

    if (input.limitPriceRaoOverride) {
        return input.limitPriceRaoOverride;
    }

    if (input.quoteLimitPriceRao) {
        return input.quoteLimitPriceRao;
    }

    if (input.operation === 'stake') {
        return calcLimitPriceFallbackStake(input.alphaPrices[String(input.selectedNetuid)] ?? 0, input.slippagePercent);
    }

    if (input.operation === 'unstake') {
        return calcLimitPriceFallbackUnstake(
            input.alphaPrices[String(input.selectedNetuid)] ?? 0,
            input.slippagePercent,
        );
    }

    const sourcePrice =
        input.selectedNetuid === ROOT_SUBNET.netuid ? 1.0 : (input.alphaPrices[String(input.selectedNetuid)] ?? 0);
    const destPrice =
        input.destNetuid === ROOT_SUBNET.netuid ? 1.0 : (input.alphaPrices[String(input.destNetuid)] ?? 0);

    if (input.destNetuid === ROOT_SUBNET.netuid) {
        return calcLimitPriceFallbackUnstake(sourcePrice, input.slippagePercent);
    }

    return calcLimitPriceFallbackSwap(sourcePrice, destPrice, input.slippagePercent);
}
