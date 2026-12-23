/**
 * Popup screen: Locked Stake — read-only list of lock positions with detail BottomSheet.
 */
import { useState, useEffect, useCallback, useRef } from 'preact/hooks';
import {
    activeAccount,
    showBalances,
    lockActionMode,
    lockNetuidPrefill,
    lockHotkeyPrefill,
    lockPerpetualPrefill,
} from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { Header } from '../../components/Header';
import { OrbitSpinner, Button, Badge, Identicon, CopyButton } from '../../components/ui';
import { AccountPickerSection } from '../../components/AccountPickerSection';
import { AlertSheet } from '../../components/AlertSheet';
import { BottomSheet } from '../../components/BottomSheet';
import { SubnetIcon } from '../../components/SubnetIcon';
import { LockIcon, ChevronRightIcon } from '../../components/icons';
import { pop, push } from '../../lib/navigate';
import { maskedValue } from '../../lib/balance-display';
import { truncateMiddle, formatTao } from '../../lib/format';
import { hasCapability } from '../../../domain/capabilities';
import { formatConviction, estimateDecayDays } from '../../../shared/lock-helpers';
import { RAO_PER_TAO } from '../../../shared/constants';
import type { LockInfo, SubnetMeta, SubnetStakeAvailability } from '../../../shared/types';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { ListRowButton } from '../../components/SurfaceButton';

interface LockRow {
    netuid: number;
    lock: LockInfo;
    subnetName: string;
    tokenSymbol: string;
    logoUrl: string;
}

export function LockedStake() {
    const { t } = useTranslation('lock');
    const account = activeAccount.value;
    const balancesVisible = showBalances.value;
    const accountAddress = account?.address ?? null;
    const canSign = account !== null && hasCapability(account, 'can_sign');

    const [locks, setLocks] = useState<LockRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [showSpinner, setShowSpinner] = useState(false);
    const [unlockRate, setUnlockRate] = useState(0);
    const [selected, setSelected] = useState<LockRow | null>(null);
    const [validatorNames, setValidatorNames] = useState<Record<string, string>>({});
    const [availability, setAvailability] = useState<Record<number, SubnetStakeAvailability>>({});
    const [fetchError, setFetchError] = useState<string | null>(null);
    const initialLoadDone = useRef(false);
    /** Tracks the account address for which state was last initialised (for account-change detection). */
    const prevAddressRef = useRef<string | null>(null);
    /** Stale-prevention: tracks the address for which the last availability fetch was started. */
    const latestAddressRef = useRef<string>('');

    const fetchData = useCallback(async () => {
        if (!accountAddress) return;

        // When the active account changes, reset to initial-load state so the
        // spinner is shown while the new account's locks are being fetched.
        if (prevAddressRef.current !== accountAddress) {
            prevAddressRef.current = accountAddress;
            setLocks([]);
            setSelected(null);
            initialLoadDone.current = false;
        }

        setLoading(true);
        setFetchError(null);
        setAvailability({});
        try {
            const [locksSettled, metaSettled, rateSettled] = await Promise.allSettled([
                sendMessage('get_locks_with_hotkeys', { address: accountAddress }),
                sendMessage('get_subnet_metadata', {}),
                sendMessage('get_unlock_rate', {}),
            ]);

            // Another account was chosen meanwhile: these are not its locks.
            if (prevAddressRef.current !== accountAddress) return;
            if (locksSettled.status === 'rejected') throw locksSettled.reason;

            if (metaSettled.status === 'rejected')
                debug('[locked-stake]', 'subnet metadata failed', errDetail(metaSettled.reason));
            if (rateSettled.status === 'rejected')
                debug('[locked-stake]', 'unlock rate failed', errDetail(rateSettled.reason));

            const metaMap = new Map<number, SubnetMeta>();
            if (metaSettled.status === 'fulfilled') {
                for (const m of metaSettled.value) metaMap.set(m.netuid, m);
            }

            const rows: LockRow[] = locksSettled.value.map((item) => {
                const meta = metaMap.get(item.netuid);
                return {
                    netuid: item.netuid,
                    lock: item.lock,
                    subnetName: meta?.name ?? `Subnet ${item.netuid}`,
                    tokenSymbol: meta?.tokenSymbol ?? `SN${item.netuid}`,
                    logoUrl: meta?.logoUrl ?? '',
                };
            });

            setLocks(rows);
            setUnlockRate(rateSettled.status === 'fulfilled' ? rateSettled.value.unlockRate : 0);

            const hotkeys = [...new Set(rows.map((r) => r.lock.hotkey).filter(Boolean))] as string[];
            if (hotkeys.length > 0) {
                try {
                    const names = await sendMessage('get_validator_names', { hotkeys });
                    if (prevAddressRef.current !== accountAddress) return;
                    setValidatorNames(names);
                } catch (err) {
                    debug('[locked-stake]', 'validator name resolution failed', errDetail(err));
                }
            }

            // Fire-and-forget: availability does not block spinner removal
            const requestAddress = accountAddress;
            latestAddressRef.current = requestAddress;
            sendMessage('get_stake_availability', { address: requestAddress })
                .then((r: Record<number, SubnetStakeAvailability>) => {
                    if (latestAddressRef.current === requestAddress) setAvailability(r);
                })
                .catch((err) => debug('[locked-stake]', 'availability load failed', errDetail(err)));
        } catch (err) {
            debug('[locked-stake]', 'fetch locks failed', errDetail(err));
            setFetchError(t('lockedStake.networkError'));
        } finally {
            if (prevAddressRef.current === accountAddress) {
                setLoading(false);
                initialLoadDone.current = true;
            }
        }
    }, [accountAddress]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    useEffect(() => {
        if (loading && locks.length === 0) {
            const timer = setTimeout(() => setShowSpinner(true), 300);
            return () => clearTimeout(timer);
        }
        setShowSpinner(false);
    }, [loading, locks.length]);

    const navigateToLockAction = useCallback(
        (mode: 'lock' | 'move' | 'toggle-perpetual', netuid?: number, hotkey?: string, perpetual?: boolean) => {
            lockActionMode.value = mode;
            lockNetuidPrefill.value = netuid ?? null;
            lockHotkeyPrefill.value = hotkey ?? null;
            lockPerpetualPrefill.value = perpetual ?? null;
            push('lock-action');
        },
        [],
    );

    const lockedAlpha = useCallback((lock: LockInfo): number => {
        return Number(BigInt(lock.lockedMassRao)) / Number(RAO_PER_TAO);
    }, []);

    return (
        <div class="screen-body">
            <Header title={t('lockedStake.title')} onBack={() => pop()} />

            <AccountPickerSection label={t('accountLabel')} sheetTitle={t('lockedStake.selectAccount')} />

            <div class="screen-content">
                {!initialLoadDone.current && loading && locks.length === 0 ? (
                    showSpinner ? (
                        <div class="center u-flex-1">
                            <OrbitSpinner />
                        </div>
                    ) : (
                        <div class="u-flex-1" />
                    )
                ) : locks.length === 0 ? (
                    <div class="center u-flex-1 u-flex-col u-gap-3 u-items-center u-text-center">
                        <LockIcon size={32} color="var(--text-3)" />
                        <span class="u-text-base u-role-display u-color-2">{t('lockedStake.empty')}</span>
                        <span class="u-text-sm u-color-3">{t('lockedStake.emptyHint')}</span>
                    </div>
                ) : (
                    <div class="list-group">
                        {locks.map((row) => (
                            <ListRowButton
                                key={`${row.netuid}-${row.lock.hotkey ?? ''}`}
                                onClick={() => setSelected(row)}
                            >
                                <SubnetIcon logoUrl={row.logoUrl} tokenSymbol={row.tokenSymbol} />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="u-text-base u-role-display u-truncate">{row.subnetName}</div>
                                    <div class="u-text-xs u-color-3 u-flex u-items-center u-gap-1">
                                        {row.lock.hotkey && (
                                            <>
                                                <Identicon address={row.lock.hotkey} size={14} />
                                                <span>
                                                    {validatorNames[row.lock.hotkey] ||
                                                        truncateMiddle(row.lock.hotkey, 6, 4)}
                                                </span>
                                            </>
                                        )}
                                        {!row.lock.hotkey && (
                                            <span>
                                                {t('lockedStake.subnet')} {row.netuid}
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div class="u-text-right u-flex-col u-items-end u-gap-1">
                                    <span class="u-text-sm u-role-amount u-nowrap">
                                        {maskedValue(balancesVisible, lockedAlpha(row.lock), null, false, 'tao', '')}{' '}
                                        {row.tokenSymbol}
                                    </span>
                                    <Badge variant="info">
                                        {row.lock.perpetual ? t('lockedStake.perpetual') : t('lockedStake.decaying')}
                                    </Badge>
                                </div>
                                <ChevronRightIcon size={14} color="var(--text-3)" />
                            </ListRowButton>
                        ))}
                    </div>
                )}
            </div>

            <div class="screen-footer">
                <Button variant="primary" fullWidth onClick={() => navigateToLockAction('lock')}>
                    {t('lockedStake.lockCta')}
                </Button>
            </div>

            <BottomSheet
                open={!!selected}
                onClose={() => setSelected(null)}
                title={selected ? `${t('lockedStake.detailTitle')}` : ''}
                subtitle={
                    selected ? `${t('lockedStake.subnet')} ${selected.netuid} · ${selected.subnetName}` : undefined
                }
                footer={
                    selected && (
                        <div class="u-flex-col u-gap-2">
                            <div class="u-text-sm u-color-3 u-text-center">
                                {canSign ? t('lockedStake.sheetCta') : t('common:execution.watchOnlyCannotSign')}
                            </div>
                            <div class="u-flex u-items-center u-gap-2">
                                <Button
                                    variant="secondary"
                                    fullWidth
                                    disabled={!canSign}
                                    onClick={() => {
                                        const row = selected;
                                        setSelected(null);
                                        navigateToLockAction('lock', row.netuid, row.lock.hotkey, row.lock.perpetual);
                                    }}
                                >
                                    {t('lockedStake.lockMore')}
                                </Button>
                                <Button
                                    variant="secondary"
                                    fullWidth
                                    disabled={!canSign}
                                    onClick={() => {
                                        const row = selected;
                                        setSelected(null);
                                        navigateToLockAction('move', row.netuid, row.lock.hotkey);
                                    }}
                                >
                                    {t('lockedStake.moveLock')}
                                </Button>
                            </div>
                            <Button
                                variant="secondary"
                                fullWidth
                                disabled={!canSign}
                                onClick={() => {
                                    const row = selected;
                                    setSelected(null);
                                    navigateToLockAction(
                                        'toggle-perpetual',
                                        row.netuid,
                                        row.lock.hotkey,
                                        row.lock.perpetual,
                                    );
                                }}
                            >
                                {selected.lock.perpetual ? t('lockedStake.setDecaying') : t('lockedStake.setPerpetual')}
                            </Button>
                        </div>
                    )
                }
            >
                {selected && (
                    <LockDetails
                        row={selected}
                        unlockRate={unlockRate}
                        balancesVisible={balancesVisible}
                        validatorNames={validatorNames}
                        availability={availability[selected.netuid] ?? null}
                    />
                )}
            </BottomSheet>

            <AlertSheet
                open={fetchError !== null && locks.length === 0}
                onClose={() => setFetchError(null)}
                tone="warning"
                title={t('lockedStake.fetchErrorTitle')}
                description={fetchError ?? ''}
                actions={[
                    { label: t('lockedStake.retry'), variant: 'primary', onClick: fetchData },
                    { label: t('common:dismiss'), variant: 'secondary', onClick: () => setFetchError(null) },
                ]}
            />
        </div>
    );
}

function LockDetails({
    row,
    unlockRate,
    balancesVisible,
    validatorNames,
    availability,
}: {
    row: LockRow;
    unlockRate: number;
    balancesVisible: boolean;
    validatorNames: Record<string, string>;
    availability: SubnetStakeAvailability | null;
}) {
    const { t } = useTranslation('lock');
    const alpha = Number(BigInt(row.lock.lockedMassRao)) / Number(RAO_PER_TAO);
    const conviction = formatConviction(row.lock.conviction);
    const decayDays = row.lock.perpetual ? null : Math.round(estimateDecayDays(unlockRate));
    const hotkeyDisplay = row.lock.hotkey
        ? validatorNames[row.lock.hotkey] || truncateMiddle(row.lock.hotkey, 8, 6)
        : null;
    const fmtRao = (rao: string) => (balancesVisible ? (formatTao(Number(rao) / Number(RAO_PER_TAO)) ?? '0') : '••••');

    return (
        <div class="u-flex-col u-gap-3">
            {row.lock.hotkey && (
                <DetailRow label={t('lockedStake.validator')}>
                    <div class="u-flex u-items-center u-gap-1">
                        <Identicon address={row.lock.hotkey} size={16} />
                        <span class="u-text-sm u-role-address">{hotkeyDisplay}</span>
                        <CopyButton text={row.lock.hotkey} ariaLabel={t('common:copyValidatorAddress')} size="sm" />
                    </div>
                </DetailRow>
            )}

            {availability && (
                <>
                    <DetailRow label={t('lockedStake.totalStake')}>
                        <span class="u-text-sm u-role-amount">
                            {fmtRao(availability.totalRao)} {row.tokenSymbol}
                        </span>
                    </DetailRow>
                    <DetailRow label={t('common:available')}>
                        <span class="u-text-sm u-role-address">
                            {fmtRao(availability.availableRao)} {row.tokenSymbol}
                        </span>
                    </DetailRow>
                </>
            )}

            <DetailRow label={t('common:locked')}>
                <span class="u-text-sm u-role-amount">
                    {maskedValue(balancesVisible, alpha, null, false, 'tao', '')} {row.tokenSymbol}
                </span>
            </DetailRow>

            <DetailRow label={t('lockedStake.conviction')}>
                <span class="u-text-sm u-role-address">
                    {conviction} {row.tokenSymbol}
                </span>
            </DetailRow>

            <DetailRow label={t('lockedStake.mode')}>
                <Badge variant="info">
                    {row.lock.perpetual ? t('lockedStake.perpetual') : t('lockedStake.decaying')}
                </Badge>
            </DetailRow>

            {decayDays !== null && (
                <DetailRow label={t('lockedStake.decay')}>
                    <span class="u-text-sm u-color-3">{t('lockedStake.decayHalfLifeDays', { days: decayDays })}</span>
                </DetailRow>
            )}

            <DetailRow label={t('lockedStake.lastUpdate')}>
                <span class="u-text-sm u-color-3 u-role-address">
                    {t('lockedStake.block')} #{row.lock.lastUpdate.toLocaleString()}
                </span>
            </DetailRow>
        </div>
    );
}

function DetailRow({ label, children }: { label: string; children: preact.ComponentChildren }) {
    return (
        <div class="u-flex u-justify-between u-items-center">
            <span class="u-text-sm u-color-3 u-uppercase">{label}</span>
            {children}
        </div>
    );
}
