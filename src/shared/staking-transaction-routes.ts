import { ROOT_SUBNET } from './constants';

export type StakingRouteOperation = 'stake' | 'unstake' | 'swap' | 'transfer';
export type StakingChainCall =
    | 'addStake'
    | 'addStakeLimit'
    | 'removeStake'
    | 'removeStakeLimit'
    | 'removeStakeFullLimit'
    | 'swapStakeLimit'
    | 'moveStake'
    | 'moveStakeLimit'
    | 'transferStake';

export interface StakingRoute {
    operation: StakingRouteOperation;
    selectedNetuid: number | null;
    destinationNetuid?: number | null;
    unstakeAll?: boolean;
    allPositions?: boolean;
    usesMoveStake?: boolean;
}

export interface StakingRouteContext {
    viaProxy?: boolean;
    proxyDelay?: number;
}

export function stakingExecutionSupportsPersonalRelay(
    operation: StakingRouteOperation,
    context: StakingRouteContext,
): boolean {
    return !context.viaProxy || (operation === 'transfer' && context.proxyDelay === 0);
}

export interface StakingRouteCapabilities {
    chainCall: StakingChainCall | null;
    supportsLimitPrice: boolean;
    supportsAllowPartial: boolean;
    supportsProxy: boolean;
    supportsProxyDelay: boolean;
    supportsMevShield: boolean;
    supportsPersonalRelay: boolean;
    supportsExternalRelay: boolean;
    supportsFeeCompensation: boolean;
    priceProtectionMode: 'required' | 'not_applicable' | 'unavailable';
}

/**
 * True when the staking route can move price in an AMM pool (MEV/Relay protection applies).
 */
export function routeCanMovePrice(route: StakingRoute): boolean {
    if (route.selectedNetuid === null) return false;

    if (route.operation === 'stake' || route.operation === 'unstake') {
        return route.selectedNetuid !== ROOT_SUBNET.netuid;
    }

    if (route.operation === 'swap' || route.operation === 'transfer') {
        if (route.destinationNetuid === null || route.destinationNetuid === undefined) return false;
        return route.selectedNetuid !== route.destinationNetuid;
    }

    return false;
}

function resolveChainCall(route: StakingRoute): StakingChainCall | null {
    if (route.selectedNetuid === null) return null;

    if (route.operation === 'stake') {
        return route.selectedNetuid === ROOT_SUBNET.netuid ? 'addStake' : 'addStakeLimit';
    }

    if (route.operation === 'unstake') {
        if (route.selectedNetuid === ROOT_SUBNET.netuid) return 'removeStake';
        return route.unstakeAll || route.allPositions ? 'removeStakeFullLimit' : 'removeStakeLimit';
    }

    if (route.operation === 'transfer') {
        if (route.destinationNetuid === null || route.destinationNetuid === undefined) return null;
        return 'transferStake';
    }

    if (route.destinationNetuid === null || route.destinationNetuid === undefined) return null;
    if (route.selectedNetuid === route.destinationNetuid) return route.usesMoveStake ? 'moveStake' : null;
    return route.usesMoveStake ? 'moveStakeLimit' : 'swapStakeLimit';
}

export function getStakingRouteCapabilities(
    route: StakingRoute,
    context: StakingRouteContext = {},
): StakingRouteCapabilities {
    const chainCall = resolveChainCall(route);
    const supportsLimitPrice =
        chainCall === 'addStakeLimit' ||
        chainCall === 'removeStakeLimit' ||
        chainCall === 'removeStakeFullLimit' ||
        chainCall === 'swapStakeLimit' ||
        chainCall === 'moveStakeLimit';
    const supportsAllowPartial = supportsLimitPrice && chainCall !== 'removeStakeFullLimit';
    const viaProxy = Boolean(context.viaProxy);
    const canMovePrice = routeCanMovePrice(route);

    return {
        chainCall,
        supportsLimitPrice,
        supportsAllowPartial,
        supportsProxy: chainCall !== null,
        supportsProxyDelay: chainCall !== null,
        supportsMevShield: canMovePrice,
        supportsPersonalRelay: canMovePrice && stakingExecutionSupportsPersonalRelay(route.operation, context),
        supportsExternalRelay: canMovePrice && !viaProxy,
        supportsFeeCompensation: chainCall !== null && !viaProxy,
        priceProtectionMode: supportsLimitPrice
            ? 'required'
            : chainCall === 'transferStake' && canMovePrice
              ? 'unavailable'
              : 'not_applicable',
    };
}

export function getPotentialStakingChainCalls(route: StakingRoute): StakingChainCall[] {
    const exactCall = resolveChainCall(route);
    if (exactCall) return [exactCall];

    if (route.operation === 'stake') {
        return ['addStake', 'addStakeLimit'];
    }

    if (route.operation === 'unstake') {
        return ['removeStake', 'removeStakeLimit', 'removeStakeFullLimit'];
    }

    if (route.operation === 'transfer') return ['transferStake'];

    return ['swapStakeLimit', 'moveStakeLimit', 'moveStake'];
}

export function stakingRouteSupportsLimitPrice(route: StakingRoute): boolean {
    return getStakingRouteCapabilities(route).supportsLimitPrice;
}

export function stakingRouteSupportsAllowPartial(route: StakingRoute): boolean {
    return getStakingRouteCapabilities(route).supportsAllowPartial;
}

export function effectiveAllowPartial(route: StakingRoute, allowPartial: boolean): boolean {
    return stakingRouteSupportsAllowPartial(route) ? allowPartial : false;
}

export function stakingRouteSupportsFeeCompensation(route: StakingRoute, context: StakingRouteContext = {}): boolean {
    return getStakingRouteCapabilities(route, context).supportsFeeCompensation;
}

export function stakingRouteSupportsPersonalRelay(route: StakingRoute, context: StakingRouteContext = {}): boolean {
    return getStakingRouteCapabilities(route, context).supportsPersonalRelay;
}

export function stakingRouteSupportsExternalRelay(route: StakingRoute, context: StakingRouteContext = {}): boolean {
    return getStakingRouteCapabilities(route, context).supportsExternalRelay;
}
