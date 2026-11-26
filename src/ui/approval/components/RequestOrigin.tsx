import type { ComponentChildren } from 'preact';
import { Badge, Tooltip } from '../../components/ui';
import { InfoCircleIcon, LockIcon, WarningTriangleIcon } from '../../components/icons';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

const DAPP_DISPLAY_NAME_MAX_LENGTH = 64;
const UNSAFE_DISPLAY_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

function sanitizeDisplayName(value: string | null | undefined): string | null {
    if (!value) return null;
    const sanitized = value
        .replace(UNSAFE_DISPLAY_CHARACTERS, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, DAPP_DISPLAY_NAME_MAX_LENGTH);
    return sanitized || null;
}

interface RequestOriginProps {
    origin: string;
    networkName: string;
    appName?: string | null;
    subtitle?: string;
    onShowDetails?: () => void;
    children?: ComponentChildren;
}

/** Persistent identity bar for every dApp request window. */
export function RequestOrigin({
    origin: rawOrigin,
    networkName,
    appName,
    subtitle,
    onShowDetails,
    children,
}: RequestOriginProps) {
    let hostname = rawOrigin;
    let secure = false;
    let parsed = false;
    try {
        const url = new URL(rawOrigin);
        parsed = true;
        hostname = url.host;
        secure = url.protocol === 'https:';
    } catch (err) {
        debug('[RequestOrigin]', 'parse origin for display', errDetail(err));
    }

    const { t } = useTranslation('approval');
    const safeAppName = sanitizeDisplayName(appName);
    const securityLabel = secure ? t('origin.encrypted') : parsed ? t('origin.unencrypted') : t('origin.unavailable');
    const detail = [securityLabel, safeAppName, subtitle]
        .filter((part): part is string => Boolean(part && part !== hostname))
        .join(' · ');

    return (
        <header class="approval-origin">
            <div class="approval-origin__icon" aria-hidden="true">
                {hostname.charAt(0).toUpperCase() || '?'}
            </div>
            <div class="approval-origin__identity">
                <div class="approval-origin__name">{hostname}</div>
                <div class="approval-origin__meta">
                    {secure ? (
                        <LockIcon size={12} color="var(--success)" />
                    ) : (
                        <WarningTriangleIcon size={12} color="var(--warning)" />
                    )}
                    <span class="truncate">{detail}</span>
                </div>
            </div>
            <div class="approval-origin__badges">
                <Badge variant="accent">{networkName}</Badge>
                {children}
            </div>
            {onShowDetails && (
                <Tooltip text={t('origin.detailsTooltip')} position="bottom">
                    <button
                        type="button"
                        data-surface="control"
                        data-interactive="true"
                        class="approval-origin__details"
                        aria-label={t('origin.detailsTooltip')}
                        onClick={onShowDetails}
                    >
                        <InfoCircleIcon size={24} color="var(--text-3)" strokeWidth={2} />
                    </button>
                </Tooltip>
            )}
        </header>
    );
}
