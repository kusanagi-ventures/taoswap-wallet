/**
 * Percent change over a period, with its trend direction.
 *
 * One component for every screen that shows market movement, so a flat market and an unpriced
 * market stay distinguishable everywhere rather than only where someone remembered to handle it.
 */
import { useTranslation } from '../../i18n/useTranslation';
import { formatSignedPercentChange } from '../lib/format';
import { TrendingUpIcon, TrendingDownIcon } from './icons';

const TREND_ICON_SIZE = 10;
const NO_CHANGE_TEXT = '0.00%';

interface ChangeBadgeProps {
    /** Signed percent change, or null when the market could not be priced. */
    value: number | null;
    /** Already-localized period name, for example "24H". */
    periodLabel: string;
    /** Render the period beside the value, for screens with room to name it. */
    showPeriod?: boolean;
    /** Digits face for figures that line up in a column, proportional face otherwise. */
    figureFace?: 'amount' | 'text';
}

export function ChangeBadge({ value, periodLabel, showPeriod = false, figureFace = 'text' }: ChangeBadgeProps) {
    const { t } = useTranslation('discover');
    const faceClass = figureFace === 'amount' ? 'u-role-amount' : 'u-text-xs u-role-medium';

    // The dash means "no data". A change of exactly zero IS data and reads as a number,
    // otherwise flat markets are indistinguishable from markets we could not price.
    if (value === null) {
        return <span class="u-text-xs u-color-3">{t('noPriceLabel')}</span>;
    }
    if (value === 0) {
        return (
            <span
                class={`${faceClass} change-badge u-color-3`}
                aria-label={t('aria.changeNeutral', { period: periodLabel })}
            >
                {showPeriod && `${periodLabel}: `}
                {NO_CHANGE_TEXT}
            </span>
        );
    }

    const isPositive = value > 0;
    const cls = isPositive ? 'u-color-success' : 'u-color-danger';
    const formattedValue = formatSignedPercentChange(value);
    const Icon = isPositive ? TrendingUpIcon : TrendingDownIcon;

    return (
        <span
            class={`${faceClass} change-badge ${cls}`}
            aria-label={t(isPositive ? 'aria.changePositive' : 'aria.changeNegative', {
                period: periodLabel,
                value: formattedValue,
            })}
        >
            <Icon size={TREND_ICON_SIZE} />
            {showPeriod && `${periodLabel}: `}
            {formattedValue}
        </span>
    );
}
