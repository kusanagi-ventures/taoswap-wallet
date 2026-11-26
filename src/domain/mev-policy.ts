import type { StakingRoute } from '../shared/staking-transaction-routes';
import { ROOT_SUBNET } from '../shared/constants';
import { routeCanMovePrice } from '../shared/staking-transaction-routes';

export type MevUnavailableReason = 'no_subnet' | 'root_subnet' | 'same_subnet_move';

export interface MevAvailability {
    available: boolean;
    reason?: MevUnavailableReason;
}

export function isEffectiveMevShield(mevShield: boolean, route: StakingRoute): boolean {
    return mevShield && routeCanMovePrice(route);
}

export function resolveMevAvailability(route: StakingRoute): MevAvailability {
    if (route.selectedNetuid === null) {
        return { available: false, reason: 'no_subnet' };
    }

    if (route.operation === 'stake' || route.operation === 'unstake') {
        if (route.selectedNetuid === ROOT_SUBNET.netuid) {
            return { available: false, reason: 'root_subnet' };
        }
        return { available: true };
    }

    if (route.operation === 'swap') {
        if (route.destinationNetuid === null || route.destinationNetuid === undefined) {
            return { available: false, reason: 'no_subnet' };
        }
        if (route.selectedNetuid === route.destinationNetuid) {
            return { available: false, reason: 'same_subnet_move' };
        }
        return { available: true };
    }

    return { available: routeCanMovePrice(route) };
}

export function mevUnavailableTooltip(reason: MevUnavailableReason): string {
    switch (reason) {
        case 'no_subnet':
            return 'common:mev.noSubnet';
        case 'root_subnet':
            return 'common:mev.rootSubnet';
        case 'same_subnet_move':
            return 'common:mev.sameSubnetMove';
    }
}
