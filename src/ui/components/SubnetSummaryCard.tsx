/**
 * SubnetSummaryCard — selectable "subnet trigger" card for the Lock form.
 *
 * Renders the subnet icon, name + SN number, and a trailing context column with
 * the coldkey's total and locked alpha on the subnet, plus a chevron. Interactive
 * when `onClick` is provided (rendered as a real button for keyboard access),
 * static otherwise. The actionable "available to lock" amount lives on the amount
 * input; this card surfaces the surrounding total/locked context.
 */
import { useTranslation } from '../../i18n/useTranslation';
import { SubnetIcon } from './SubnetIcon';
import { ChevronDownIcon } from './icons';
import { BalanceSpinner } from './BalanceSpinner';
import { PickerDisplay, PickerTrigger } from './SurfaceButton';

const CHEVRON_SIZE = 16;

export interface SubnetSummaryCardProps {
    netuid: number | null;
    name?: string;
    logoUrl?: string;
    tokenSymbol: string;
    /** Formatted total alpha on the subnet: string renders it, null shows a spinner, undefined hides the row. */
    totalDisplay?: string | null;
    /** Formatted locked alpha on the subnet: string renders it, null shows a spinner, undefined hides the row. */
    lockedDisplay?: string | null;
    /** Formatted available-to-lock alpha: string renders it, null shows a spinner, undefined hides the row. */
    availableDisplay?: string | null;
    totalLabel?: string;
    lockedLabel?: string;
    availableLabel?: string;
    onClick?: () => void;
    placeholder?: string;
}

/** One label/value pair in the right-aligned context grid (two grid cells). */
export function ContextRow({
    label,
    value,
    symbol,
    emphasis = false,
}: {
    label: string;
    value: string | null;
    symbol: string;
    emphasis?: boolean;
}) {
    return (
        <>
            <span class="subnet-summary__ctx-label">{label}</span>
            <span class={`subnet-summary__ctx-value${emphasis ? ' subnet-summary__ctx-value--strong' : ''}`}>
                {value !== null ? `${value} ${symbol}` : <BalanceSpinner />}
            </span>
        </>
    );
}

export function SubnetSummaryCard({
    netuid,
    name,
    logoUrl,
    tokenSymbol,
    totalDisplay,
    lockedDisplay,
    availableDisplay,
    totalLabel,
    lockedLabel,
    availableLabel,
    onClick,
    placeholder,
}: SubnetSummaryCardProps) {
    const { t } = useTranslation('common');
    const resolvedTotalLabel = totalLabel ?? t('total');
    const resolvedLockedLabel = lockedLabel ?? t('locked');
    const resolvedAvailableLabel = availableLabel ?? t('available');
    const resolvedPlaceholder = placeholder ?? t('selectSubnet');
    const selected = netuid !== null;
    const hasContext = totalDisplay !== undefined || lockedDisplay !== undefined || availableDisplay !== undefined;
    const inner = (
        <>
            <SubnetIcon logoUrl={selected ? (logoUrl ?? '') : ''} tokenSymbol={selected ? tokenSymbol : '?'} large />

            <div class="u-flex-1 u-min-w-0">
                {selected ? (
                    <>
                        <div class="u-text-sm u-role-primary truncate">{name ?? `Subnet ${netuid}`}</div>
                        <div class="u-text-xs u-color-3">SN {netuid}</div>
                    </>
                ) : (
                    <div class="u-text-sm u-color-3">{resolvedPlaceholder}</div>
                )}
            </div>
            {selected && hasContext && (
                <div class="subnet-summary__ctx u-flex-shrink-0">
                    {totalDisplay !== undefined && (
                        <ContextRow label={resolvedTotalLabel} value={totalDisplay} symbol={tokenSymbol} />
                    )}
                    {lockedDisplay !== undefined && (
                        <ContextRow label={resolvedLockedLabel} value={lockedDisplay} symbol={tokenSymbol} />
                    )}
                    {availableDisplay !== undefined && (
                        <ContextRow
                            label={resolvedAvailableLabel}
                            value={availableDisplay}
                            symbol={tokenSymbol}
                            emphasis
                        />
                    )}
                </div>
            )}
            {onClick && <ChevronDownIcon size={CHEVRON_SIZE} color="var(--text-3)" />}
        </>
    );

    if (onClick) {
        return (
            <PickerTrigger surface="card" class="subnet-summary-card" onClick={onClick}>
                {inner}
            </PickerTrigger>
        );
    }

    return (
        <PickerDisplay surface="card" class="subnet-summary-card">
            {inner}
        </PickerDisplay>
    );
}
