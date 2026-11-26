import { useEffect, useMemo, useState } from 'preact/hooks';
import type { DecodedCallInfo } from '../../shared/messages';
import { truncateMiddle } from '../../shared/utils';
import { BottomSheet } from './BottomSheet';
import { SegmentedControl } from './SegmentedControl';
import { CallSummary } from './CallSummary';
import { InnerCallsSheet } from './InnerCallsSheet';
import { Badge, Button, CopyButton, HighlightedJsonBlock } from './ui';
import { formatProxyBadge } from '../../domain/proxy';
import { useTranslation } from '../../i18n/useTranslation';
import { DataSummary, DataSummaryRow } from './DataSummary';

export interface DetailRowData {
    label: string;
    value: string;
    copyValue?: string;
    mono?: boolean;
    danger?: boolean;
    badge?: { variant: 'success' | 'warning' | 'danger' | 'default' };
}

export interface OperationDetailsSheetProps {
    open: boolean;
    onClose: () => void;
    title: string;
    rows: DetailRowData[];
    jsonData: Record<string, unknown>;
    operationLabel?: string;
    proxyBadge?: { proxyType: string; delay: number };
    mevShield?: boolean;
    decodedCall?: DecodedCallInfo | null;
    decodedCallLoading?: boolean;
    decodedCallError?: string | null;
    callDataHex?: string | null;
    callHash?: string | null;
    /** Extra context lines passed to Savant explain query (e.g. origin, signing account). */
    savantContextLines?: string[];
}

type Tab = 'details' | 'json';

function DetailRow({
    label,
    value,
    copyValue,
    mono,
    danger,
    badge,
    copyAriaLabel,
}: DetailRowData & { copyAriaLabel?: string }) {
    const renderedValue = copyValue ? (
        <span class="u-inline-flex u-items-center u-justify-end u-gap-1 u-min-w-0">
            <span>{value}</span>
            <CopyButton text={copyValue} ariaLabel={copyAriaLabel ?? label} size="sm" />
        </span>
    ) : badge ? (
        <Badge variant={badge.variant === 'default' ? undefined : badge.variant}>{value}</Badge>
    ) : (
        value
    );

    return (
        <DataSummaryRow
            label={label}
            value={renderedValue}
            valueRole={mono ? 'address' : 'text'}
            tone={danger ? 'danger' : undefined}
        />
    );
}

export function OperationDetailsSheet({
    open,
    onClose,
    title,
    rows,
    jsonData,
    operationLabel,
    proxyBadge,
    mevShield,
    decodedCall,
    decodedCallLoading,
    decodedCallError,
    callDataHex,
    callHash,
    savantContextLines: extraContext,
}: OperationDetailsSheetProps) {
    const { t } = useTranslation('common');
    const [activeTab, setActiveTab] = useState<Tab>('details');

    useEffect(() => {
        if (open) setActiveTab('details');
    }, [open]);

    const savantContextLines = useMemo(() => {
        const lines: string[] = extraContext ? [...extraContext] : [];
        if (operationLabel) lines.push(`Operation: ${operationLabel}`);
        if (proxyBadge) lines.push(`Proxy: ${formatProxyBadge(proxyBadge.proxyType, proxyBadge.delay)}`);
        if (mevShield) lines.push('MeV Shield: yes');
        for (const row of rows) {
            lines.push(`${row.label}: ${row.value}`);
        }
        if (callHash) lines.push(`Call hash: ${truncateMiddle(callHash, 10, 8)}`);
        return lines;
    }, [extraContext, operationLabel, proxyBadge, mevShield, rows, callHash]);

    const hasBadgeRow = !!proxyBadge || mevShield === true;
    const hasInnerCalls = (decodedCall?.innerCalls?.length ?? 0) > 0;
    const hasStructuredData =
        !!operationLabel || hasBadgeRow || rows.length > 0 || !!decodedCall || !!callDataHex || !!callHash;
    const hasDetailRows =
        rows.length > 0 ||
        (!!decodedCall && !hasInnerCalls) ||
        !!callDataHex ||
        !!callHash ||
        decodedCallLoading ||
        !!decodedCallError;

    const tabOptions = [
        { value: 'details' as Tab, label: t('callExplorer.showDetails') },
        { value: 'json' as Tab, label: t('callExplorer.showJson') },
    ];

    return (
        <BottomSheet
            open={open}
            onClose={onClose}
            title={title}
            subtitle={
                operationLabel ? (
                    <Badge variant="info" class="badge--normal-case">
                        {operationLabel}
                    </Badge>
                ) : undefined
            }
            footer={
                <Button variant="secondary" fullWidth class="operation-details-sheet__close" onClick={onClose}>
                    {t('close')}
                </Button>
            }
            contentClassName="operation-details-sheet__content u-p-2 u-flex-col u-gap-3 u-flex-1 u-min-w-0"
        >
            {hasStructuredData ? (
                <>
                    <SegmentedControl options={tabOptions} value={activeTab} onChange={setActiveTab} size="sm" />

                    {activeTab === 'details' ? (
                        <div class="u-flex-col u-gap-2 u-overflow-auto u-flex-1 u-min-w-0">
                            {hasBadgeRow && (
                                <div class="u-flex u-items-center u-flex-wrap u-gap-1">
                                    {proxyBadge && (
                                        <Badge variant="proxy">
                                            {formatProxyBadge(proxyBadge.proxyType, proxyBadge.delay)}
                                        </Badge>
                                    )}
                                    {mevShield && <Badge variant="accent">{t('approval:sign.badgeMevShield')}</Badge>}
                                </div>
                            )}

                            {hasDetailRows && (
                                <DataSummary>
                                    {rows.map((row) => (
                                        <DetailRow
                                            key={row.label}
                                            {...row}
                                            copyAriaLabel={
                                                row.copyValue ? t('copyAria', { label: row.label }) : undefined
                                            }
                                        />
                                    ))}

                                    {callDataHex && (
                                        <DetailRow
                                            label={t('pending.callData')}
                                            value={truncateMiddle(callDataHex, 10, 8)}
                                            copyValue={callDataHex}
                                            copyAriaLabel={t('copyAria', { label: t('pending.callData') })}
                                            mono
                                        />
                                    )}

                                    {callHash && (
                                        <DetailRow
                                            label={t('callHash')}
                                            value={truncateMiddle(callHash, 10, 8)}
                                            copyValue={callHash}
                                            copyAriaLabel={t('copyAria', {
                                                label: t('callHash'),
                                            })}
                                            mono
                                        />
                                    )}

                                    {decodedCallLoading && (
                                        <DataSummaryRow label={t('callExplorer.decoding')} variant="note" />
                                    )}
                                    {decodedCallError && <DataSummaryRow label={decodedCallError} variant="note" />}
                                    {decodedCall && !hasInnerCalls && (
                                        <CallSummary
                                            call={decodedCall}
                                            hideHeaderBadge={!!operationLabel}
                                            presentation="data-summary"
                                        />
                                    )}
                                </DataSummary>
                            )}
                            {decodedCall && hasInnerCalls && (
                                <InnerCallsSheet root={decodedCall} count={decodedCall.innerCalls!.length} />
                            )}
                        </div>
                    ) : (
                        <HighlightedJsonBlock
                            json={JSON.stringify(jsonData, null, 2)}
                            fill
                            savantContextLines={savantContextLines}
                        />
                    )}
                </>
            ) : (
                <HighlightedJsonBlock
                    json={JSON.stringify(jsonData, null, 2)}
                    fill
                    savantContextLines={savantContextLines}
                />
            )}
        </BottomSheet>
    );
}
