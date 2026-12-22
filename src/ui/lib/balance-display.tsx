/**
 * Shared balance display helper used by BalanceCard, Home, and Stakes screens.
 */
import { BalanceSpinner } from '../components/BalanceSpinner';
import { formatAmount, formatFiat, formatFiatZero, formatFiatWithSymbol, formatFiatWithSymbolZero } from './format';
import type { ComponentChildren } from 'preact';

export function maskedValue(
    show: boolean,
    taoValue: number | null | undefined,
    price: number | null | undefined,
    loading: boolean,
    mode: 'tao' | 'fiat',
    fiatCurrency: string,
    withSymbol = false,
    decimals?: number,
): ComponentChildren {
    if (!show) return '••••';
    if (loading) return <BalanceSpinner />;
    if (mode === 'fiat') {
        // Without a price the value is unknown, not zero.
        if (taoValue && price == null) return '—';
        if (withSymbol) {
            return formatFiatWithSymbol(taoValue, price, fiatCurrency) ?? formatFiatWithSymbolZero(fiatCurrency);
        }
        return formatFiat(taoValue, price, fiatCurrency) ?? formatFiatZero(fiatCurrency);
    }
    if (taoValue === null || taoValue === undefined) {
        return withSymbol ? `0 \u03C4` : '0';
    }
    const tao = formatAmount(taoValue, decimals);
    return withSymbol ? `${tao} \u03C4` : tao;
}
