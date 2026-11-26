import { ROOT_SUBNET } from '../../../../shared/constants';
import { getPriceImpactTone } from '../../../../shared/price-impact';
import type { FeeLineItem } from '../../../components/FeeBreakdown';
import { COPY_ROWS } from './stakeConstants';
import type { StakingOperation } from './stakeSides';
import type { StakingQuote } from './useStakingQuote';

function priceImpactRow(
    label: string,
    value: string | null,
    loading: boolean,
    netuid: number | null,
): FeeLineItem | null {
    if (!value && !(loading && netuid !== null && netuid !== ROOT_SUBNET.netuid)) return null;
    return {
        label,
        displayValue: value ?? '',
        tone: value ? getPriceImpactTone(value) : undefined,
        type: 'info',
    };
}

export function buildFormPriceImpactFeeItems(
    operation: StakingOperation,
    quote: Pick<StakingQuote, 'priceImpact' | 'destPriceImpact' | 'loading'>,
    selectedNetuid: number | null,
    destNetuid: number | null,
    slippageDisplayValue?: string,
): FeeLineItem[] {
    const items: FeeLineItem[] = [];
    const sourceLabel = operation === 'swap' ? COPY_ROWS.sourcePriceImpact : COPY_ROWS.priceImpact;
    const source = priceImpactRow(sourceLabel, quote.priceImpact, quote.loading, selectedNetuid);
    if (source) items.push(source);
    if (operation === 'swap') {
        const dest = priceImpactRow(COPY_ROWS.destPriceImpact, quote.destPriceImpact, quote.loading, destNetuid);
        if (dest) items.push(dest);
    }
    if (slippageDisplayValue) {
        items.push({
            label: COPY_ROWS.slippage,
            displayValue: slippageDisplayValue,
            type: 'info',
        });
    }
    return items;
}
