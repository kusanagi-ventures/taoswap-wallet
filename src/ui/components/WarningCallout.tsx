import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { WarningTriangleIcon, ChevronRightIcon } from './icons';
import { AlertSheet } from './AlertSheet';
import { i18n } from '../../i18n';

interface WarningCalloutProps {
    messages?: string[];
    mode?: 'inline' | 'compact';
    alertTitle?: string;
    children?: ComponentChildren;
    class?: string;
}

export function WarningCallout({
    messages = [],
    mode = 'inline',
    alertTitle,
    children,
    class: className,
}: WarningCalloutProps) {
    const [alertOpen, setAlertOpen] = useState(false);

    if (messages.length === 0 && !children) return null;

    if (mode === 'compact') {
        const count = messages.length;
        return (
            <>
                <button
                    type="button"
                    class={`u-mt-2 inline-warning inline-warning--compact${className ? ` ${className}` : ''}`}
                    onClick={() => setAlertOpen(true)}
                >
                    <WarningTriangleIcon size={16} class="inline-warning__icon" />
                    <span>{i18n.t('common:warningCount', { count })}</span>
                    <ChevronRightIcon size={14} color="var(--warning)" class="u-ml-auto u-flex-shrink-0" />
                </button>
                <AlertSheet
                    open={alertOpen}
                    onClose={() => setAlertOpen(false)}
                    tone="warning"
                    title={alertTitle ?? i18n.t('common:warnings')}
                    description=""
                    actions={[{ label: i18n.t('common:done'), onClick: () => setAlertOpen(false) }]}
                >
                    <div class="u-flex-col u-gap-2">
                        {messages.map((msg, i) => (
                            <div key={i} class="inline-warning">
                                <WarningTriangleIcon size={16} class="inline-warning__icon" />
                                <span>{msg}</span>
                            </div>
                        ))}
                    </div>
                </AlertSheet>
            </>
        );
    }

    if (children) {
        return <div class={`inline-warning${className ? ` ${className}` : ''}`}>{children}</div>;
    }

    return (
        <>
            {messages.map((msg, i) => (
                <div key={i} class={`inline-warning${className ? ` ${className}` : ''}`}>
                    <WarningTriangleIcon size={16} class="inline-warning__icon" />
                    <span>{msg}</span>
                </div>
            ))}
        </>
    );
}
