import { describe, expect, it } from 'vitest';
import {
    STAKING_LIMIT_PRICE_NONE,
    buildStakingRouteFromWizard,
    isSwapMoveStakeRoute,
    resolveStakingLimitPriceRao,
} from '../stakeLimitPrice';

describe('isSwapMoveStakeRoute', () => {
    it('returns true for swap with different destination hotkey', () => {
        expect(isSwapMoveStakeRoute('swap', '5Src', '5Dest')).toBe(true);
        expect(isSwapMoveStakeRoute('swap', '5Src', '  5Dest  ')).toBe(true);
    });

    it('returns true for all-positions swap with destination hotkey and empty source hotkey', () => {
        expect(isSwapMoveStakeRoute('swap', '', '5Dest')).toBe(true);
    });

    it('returns false for swap with empty destination hotkey', () => {
        expect(isSwapMoveStakeRoute('swap', '5Src', '')).toBe(false);
        expect(isSwapMoveStakeRoute('swap', '5Src', '   ')).toBe(false);
    });

    it('returns false for swap with same hotkey', () => {
        expect(isSwapMoveStakeRoute('swap', '5Src', '5Src')).toBe(false);
    });

    it('returns false for stake and unstake', () => {
        expect(isSwapMoveStakeRoute('stake', '5Src', '5Dest')).toBe(false);
        expect(isSwapMoveStakeRoute('unstake', '5Src', '5Dest')).toBe(false);
    });
});

describe('buildStakingRouteFromWizard', () => {
    it('sets usesMoveStake for swap moveStake routes', () => {
        const route = buildStakingRouteFromWizard({
            operation: 'swap',
            selectedNetuid: 12,
            destNetuid: 13,
            hotkey: '5Src',
            destHotkey: '5Dest',
            unstakeAll: false,
            allPositions: false,
        });
        expect(route.usesMoveStake).toBe(true);
    });

    it('sets usesMoveStake for all-positions swap with destination hotkey', () => {
        const route = buildStakingRouteFromWizard({
            operation: 'swap',
            selectedNetuid: 12,
            destNetuid: 12,
            hotkey: '',
            destHotkey: '5Dest',
            unstakeAll: false,
            allPositions: true,
        });
        expect(route.usesMoveStake).toBe(true);
    });
});

describe('resolveStakingLimitPriceRao', () => {
    const basePrices = { '12': 0.5, '13': 0.3 };

    it('returns STAKING_LIMIT_PRICE_NONE for root stake', () => {
        expect(
            resolveStakingLimitPriceRao({
                operation: 'stake',
                selectedNetuid: 0,
                destNetuid: null,
                hotkey: '5Src',
                destHotkey: '',
                unstakeAll: false,
                allPositions: false,
                slippagePercent: 1,
                quoteLimitPriceRao: '999',
                alphaPrices: basePrices,
            }),
        ).toBe(STAKING_LIMIT_PRICE_NONE);
    });

    it('returns quote limit for non-root stake when quote is set', () => {
        expect(
            resolveStakingLimitPriceRao({
                operation: 'stake',
                selectedNetuid: 12,
                destNetuid: null,
                hotkey: '5Src',
                destHotkey: '',
                unstakeAll: false,
                allPositions: false,
                slippagePercent: 1,
                quoteLimitPriceRao: '111',
                alphaPrices: basePrices,
            }),
        ).toBe('111');
    });

    it('returns non-zero fallback for stake when quote is null and spot > 0', () => {
        const result = resolveStakingLimitPriceRao({
            operation: 'stake',
            selectedNetuid: 12,
            destNetuid: null,
            hotkey: '5Src',
            destHotkey: '',
            unstakeAll: false,
            allPositions: false,
            slippagePercent: 1,
            quoteLimitPriceRao: null,
            alphaPrices: basePrices,
        });
        expect(result).not.toBe(STAKING_LIMIT_PRICE_NONE);
        expect(BigInt(result)).toBeGreaterThan(0n);
    });

    it('returns STAKING_LIMIT_PRICE_NONE for moveStake swap even when quote is non-zero', () => {
        expect(
            resolveStakingLimitPriceRao({
                operation: 'swap',
                selectedNetuid: 12,
                destNetuid: 13,
                hotkey: '5Src',
                destHotkey: '5Dest',
                unstakeAll: false,
                allPositions: false,
                slippagePercent: 1,
                quoteLimitPriceRao: '999',
                alphaPrices: basePrices,
            }),
        ).toBe(STAKING_LIMIT_PRICE_NONE);
    });

    it('returns STAKING_LIMIT_PRICE_NONE for same-subnet diff-hotkey moveStake', () => {
        expect(
            resolveStakingLimitPriceRao({
                operation: 'swap',
                selectedNetuid: 12,
                destNetuid: 12,
                hotkey: '5Src',
                destHotkey: '5Dest',
                unstakeAll: false,
                allPositions: false,
                slippagePercent: 1,
                quoteLimitPriceRao: '999',
                alphaPrices: basePrices,
            }),
        ).toBe(STAKING_LIMIT_PRICE_NONE);
    });

    it('returns quote for cross-subnet same-hotkey swap (not moveStake)', () => {
        expect(
            resolveStakingLimitPriceRao({
                operation: 'swap',
                selectedNetuid: 12,
                destNetuid: 13,
                hotkey: '5Src',
                destHotkey: '',
                unstakeAll: false,
                allPositions: false,
                slippagePercent: 1,
                quoteLimitPriceRao: '555',
                alphaPrices: basePrices,
            }),
        ).toBe('555');
    });

    it('returns STAKING_LIMIT_PRICE_NONE for root unstake', () => {
        expect(
            resolveStakingLimitPriceRao({
                operation: 'unstake',
                selectedNetuid: 0,
                destNetuid: null,
                hotkey: '5Src',
                destHotkey: '',
                unstakeAll: false,
                allPositions: false,
                slippagePercent: 1,
                quoteLimitPriceRao: '999',
                alphaPrices: basePrices,
            }),
        ).toBe(STAKING_LIMIT_PRICE_NONE);
    });

    it('returns quote for unstakeAll on non-root subnet', () => {
        expect(
            resolveStakingLimitPriceRao({
                operation: 'unstake',
                selectedNetuid: 12,
                destNetuid: null,
                hotkey: '5Src',
                destHotkey: '',
                unstakeAll: true,
                allPositions: false,
                slippagePercent: 1,
                quoteLimitPriceRao: '777',
                alphaPrices: basePrices,
            }),
        ).toBe('777');
    });

    it('returns override when limitPriceRaoOverride is present (takes priority over quote)', () => {
        expect(
            resolveStakingLimitPriceRao({
                operation: 'stake',
                selectedNetuid: 12,
                destNetuid: null,
                hotkey: '5Src',
                destHotkey: '',
                unstakeAll: false,
                allPositions: false,
                slippagePercent: 1,
                quoteLimitPriceRao: '111',
                alphaPrices: basePrices,
                limitPriceRaoOverride: '999999',
            }),
        ).toBe('999999');
    });

    it('returns STAKING_LIMIT_PRICE_NONE for unsupported route even with override', () => {
        expect(
            resolveStakingLimitPriceRao({
                operation: 'stake',
                selectedNetuid: 0,
                destNetuid: null,
                hotkey: '5Src',
                destHotkey: '',
                unstakeAll: false,
                allPositions: false,
                slippagePercent: 1,
                quoteLimitPriceRao: '111',
                alphaPrices: basePrices,
                limitPriceRaoOverride: '999999',
            }),
        ).toBe(STAKING_LIMIT_PRICE_NONE);
    });

    it('falls through to quote when override is null', () => {
        expect(
            resolveStakingLimitPriceRao({
                operation: 'stake',
                selectedNetuid: 12,
                destNetuid: null,
                hotkey: '5Src',
                destHotkey: '',
                unstakeAll: false,
                allPositions: false,
                slippagePercent: 1,
                quoteLimitPriceRao: '111',
                alphaPrices: basePrices,
                limitPriceRaoOverride: null,
            }),
        ).toBe('111');
    });
});
