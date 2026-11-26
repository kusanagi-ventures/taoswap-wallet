import { i18n } from '../../i18n';
import { ROOT_SUBNET } from '../../shared/constants';
import type { PreparedTransferQuote } from '../../shared/messages';
import { raoToTaoString } from '../../shared/utils';
import type { FeeLineItem } from '../components/FeeBreakdown';

export function buildTransferQuoteFeeItems(quote: PreparedTransferQuote, estimateInAmountRow = false): FeeLineItem[] {
    const items: FeeLineItem[] = [
        { label: i18n.t('send:feePayer'), displayValue: quote.feePayer, valueRole: 'address', type: 'info' },
        { label: i18n.t('send:fundsOwner'), displayValue: quote.fundsOwner, valueRole: 'address', type: 'info' },
    ];
    if (quote.retainedBalanceRao !== undefined) {
        items.push({
            label: i18n.t('send:retainedBalance'),
            displayValue: `${raoToTaoString(BigInt(quote.retainedBalanceRao))} ${ROOT_SUBNET.tokenName}`,
            valueRole: 'amount',
            type: 'info',
        });
    }
    if (quote.isMaxSend && quote.estimatedAmountRao !== undefined && !estimateInAmountRow) {
        items.push({
            label: i18n.t('send:estimatedAmount'),
            displayValue: `${raoToTaoString(BigInt(quote.estimatedAmountRao))} ${ROOT_SUBNET.tokenName}`,
            valueRole: 'amount',
            type: 'info',
        });
    }
    if (quote.isMaxSend && (estimateInAmountRow || quote.estimatedAmountRao !== undefined)) {
        items.push({ label: i18n.t('send:maxEstimateNotice'), type: 'info' });
    }
    return items;
}
