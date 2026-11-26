import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { i18n } from '../../i18n';
import { WarningSheet } from './WarningSheet';
import { WarningTriangleIcon } from './icons';
import { Tooltip } from './ui';

interface WarningIndicatorProps {
    messages: readonly string[];
    alertTitle?: string;
    tooltipPosition?: 'top' | 'bottom';
    class?: string;
}

const WARNING_KEY_SEPARATOR = '\u001f';

export function WarningIndicator({
    messages,
    alertTitle,
    tooltipPosition = 'bottom',
    class: className,
}: WarningIndicatorProps) {
    const [alertOpen, setAlertOpen] = useState(false);
    const [viewedKey, setViewedKey] = useState<string | null>(null);
    const warningKey = useMemo(() => messages.join(WARNING_KEY_SEPARATOR), [messages]);
    const count = messages.length;

    useEffect(() => {
        if (count === 0) setViewedKey(null);
    }, [count]);

    const closeWarnings = useCallback(() => setAlertOpen(false), []);

    if (count === 0) return null;

    const label = i18n.t('common:warningCount', { count });
    const unread = viewedKey !== warningKey;

    const openWarnings = () => {
        setViewedKey(warningKey);
        setAlertOpen(true);
    };

    return (
        <>
            <Tooltip
                text={label}
                position={tooltipPosition}
                class="warning-indicator__tooltip"
                bubbleClass="tooltip-bubble--solid"
            >
                <button
                    type="button"
                    class={`u-btn-icon warning-indicator${unread ? ' warning-indicator--unread' : ''}${className ? ` ${className}` : ''}`}
                    aria-label={label}
                    onClick={openWarnings}
                >
                    <WarningTriangleIcon
                        size={18}
                        class={unread ? 'warning-indicator__icon text-pulse' : 'warning-indicator__icon'}
                    />
                </button>
            </Tooltip>
            <WarningSheet
                open={alertOpen}
                onClose={closeWarnings}
                title={alertTitle ?? i18n.t('common:warnings')}
                messages={messages}
            />
        </>
    );
}
