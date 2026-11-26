// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
    RAO_PER_TAO,
    DEFAULT_SLIPPAGE_PERCENT,
    MIN_SLIPPAGE_PERCENT,
    MAX_SLIPPAGE_PERCENT,
} from '../../../../../shared/constants';
import {
    DEFAULT_SLIPPAGE_SETTING,
    getLimitPriceDescriptor,
    rateToDeviationPercent,
    deviationPercentToRate,
    isCommittableLimitRate,
    rateToLimitPriceRao,
    limitPriceRaoToRate,
    resolveSlippage,
    resetPriceSlippageOnRouteChange,
    convertSlippageMode,
    type SlippageSetting,
    type LimitPriceDescriptor,
} from '../slippage';

describe('DEFAULT_SLIPPAGE_SETTING', () => {
    it('is percent mode with DEFAULT_SLIPPAGE_PERCENT', () => {
        expect(DEFAULT_SLIPPAGE_SETTING).toEqual({ mode: 'percent', percent: DEFAULT_SLIPPAGE_PERCENT });
    });
});

describe('getLimitPriceDescriptor', () => {
    const alphaPrices: Record<string, number> = { '12': 0.5, '13': 0.3, '0': 1.0 };

    it('returns available=false when route does not support limit price (root stake)', () => {
        const desc = getLimitPriceDescriptor({
            operation: 'stake',
            selectedNetuid: 0,
            destNetuid: null,
            alphaPrices,
            selectedTokenSymbol: 'τ',
            destTokenSymbol: '',
        });
        expect(desc.available).toBe(false);
    });

    it('stake on non-root: available, ceiling, direct τ/α', () => {
        const desc = getLimitPriceDescriptor({
            operation: 'stake',
            selectedNetuid: 12,
            destNetuid: null,
            alphaPrices,
            selectedTokenSymbol: 'ALPHA12',
            destTokenSymbol: '',
        });
        expect(desc.available).toBe(true);
        expect(desc.direction).toBe('ceiling');
        expect(desc.currentRate).toBe(0.5);
        expect(desc.unitSymbol).toBe('τ');
        expect(desc.unitLabel).toBe('τ/ALPHA12');
    });

    it('unstake on non-root: available, floor, direct display, unitLabel=τ/α', () => {
        const desc = getLimitPriceDescriptor({
            operation: 'unstake',
            selectedNetuid: 12,
            destNetuid: null,
            alphaPrices,
            selectedTokenSymbol: 'ALPHA12',
            destTokenSymbol: '',
        });
        expect(desc.available).toBe(true);
        expect(desc.direction).toBe('floor');
        expect(desc.currentRate).toBe(0.5);
        expect(desc.unitSymbol).toBe('τ');
        expect(desc.unitLabel).toBe('τ/ALPHA12');
    });

    it('swap root->alpha (selectedNetuid=0, destNetuid=13): ceiling, direct τ/α', () => {
        const desc = getLimitPriceDescriptor({
            operation: 'swap',
            selectedNetuid: 0,
            destNetuid: 13,
            alphaPrices,
            selectedTokenSymbol: 'τ',
            destTokenSymbol: 'ALPHA13',
        });
        expect(desc.available).toBe(true);
        expect(desc.direction).toBe('ceiling');
        expect(desc.currentRate).toBe(0.3);
        expect(desc.unitSymbol).toBe('τ');
        expect(desc.unitLabel).toBe('τ/ALPHA13');
    });

    it('swap alpha->root (selectedNetuid=12, destNetuid=0): floor, direct, unitLabel=τ/α', () => {
        const desc = getLimitPriceDescriptor({
            operation: 'swap',
            selectedNetuid: 12,
            destNetuid: 0,
            alphaPrices,
            selectedTokenSymbol: 'ALPHA12',
            destTokenSymbol: 'TAO',
        });
        expect(desc.available).toBe(true);
        expect(desc.direction).toBe('floor');
        expect(desc.currentRate).toBe(0.5);
        expect(desc.unitSymbol).toBe('τ');
        expect(desc.unitLabel).toBe('τ/ALPHA12');
    });

    it('swap alpha->alpha (12->13): floor, direct, unitLabel=dest/src', () => {
        const desc = getLimitPriceDescriptor({
            operation: 'swap',
            selectedNetuid: 12,
            destNetuid: 13,
            alphaPrices,
            selectedTokenSymbol: 'ALPHA12',
            destTokenSymbol: 'ALPHA13',
        });
        expect(desc.available).toBe(true);
        expect(desc.direction).toBe('floor');
        expect(desc.currentRate).toBeCloseTo(0.5 / 0.3);
        expect(desc.unitSymbol).toBe('ALPHA13');
        expect(desc.unitLabel).toBe('ALPHA13/ALPHA12');
    });

    it('returns currentRate=null when alphaPrices does not have the netuid', () => {
        const desc = getLimitPriceDescriptor({
            operation: 'stake',
            selectedNetuid: 99,
            destNetuid: null,
            alphaPrices,
            selectedTokenSymbol: 'X',
            destTokenSymbol: '',
        });
        expect(desc.available).toBe(true);
        expect(desc.currentRate).toBeNull();
    });
});

describe('rateToDeviationPercent', () => {
    it('computes positive deviation (rate > currentRate)', () => {
        expect(rateToDeviationPercent(2.2, 2.0)).toBeCloseTo(10);
    });

    it('computes negative deviation (rate < currentRate)', () => {
        expect(rateToDeviationPercent(1.8, 2.0)).toBeCloseTo(-10);
    });

    it('returns 0 when rate equals currentRate', () => {
        expect(rateToDeviationPercent(2.0, 2.0)).toBe(0);
    });
});

describe('deviationPercentToRate', () => {
    it('ceiling: rate = currentRate * (1 + p/100)', () => {
        expect(deviationPercentToRate(1, 2.0, 'ceiling')).toBeCloseTo(2.02);
    });

    it('floor: rate = currentRate * (1 - p/100)', () => {
        expect(deviationPercentToRate(1, 2.0, 'floor')).toBeCloseTo(1.98);
    });

    it('roundtrips with rateToDeviationPercent for ceiling', () => {
        const rate = deviationPercentToRate(3, 0.5, 'ceiling');
        const dev = rateToDeviationPercent(rate, 0.5);
        expect(dev).toBeCloseTo(3);
    });

    it('roundtrips with rateToDeviationPercent for floor (absolute)', () => {
        const rate = deviationPercentToRate(3, 0.5, 'floor');
        const dev = rateToDeviationPercent(rate, 0.5);
        expect(Math.abs(dev)).toBeCloseTo(3);
    });
});

describe('isCommittableLimitRate', () => {
    it('returns true for ceiling with valid positive deviation', () => {
        const rate = 2.0 * (1 + 1 / 100); // +1% deviation
        expect(isCommittableLimitRate(rate, 2.0, 'ceiling')).toBe(true);
    });

    it('returns true for floor with valid negative deviation', () => {
        const rate = 2.0 * (1 - 1 / 100); // -1% deviation
        expect(isCommittableLimitRate(rate, 2.0, 'floor')).toBe(true);
    });

    it('returns false when deviation is below MIN_SLIPPAGE_PERCENT', () => {
        const rate = 2.0 * (1 + 0.05 / 100); // +0.05% < MIN
        expect(isCommittableLimitRate(rate, 2.0, 'ceiling')).toBe(false);
    });

    it('returns false when deviation exceeds MAX_SLIPPAGE_PERCENT', () => {
        const rate = 2.0 * (1 + 11 / 100); // +11% > MAX
        expect(isCommittableLimitRate(rate, 2.0, 'ceiling')).toBe(false);
    });

    it('returns false when rate <= 0', () => {
        expect(isCommittableLimitRate(0, 2.0, 'ceiling')).toBe(false);
        expect(isCommittableLimitRate(-1, 2.0, 'ceiling')).toBe(false);
    });

    it('returns false when currentRate <= 0', () => {
        expect(isCommittableLimitRate(2.0, 0, 'ceiling')).toBe(false);
    });

    it('returns false when direction does not match sign (ceiling but rate < current)', () => {
        expect(isCommittableLimitRate(1.98, 2.0, 'ceiling')).toBe(false);
    });

    it('returns false when direction does not match sign (floor but rate > current)', () => {
        expect(isCommittableLimitRate(2.02, 2.0, 'floor')).toBe(false);
    });
});

describe('rateToLimitPriceRao', () => {
    it('converts rate to floored RAO string', () => {
        expect(rateToLimitPriceRao(0.5)).toBe(String(Math.floor(0.5 * RAO_PER_TAO)));
    });

    it('floors the result (no rounding up)', () => {
        const rate = 1 / 3; // 0.333...
        const expected = Math.floor(rate * RAO_PER_TAO);
        expect(rateToLimitPriceRao(rate)).toBe(String(expected));
    });
});

describe('limitPriceRaoToRate', () => {
    it('converts RAO string back to rate', () => {
        expect(limitPriceRaoToRate('500000000')).toBe(0.5);
    });

    it('roundtrips (with flooring loss)', () => {
        const originalRate = 0.123456789;
        const rao = rateToLimitPriceRao(originalRate);
        const recovered = limitPriceRaoToRate(rao);
        expect(Math.abs(recovered - originalRate)).toBeLessThan(1 / RAO_PER_TAO);
    });
});

describe('resolveSlippage', () => {
    const descriptorCeiling: LimitPriceDescriptor = {
        available: true,
        currentRate: 2.0,
        direction: 'ceiling',
        unitSymbol: 'τ',
        unitLabel: 'τ/α',
    };

    const descriptorFloor: LimitPriceDescriptor = {
        available: true,
        currentRate: 2.0,
        direction: 'floor',
        unitSymbol: 'τ',
        unitLabel: 'τ/α',
    };

    it('percent mode: returns setting.percent and null override', () => {
        const setting: SlippageSetting = { mode: 'percent', percent: 3 };
        const result = resolveSlippage(setting, descriptorCeiling);
        expect(result.slippagePercent).toBe(3);
        expect(result.limitPriceRaoOverride).toBeNull();
    });

    it('price mode with currentRate: returns computed deviation and override', () => {
        const rate = 2.0 * (1 + 1 / 100); // +1%
        const rao = rateToLimitPriceRao(rate);
        const setting: SlippageSetting = { mode: 'price', limitPriceRao: rao };
        const result = resolveSlippage(setting, descriptorCeiling);
        expect(result.slippagePercent).toBeCloseTo(1, 1);
        expect(result.limitPriceRaoOverride).toBe(rao);
    });

    it('price mode without currentRate: returns DEFAULT_SLIPPAGE_PERCENT and override', () => {
        const setting: SlippageSetting = { mode: 'price', limitPriceRao: '999' };
        const descriptorNoRate: LimitPriceDescriptor = {
            available: true,
            currentRate: null,
            direction: 'ceiling',
            unitSymbol: 'τ',
            unitLabel: 'τ/α',
        };
        const result = resolveSlippage(setting, descriptorNoRate);
        expect(result.slippagePercent).toBe(DEFAULT_SLIPPAGE_PERCENT);
        expect(result.limitPriceRaoOverride).toBe('999');
    });

    it('price mode floor: deviation is absolute value', () => {
        const rate = 2.0 * (1 - 3 / 100); // -3%
        const rao = rateToLimitPriceRao(rate);
        const setting: SlippageSetting = { mode: 'price', limitPriceRao: rao };
        const result = resolveSlippage(setting, descriptorFloor);
        expect(result.slippagePercent).toBeCloseTo(3, 1);
        expect(result.limitPriceRaoOverride).toBe(rao);
    });
});

describe('resetPriceSlippageOnRouteChange', () => {
    it('resets price mode to DEFAULT_SLIPPAGE_SETTING', () => {
        const setting: SlippageSetting = { mode: 'price', limitPriceRao: '123' };
        expect(resetPriceSlippageOnRouteChange(setting)).toEqual(DEFAULT_SLIPPAGE_SETTING);
    });

    it('preserves percent mode unchanged', () => {
        const setting: SlippageSetting = { mode: 'percent', percent: 3 };
        expect(resetPriceSlippageOnRouteChange(setting)).toBe(setting);
    });
});

describe('convertSlippageMode', () => {
    const descriptor: LimitPriceDescriptor = {
        available: true,
        currentRate: 2.0,
        direction: 'ceiling',
        unitSymbol: 'τ',
        unitLabel: 'τ/α',
    };

    it('percent -> price: computes rate from percent + currentRate + direction', () => {
        const setting: SlippageSetting = { mode: 'percent', percent: 1 };
        const result = convertSlippageMode(setting, 'price', descriptor);
        expect(result.mode).toBe('price');
        if (result.mode === 'price') {
            const rate = limitPriceRaoToRate(result.limitPriceRao);
            expect(rate).toBeCloseTo(2.0 * (1 + 1 / 100));
        }
    });

    it('price -> percent: derives absolute deviation percent, clamped', () => {
        const rate = 2.0 * (1 + 3 / 100); // +3%
        const rao = rateToLimitPriceRao(rate);
        const setting: SlippageSetting = { mode: 'price', limitPriceRao: rao };
        const result = convertSlippageMode(setting, 'percent', descriptor);
        expect(result.mode).toBe('percent');
        if (result.mode === 'percent') {
            expect(result.percent).toBeCloseTo(3, 1);
        }
    });

    it('price -> percent clamps below MIN to MIN', () => {
        const rate = 2.0 * (1 + 0.01 / 100); // +0.01% (way below MIN)
        const rao = rateToLimitPriceRao(rate);
        const setting: SlippageSetting = { mode: 'price', limitPriceRao: rao };
        const result = convertSlippageMode(setting, 'percent', descriptor);
        if (result.mode === 'percent') {
            expect(result.percent).toBe(MIN_SLIPPAGE_PERCENT);
        }
    });

    it('price -> percent clamps above MAX to MAX', () => {
        const rate = 2.0 * (1 + 50 / 100); // +50% (way above MAX)
        const rao = rateToLimitPriceRao(rate);
        const setting: SlippageSetting = { mode: 'price', limitPriceRao: rao };
        const result = convertSlippageMode(setting, 'percent', descriptor);
        if (result.mode === 'percent') {
            expect(result.percent).toBe(MAX_SLIPPAGE_PERCENT);
        }
    });

    it('returns DEFAULT_SLIPPAGE_SETTING when currentRate is null (cannot convert)', () => {
        const setting: SlippageSetting = { mode: 'percent', percent: 3 };
        const noRateDesc: LimitPriceDescriptor = {
            available: true,
            currentRate: null,
            direction: 'ceiling',
            unitSymbol: 'τ',
            unitLabel: 'τ/α',
        };
        const result = convertSlippageMode(setting, 'price', noRateDesc);
        expect(result).toEqual(DEFAULT_SLIPPAGE_SETTING);
    });
});
