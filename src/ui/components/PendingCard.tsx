import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { truncateMiddle } from '../lib/format';
import { Badge, Button, Identicon, CopyButton, HashRow } from './ui';
import { useTranslation } from '../../i18n/useTranslation';

const TYPE_LABEL_KEYS = { operation: 'pending.typeOperation', announcement: 'pending.typeAnnouncement' } as const;
export const ADDRESS_TRUNCATE = { start: 8, end: 6 } as const;

export interface AddressEntry {
    label: string;
    address: string;
    displayName?: string;
}

interface ProgressDots {
    filled: number;
    total: number;
    signers?: AddressEntry[];
}

interface Progress {
    countdown?: string;
}

export interface PendingCardProps {
    type: 'operation' | 'announcement';
    callLabel: string;
    summaryAddresses: AddressEntry[];
    status?: { label: string; variant: 'success' | 'warning' | 'default' };
    addresses: AddressEntry[];
    proxyBadge?: string;
    mevShield?: boolean;
    summaryRows?: Array<{ label: string; value: string }>;
    progress?: ProgressDots | Progress;
    depositTao?: string;
    callDataHex?: string | null;
    /** An announce operation's announced call, when this wallet keeps its bytes: copied whole. */
    announcedCallDataHex?: string | null;
    callHash: string;
    onInspectCallData?: () => void;
    onAddCallData?: () => void;
    children?: ComponentChildren;
}

function isProgressDots(p: ProgressDots | Progress): p is ProgressDots {
    return 'filled' in p;
}

function AddressLine({ entry }: { entry: AddressEntry }) {
    return (
        <div class="pending-card__address-line">
            <span class="u-color-3 u-text-sm">{entry.label}:</span>
            <span class="u-flex u-items-center u-gap-1">
                <Identicon address={entry.address} size={14} />
                <span class="u-role-address u-color-2 u-text-sm">
                    {entry.displayName ?? truncateMiddle(entry.address, ADDRESS_TRUNCATE.start, ADDRESS_TRUNCATE.end)}
                </span>
            </span>
        </div>
    );
}

export function PendingCard({
    type,
    callLabel,
    summaryAddresses,
    status,
    addresses,
    proxyBadge,
    mevShield,
    summaryRows,
    progress,
    depositTao,
    callDataHex,
    announcedCallDataHex,
    callHash,
    onInspectCallData,
    onAddCallData,
    children,
}: PendingCardProps) {
    const { t } = useTranslation('accounts');
    const [expanded, setExpanded] = useState(false);
    const callDataUnavailable = callDataHex === null;

    return (
        <div class="pending-card">
            {/* Row 1: Header */}
            <div class="pending-card__header">
                <Badge>{t(TYPE_LABEL_KEYS[type])}</Badge>
                {callDataUnavailable ? (
                    <Badge variant="warning" class="pending-card__call-label-warning">
                        {t('common:multisigOp.callDataUnavailable')}
                    </Badge>
                ) : (
                    <span class="pending-card__call-label" title={callLabel}>
                        {callLabel}
                    </span>
                )}
                {status && (
                    <span class="pending-card__header-status">
                        <Badge variant={status.variant === 'default' ? undefined : status.variant}>
                            {status.label}
                        </Badge>
                    </span>
                )}
            </div>

            {/* Summary addresses — visible only when collapsed */}
            {!expanded && (
                <div class="pending-card__summary">
                    {summaryAddresses.map((entry) => (
                        <AddressLine key={entry.label + entry.address} entry={entry} />
                    ))}
                </div>
            )}

            {/* Details (expanded only) */}
            {expanded && (
                <div class="pending-card__details">
                    {addresses.map((addr) => (
                        <div key={addr.label + addr.address} class="u-flex u-items-center u-justify-between">
                            <span class="u-color-3 u-text-sm">{addr.label}</span>
                            <div class="u-flex u-items-center u-gap-1">
                                <Identicon address={addr.address} size={16} />
                                <span class="u-role-address u-color-2 u-text-sm">
                                    {addr.displayName ??
                                        truncateMiddle(addr.address, ADDRESS_TRUNCATE.start, ADDRESS_TRUNCATE.end)}
                                </span>
                                <CopyButton
                                    text={addr.address}
                                    ariaLabel={t('common:copyAria', { label: addr.label.toLowerCase() })}
                                    size="sm"
                                />
                            </div>
                        </div>
                    ))}

                    {proxyBadge && (
                        <div class="u-flex u-items-center u-justify-between">
                            <span class="u-color-3 u-text-sm">{t('common:pending.proxyType')}</span>
                            <Badge variant="proxy">{proxyBadge}</Badge>
                        </div>
                    )}

                    {mevShield && (
                        <div class="u-flex u-items-center u-justify-between">
                            <span class="u-color-3 u-text-sm">{t('common:mevShield')}</span>
                            <Badge variant="accent">{t('common:pending.mevShieldEnabled')}</Badge>
                        </div>
                    )}

                    {summaryRows?.map((row) => (
                        <div key={row.label} class="u-flex u-items-center u-justify-between">
                            <span class="u-color-3 u-text-sm">{row.label}</span>
                            <span class="account-label u-color-2">{row.value}</span>
                        </div>
                    ))}

                    {progress && !isProgressDots(progress) && progress.countdown && (
                        <div class="u-flex u-items-center u-gap-1">
                            <span class="u-color-3 u-text-xs u-role-address">{progress.countdown}</span>
                        </div>
                    )}

                    {depositTao && (
                        <div class="u-flex u-items-center u-justify-between">
                            <span class="u-color-3 u-text-sm">{t('common:pending.deposit')}</span>
                            <span class="account-label u-color-2">{depositTao}</span>
                        </div>
                    )}

                    {progress && isProgressDots(progress) && progress.signers && progress.signers.length > 0 && (
                        <div class="u-flex u-justify-between u-items-start">
                            <span class="u-text-sm u-color-3 u-flex-shrink-0 u-pt-1">
                                {t('common:pending.signedBy', { filled: progress.filled, total: progress.total })}
                            </span>
                            <div class="u-flex u-flex-col u-gap-1 u-items-end">
                                {progress.signers.map((signer) => (
                                    <div key={signer.address} class="u-flex u-items-center u-gap-1">
                                        <Identicon address={signer.address} size={16} />
                                        <span class="u-type-address u-color-info">
                                            {signer.displayName ??
                                                truncateMiddle(
                                                    signer.address,
                                                    ADDRESS_TRUNCATE.start,
                                                    ADDRESS_TRUNCATE.end,
                                                )}
                                        </span>
                                        <CopyButton
                                            text={signer.address}
                                            ariaLabel={t('common:pending.copySignerAddress')}
                                            size="sm"
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {callDataHex ? (
                        <HashRow
                            label={t('common:pending.callData')}
                            hash={callDataHex}
                            onInspect={onInspectCallData}
                        />
                    ) : (
                        <div class="u-flex u-items-center u-justify-between u-gap-2">
                            <span class="u-color-3 u-text-sm">{t('common:pending.callData')}</span>
                            <button
                                type="button"
                                class="u-text-sm u-color-accent u-cursor-pointer u-p-0"
                                onClick={() => onAddCallData?.()}
                            >
                                {t('common:pending.addCallData')}
                            </button>
                        </div>
                    )}

                    {announcedCallDataHex && (
                        <HashRow label={t('common:pending.announcedCallData')} hash={announcedCallDataHex} />
                    )}
                    <HashRow label={t('common:callHash')} hash={callHash} />
                </div>
            )}

            {/* Row 3: Footer */}
            <div class="pending-card__footer">
                <div class="pending-card__actions">{children}</div>
                <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    class="pending-card__toggle"
                    aria-expanded={expanded}
                    onClick={() => setExpanded((e) => !e)}
                >
                    {expanded ? `\u25B2 ${t('common:less')}` : `\u25BC ${t('common:more')}`}
                </Button>
            </div>
        </div>
    );
}
