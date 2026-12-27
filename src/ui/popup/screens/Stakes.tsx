/**
 * Popup screen: Staking Hub — actionable stake positions by subnet.
 *
 * Pattern: information BottomSheet + footer action bar with Buy/Sell/Swap.
 * Validator selection happens inside the staking wizard via ValidatorPicker.
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'preact/hooks';
import { activeAccount, walletState, showBalances, displayCurrency } from '../../lib/store';
import { openStakingEntry } from '../../lib/staking-navigation';
import { sendMessage } from '../../lib/api';
import { pollWhileVisible } from '../../lib/poll-while-visible';
import { Header } from '../../components/Header';
import { OrbitSpinner, Button, Identicon, Input, CopyButton, Badge, Tooltip } from '../../components/ui';
import { AccountPickerSection } from '../../components/AccountPickerSection';
import { BottomSheet } from '../../components/BottomSheet';
import { SubnetIcon } from '../../components/SubnetIcon';
import { ChevronRightIcon, HelpCircleIcon, CheckIcon } from '../../components/icons';
import { pop, push } from '../../lib/navigate';
import { useSplitView } from '../../lib/ui-mode';
import { maskedValue } from '../../lib/balance-display';
import { formatTao, formatAmount, truncateMiddle, formatFiatWithSymbol } from '../../lib/format';
import {
    RAO_PER_TAO,
    ALPHA_SYMBOL,
    STAKING_ACCOUNT_FILTERS_KEY,
    STAKING_POSITIONS_FILTERS_KEY,
    PICKER_FILTER_TTL_MS,
} from '../../../shared/constants';
import { isDustPosition } from './stake/stakeHelpers';
import type {
    StakePositionsResult,
    StakePositionEntry,
    SubnetMeta,
    SubnetStakeAvailability,
    PortfolioAccountEntry,
} from '../../../shared/types';
import type { StakingFormOperation } from '../../../shared/staking-transaction-routes';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { i18n } from '../../../i18n';
import { ListRowButton } from '../../components/SurfaceButton';

const POLL_INTERVAL_MS = 30_000;

interface AggregatedPosition {
    netuid: number;
    totalAlpha: number;
    totalTaoValue: number | null;
    entries: StakePositionEntry[];
    subnetName: string;
    tokenSymbol: string;
    logoUrl: string;
    availability: SubnetStakeAvailability | null;
}

function aggregatePositions(
    positions: StakePositionEntry[],
    metaMap: Map<number, SubnetMeta>,
    availability: Record<number, SubnetStakeAvailability>,
    subnetLabel: string,
): AggregatedPosition[] {
    const byNetuid = new Map<number, StakePositionEntry[]>();
    for (const pos of positions) {
        const group = byNetuid.get(pos.netuid) ?? [];
        group.push(pos);
        byNetuid.set(pos.netuid, group);
    }

    const result: AggregatedPosition[] = [];
    for (const [netuid, entries] of byNetuid) {
        const meta = metaMap.get(netuid);
        let totalAlpha = 0;
        let totalTaoValue: number | null = 0;
        for (const e of entries) {
            totalAlpha += e.alphaAmount;
            if (totalTaoValue !== null && e.taoValue !== null) {
                totalTaoValue += e.taoValue;
            } else {
                totalTaoValue = null;
            }
        }
        result.push({
            netuid,
            totalAlpha,
            totalTaoValue,
            entries,
            subnetName: meta?.name ?? `${subnetLabel} ${netuid}`,
            tokenSymbol: meta?.tokenSymbol || ALPHA_SYMBOL,
            logoUrl: meta?.logoUrl ?? '',
            availability: availability[netuid] ?? null,
        });
    }

    return result.sort((a, b) => a.netuid - b.netuid);
}

export function Stakes() {
    const { t } = useTranslation('staking');
    const account = activeAccount.value;
    const { rpcEndpoint } = walletState.value.network;
    /** The home beside already names the account, and lets choose another. */
    const isAccountBeside = useSplitView();
    const [result, setResult] = useState<StakePositionsResult | null>(null);
    const [subnetMeta, setSubnetMeta] = useState<Map<number, SubnetMeta>>(new Map());
    const [availability, setAvailability] = useState<Record<number, SubnetStakeAvailability>>({});
    const [validatorNames, setValidatorNames] = useState<Record<string, string>>({});
    const [loading, setLoading] = useState(true);
    const [selectedPosition, setSelectedPosition] = useState<AggregatedPosition | null>(null);
    const [search, setSearch] = useState('');
    const [accountSummaries, setAccountSummaries] = useState<PortfolioAccountEntry[]>([]);
    const [pickerSearch, setPickerSearch] = useState('');
    const [filterBalance, setFilterBalance] = useState(false);
    const [filterStaked, setFilterStaked] = useState(false);
    // Dust is hidden until the holder asks for it: the actions offered for it would be refused.
    const [skipDust, setSkipDust] = useState(true);

    useEffect(() => {
        chrome.storage.local.get(STAKING_ACCOUNT_FILTERS_KEY).then((result) => {
            const cached = result[STAKING_ACCOUNT_FILTERS_KEY] as
                { filterBalance: boolean; filterStaked: boolean; savedAt: number } | undefined;
            if (cached && Date.now() - cached.savedAt < PICKER_FILTER_TTL_MS) {
                setFilterBalance(!!cached.filterBalance);
                setFilterStaked(!!cached.filterStaked);
            }
        });
        // A preference rather than a transient filter, so this one is not aged out.
        chrome.storage.local.get(STAKING_POSITIONS_FILTERS_KEY).then((result) => {
            const cached = result[STAKING_POSITIONS_FILTERS_KEY] as { skipDust?: boolean } | undefined;
            if (cached && typeof cached.skipDust === 'boolean') setSkipDust(cached.skipDust);
        });
    }, []);

    const fetchData = useCallback(
        (silent: boolean) => {
            if (!account) return;
            if (!silent) setLoading(true);

            const positionsReq = sendMessage('get_stake_positions', { address: account.address });
            const metaReq = sendMessage('get_subnet_metadata', {}).catch(() => []);
            const availReq = sendMessage('get_stake_availability', { address: account.address }).catch(() => ({}));

            let cancelled = false;

            Promise.all([positionsReq, metaReq, availReq])
                .then(async ([posRes, metaRes, availRes]) => {
                    if (cancelled) return;
                    setResult(posRes);
                    const map = new Map<number, SubnetMeta>();
                    for (const m of metaRes) map.set(m.netuid, m);
                    setSubnetMeta(map);
                    setAvailability(availRes);

                    const hotkeys = [...new Set(posRes.positions.map((p) => p.hotkey))];
                    if (hotkeys.length > 0) {
                        try {
                            const names = await sendMessage('get_validator_names', { hotkeys });
                            if (!cancelled) setValidatorNames(names);
                        } catch (err) {
                            debug('[Stakes]', 'validator name resolution failed', errDetail(err));
                        }
                    }
                })
                .catch((err) => {
                    if (cancelled) return;
                    debug('[Stakes]', 'fetch failed', errDetail(err));
                    if (!silent) {
                        setResult({
                            address: account.address,
                            positions: [],
                            taoPriceInFiat: null,
                            fiatCurrency: '',
                            fetchedAt: Date.now(),
                            error: t('positions.error'),
                        });
                    }
                })
                .finally(() => {
                    if (!cancelled && !silent) setLoading(false);
                });

            return () => {
                cancelled = true;
            };
        },
        [account?.address, rpcEndpoint],
    );

    const cancelRef = useRef<(() => void) | undefined>();

    useEffect(() => {
        cancelRef.current?.();
        setSelectedPosition(null);
        cancelRef.current = fetchData(false);
        const stopPolling = pollWhileVisible(() => {
            cancelRef.current?.();
            cancelRef.current = fetchData(true);
        }, POLL_INTERVAL_MS);
        return () => {
            cancelRef.current?.();
            stopPolling();
        };
    }, [fetchData]);

    const balancesVisible = showBalances.value;
    const mode = displayCurrency.value;

    const subnetLabel = t('positions.subnet');
    const aggregated = useMemo(
        () => (result ? aggregatePositions(result.positions, subnetMeta, availability, subnetLabel) : []),
        [result, subnetMeta, availability, subnetLabel],
    );

    const grandTotalTao = useMemo(
        () =>
            aggregated.reduce<number | null>((sum, a) => {
                if (sum === null || a.totalTaoValue === null) return null;
                return sum + a.totalTaoValue;
            }, 0),
        [aggregated],
    );

    // The chain's own minimum, read from runtime metadata by the backend.
    // Null until the backend has read the constant, and null means no dust rule: an unknown
    // minimum must never hide holdings.
    const minStakeRao = walletState.value.minStakeRao ?? null;
    const taoPriceInFiat = result && (result.taoPriceInFiat ?? walletState.value.taoPriceInFiat);
    const entryIsDust = useCallback((entry: StakePositionEntry) => isDustPosition(entry, minStakeRao), [minStakeRao]);
    const hideEntry = useCallback(
        (entry: StakePositionEntry) => skipDust && entryIsDust(entry),
        [skipDust, entryIsDust],
    );
    // A position is dust only when nothing under it is worth a row, so a position that is listed
    // always has an entry left to show.
    const positionIsDust = useCallback(
        (entries: StakePositionEntry[]) => entries.length > 0 && entries.every(entryIsDust),
        [entryIsDust],
    );

    // What the sheet lists, and therefore what its actions may assume about the holder's choice.
    // A sheet already open never empties: the minimum can arrive from the chain while it is up,
    // and a breakdown with a heading and no rows is exactly what this filter exists to avoid.
    const selectedEntries = useMemo(() => {
        if (!selectedPosition) return [];
        const shown = selectedPosition.entries.filter((e) => !hideEntry(e));
        return shown.length > 0 ? shown : selectedPosition.entries;
    }, [selectedPosition, hideEntry]);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        const withoutDust = skipDust ? aggregated.filter((a) => !positionIsDust(a.entries)) : aggregated;
        if (!q) return withoutDust;
        return withoutDust.filter(
            (a) =>
                a.subnetName.toLowerCase().includes(q) ||
                String(a.netuid).includes(q) ||
                a.tokenSymbol.toLowerCase().includes(q),
        );
    }, [aggregated, search, skipDust, positionIsDust]);

    const navigateToStakeAction = useCallback(
        (operation: StakingFormOperation, netuid?: number, hotkey?: string) =>
            openStakingEntry({ operation, netuid, hotkey, navigation: 'preserve-history' }),
        [],
    );

    const fetchAccountSummaries = useCallback(() => {
        const addresses = walletState.value.accounts.map((a) => a.address);
        if (addresses.length === 0) return;
        sendMessage('get_portfolio_aggregate', { addresses })
            .then((res) => setAccountSummaries(res.accounts))
            .catch((err) => debug('[Stakes]', 'portfolio aggregate failed', errDetail(err)));
    }, []);

    const handlePickerOpen = useCallback(() => {
        setPickerSearch('');
        fetchAccountSummaries();
    }, [fetchAccountSummaries]);

    const renderAccountTrailing = useCallback(
        (acc: { address: string }) => {
            const entry = accountSummaries.find((e) => e.address === acc.address);
            if (!entry) return <span class="u-text-xs u-color-3">—</span>;
            return (
                <div class="u-flex u-flex-col u-items-end u-text-xs u-gap-0">
                    <span>
                        {i18n.t('common:balance')}: {entry.available != null ? `${formatTao(entry.available)} τ` : '—'}
                    </span>
                    <span class="u-color-3">
                        {i18n.t('common:stake')}: {entry.staked != null ? `${formatTao(entry.staked)} τ` : '—'}
                    </span>
                </div>
            );
        },
        [accountSummaries],
    );

    const filterPickerAccounts = useCallback(
        (acc: { address: string; label: string }) => {
            if (pickerSearch.trim()) {
                const q = pickerSearch.toLowerCase();
                if (!acc.label.toLowerCase().includes(q) && !acc.address.toLowerCase().includes(q)) {
                    return false;
                }
            }
            if (filterBalance || filterStaked) {
                if (accountSummaries.length === 0) return true;
                const entry = accountSummaries.find((e) => e.address === acc.address);
                if (filterBalance && !(entry && entry.available != null && entry.available > 0)) return false;
                if (filterStaked && !(entry && entry.staked != null && entry.staked > 0)) return false;
            }
            return true;
        },
        [pickerSearch, filterBalance, filterStaked, accountSummaries],
    );

    const renderPickerSheetHeader = useCallback(
        () => (
            <div class="u-sheet-sticky-top u-pb-2">
                <Input
                    placeholder={i18n.t('accounts:searchPlaceholder')}
                    value={pickerSearch}
                    onInput={(e: Event) => setPickerSearch((e.target as HTMLInputElement).value)}
                    inputClass="u-py-2"
                    suffix={
                        <div class="u-flex u-flex-col u-gap-1">
                            <button
                                type="button"
                                class={`badge ${filterBalance ? 'badge--accent' : 'badge--outline'}`}
                                onClick={() => {
                                    setFilterBalance((v) => {
                                        const next = !v;
                                        chrome.storage.local.set({
                                            [STAKING_ACCOUNT_FILTERS_KEY]: {
                                                filterBalance: next,
                                                filterStaked,
                                                savedAt: Date.now(),
                                            },
                                        });
                                        return next;
                                    });
                                }}
                            >
                                {filterBalance && <CheckIcon size={10} color="var(--accent)" />}
                                {t('common:balance')}
                            </button>
                            <button
                                type="button"
                                class={`badge ${filterStaked ? 'badge--accent' : 'badge--outline'}`}
                                onClick={() => {
                                    setFilterStaked((v) => {
                                        const next = !v;
                                        chrome.storage.local.set({
                                            [STAKING_ACCOUNT_FILTERS_KEY]: {
                                                filterBalance,
                                                filterStaked: next,
                                                savedAt: Date.now(),
                                            },
                                        });
                                        return next;
                                    });
                                }}
                            >
                                {filterStaked && <CheckIcon size={10} color="var(--accent)" />}
                                {t('picker.staked')}
                            </button>
                        </div>
                    }
                />
            </div>
        ),
        [pickerSearch, filterBalance, filterStaked, t],
    );

    return (
        <div class="screen-body">
            <Header title={t('positions.title')} onBack={() => pop()} />

            {!isAccountBeside && (
                <AccountPickerSection
                    label={t('form.accountLabel')}
                    sheetTitle={t('positions.selectAccount')}
                    class="u-mt-2"
                    hideBadges
                    onOpen={handlePickerOpen}
                    renderTrailing={renderAccountTrailing}
                    renderSheetHeader={renderPickerSheetHeader}
                    filterAccounts={filterPickerAccounts}
                />
            )}

            {!loading && !result?.error && aggregated.length > 0 && (
                <div class="u-mb-2" style={{ flexShrink: 0 }}>
                    <Input
                        placeholder={t('positions.searchPlaceholder')}
                        value={search}
                        onInput={(e: Event) => setSearch((e.target as HTMLInputElement).value)}
                        inputClass="u-py-2"
                        suffix={
                            <button
                                type="button"
                                class={`badge ${skipDust ? 'badge--accent' : 'badge--outline'}`}
                                aria-pressed={skipDust}
                                onClick={() => {
                                    setSkipDust((v) => {
                                        const next = !v;
                                        chrome.storage.local.set({
                                            [STAKING_POSITIONS_FILTERS_KEY]: { skipDust: next, savedAt: Date.now() },
                                        });
                                        return next;
                                    });
                                }}
                            >
                                {skipDust && <CheckIcon size={10} color="var(--accent)" />}
                                {t('positions.skipDust')}
                            </button>
                        }
                    />
                </div>
            )}

            <div class="screen-content">
                {loading ? (
                    <div class="center u-flex-1">
                        <OrbitSpinner />
                    </div>
                ) : result?.error ? (
                    <div class="center u-flex-1 u-color-3 u-text-sm">{result.error}</div>
                ) : aggregated.length === 0 ? (
                    <div class="center u-flex-1 u-color-3 u-text-sm">
                        <span>{t('positions.noStakes')}</span>
                    </div>
                ) : filtered.length === 0 ? (
                    <div class="center u-flex-1 u-color-3 u-text-sm">
                        <span>{search.trim() ? t('positions.noMatches') : t('positions.onlyDust')}</span>
                    </div>
                ) : (
                    <>
                        <div class="list-group">
                            {filtered.map((agg) => (
                                <StakeRow
                                    key={agg.netuid}
                                    position={agg}
                                    balancesVisible={balancesVisible}
                                    mode={mode}
                                    taoPriceInFiat={taoPriceInFiat}
                                    fiatCurrency={result!.fiatCurrency}
                                    onClick={() => setSelectedPosition(agg)}
                                />
                            ))}
                        </div>
                        <div class="u-pt-2 u-flex-col u-gap-2">
                            <div class="u-flex u-justify-between u-items-baseline">
                                <span class="u-text-sm u-role-primary u-uppercase">{t('positions.totalTaoValue')}</span>
                                <span class="u-text-sm u-role-amount">
                                    {grandTotalTao === null
                                        ? '—'
                                        : maskedValue(balancesVisible, grandTotalTao, null, false, 'tao', '', true)}
                                </span>
                            </div>
                            {taoPriceInFiat && balancesVisible && grandTotalTao !== null && (
                                <div class="u-text-right">
                                    <span class="u-text-xs u-color-3 u-role-address">
                                        {formatFiatWithSymbol(grandTotalTao, taoPriceInFiat, result!.fiatCurrency)}
                                    </span>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>

            {!loading && (
                <div class="screen-footer">
                    <Button fullWidth variant="trade-buy" onClick={() => navigateToStakeAction('stake')}>
                        {t('positions.buyStakeCta')}
                    </Button>
                </div>
            )}

            <BottomSheet
                open={!!selectedPosition}
                onClose={() => setSelectedPosition(null)}
                title={selectedPosition ? `${t('positions.sheetTitlePrefix')} ${selectedPosition.subnetName}` : ''}
                subtitle={selectedPosition ? `${t('positions.subnet')} ${selectedPosition.netuid}` : undefined}
                footer={
                    selectedPosition && (
                        <div class="u-flex-col u-gap-2">
                            <div class="u-text-sm u-color-3 u-text-center">{t('positions.sheetCta')}</div>
                            <div class="u-flex u-items-center u-gap-2">
                                <Button
                                    variant="trade-buy"
                                    fullWidth
                                    onClick={() => {
                                        setSelectedPosition(null);
                                        navigateToStakeAction('stake', selectedPosition.netuid);
                                    }}
                                >
                                    {t('tab.buy')}
                                </Button>
                                <Button
                                    variant="trade-sell"
                                    fullWidth
                                    onClick={() => {
                                        const hotkey =
                                            selectedEntries.length === 1 ? selectedEntries[0].hotkey : undefined;
                                        setSelectedPosition(null);
                                        navigateToStakeAction('unstake', selectedPosition.netuid, hotkey);
                                    }}
                                >
                                    {t('tab.sell')}
                                </Button>
                                <Button
                                    variant="secondary"
                                    fullWidth
                                    onClick={() => {
                                        const hotkey =
                                            selectedEntries.length === 1 ? selectedEntries[0].hotkey : undefined;
                                        setSelectedPosition(null);
                                        navigateToStakeAction('swap', selectedPosition.netuid, hotkey);
                                    }}
                                >
                                    {t('tab.swap')}
                                </Button>
                            </div>
                            <Button
                                variant="secondary"
                                fullWidth
                                onClick={() => {
                                    const hotkey = selectedEntries.length === 1 ? selectedEntries[0].hotkey : undefined;
                                    setSelectedPosition(null);
                                    navigateToStakeAction('transfer', selectedPosition.netuid, hotkey);
                                }}
                            >
                                {t('tab.transfer')}
                            </Button>
                            <Button
                                variant="secondary"
                                fullWidth
                                onClick={() => {
                                    setSelectedPosition(null);
                                    push('locked-stake');
                                }}
                            >
                                {t('positions.lock')}
                            </Button>
                        </div>
                    )
                }
            >
                {selectedPosition && (
                    <StakeDetails
                        position={selectedPosition}
                        visibleEntries={selectedEntries}
                        balancesVisible={balancesVisible}
                        mode={mode}
                        taoPriceInFiat={taoPriceInFiat}
                        fiatCurrency={result?.fiatCurrency ?? ''}
                        names={validatorNames}
                    />
                )}
            </BottomSheet>
        </div>
    );
}

interface StakeRowProps {
    position: AggregatedPosition;
    balancesVisible: boolean;
    mode: 'tao' | 'fiat';
    taoPriceInFiat: number | null;
    fiatCurrency: string;
    onClick: () => void;
}

function StakeRow({ position, balancesVisible, mode, taoPriceInFiat, fiatCurrency, onClick }: StakeRowProps) {
    const { t } = useTranslation('staking');
    const { netuid, totalAlpha, totalTaoValue, subnetName, tokenSymbol, logoUrl, availability: avail } = position;
    const alphaDisplay = balancesVisible ? (formatTao(totalAlpha) ?? '0') : '••••';
    const hasLock = avail != null && avail.lockedRao !== '0';

    return (
        <ListRowButton onClick={onClick} aria-label={`${subnetName} SN${netuid}`}>
            <SubnetIcon logoUrl={logoUrl} tokenSymbol={tokenSymbol} />
            <div class="u-flex-1 u-min-w-0">
                <div class="u-text-base u-role-display">{subnetName}</div>
                <div class="u-text-xs u-color-3 u-flex u-items-center u-gap-1">
                    <span>SN{netuid}</span>
                    {hasLock && <Badge variant="warning">{t('common:locked')}</Badge>}
                </div>
            </div>
            <div class="u-text-right">
                <div class="u-text-sm u-role-amount u-nowrap">
                    {alphaDisplay} {tokenSymbol}
                </div>
                <div class="u-text-xs u-color-3 u-role-address u-nowrap">
                    {totalTaoValue === null
                        ? '—'
                        : maskedValue(balancesVisible, totalTaoValue, taoPriceInFiat, false, mode, fiatCurrency, true)}
                </div>
            </div>
            <ChevronRightIcon size={14} color="var(--text-3)" />
        </ListRowButton>
    );
}

interface StakeDetailsProps {
    /** The entries the screen resolved, so the sheet and its actions cannot disagree. */
    visibleEntries: StakePositionEntry[];
    position: AggregatedPosition;
    balancesVisible: boolean;
    mode: 'tao' | 'fiat';
    taoPriceInFiat: number | null;
    fiatCurrency: string;
    names: Record<string, string>;
}

function StakeDetails({
    position,
    visibleEntries,
    balancesVisible,
    mode,
    taoPriceInFiat,
    fiatCurrency,
    names,
}: StakeDetailsProps) {
    const { t } = useTranslation('staking');
    const { totalAlpha, totalTaoValue, tokenSymbol, availability: avail } = position;
    // The totals above stay whole: they are what the holder owns. Only the breakdown is filtered.
    const hasLock = avail != null && avail.lockedRao !== '0';
    const fmtAlpha = (rao: string) => (balancesVisible ? (formatTao(Number(rao) / RAO_PER_TAO) ?? '0') : '••••');

    return (
        <div class="u-flex-col u-gap-3">
            {/* Summary metrics */}
            <div class="u-flex-col u-gap-1">
                <div class="u-flex u-justify-between u-text-sm">
                    <span class="u-color-3 u-uppercase">{t('positions.total')}</span>
                    <span class="u-role-primary">
                        {balancesVisible ? (formatTao(totalAlpha) ?? '0') : '••••'} {tokenSymbol}
                    </span>
                </div>
                <div class="u-flex u-justify-between u-text-sm">
                    <span class="u-color-3 u-uppercase">{t('positions.taoValue')}</span>
                    <span class="u-role-primary">
                        {totalTaoValue === null
                            ? '—'
                            : maskedValue(
                                  balancesVisible,
                                  totalTaoValue,
                                  taoPriceInFiat,
                                  false,
                                  mode,
                                  fiatCurrency,
                                  true,
                              )}
                    </span>
                </div>
                {hasLock && avail && (
                    <div class="u-pt-2 u-mt-1 u-flex-col u-gap-1">
                        <div class="u-flex u-justify-between u-text-sm">
                            <span class="u-color-3 u-uppercase">{t('common:available')}</span>
                            <span>
                                {fmtAlpha(avail.availableRao)} {tokenSymbol}
                            </span>
                        </div>
                        <div class="u-flex u-justify-between u-text-sm">
                            <span class="u-color-warning u-uppercase u-flex u-items-center u-gap-1">
                                {t('common:locked')}
                                <Tooltip
                                    text={t('positions.lockedTooltip')}
                                    content={
                                        <div class="u-flex-col u-gap-1">
                                            <div class="u-flex u-justify-between u-gap-3">
                                                <span class="u-color-3">{t('positions.total')}</span>
                                                <span class="u-role-address">
                                                    {fmtAlpha(avail.totalRao)} {tokenSymbol}
                                                </span>
                                            </div>
                                            <div class="u-flex u-justify-between u-gap-3">
                                                <span class="u-color-3">{t('common:available')}</span>
                                                <span class="u-role-address">
                                                    {fmtAlpha(avail.availableRao)} {tokenSymbol}
                                                </span>
                                            </div>
                                            <div class="u-flex u-justify-between u-gap-3">
                                                <span class="u-color-3">{t('common:locked')}</span>
                                                <span class="u-role-address">
                                                    {fmtAlpha(avail.lockedRao)} {tokenSymbol}
                                                </span>
                                            </div>
                                            <div class="u-color-3 u-mt-1">{t('positions.lockedTooltip')}</div>
                                        </div>
                                    }
                                    position="top"
                                >
                                    <HelpCircleIcon size={13} color="var(--text-3)" />
                                </Tooltip>
                            </span>
                            <span class="u-color-warning u-role-primary">
                                {fmtAlpha(avail.lockedRao)} {tokenSymbol}
                            </span>
                        </div>
                    </div>
                )}
            </div>

            {/* Validator breakdown */}
            <div class="u-flex-col u-gap-1">
                <div class="section-label">{t('positions.validators')}</div>
                <div class="list-group">
                    {visibleEntries.map((e) => {
                        const name = names[e.hotkey] || '';
                        return (
                            <div key={e.hotkey} class="list-row" data-surface="row" data-interactive="false">
                                <Identicon address={e.hotkey} size={24} />
                                <div class="u-flex-1 u-min-w-0">
                                    {name ? (
                                        <>
                                            <div class="u-text-sm u-role-primary u-truncate">{name}</div>
                                            <div class="u-flex u-items-center u-gap-1">
                                                <span class="u-text-sm u-color-3">
                                                    {truncateMiddle(e.hotkey, 6, 4)}
                                                </span>
                                                <CopyButton
                                                    text={e.hotkey}
                                                    ariaLabel={t('common:copyValidatorAddress')}
                                                    size="sm"
                                                />
                                            </div>
                                        </>
                                    ) : (
                                        <div class="u-flex u-items-center u-gap-1">
                                            <span class="u-text-sm u-role-primary">
                                                {truncateMiddle(e.hotkey, 8, 6)}
                                            </span>
                                            <CopyButton
                                                text={e.hotkey}
                                                ariaLabel={t('common:copyValidatorAddress')}
                                                size="sm"
                                            />
                                        </div>
                                    )}
                                </div>
                                <div class="u-text-right">
                                    <div class="value-amount u-nowrap">
                                        {balancesVisible ? formatAmount(e.alphaAmount) : '••••'} {tokenSymbol}
                                    </div>
                                    {e.taoValue !== null && (
                                        <div class="value-amount u-color-3 u-nowrap">
                                            {maskedValue(
                                                balancesVisible,
                                                e.taoValue,
                                                taoPriceInFiat,
                                                false,
                                                mode,
                                                fiatCurrency,
                                                true,
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
