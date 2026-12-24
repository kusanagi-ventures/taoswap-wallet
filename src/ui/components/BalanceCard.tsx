/**
 * Reusable popup/approval UI: BalanceCard.
 */
import {
    portfolio,
    portfolioLoading,
    totalBalance,
    displayCurrency,
    taoPriceInFiat,
    toggleDisplayCurrency,
    walletState,
} from '../lib/store';
import { formatFiat } from '../lib/format';
import { maskedValue } from '../lib/balance-display';
import { Tooltip } from './ui';
import { TOUR_TARGETS } from '../tour/tourTargets';

interface BalanceCardProps {
    address: string;
    showBalances: boolean;
}

export function BalanceCard({ address, showBalances }: BalanceCardProps) {
    const p = portfolio.value;
    const loading = portfolioLoading.value;
    const total = totalBalance.value;
    const mode = displayCurrency.value;
    const price = taoPriceInFiat.value;
    const fiatCurrency = p?.fiatCurrency ?? walletState.value.fiatCurrency;
    const suffix = mode === 'tao' ? 'TAO' : fiatCurrency.toUpperCase();
    // Below one TAO, two decimals would print 0.00 for a balance that is not nothing.
    const decimals = total !== null && total < 1 ? 4 : 2;
    const rateTooltip =
        price !== null ? `TAO/${fiatCurrency.toUpperCase()} ${formatFiat(1, price, fiatCurrency)}` : undefined;

    const onSuffixClick = (e: Event) => {
        e.stopPropagation();
        toggleDisplayCurrency();
    };

    return (
        <div
            class="u-py-3 u-flex u-flex-col u-items-center u-gap-2"
            data-tour-id={TOUR_TARGETS.homeFirstAccount.balance}
        >
            {/* Hero balance */}
            <div class="u-text-center" aria-live="polite">
                <div class="u-lh-tight u-text-xxxl u-role-amount balance-hero-value">
                    {maskedValue(showBalances, total, price, loading, mode, fiatCurrency, false, decimals)}{' '}
                    <Tooltip
                        text={rateTooltip ?? ''}
                        position="bottom"
                        class="u-inline-flex"
                        style={{ verticalAlign: 'baseline' }}
                    >
                        <button
                            type="button"
                            class="u-role-primary u-text-xxxl u-color-3 u-cursor-pointer u-p-0"
                            style={{
                                userSelect: 'none',
                                borderBottom: '1px dashed var(--text-3)',
                                paddingBottom: '1px',
                            }}
                            onClick={onSuffixClick}
                            aria-label={`Switch to ${mode === 'tao' ? fiatCurrency.toUpperCase() : 'TAO'}`}
                        >
                            {suffix}
                        </button>
                    </Tooltip>
                </div>
            </div>
        </div>
    );
}
