import { useMemo, useState, useEffect, useRef } from 'preact/hooks';
import type { PendingAnnouncement } from '../../shared/types';
import { UNKNOWN_CALL_DESCRIPTION } from '../../shared/constants';
import { humanizeCallDescription, formatCallLabel } from '../../shared/call-labels';
import { raoToTaoString, truncateMiddle } from '../../shared/utils';
import { formatCallArgs } from '../lib/format';
import { formatProxyBadge } from '../../domain/proxy';
import {
    formatPendingCountdownLabel,
    PENDING_ANNOUNCEMENT_CONFIRMING_LABEL,
    PENDING_ANNOUNCEMENT_COUNTDOWN_SYNCING_LABEL,
    PENDING_ANNOUNCEMENT_SYNCING_LABEL,
} from '../../shared/proxy-timelock';
import { remainingBlocksUntilExecutable } from '../../shared/proxy-timelock';
import { useDecodeCallData } from '../lib/useDecodeCallData';
import { Button, Input } from './ui';
import { BottomSheet } from './BottomSheet';
import { OperationDetailsSheet } from './OperationDetailsSheet';
import { sendMessage } from '../lib/api';
import { debug, errDetail } from '../../shared/logger';
import { PendingCard } from './PendingCard';
import type { AddressEntry } from './PendingCard';
import { useTranslation } from '../../i18n/useTranslation';

export interface PendingAnnouncementsProps {
    announcements: PendingAnnouncement[];
    currentBlock: number | null;
    blockTimeSeconds: number;
    onExecute: (id: string) => void;
    onCancel: (id: string) => void;
    canCancel?: (announcement: PendingAnnouncement) => boolean;
    loading?: boolean;
    labelMap?: Map<string, string>;
    getRealAddressLabel?: (ann: PendingAnnouncement) => string;
    onCallDataSaved?: () => void;
    onCountdownReached?: () => void;
}

export function PendingAnnouncements({
    announcements,
    currentBlock,
    blockTimeSeconds,
    onExecute,
    onCancel,
    canCancel = () => true,
    loading = false,
    labelMap,
    getRealAddressLabel,
    onCallDataSaved,
    onCountdownReached,
}: PendingAnnouncementsProps) {
    const { t: tc } = useTranslation('common');
    const [blockDrift, setBlockDrift] = useState(0);
    const [inspectAnn, setInspectAnn] = useState<PendingAnnouncement | null>(null);
    const [callDataTarget, setCallDataTarget] = useState<PendingAnnouncement | null>(null);
    const [callDataInput, setCallDataInput] = useState('');
    const [callDataError, setCallDataError] = useState('');
    const [callDataSaving, setCallDataSaving] = useState(false);
    const countdownReachedRef = useRef(new Set<string>());

    const {
        data: inspectDecodedCall,
        loading: inspectDecodedLoading,
        error: inspectDecodedError,
    } = useDecodeCallData(inspectAnn?.callDataHex ?? null, tc('callExplorer.errorDecode'));

    const inspectRows = useMemo(() => {
        if (!inspectAnn) return [];
        const isReady = inspectAnn.status === 'ready';
        return [
            {
                label: tc('operationDetails.delegate'),
                value: labelMap?.get(inspectAnn.delegateAddress) ?? truncateMiddle(inspectAnn.delegateAddress, 8, 6),
                copyValue: inspectAnn.delegateAddress,
                mono: true as const,
            },
            {
                label: tc('operationDetails.realAccount'),
                value: labelMap?.get(inspectAnn.realAddress) ?? truncateMiddle(inspectAnn.realAddress, 8, 6),
                copyValue: inspectAnn.realAddress,
                mono: true as const,
            },
            {
                label: tc('pending.proxyType'),
                value: inspectAnn.proxyType,
            },
            {
                label: tc('operationDetails.delay'),
                value: tc('operationDetails.delayValue', { count: inspectAnn.delay }),
            },
            {
                label: tc('operationDetails.status'),
                value:
                    inspectAnn.status === 'invalidated'
                        ? tc('announcement.invalidatedStatus')
                        : isReady
                          ? tc('operationDetails.statusReady')
                          : tc('operationDetails.statusPending'),
                badge: { variant: isReady ? ('success' as const) : ('warning' as const) },
            },
        ];
    }, [inspectAnn, labelMap, tc]);

    const inspectJson = useMemo<Record<string, unknown>>(() => {
        if (!inspectAnn) return {};
        return {
            id: inspectAnn.id,
            callHash: inspectAnn.callHash,
            realAddress: inspectAnn.realAddress,
            delegateAddress: inspectAnn.delegateAddress,
            delay: inspectAnn.delay,
            status: inspectAnn.status,
            announcedAtBlock: inspectAnn.announcedAtBlock,
            callDataHex: inspectAnn.callDataHex ?? null,
            description: inspectAnn.description,
        };
    }, [inspectAnn]);

    useEffect(() => {
        setBlockDrift(0);
    }, [currentBlock]);

    useEffect(() => {
        if (currentBlock === null) return;
        const id = window.setInterval(() => setBlockDrift((d: number) => d + 1), blockTimeSeconds * 1000);
        return () => window.clearInterval(id);
    }, [currentBlock, blockTimeSeconds]);

    const estimatedCurrentBlock = currentBlock !== null ? currentBlock + blockDrift : null;

    useEffect(() => {
        if (estimatedCurrentBlock === null || !onCountdownReached) return;
        let fired = false;
        for (const announcement of announcements) {
            if (announcement.status !== 'pending') {
                countdownReachedRef.current.delete(announcement.id);
                continue;
            }
            const remaining = remainingBlocksUntilExecutable(
                announcement.announcedAtBlock,
                announcement.delay,
                estimatedCurrentBlock,
            );
            if (remaining <= 0 && !countdownReachedRef.current.has(announcement.id)) {
                countdownReachedRef.current.add(announcement.id);
                fired = true;
            }
        }
        if (fired) onCountdownReached();
    }, [announcements, estimatedCurrentBlock, onCountdownReached, blockDrift]);

    if (!announcements || announcements.length === 0) {
        if (loading) {
            return (
                <p class="pending-announcements-syncing u-color-3 u-text-xs">{PENDING_ANNOUNCEMENT_SYNCING_LABEL()}</p>
            );
        }
        return null;
    }

    return (
        <div class="u-flex-col u-gap-3">
            {announcements.map((announcement) => {
                const remaining =
                    estimatedCurrentBlock !== null
                        ? remainingBlocksUntilExecutable(
                              announcement.announcedAtBlock,
                              announcement.delay,
                              estimatedCurrentBlock,
                          )
                        : null;
                const isReady = announcement.status === 'ready';

                const realLabel = getRealAddressLabel ? getRealAddressLabel(announcement) : tc('multisigOp.pureProxy');

                const summaryAddresses: AddressEntry[] = [
                    {
                        label: tc('announcement.caller'),
                        address: announcement.delegateAddress,
                        displayName: labelMap?.get(announcement.delegateAddress),
                    },
                    {
                        label: realLabel,
                        address: announcement.realAddress,
                        displayName: labelMap?.get(announcement.realAddress),
                    },
                ];

                const addresses: AddressEntry[] = [
                    {
                        label: tc('announcement.caller'),
                        address: announcement.delegateAddress,
                        displayName: labelMap?.get(announcement.delegateAddress),
                    },
                    {
                        label: realLabel,
                        address: announcement.realAddress,
                        displayName: labelMap?.get(announcement.realAddress),
                    },
                ];

                const summaryRows: Array<{ label: string; value: string }> = [];

                if (announcement.decodedArgs && announcement.decodedArgs.length > 0) {
                    const [section = '', method = ''] = announcement.description.split('.');
                    for (const fArg of formatCallArgs(announcement.decodedArgs, undefined, { section, method })) {
                        if (fArg.kind === 'address') {
                            addresses.push({
                                label: fArg.label,
                                address: fArg.rawValue,
                                displayName: labelMap?.get(fArg.rawValue),
                            });
                        } else {
                            summaryRows.push({ label: fArg.label, value: fArg.value });
                        }
                    }
                }

                const isInvalidated = announcement.status === 'invalidated';
                const countdownText = isInvalidated
                    ? tc('announcement.invalidated')
                    : isReady
                      ? undefined
                      : remaining === null
                        ? PENDING_ANNOUNCEMENT_COUNTDOWN_SYNCING_LABEL()
                        : remaining <= 0
                          ? PENDING_ANNOUNCEMENT_CONFIRMING_LABEL()
                          : formatPendingCountdownLabel(remaining, blockTimeSeconds);

                return (
                    <PendingCard
                        key={announcement.id}
                        type="announcement"
                        callLabel={humanizeCallDescription(announcement.description) || UNKNOWN_CALL_DESCRIPTION}
                        summaryAddresses={summaryAddresses}
                        status={{
                            label: isInvalidated
                                ? tc('announcement.invalidatedStatus')
                                : isReady
                                  ? tc('operationDetails.statusReady')
                                  : tc('operationDetails.statusPending'),
                            variant: isReady ? 'success' : 'warning',
                        }}
                        addresses={addresses}
                        proxyBadge={formatProxyBadge(announcement.proxyType, announcement.delay)}
                        mevShield={announcement.mevShield}
                        summaryRows={summaryRows.length > 0 ? summaryRows : undefined}
                        progress={{ countdown: countdownText }}
                        depositTao={
                            announcement.announcementDepositRao
                                ? `${raoToTaoString(BigInt(announcement.announcementDepositRao))} TAO`
                                : undefined
                        }
                        callDataHex={announcement.callDataHex || null}
                        callHash={announcement.callHash}
                        onInspectCallData={announcement.callDataHex ? () => setInspectAnn(announcement) : undefined}
                        onAddCallData={() => setCallDataTarget(announcement)}
                    >
                        <div class="u-flex u-items-center u-gap-2">
                            <Button
                                size="sm"
                                variant="primary"
                                class="u-flex-1"
                                disabled={!isReady || !announcement.callDataHex}
                                title={
                                    isInvalidated
                                        ? tc('announcement.invalidated')
                                        : !announcement.callDataHex
                                          ? tc('announcement.cannotExecuteNoCallData')
                                          : undefined
                                }
                                onClick={() => onExecute(announcement.id)}
                            >
                                {tc('multisigOp.executeAction')}
                            </Button>
                            {canCancel(announcement) && (
                                <Button
                                    size="sm"
                                    variant="ghost-danger"
                                    class="u-flex-1"
                                    onClick={() => onCancel(announcement.id)}
                                >
                                    {tc('multisigOp.cancelAction')}
                                </Button>
                            )}
                        </div>
                    </PendingCard>
                );
            })}
            <BottomSheet
                open={callDataTarget !== null}
                onClose={() => {
                    setCallDataTarget(null);
                    setCallDataInput('');
                    setCallDataError('');
                }}
                title={tc('multisigOp.provideCallData')}
                footer={
                    <div class="u-flex u-items-center u-gap-2">
                        <Button
                            variant="secondary"
                            class="u-flex-1"
                            onClick={() => {
                                setCallDataTarget(null);
                                setCallDataInput('');
                                setCallDataError('');
                            }}
                        >
                            {tc('multisigOp.buttonCancel')}
                        </Button>
                        <Button
                            class="u-flex-1"
                            disabled={!callDataInput.trim() || callDataSaving}
                            onClick={async () => {
                                setCallDataSaving(true);
                                setCallDataError('');
                                try {
                                    await sendMessage('cache_announcement_call_data', {
                                        callHash: callDataTarget!.callHash,
                                        callDataHex: callDataInput.trim(),
                                    });
                                    setCallDataTarget(null);
                                    setCallDataInput('');
                                    onCallDataSaved?.();
                                } catch (err) {
                                    debug(
                                        '[PendingAnnouncements]',
                                        'cache_announcement_call_data failed',
                                        errDetail(err),
                                    );
                                    setCallDataError(
                                        err instanceof Error ? err.message : tc('multisigOp.saveCallDataFailed'),
                                    );
                                } finally {
                                    setCallDataSaving(false);
                                }
                            }}
                        >
                            {callDataSaving ? tc('multisigOp.buttonSaving') : tc('multisigOp.buttonSave')}
                        </Button>
                    </div>
                }
            >
                <div class="u-flex-col u-gap-3">
                    <p class="u-text-sm u-color-3">{tc('announcement.saveCallDataPrompt')}</p>
                    <Input
                        label={tc('multisigOp.labelCallDataHex')}
                        placeholder="0x..."
                        value={callDataInput}
                        onInput={(e: Event) => setCallDataInput((e.target as HTMLInputElement).value)}
                    />
                    {callDataError && <p class="u-text-xs u-color-danger">{callDataError}</p>}
                </div>
            </BottomSheet>
            <OperationDetailsSheet
                open={inspectAnn !== null}
                onClose={() => setInspectAnn(null)}
                title={tc('operationDetails.title')}
                rows={inspectRows}
                jsonData={inspectJson}
                operationLabel={inspectAnn ? formatCallLabel(inspectAnn.description) : undefined}
                mevShield={inspectAnn?.mevShield}
                decodedCall={inspectDecodedCall}
                decodedCallLoading={inspectDecodedLoading}
                decodedCallError={inspectDecodedError}
                callDataHex={inspectAnn?.callDataHex}
                callHash={inspectAnn?.callHash}
                savantContextLines={['Source: Pending proxy announcement']}
            />
        </div>
    );
}
