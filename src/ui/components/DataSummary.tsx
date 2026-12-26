import type { ComponentChildren, JSX } from 'preact';

export type DataSummaryValueRole = 'text' | 'amount' | 'address';
export type DataSummaryTone = 'success' | 'caution' | 'warning' | 'danger';
export type DataSummaryRowVariant = 'default' | 'header' | 'total' | 'note' | 'lines';

interface DataSummaryProps extends JSX.HTMLAttributes<HTMLDivElement> {
    children: ComponentChildren;
}

interface DataSummaryRowProps {
    label: ComponentChildren;
    value?: ComponentChildren;
    valueRole?: DataSummaryValueRole;
    tone?: DataSummaryTone;
    rowTone?: 'danger';
    variant?: DataSummaryRowVariant;
}

export function DataSummary({ children, class: className, ...props }: DataSummaryProps) {
    return (
        <div {...props} class={`data-summary${className ? ` ${className}` : ''}`}>
            {children}
        </div>
    );
}

export function DataSummaryRow({
    label,
    value,
    valueRole = 'text',
    tone,
    rowTone,
    variant = 'default',
}: DataSummaryRowProps) {
    const rowClass = `data-summary__row${
        variant === 'default' ? '' : ` data-summary__row--${variant}`
    }${rowTone ? ` data-summary__row--${rowTone}` : ''}`;
    const valueClass = `data-summary__value data-summary__value--${valueRole}${
        tone ? ` data-summary__value--${tone}` : ''
    }`;

    return (
        <div class={rowClass}>
            <span class="data-summary__label">{label}</span>
            {variant !== 'note' && <span class={valueClass}>{value}</span>}
        </div>
    );
}
