/**
 * Reusable UI: ToggleRow — canonical compact switch row.
 * A full-width row with a compact label, an optional help tooltip (`?`) and a trailing ToggleSwitch.
 * Single source of truth for this row variant; other switch shapes (settings menu rows with a
 * description subtitle, sheet triggers) intentionally remain their own components.
 */
import { Tooltip } from './ui';
import { ToggleSwitch } from './ToggleSwitch';
import { HelpCircleIcon } from './icons';
import { useId } from 'preact/hooks';

interface ToggleRowProps {
    label: string;
    checked: boolean;
    onChange: (value: boolean) => void;
    /** Help text shown via a `?` tooltip when the row is enabled. */
    tip?: string;
    disabled?: boolean;
    /** Help text shown via a `?` tooltip when the row is disabled (explains why). */
    disabledTooltip?: string;
}

export function ToggleRow({ label, checked, onChange, tip, disabled = false, disabledTooltip }: ToggleRowProps) {
    const tooltipText = disabled && disabledTooltip ? disabledTooltip : tip;
    const disabledDescriptionId = useId();
    return (
        <>
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-disabled={disabled || undefined}
                aria-describedby={disabled && disabledTooltip ? disabledDescriptionId : undefined}
                class={`u-flex u-items-center u-justify-between u-p-0${disabled ? ' u-opacity-50' : ''}`}
                onClick={() => !disabled && onChange(!checked)}
            >
                <span class="u-flex u-items-center u-gap-1">
                    <span class="u-text-xs u-color-3 u-uppercase">{label}</span>
                    {tooltipText ? (
                        <Tooltip text={tooltipText} position="top">
                            <HelpCircleIcon size={14} color="var(--text-3)" />
                        </Tooltip>
                    ) : null}
                </span>
                <ToggleSwitch checked={checked} disabled={disabled} />
            </button>
            {disabled && disabledTooltip ? (
                <span id={disabledDescriptionId} class="u-sr-only">
                    {disabledTooltip}
                </span>
            ) : null}
        </>
    );
}
