import { describe, expect, it } from 'vitest';
import {
    effectiveAllowPartial,
    getPotentialStakingChainCalls,
    getStakingRouteCapabilities,
    routeCanMovePrice,
    stakingRouteSupportsAllowPartial,
    stakingRouteSupportsLimitPrice,
} from '../staking-transaction-routes';

describe('staking transaction route capabilities', () => {
    it('claims root dividends by one call, which names no price and is not shielded', () => {
        const route = { operation: 'claim' as const, selectedNetuid: 0 };
        const caps = getStakingRouteCapabilities(route, { viaProxy: true });

        expect(caps).toMatchObject({
            chainCall: 'claimRootWithHotkey',
            supportsProxy: true,
            supportsLimitPrice: false,
            supportsMevShield: false,
        });
        expect(getPotentialStakingChainCalls(route)).toEqual(['claimRootWithHotkey']);
    });

    it('keeps root stake unpriced while allowing proxy execution', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 0 };
        const caps = getStakingRouteCapabilities(route, { viaProxy: true });

        expect(caps.chainCall).toBe('addStake');
        expect(stakingRouteSupportsLimitPrice(route)).toBe(false);
        expect(stakingRouteSupportsAllowPartial(route)).toBe(false);
        expect(caps.supportsProxy).toBe(true);
    });

    it('supports limit price and partial execution for subnet stake', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 1 };
        const caps = getStakingRouteCapabilities(route, { viaProxy: true });

        expect(caps.chainCall).toBe('addStakeLimit');
        expect(stakingRouteSupportsLimitPrice(route)).toBe(true);
        expect(stakingRouteSupportsAllowPartial(route)).toBe(true);
        expect(effectiveAllowPartial(route, true)).toBe(true);
    });

    it('keeps unstake all protected by limit price without allow partial', () => {
        const route = { operation: 'unstake' as const, selectedNetuid: 1, unstakeAll: true };
        const caps = getStakingRouteCapabilities(route, { viaProxy: true });

        expect(caps.chainCall).toBe('removeStakeFullLimit');
        expect(stakingRouteSupportsLimitPrice(route)).toBe(true);
        expect(stakingRouteSupportsAllowPartial(route)).toBe(false);
        expect(effectiveAllowPartial(route, true)).toBe(false);
    });

    it.each([
        ['another subnet', 2, 'moveStakeLimit', 'required'],
        ['another validator of its subnet', 1, 'moveStake', 'not_applicable'],
    ] as const)('moves a stake to %s through %#', (_, destinationNetuid, chainCall, priceProtectionMode) => {
        const route = { operation: 'swap' as const, selectedNetuid: 1, destinationNetuid, usesMoveStake: true };
        const trades = destinationNetuid === 2;

        expect(getStakingRouteCapabilities(route, { viaProxy: true })).toMatchObject({
            chainCall,
            priceProtectionMode,
            supportsLimitPrice: trades,
            supportsAllowPartial: trades,
            supportsMevShield: trades,
            supportsProxy: true,
        });
        expect(effectiveAllowPartial(route, true)).toBe(trades);
    });

    it('disables proxy fee compensation, external relay, and personal relay', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 1 };

        expect(getStakingRouteCapabilities(route, { viaProxy: true })).toMatchObject({
            supportsFeeCompensation: false,
            supportsExternalRelay: false,
            supportsPersonalRelay: false,
        });
    });

    it('keeps direct staking relay and fee compensation behavior available', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 1 };

        expect(getStakingRouteCapabilities(route, { viaProxy: false })).toMatchObject({
            supportsFeeCompensation: true,
            supportsExternalRelay: true,
            supportsPersonalRelay: true,
        });
    });

    it('disables MEV and relay on root stake', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 0 };
        const caps = getStakingRouteCapabilities(route, { viaProxy: false });
        expect(routeCanMovePrice(route)).toBe(false);
        expect(caps.supportsMevShield).toBe(false);
        expect(caps.supportsExternalRelay).toBe(false);
        expect(caps.supportsPersonalRelay).toBe(false);
    });

    it('disables MEV and relay on same-subnet swap', () => {
        const route = { operation: 'swap' as const, selectedNetuid: 1, destinationNetuid: 1 };
        expect(routeCanMovePrice(route)).toBe(false);
        expect(getStakingRouteCapabilities(route).supportsMevShield).toBe(false);
    });

    it('models transfer_stake as an exact proxy-compatible call', () => {
        const sameSubnet = { operation: 'transfer' as const, selectedNetuid: 1, destinationNetuid: 1 };
        const crossSubnet = { operation: 'transfer' as const, selectedNetuid: 1, destinationNetuid: 2 };

        expect(getStakingRouteCapabilities(sameSubnet)).toMatchObject({
            chainCall: 'transferStake',
            supportsLimitPrice: false,
            supportsAllowPartial: false,
            supportsProxy: true,
            supportsMevShield: false,
            priceProtectionMode: 'not_applicable',
        });
        expect(getStakingRouteCapabilities(crossSubnet)).toMatchObject({
            chainCall: 'transferStake',
            supportsMevShield: true,
            priceProtectionMode: 'unavailable',
        });
        expect(routeCanMovePrice(crossSubnet)).toBe(true);
    });

    it('returns operation-level potential calls when exact form state is incomplete', () => {
        expect(getPotentialStakingChainCalls({ operation: 'stake', selectedNetuid: null })).toEqual([
            'addStake',
            'addStakeLimit',
        ]);
        expect(getPotentialStakingChainCalls({ operation: 'unstake', selectedNetuid: null })).toEqual([
            'removeStake',
            'removeStakeLimit',
            'removeStakeFullLimit',
        ]);
        expect(getPotentialStakingChainCalls({ operation: 'swap', selectedNetuid: null })).toEqual([
            'swapStakeLimit',
            'moveStakeLimit',
            'moveStake',
        ]);
        expect(getPotentialStakingChainCalls({ operation: 'transfer', selectedNetuid: null })).toEqual([
            'transferStake',
        ]);
    });
});
