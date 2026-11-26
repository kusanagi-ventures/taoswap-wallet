import { describe, expect, it } from 'vitest';
import {
    effectiveAllowPartial,
    stakingRouteSupportsAllowPartial,
    stakingRouteSupportsLimitPrice,
} from '../stakingSafety';

describe('staking safety route contract', () => {
    it('does not expose limit price or partial for root stake', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 0 };
        expect(stakingRouteSupportsLimitPrice(route)).toBe(false);
        expect(stakingRouteSupportsAllowPartial(route)).toBe(false);
        expect(effectiveAllowPartial(route, true)).toBe(false);
    });

    it('exposes limit price and partial for non-root stake', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 12 };
        expect(stakingRouteSupportsLimitPrice(route)).toBe(true);
        expect(stakingRouteSupportsAllowPartial(route)).toBe(true);
        expect(effectiveAllowPartial(route, true)).toBe(true);
    });

    it('keeps limit price but removes partial for full unstake', () => {
        const route = { operation: 'unstake' as const, selectedNetuid: 12, unstakeAll: true };
        expect(stakingRouteSupportsLimitPrice(route)).toBe(true);
        expect(stakingRouteSupportsAllowPartial(route)).toBe(false);
        expect(effectiveAllowPartial(route, true)).toBe(false);
    });

    it('removes limit price and partial for moveStake swap', () => {
        const route = {
            operation: 'swap' as const,
            selectedNetuid: 12,
            destinationNetuid: 13,
            usesMoveStake: true,
        };
        expect(stakingRouteSupportsLimitPrice(route)).toBe(false);
        expect(stakingRouteSupportsAllowPartial(route)).toBe(false);
    });

    it('exposes limit price and partial for protected cross-subnet swap', () => {
        const route = {
            operation: 'swap' as const,
            selectedNetuid: 12,
            destinationNetuid: 13,
            usesMoveStake: false,
        };
        expect(stakingRouteSupportsLimitPrice(route)).toBe(true);
        expect(stakingRouteSupportsAllowPartial(route)).toBe(true);
    });
});
