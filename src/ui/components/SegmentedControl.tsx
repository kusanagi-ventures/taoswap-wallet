/**
 * Reusable UI: SegmentedControl — single-select toggle with a sliding active indicator.
 * The highlight slides between options; the effect applies wherever this component is used.
 * When `value` matches no option, the indicator is hidden (e.g. a custom value is active).
 * Optional `wrapOption` lets callers wrap a button (e.g. Tooltip) without this module importing Tip UI.
 */
import type { ComponentChildren, VNode } from 'preact';

interface SegmentedOption<T extends string> {
    value: T;
    label: string;
}

interface SegmentedControlProps<T extends string> {
    options: readonly SegmentedOption<T>[];
    value: T;
    onChange: (value: T) => void;
    disabled?: boolean;
    size?: 'md' | 'sm';
    wrapOption?: (opt: SegmentedOption<T>, button: VNode) => ComponentChildren;
    ariaLabel?: string;
}

export function SegmentedControl<T extends string>({
    options,
    value,
    onChange,
    disabled = false,
    size = 'md',
    wrapOption,
    ariaLabel,
}: SegmentedControlProps<T>) {
    const activeIndex = options.findIndex((opt) => opt.value === value);
    const containerClass = [
        'segmented',
        'segmented--sliding',
        size === 'sm' ? 'segmented--sm' : '',
        activeIndex < 0 ? 'segmented--no-active' : '',
    ]
        .filter(Boolean)
        .join(' ');
    const style = {
        '--seg-count': String(options.length),
        '--seg-index': String(activeIndex < 0 ? 0 : activeIndex),
    } as Record<string, string>;

    return (
        <div class={containerClass} style={style} role="group" aria-label={ariaLabel}>
            <span class="segmented__indicator" aria-hidden="true" />
            {options.map((opt) => {
                const active = opt.value === value;
                const button = (
                    <button
                        key={opt.value}
                        type="button"
                        class={`segmented__option${active ? ' segmented__option--active' : ''}`}
                        disabled={disabled}
                        aria-pressed={active}
                        onClick={() => onChange(opt.value)}
                    >
                        {opt.label}
                    </button>
                );
                if (!wrapOption) return button;
                return (
                    <div key={opt.value} class="segmented__option-wrap">
                        {wrapOption(opt, button)}
                    </div>
                );
            })}
        </div>
    );
}
