/**
 * AmountEntryCard — shared "enter an amount" card with a large centered numeric
 * input, a unit suffix, and quick-fill actions (fractions + Max).
 *
 * Presentational only: the parent owns the value, the unit symbol, the fraction
 * base, and all side effects. Used by Send TAO (unit = τ) and the Lock flow
 * (unit = subnet alpha symbol).
 */
import { useId } from 'preact/hooks';
import { QuickAmountActions } from './QuickAmountActions';
import { filterDecimalInput } from '../lib/input-filters';

export interface AmountEntryCardProps {
    value: string;
    onInput: (value: string) => void;
    /** Unit symbol rendered after the number (e.g. "τ" or a subnet alpha symbol). */
    symbol: string;
    onFraction: (percent: number) => void;
    onMax: () => void;
    fractions?: readonly number[];
    isMaxActive?: boolean;
    insufficient?: boolean;
    disabled?: boolean;
    placeholder?: string;
    ariaLabel?: string;
    /** Optional input name, used by tests/forms to target the field. */
    name?: string;
    /** Invoked when Enter is pressed inside the input. */
    onEnter?: () => void;
}

export function AmountEntryCard({
    value,
    onInput,
    symbol,
    onFraction,
    onMax,
    fractions,
    isMaxActive = false,
    insufficient = false,
    disabled = false,
    placeholder = '0.00',
    ariaLabel,
    name,
    onEnter,
}: AmountEntryCardProps) {
    const inputId = useId();
    return (
        <div class={`send-amount-card${insufficient ? ' send-amount-card--danger' : ''}`}>
            <div class="send-amount-card__value">
                <input
                    id={inputId}
                    aria-label={ariaLabel}
                    name={name}
                    inputMode="decimal"
                    placeholder={placeholder}
                    value={value}
                    onInput={(event: Event) => filterDecimalInput(event, onInput)}
                    onKeyDown={(event: KeyboardEvent) => {
                        if (event.key === 'Enter') onEnter?.();
                    }}
                />
                <span>{symbol}</span>
            </div>
            <QuickAmountActions
                fractions={fractions}
                onFraction={onFraction}
                onMax={onMax}
                isMaxActive={isMaxActive}
                disabled={disabled}
            />
        </div>
    );
}
