// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ROOT_SUBNET } from '../../../../../shared/constants';
import { buildFormPriceImpactFeeItems } from '../buildFormPriceImpactFeeItems';
import { COPY_ROWS } from '../stakeConstants';

describe('buildFormPriceImpactFeeItems', () => {
    it('stake: shows stable row while loading on non-root subnet', () => {
        const items = buildFormPriceImpactFeeItems(
            'stake',
            { priceImpact: null, destPriceImpact: null, loading: true },
            1,
            null,
        );
        expect(items).toHaveLength(1);
        expect(items[0]?.label).toBe(COPY_ROWS.priceImpact);
        expect(items[0]?.displayValue).toBe('');
    });

    it('stake: no row on root subnet while loading', () => {
        const items = buildFormPriceImpactFeeItems(
            'stake',
            { priceImpact: null, destPriceImpact: null, loading: true },
            ROOT_SUBNET.netuid,
            null,
        );
        expect(items).toHaveLength(0);
    });

    it('swap: shows source and dest rows while loading on non-root subnets', () => {
        const items = buildFormPriceImpactFeeItems(
            'swap',
            { priceImpact: null, destPriceImpact: null, loading: true },
            1,
            2,
        );
        expect(items).toHaveLength(2);
        expect(items[0]?.label).toBe(COPY_ROWS.sourcePriceImpact);
        expect(items[1]?.label).toBe(COPY_ROWS.destPriceImpact);
    });

    it('swap: applies semantic price impact tones when values are present', () => {
        const items = buildFormPriceImpactFeeItems(
            'swap',
            { priceImpact: '-1.25%', destPriceImpact: '+0.50%', loading: false },
            1,
            2,
        );
        expect(items).toHaveLength(2);
        expect(items[0]?.displayValue).toBe('-1.25%');
        expect(items[0]?.tone).toBe('warning');
        expect(items[1]?.displayValue).toBe('+0.50%');
        expect(items[1]?.tone).toBe('caution');
    });

    it('appends slippage row when slippage display value is provided', () => {
        const items = buildFormPriceImpactFeeItems(
            'stake',
            { priceImpact: '-1.25%', destPriceImpact: null, loading: false },
            1,
            null,
            '0.1%',
        );
        expect(items).toHaveLength(2);
        expect(items[1]).toMatchObject({
            label: COPY_ROWS.slippage,
            displayValue: '0.1%',
            type: 'info',
        });
    });

    it('omits slippage row when slippage display value is not provided', () => {
        const items = buildFormPriceImpactFeeItems(
            'stake',
            { priceImpact: '-1.25%', destPriceImpact: null, loading: false },
            1,
            null,
        );
        expect(items).toHaveLength(1);
        expect(items.some((item) => item.label === COPY_ROWS.slippage)).toBe(false);
    });
});
