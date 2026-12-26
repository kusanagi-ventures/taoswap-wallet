// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
    RAO_PER_TAO,
    DEFAULT_SLIPPAGE_PERCENT,
    MIN_SLIPPAGE_PERCENT,
    MAX_SLIPPAGE_PERCENT,
    SLIPPAGE_PRESETS,
} from '../../../../../shared/constants';
import { raoToTaoString } from '../../../../../shared/utils';
import {
    DEFAULT_SLIPPAGE_SETTING,
    getLimitPriceDescriptor,
    rateToDeviationPercent,
    deviationPercentToRate,
    rateToLimitPriceRao,
    limitPriceRaoToRate,
    limitPriceRange,
    passesTypedLimit,
    priceSetting,
    resolveSlippage,
    slippageRefusal,
    typedPriceRao,
    resetPriceSlippageOnRouteChange,
    convertSlippageMode,
    type SlippageSetting,
    type LimitPriceDescriptor,
} from '../slippage';
import type { StakingOperation } from '../stakeSides';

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

    it.each<[StakingOperation, number, number | null, string]>([
        ['stake', 12, null, 'τ/\u2068ש\u2069'],
        ['unstake', 12, null, 'τ/\u2068ש\u2069'],
        ['swap', 0, 13, 'τ/\u2068ش\u2069'],
        ['swap', 12, 13, '\u2068ش\u2069/\u2068ש\u2069'],
    ])('holds a symbol written from right to left apart from the rest of the unit: %s of %i', (...route) => {
        const [operation, selectedNetuid, destNetuid, unit] = route;
        const symbols = { selectedTokenSymbol: 'ש', destTokenSymbol: 'ش' };
        const input = { operation, selectedNetuid, destNetuid, alphaPrices, ...symbols };
        expect(getLimitPriceDescriptor(input).unitLabel).toBe(unit);
    });

    it('has none for a transfer, which goes through at the price it finds', () => {
        const route = { selectedNetuid: 12, destNetuid: 13, alphaPrices, selectedTokenSymbol: '', destTokenSymbol: '' };
        expect(getLimitPriceDescriptor({ operation: 'swap', ...route }).available).toBe(true);
        expect(getLimitPriceDescriptor({ operation: 'transfer', ...route }).available).toBe(false);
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

const marketAt = (currentRate: number | null, direction: 'ceiling' | 'floor' = 'ceiling'): LimitPriceDescriptor => ({
    available: true,
    currentRate,
    direction,
    unitSymbol: 'τ',
    unitLabel: 'τ/α',
});
const typedAt = (price: string, market: LimitPriceDescriptor) => slippageRefusal(priceSetting(price, market), market);

describe('typedPriceRao', () => {
    it.each([
        ['0.0249', '24900000'],
        ['0.10', '100000000'],
        ['.0251', '25100000'],
        ['1234.567891234', '1234567891234'],
        ['0.0251000009', '25100000'],
        ['5', '5000000000'],
        ['', '0'],
        ['0.', '0'],
        ['0.00', '0'],
        ['1e', '0'],
    ])('reads %j as %s', (typed, rao) => {
        expect(typedPriceRao(typed)).toBe(rao);
    });
});

describe('slippageRefusal', () => {
    it.each([
        ['ceiling', '0.02', 'crossed'],
        ['ceiling', '0.024999999', 'crossed'],
        ['ceiling', '0.025', 'crossed'],
        ['ceiling', '0.025000001', 'range'],
        ['ceiling', '0.025024998', 'range'],
        ['ceiling', '0.025025', null],
        ['ceiling', '0.0251', null],
        ['ceiling', '0.0275', null],
        ['ceiling', '0.027500001', 'range'],
        ['ceiling', '0.25', 'range'],
        ['floor', '0.03', 'crossed'],
        ['floor', '0.025000001', 'crossed'],
        ['floor', '0.025', 'crossed'],
        ['floor', '0.024999999', 'range'],
        ['floor', '0.024975', null],
        ['floor', '0.0249', null],
        ['floor', '0.0225', null],
        ['floor', '0.022499998', 'range'],
        ['floor', '0.0025', 'range'],
        ['ceiling', '', 'range'],
        ['floor', '0.0', 'range'],
    ] as const)('for a %s typed %j with the market at 0.025: %s', (direction, price, refusal) => {
        expect(typedAt(price, marketAt(0.025, direction))).toBe(refusal);
    });

    it('takes every price between the two ends that it names, whatever the market', () => {
        for (const market of [0.11002043, 0.000012345, 0.0207, 1.6666666666, 1234.56789]) {
            for (const direction of ['ceiling', 'floor'] as const) {
                const descriptor = marketAt(market, direction);
                const ends = limitPriceRange(market, direction);
                expect(ends[0] <= ends[1]).toBe(true);
                for (const end of ends) expect(typedAt(raoToTaoString(end), descriptor)).toBeNull();
            }
        }
    });

    it.each(SLIPPAGE_PRESETS)('takes its own preset of %s%%', (percent) => {
        for (const market of [0.11002043, 0.000012345, 0.0207, 1234.56789]) {
            for (const direction of ['ceiling', 'floor'] as const) {
                const descriptor = marketAt(market, direction);
                const converted = convertSlippageMode({ mode: 'percent', percent }, 'price', descriptor);
                expect(slippageRefusal(converted, descriptor)).toBeNull();
            }
        }
    });

    it('keeps a price it took until the market crosses it, and takes it back when the market returns', () => {
        const ceiling = priceSetting('0.0251', marketAt(0.025));
        expect(slippageRefusal(ceiling, marketAt(0.02509))).toBeNull();
        expect(slippageRefusal(ceiling, marketAt(0.02))).toBeNull();
        expect(slippageRefusal(ceiling, marketAt(0.0251))).toBe('crossed');
        expect(slippageRefusal(ceiling, marketAt(0.0252))).toBe('crossed');
        expect(slippageRefusal(ceiling, marketAt(0.025))).toBeNull();
        expect(slippageRefusal(ceiling, marketAt(null))).toBeNull();

        const floor = priceSetting('0.0249', marketAt(0.025, 'floor'));
        expect(slippageRefusal(floor, marketAt(0.02491, 'floor'))).toBeNull();
        expect(slippageRefusal(floor, marketAt(0.03, 'floor'))).toBeNull();
        expect(slippageRefusal(floor, marketAt(0.0248, 'floor'))).toBe('crossed');
    });

    it('takes a price it had refused once the market stands where it should', () => {
        const refused = priceSetting('0.0251', marketAt(0.0252));
        expect(slippageRefusal(refused, marketAt(0.0252))).toBe('crossed');
        expect(slippageRefusal(refused, marketAt(null))).toBe('range');
        expect(slippageRefusal(refused, marketAt(0.025))).toBeNull();
    });

    it.each([
        [0, 'range'],
        [0.05, 'range'],
        [0.1, null],
        [10, null],
        [10.01, 'range'],
        [NaN, 'range'],
    ] as const)('for a tolerance of %s%%: %s', (percent, refusal) => {
        expect(slippageRefusal({ mode: 'percent', percent }, marketAt(null))).toBe(refusal);
    });
});

describe('passesTypedLimit', () => {
    const typed: SlippageSetting = { mode: 'price', price: '0.0251', accepted: true };
    const limit = (over: Partial<LimitPriceDescriptor> = {}): LimitPriceDescriptor => ({
        available: true,
        currentRate: 0.025,
        direction: 'ceiling',
        unitSymbol: 'τ',
        unitLabel: 'τ/α',
        ...over,
    });

    it.each<[string, SlippageSetting, LimitPriceDescriptor, string | null, boolean]>([
        ['a purchase that ends above', typed, limit(), '25100001', true],
        ['a purchase that ends on it', typed, limit(), '25100000', false],
        ['a sale that ends below', typed, limit({ direction: 'floor' }), '25099999', true],
        ['a sale that ends on it', typed, limit({ direction: 'floor' }), '25100000', false],
        ['a tolerance', DEFAULT_SLIPPAGE_SETTING, limit(), '99900000', false],
        ['an order without a limit', typed, limit({ available: false }), '99900000', false],
        ['a price that is not known', typed, limit({ direction: 'floor' }), '0', false],
        ['a price that is not read yet', typed, limit({ direction: 'floor' }), null, false],
    ])('%s', (_, setting, descriptor, leftRao, passes) => {
        expect(passesTypedLimit(setting, descriptor, leftRao)).toBe(passes);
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
        const setting: SlippageSetting = { mode: 'price', price: '2.02', accepted: true };
        const result = resolveSlippage(setting, descriptorCeiling);
        expect(result).toEqual({ slippagePercent: 1, limitPriceRaoOverride: '2020000000' });
    });

    it('price mode without currentRate: knows the price and not how far it stands', () => {
        const setting: SlippageSetting = { mode: 'price', price: '0.000000999', accepted: true };
        expect(resolveSlippage(setting, marketAt(null))).toEqual({
            slippagePercent: null,
            limitPriceRaoOverride: '999',
        });
    });

    it('price mode floor: deviation is absolute value', () => {
        const setting: SlippageSetting = { mode: 'price', price: '1.94', accepted: true };
        const result = resolveSlippage(setting, descriptorFloor);
        expect(result).toEqual({ slippagePercent: 3, limitPriceRaoOverride: '1940000000' });
    });
});

describe('resetPriceSlippageOnRouteChange', () => {
    it('resets price mode to DEFAULT_SLIPPAGE_SETTING', () => {
        const setting: SlippageSetting = { mode: 'price', price: '0.123', accepted: true };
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

    it('percent -> price: the price that the tolerance gives', () => {
        const setting: SlippageSetting = { mode: 'percent', percent: 1 };
        expect(convertSlippageMode(setting, 'price', descriptor)).toEqual({
            mode: 'price',
            price: '2.02',
            accepted: true,
        });
    });

    it.each([0, 0.05, 25, 1e30])('percent -> price: a refused %s gives the price of the default', (percent) => {
        expect(convertSlippageMode({ mode: 'percent', percent }, 'price', descriptor)).toEqual(
            convertSlippageMode(DEFAULT_SLIPPAGE_SETTING, 'price', descriptor),
        );
    });

    it.each([
        ['how far the price stands', 2, 3],
        ['the least there is, when the market came close', 2.059, MIN_SLIPPAGE_PERCENT],
        ['the most there is, when the market went away', 1.5, MAX_SLIPPAGE_PERCENT],
    ])('price -> percent: %s', (_, currentRate, percent) => {
        const setting = priceSetting('2.06', descriptor);
        expect(convertSlippageMode(setting, 'percent', { ...descriptor, currentRate })).toEqual({
            mode: 'percent',
            percent,
        });
    });

    it.each(['1.6', '2', '2.0001', '3', ''])('price -> percent: a refused %j gives the default', (price) => {
        expect(convertSlippageMode(priceSetting(price, descriptor), 'percent', descriptor)).toEqual(
            DEFAULT_SLIPPAGE_SETTING,
        );
    });

    it('returns DEFAULT_SLIPPAGE_SETTING when currentRate is null (cannot convert)', () => {
        const setting: SlippageSetting = { mode: 'percent', percent: 3 };
        expect(convertSlippageMode(setting, 'price', marketAt(null))).toEqual(DEFAULT_SLIPPAGE_SETTING);
    });
});
