/**
 * Presentational amount input card for staking operations.
 * All business logic (balance computation, fiat conversion, insufficient check)
 * is handled by the parent — this component only renders.
 */
import { useId } from 'preact/hooks';
import type { RefObject } from 'preact';
import { BalanceSpinner } from '../../../components/BalanceSpinner';
import { Tooltip } from '../../../components/ui';
import { ChevronDownIcon, HelpCircleIcon } from '../../../components/icons';
import { filterDecimalInput } from '../../../lib/input-filters';
import type { ComponentChild } from 'preact';
import { i18n } from '../../../../i18n';
import { TAO_DECIMALS } from '../../../../shared/constants';

export interface AmountInputProps {
    value: string;
    onInput: (value: string) => void;
    tokenSymbol: string;
    inputLabel: string;
    balanceDisplay?: string | null;
    insufficient?: boolean;
    onMax?: () => void;
    onTokenClick?: () => void;
    tokenIcon?: ComponentChild;
    showChevron?: boolean;
    disabled?: boolean;
    loading?: boolean;
    balanceLabel?: string;
    balanceTip?: string;
    tokenName?: string;
    footer?: ComponentChild;
    tokenPlaceholder?: string;
    badge?: string;
    inputRef?: RefObject<HTMLInputElement>;
    onDisabledClick?: () => void;
    centerTokenPicker?: boolean;
}

export function AmountInput({
    value,
    onInput,
    tokenSymbol,
    inputLabel,
    balanceDisplay,
    insufficient,
    onMax,
    onTokenClick,
    tokenIcon,
    showChevron,
    disabled,
    loading,
    balanceLabel,
    balanceTip,
    tokenName,
    footer,
    tokenPlaceholder,
    badge,
    inputRef,
    onDisabledClick,
    centerTokenPicker,
}: AmountInputProps) {
    const amountInputId = useId();
    const label = balanceLabel ?? i18n.t('common:balance');
    const hasSelection = !!(tokenName || tokenIcon);

    return (
        <div
            class={`card u-flex-col u-gap-1${insufficient ? ' card--danger' : ''}${badge ? ' card--has-badge' : ''}${centerTokenPicker ? ' stake-card--center-token' : ''}`}
        >
            {badge && <span class="card__badge stake-card__price-badge">{badge}</span>}
            <div class="u-flex u-items-center u-justify-between stake-card-row1">
                <div class="stake-input-col">
                    <div class="stake-value-row">
                        {hasSelection && <span class="stake-value-suffix">{tokenSymbol}</span>}
                        <label class="u-sr-only" for={amountInputId}>
                            {inputLabel}
                        </label>
                        <input
                            id={amountInputId}
                            ref={inputRef}
                            class={`stake-amount-input${loading ? ' text-pulse u-color-3' : ''}`}
                            type="text"
                            inputMode="decimal"
                            name="amount"
                            placeholder="0.0"
                            autocomplete="off"
                            value={value}
                            disabled={disabled}
                            onInput={(e: Event) => filterDecimalInput(e, onInput, TAO_DECIMALS)}
                        />
                        {disabled && onDisabledClick && (
                            <div class="stake-input-overlay" onClick={onDisabledClick} aria-hidden="true" />
                        )}
                    </div>
                </div>
                <button
                    type="button"
                    data-surface="control"
                    data-interactive="true"
                    class="stake-token-chip"
                    onClick={onTokenClick}
                    disabled={!onTokenClick}
                >
                    {tokenIcon}
                    {hasSelection ? (
                        <span class="stake-token-chip__label">{tokenName || tokenSymbol}</span>
                    ) : (
                        <span class="stake-token-chip__label stake-token-chip__placeholder">
                            {tokenPlaceholder ?? tokenSymbol}
                        </span>
                    )}
                    {showChevron && <ChevronDownIcon size={12} color="currentColor" />}
                </button>
            </div>

            <div class="stake-card-row2">
                {balanceDisplay !== undefined ? (
                    <span class="u-text-sm u-color-3 u-flex u-items-center u-gap-1">
                        {label}
                        {balanceTip && (
                            <Tooltip text={balanceTip}>
                                <HelpCircleIcon size={12} color="var(--text-3)" />
                            </Tooltip>
                        )}
                        :{' '}
                        {balanceDisplay !== null ? (
                            `${balanceDisplay} ${tokenSymbol}`
                        ) : (
                            <>
                                <BalanceSpinner /> {tokenSymbol}
                            </>
                        )}
                        {onMax && (
                            <button
                                type="button"
                                class={`stake-max-link${balanceDisplay === null ? ' stake-max-link--pending' : ''}`}
                                onClick={balanceDisplay === null ? undefined : onMax}
                                disabled={balanceDisplay === null}
                                aria-hidden={balanceDisplay === null ? true : undefined}
                                tabIndex={balanceDisplay === null ? -1 : undefined}
                            >
                                {i18n.t('common:max')}
                            </button>
                        )}
                    </span>
                ) : (
                    <span />
                )}
                {footer ?? <span />}
            </div>
        </div>
    );
}
