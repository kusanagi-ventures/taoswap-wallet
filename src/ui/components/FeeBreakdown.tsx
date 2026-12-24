/**
 * Reusable popup/approval UI: FeeBreakdown.
 */
import type { ComponentChildren } from 'preact';
import { debug, errDetail } from '../../shared/logger';
import { raoToTaoString } from '../../shared/utils';
import { truncateMiddle } from '../lib/format';
import { ROOT_SUBNET } from '../../shared/constants';
import { useTranslation } from '../../i18n/useTranslation';
import { BalanceSpinner } from './BalanceSpinner';
import { CopyButton, Identicon, Tooltip } from './ui';
import { HelpCircleIcon } from './icons';
import { DataSummary, DataSummaryRow, type DataSummaryValueRole } from './DataSummary';

export type FeeValueTone = 'success' | 'caution' | 'warning' | 'danger';

export interface FeeLineItem {
    label: ComponentChildren;
    amountRao?: string;
    displayValue?: string;
    valueRole?: DataSummaryValueRole;
    tone?: FeeValueTone;
    type: 'fee' | 'deposit' | 'transfer' | 'refund' | 'info';
    paidBy?: { address: string; label?: string; description?: string };
    excludeFromTotal?: boolean;
    /** Renders the label as a compact info chip with a help tooltip (no value column). */
    tooltip?: string;
}

interface FeeBreakdownProps {
    items: FeeLineItem[];
    totalLabel?: string;
    headerRow?: { label: string; value?: string; loading?: boolean; danger?: boolean };
    loading?: boolean;
    action?: ComponentChildren;
    actionAriaLabel?: string;
    onAction?: () => void;
}

const UNIT_TAO = ROOT_SUBNET.tokenName;

export function FeeBreakdown({
    items,
    totalLabel,
    headerRow,
    loading,
    action,
    actionAriaLabel,
    onAction,
}: FeeBreakdownProps) {
    const { t } = useTranslation('common');
    const interactiveProps = onAction
        ? {
              role: 'button' as const,
              tabIndex: 0,
              'aria-label': actionAriaLabel,
              onClick: onAction,
              onKeyDown: (event: KeyboardEvent) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  onAction();
              },
          }
        : undefined;

    if (items.length === 0 && !loading && !headerRow) {
        if (!action) return null;
        return (
            <DataSummary
                class={`fee-summary fee-summary--action-only${onAction ? ' fee-summary--interactive' : ''}`}
                {...interactiveProps}
            >
                <div class="fee-summary__action-badge">{action}</div>
            </DataSummary>
        );
    }

    if (items.length === 0 && loading) {
        return (
            <DataSummary class={`fee-summary${onAction ? ' fee-summary--interactive' : ''}`} {...interactiveProps}>
                {action && <div class="fee-summary__action-badge">{action}</div>}
                <DataSummaryRow
                    label={t('fee.estimating')}
                    value={
                        <>
                            <BalanceSpinner /> {UNIT_TAO}
                        </>
                    }
                    valueRole="amount"
                />
            </DataSummary>
        );
    }

    /** What is given back is no cost. */
    const costs = items.filter((item) => item.type !== 'info' && item.type !== 'refund');
    const totalRao = costs.reduce((sum, item) => {
        if (!item.amountRao || item.excludeFromTotal) return sum;
        try {
            return sum + BigInt(item.amountRao);
        } catch (err) {
            debug('[FeeBreakdown]', 'BigInt total item amount', errDetail(err));
            return sum;
        }
    }, 0n);

    const showTotal = costs.length > 1;

    return (
        <DataSummary class={`fee-summary${onAction ? ' fee-summary--interactive' : ''}`} {...interactiveProps}>
            {action && <div class="fee-summary__action-badge">{action}</div>}
            {headerRow && (
                <DataSummaryRow
                    label={headerRow.label}
                    value={
                        headerRow.loading ? (
                            <>
                                <BalanceSpinner /> {UNIT_TAO}
                            </>
                        ) : (
                            headerRow.value
                        )
                    }
                    valueRole="amount"
                    variant="header"
                    rowTone={headerRow.danger ? 'danger' : undefined}
                />
            )}
            {items.map((item, i) => {
                const isNote = item.type === 'info' && item.displayValue === undefined;
                const label = item.paidBy ? (
                    <PaidByInfoLabel
                        text={typeof item.label === 'string' ? item.label : t('fee.defaultLabel')}
                        paidBy={item.paidBy}
                        paidByPrefix={item.type === 'refund' ? t('fee.refundedTo') : t('fee.paidBy')}
                    />
                ) : item.tooltip ? (
                    <InfoLabel
                        text={typeof item.label === 'string' ? item.label : t('fee.defaultLabel')}
                        tooltip={item.tooltip}
                    />
                ) : (
                    item.label
                );
                const value =
                    item.type === 'info'
                        ? item.displayValue
                        : (() => {
                              try {
                                  return `${raoToTaoString(BigInt(item.amountRao ?? '0'))} ${UNIT_TAO}`;
                              } catch (err) {
                                  debug('[FeeBreakdown]', 'format line item rao', errDetail(err));
                                  return '--';
                              }
                          })();

                const valueRole = item.type === 'info' ? (item.valueRole ?? 'text') : 'amount';
                return (
                    <DataSummaryRow
                        key={i}
                        label={label}
                        value={
                            valueRole === 'address' && value ? (
                                <span class="u-inline-flex u-items-center u-justify-end u-gap-1 u-min-w-0">
                                    <Identicon address={value} size={16} />
                                    <span class="u-nowrap">{truncateMiddle(value, 8, 6)}</span>
                                    <CopyButton
                                        text={value}
                                        ariaLabel={t('copyAria', { label: item.label })}
                                        size="sm"
                                    />
                                </span>
                            ) : (
                                value
                            )
                        }
                        valueRole={valueRole}
                        tone={item.tone}
                        variant={isNote ? 'note' : 'default'}
                    />
                );
            })}
            {showTotal && (
                <DataSummaryRow
                    label={totalLabel ?? t('fee.totalLabel')}
                    value={(() => {
                        try {
                            return `${raoToTaoString(totalRao)} ${UNIT_TAO}`;
                        } catch (err) {
                            debug('[FeeBreakdown]', 'format total rao', errDetail(err));
                            return '--';
                        }
                    })()}
                    valueRole="amount"
                    variant="total"
                />
            )}
        </DataSummary>
    );
}

export function InfoLabel({ text, tooltip }: { text: string; tooltip: string }) {
    return (
        <span class="fee-summary__info-label">
            {text}
            <Tooltip text={tooltip} position="top">
                <HelpCircleIcon size={14} color="var(--text-3)" />
            </Tooltip>
        </span>
    );
}

function PaidByInfoLabel({
    text,
    paidBy,
    paidByPrefix,
}: {
    text: string;
    paidBy: { address: string; label?: string; description?: string };
    paidByPrefix: string;
}) {
    const payerLabel = paidBy.label ?? truncateMiddle(paidBy.address, 6, 4);
    const descriptionPrefix = paidBy.description ? paidBy.description + '. ' : '';
    const tooltipText = `${descriptionPrefix}${paidByPrefix}: ${payerLabel}`;
    return (
        <span class="fee-summary__info-label">
            {text}
            <Tooltip
                text={tooltipText}
                content={
                    <>
                        {descriptionPrefix}
                        {paidByPrefix}: <span class="fee-summary__paid-by">{payerLabel}</span>
                    </>
                }
                position="top"
            >
                <HelpCircleIcon size={14} color="var(--text-3)" />
            </Tooltip>
        </span>
    );
}

/** Fee line label with a refundable-deposit tooltip icon. */
export function DepositLabel({ text }: { text: string }) {
    const { t } = useTranslation('common');
    return <InfoLabel text={text} tooltip={t('fee.depositTooltip')} />;
}
