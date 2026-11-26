import type { ComponentChildren } from 'preact';
import { useState, useEffect, useCallback, useMemo, useRef } from 'preact/hooks';
import { sendMessage } from '../../lib/api';
import { push } from '../../lib/navigate';
import { subnetDetailPrefill, walletState } from '../../lib/store';
import { useTranslation } from '../../../i18n/useTranslation';
import { SUBNET_PRICES_CURRENT_TTL_MS } from '../../../shared/constants';
import {
    DEFAULT_SUBNET_PRICE_PERIOD,
    SUBNET_PRICE_PERIODS,
    type SubnetChangeMap,
    type SubnetPricePeriod,
} from '../../../shared/subnet-discover';
import { SubnetIcon } from '../../components/SubnetIcon';
import { ChangeBadge } from '../../components/ChangeBadge';
import { Header } from '../../components/Header';
import { ContextMenuItemButton, ContextMenuSurface } from '../../components/ContextMenu';
import { Button, Input, OrbitSpinner } from '../../components/ui';
import { CheckIcon, SearchIcon, SortIcon } from '../../components/icons';
import { EcosystemIcon } from '../../components/EcosystemIcon';
import { FavoriteStarButton } from '../../components/FavoriteStarButton';
import { useFavoriteSubnets } from '../../lib/useFavoriteSubnets';
import { formatTaoAbbreviated, formatTaoPriceCompact } from '../../lib/format';
import { debug, errDetail } from '../../../shared/logger';
import type { SubnetDiscoverEntry } from '../../../shared/messages';
import { TOUR_TARGETS } from '../../tour/tourTargets';
import { ListRow, ListRowAction } from '../../components/SurfaceButton';

const DISCOVER_CACHE_TTL_MS = SUBNET_PRICES_CURRENT_TTL_MS;
const DISCOVER_RETRY_LIMIT = 2;
const DISCOVER_RETRY_DELAY_MS = 600;
const EMPTY_ENTRIES: SubnetDiscoverEntry[] = [];
const DISCOVER_SEARCH_INPUT_STYLE = { minHeight: 'unset' };
/** Room for the watchlist chip and the clear button sitting together in the suffix. */
const DISCOVER_SEARCH_WITH_FILTER_STYLE = { minHeight: 'unset', paddingRight: 'calc(var(--sp-4) + 130px)' };

type SubnetField = 'netuid' | 'name';
type DiscoverMetric = 'mcap' | 'emission' | 'taoIn' | 'volume';
type SortColumn = 'subnet' | 'metric' | 'price';
type SortDirection = 'asc' | 'desc';
type PriceMode = 'price' | SubnetPricePeriod;
type MenuKind = 'subnet' | 'metric' | 'price' | null;

interface DiscoverPreferences {
    subnetField: SubnetField;
    metric: DiscoverMetric;
    period: SubnetPricePeriod;
    priceMode: PriceMode;
    sortCol: SortColumn;
    sortDir: SortDirection;
    watchlistOnly: boolean;
    search: string;
}

const DEFAULT_DISCOVER_PREFERENCES: DiscoverPreferences = {
    subnetField: 'netuid',
    metric: 'mcap',
    period: DEFAULT_SUBNET_PRICE_PERIOD,
    priceMode: 'price',
    sortCol: 'metric',
    sortDir: 'desc',
    watchlistOnly: false,
    search: '',
};

const SUBNET_FIELD_OPTIONS: readonly SubnetField[] = ['netuid', 'name'];
const METRIC_OPTIONS: readonly DiscoverMetric[] = ['mcap', 'emission', 'taoIn', 'volume'];
const SORT_COLUMN_OPTIONS: readonly SortColumn[] = ['subnet', 'metric', 'price'];
const PRICE_MODE_OPTIONS: readonly PriceMode[] = ['price', ...SUBNET_PRICE_PERIODS];

let discoverCache: { genesisHash: string; data: SubnetDiscoverEntry[]; fetchedAt: number } | null = null;

function discoverPreferencesKey(genesisHash: string): string {
    return `discover_preferences_v2_${genesisHash}`;
}

export function Discover() {
    const { t, language } = useTranslation('discover');
    const genesisHash = walletState.value.network.genesisHash;
    const [entries, setEntries] = useState<SubnetDiscoverEntry[]>(() => getFreshCachedEntries(genesisHash));
    const [loading, setLoading] = useState(entries.length === 0);
    const [error, setError] = useState<string | null>(null);
    const [prefs, setPrefs] = useState<DiscoverPreferences>(DEFAULT_DISCOVER_PREFERENCES);
    const [openMenu, setOpenMenu] = useState<MenuKind>(null);
    const requestIdRef = useRef(0);
    const { hasFavorites, isFavorite, toggleFavorite } = useFavoriteSubnets(genesisHash);

    const persistPrefs = useCallback(
        (next: DiscoverPreferences) => {
            void chrome.storage.local
                .set({ [discoverPreferencesKey(genesisHash)]: next })
                .catch((err) => debug('[Discover]', 'save preferences failed', errDetail(err)));
        },
        [genesisHash],
    );

    const updatePrefs = useCallback(
        (updater: (current: DiscoverPreferences) => DiscoverPreferences) => {
            setPrefs((current) => {
                const next = updater(current);
                if (arePreferencesEqual(current, next)) return current;
                persistPrefs(next);
                return next;
            });
        },
        [persistPrefs],
    );

    // The query lives with the other list preferences, so returning to Discover shows the list the
    // user left rather than silently resetting it.
    const search = prefs.search;
    const setSearch = useCallback(
        (value: string) => updatePrefs((current) => ({ ...current, search: value })),
        [updatePrefs],
    );

    const fetchData = useCallback(
        async (
            retryCount = 0,
            silent = false,
            requestId = ++requestIdRef.current,
            priorityPeriod?: SubnetPricePeriod,
        ) => {
            try {
                for (let attempt = retryCount; ; attempt++) {
                    try {
                        const data = await sendMessage('get_subnet_discover', { priorityPeriod });
                        if (requestId !== requestIdRef.current || genesisHash !== walletState.value.network.genesisHash)
                            return;
                        discoverCache = { genesisHash, data: data.slice(), fetchedAt: Date.now() };
                        setEntries((current) => {
                            const merged = mergePhaseOneEntries(current, data);
                            return areEntriesEqual(current, merged) ? current : merged;
                        });
                        setError(null);
                        return;
                    } catch (err) {
                        debug('[Discover]', 'fetch failed', errDetail(err));
                        if (attempt < DISCOVER_RETRY_LIMIT) {
                            await new Promise<void>((r) => setTimeout(r, DISCOVER_RETRY_DELAY_MS));
                            if (requestId !== requestIdRef.current) return;
                            continue;
                        }
                        if (!silent && requestId === requestIdRef.current) {
                            setError(t('errorLoading'));
                        }
                        return;
                    }
                }
            } finally {
                if (requestId === requestIdRef.current) setLoading(false);
            }
        },
        [genesisHash, language],
    );

    const fetchRemainingPrices = useCallback(
        async (requestId: number) => {
            try {
                const remaining = await sendMessage('get_discover_remaining_prices');
                if (requestId !== requestIdRef.current || genesisHash !== walletState.value.network.genesisHash) return;
                setEntries((current) => mergeRemainingPrices(current, remaining));
                if (discoverCache && discoverCache.genesisHash === genesisHash) {
                    discoverCache.data = mergeRemainingPrices(discoverCache.data, remaining);
                }
            } catch (err) {
                debug('[Discover]', 'fetch remaining prices failed', errDetail(err));
            }
        },
        [genesisHash],
    );

    useEffect(() => {
        let cancelled = false;
        const requestId = ++requestIdRef.current;

        async function init() {
            let loadedPrefs = DEFAULT_DISCOVER_PREFERENCES;
            try {
                const result = await chrome.storage.local.get(discoverPreferencesKey(genesisHash));
                if (cancelled) return;
                loadedPrefs = parseDiscoverPreferences(result[discoverPreferencesKey(genesisHash)]);
                setPrefs((current) => (arePreferencesEqual(current, loadedPrefs) ? current : loadedPrefs));
            } catch (err) {
                debug('[Discover]', 'load preferences failed', errDetail(err));
            }

            if (cancelled) return;

            const priorityPeriod = getSelectedPeriod(loadedPrefs);
            const cached = getFreshCachedEntries(genesisHash);
            if (cached.length > 0) {
                setEntries((current) => (areEntriesEqual(current, cached) ? current : cached));
                setLoading(false);
                await fetchData(0, true, requestId, priorityPeriod);
            } else {
                setLoading(true);
                await fetchData(0, false, requestId, priorityPeriod);
            }

            if (requestId !== requestIdRef.current) return;
            void fetchRemainingPrices(requestId);
        }

        void init();
        return () => {
            cancelled = true;
        };
    }, [genesisHash, language, fetchData, fetchRemainingPrices]);

    const watchlistActive = prefs.watchlistOnly && hasFavorites;

    useEffect(() => {
        if (prefs.watchlistOnly && !hasFavorites) {
            updatePrefs((current) => ({ ...current, watchlistOnly: false }));
        }
    }, [prefs.watchlistOnly, hasFavorites, updatePrefs]);

    const filtered = useMemo(() => {
        let list = entries;
        if (watchlistActive) {
            list = list.filter((entry) => isFavorite(entry.netuid));
        }
        const q = search.trim().toLowerCase();
        if (!q) return list;
        return list.filter(
            (entry) =>
                entry.name.toLowerCase().includes(q) ||
                entry.tokenSymbol.toLowerCase().includes(q) ||
                String(entry.netuid).startsWith(q),
        );
    }, [entries, search, watchlistActive, isFavorite]);

    const sorted = useMemo(() => sortEntries(filtered, prefs), [filtered, prefs]);

    const selectedPeriod = getSelectedPeriod(prefs);

    function handleHeaderSort(sortCol: SortColumn) {
        updatePrefs((current) => ({
            ...current,
            sortCol,
            sortDir: current.sortCol === sortCol ? invertSortDir(current.sortDir) : 'desc',
        }));
    }

    function handleRowClick(entry: SubnetDiscoverEntry) {
        const selectedChangePct = entry.changePct[selectedPeriod];
        subnetDetailPrefill.value = {
            netuid: entry.netuid,
            priceTao: entry.priceTao,
            selectedChangePeriod: selectedPeriod,
            selectedChangePct,
            emissionPct: entry.emissionPct,
        };
        push('subnet-detail');
    }

    return (
        <div class="screen-body discover-page">
            <Header title={t('title')} dataTourId={TOUR_TARGETS.discover.overview} />

            {!loading && !error && entries.length > 0 && (
                <div class="u-mb-2 u-flex-shrink-0">
                    <Input
                        aria-label={t('searchPlaceholder')}
                        placeholder={t('searchPlaceholder')}
                        value={search}
                        onInput={(e: Event) => setSearch((e.target as HTMLInputElement).value)}
                        startIcon={<SearchIcon size={16} color="var(--text-3)" />}
                        style={hasFavorites ? DISCOVER_SEARCH_WITH_FILTER_STYLE : DISCOVER_SEARCH_INPUT_STYLE}
                        suffix={
                            /* Both controls share the suffix. They used to take turns there, which
                               made filtering the watchlist impossible while searching it. */
                            <>
                                {hasFavorites && (
                                    <button
                                        type="button"
                                        class={`badge ${watchlistActive ? 'badge--accent' : 'badge--outline'}`}
                                        aria-pressed={watchlistActive}
                                        onClick={() =>
                                            updatePrefs((current) => ({
                                                ...current,
                                                watchlistOnly: !current.watchlistOnly,
                                            }))
                                        }
                                    >
                                        {watchlistActive && <CheckIcon size={12} />}
                                        {t('watchlist.label')}
                                    </button>
                                )}
                                {search && (
                                    <button
                                        type="button"
                                        class="discover-clear-search"
                                        aria-label={t('clearSearch')}
                                        onClick={() => setSearch('')}
                                    >
                                        ×
                                    </button>
                                )}
                            </>
                        }
                        inputClass="u-text-sm u-w-full"
                    />
                </div>
            )}

            {!loading && !error && entries.length > 0 && (
                <div class="discover-table-header">
                    <div class="discover-table-header__cell discover-table-header__cell--star" />
                    <DiscoverColumnHeader
                        label={prefs.subnetField === 'netuid' ? t('col.subnetNum') : t('col.subnetName')}
                        active={prefs.sortCol === 'subnet'}
                        sortDir={prefs.sortDir}
                        menuKind="subnet"
                        openMenu={openMenu}
                        setOpenMenu={setOpenMenu}
                        ariaLabel={t('aria.openSubnetMenu')}
                        onSort={() => handleHeaderSort('subnet')}
                    >
                        {SUBNET_FIELD_OPTIONS.map((field) => (
                            <MenuItem
                                key={field}
                                selected={prefs.subnetField === field}
                                onClick={() => {
                                    updatePrefs((current) => ({
                                        ...current,
                                        subnetField: field,
                                        sortCol: 'subnet',
                                    }));
                                    setOpenMenu(null);
                                }}
                            >
                                {field === 'netuid' ? t('col.subnetNum') : t('col.subnetName')}
                            </MenuItem>
                        ))}
                    </DiscoverColumnHeader>
                    <DiscoverColumnHeader
                        label={t(`metric.${prefs.metric}`)}
                        active={prefs.sortCol === 'metric'}
                        sortDir={prefs.sortDir}
                        menuKind="metric"
                        openMenu={openMenu}
                        setOpenMenu={setOpenMenu}
                        ariaLabel={t('aria.openMetricMenu')}
                        onSort={() => handleHeaderSort('metric')}
                        align="right"
                    >
                        {METRIC_OPTIONS.map((metric) => (
                            <MenuItem
                                key={metric}
                                selected={prefs.metric === metric}
                                onClick={() => {
                                    updatePrefs((current) => ({
                                        ...current,
                                        metric,
                                        sortCol: 'metric',
                                    }));
                                    setOpenMenu(null);
                                }}
                            >
                                {t(`metric.${metric}`)}
                            </MenuItem>
                        ))}
                    </DiscoverColumnHeader>
                    <DiscoverColumnHeader
                        label={prefs.priceMode === 'price' ? t('priceHeader') : t(`period.${prefs.priceMode}`)}
                        active={prefs.sortCol === 'price'}
                        sortDir={prefs.sortDir}
                        menuKind="price"
                        openMenu={openMenu}
                        setOpenMenu={setOpenMenu}
                        ariaLabel={t('aria.openPriceMenu')}
                        onSort={() => handleHeaderSort('price')}
                        align="right"
                    >
                        {PRICE_MODE_OPTIONS.map((mode) => (
                            <MenuItem
                                key={mode}
                                selected={prefs.priceMode === mode}
                                onClick={() => {
                                    updatePrefs((current) => ({
                                        ...current,
                                        priceMode: mode,
                                        period: mode === 'price' ? current.period : mode,
                                        sortCol: 'price',
                                    }));
                                    setOpenMenu(null);
                                }}
                            >
                                {mode === 'price'
                                    ? t('priceHeader')
                                    : t('periodChange', { period: t(`period.${mode}`) })}
                            </MenuItem>
                        ))}
                    </DiscoverColumnHeader>
                </div>
            )}

            <div class="screen-content">
                {loading && (
                    <div class="center u-flex-1 u-gap-3">
                        <OrbitSpinner />
                        <p class="u-text-sm u-color-3">{t('loadingSubnets')}</p>
                    </div>
                )}
                {!loading && error && (
                    <div class="u-flex u-flex-col u-items-center u-justify-center u-gap-3 u-flex-1">
                        <p class="u-text-sm u-color-3">{t('errorLoading')}</p>
                        <Button variant="ghost" size="sm" onClick={() => void fetchData()}>
                            {t('tryAgain')}
                        </Button>
                    </div>
                )}
                {!loading && !error && entries.length === 0 && (
                    <div class="center u-flex-1 u-color-3 u-text-sm">
                        <span>{t('noSubnets')}</span>
                    </div>
                )}
                {!loading && !error && entries.length > 0 && (
                    <>
                        {sorted.length === 0 ? (
                            <div class="center u-flex-1 u-color-3 u-text-sm">
                                <span>{t('noSearchResults')}</span>
                            </div>
                        ) : (
                            <div class="list-group u-pb-2">
                                {sorted.map((entry) => (
                                    <ListRow key={entry.netuid} class="discover-row u-w-full u-text-left">
                                        <FavoriteStarButton
                                            netuid={entry.netuid}
                                            isFavorite={isFavorite(entry.netuid)}
                                            onToggle={toggleFavorite}
                                            size={14}
                                        />
                                        <ListRowAction
                                            class="discover-row__action"
                                            aria-label={entry.name}
                                            onClick={() => handleRowClick(entry)}
                                        >
                                            <div class="discover-row__subnet-cell">
                                                <SubnetIcon
                                                    logoUrl={entry.logoUrl ?? ''}
                                                    tokenSymbol={entry.tokenSymbol}
                                                />
                                                <div class="discover-row__subnet">
                                                    <div class="u-text-sm u-role-primary discover-row__name">
                                                        {entry.name}
                                                    </div>
                                                    <div class="u-text-xs u-color-3">
                                                        {t('subnetNumber', { netuid: entry.netuid })}
                                                    </div>
                                                </div>
                                            </div>
                                            <div class="discover-row__metric">
                                                {formatMetric(entry, prefs.metric, t)}
                                            </div>
                                            <div class="discover-row__price">
                                                <span class="u-text-sm u-role-medium">
                                                    {formatPrice(entry.priceTao, t)}
                                                </span>
                                                <ChangeBadge
                                                    value={entry.changePct[selectedPeriod]}
                                                    periodLabel={t(`period.${selectedPeriod}`)}
                                                />
                                            </div>
                                        </ListRowAction>
                                    </ListRow>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

function DiscoverColumnHeader({
    label,
    active,
    sortDir,
    menuKind,
    openMenu,
    setOpenMenu,
    ariaLabel,
    onSort,
    children,
    align,
}: {
    label: string;
    active: boolean;
    sortDir: SortDirection;
    menuKind: Exclude<MenuKind, null>;
    openMenu: MenuKind;
    setOpenMenu: (kind: MenuKind) => void;
    ariaLabel: string;
    onSort: () => void;
    children: ComponentChildren;
    align?: 'right';
}) {
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const isOpen = openMenu === menuKind;

    useEffect(() => {
        if (!isOpen) return;
        const close = (e: MouseEvent) => {
            if (menuRef.current?.contains(e.target as Node)) return;
            if (triggerRef.current?.contains(e.target as Node)) return;
            setOpenMenu(null);
        };
        const esc = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpenMenu(null);
        };
        const closeOnScrollOrResize = () => setOpenMenu(null);
        document.addEventListener('mousedown', close, true);
        document.addEventListener('keydown', esc);
        window.addEventListener('resize', closeOnScrollOrResize);
        const scrollRoot = document.querySelector('.discover-page .screen-content');
        scrollRoot?.addEventListener('scroll', closeOnScrollOrResize);
        return () => {
            document.removeEventListener('mousedown', close, true);
            document.removeEventListener('keydown', esc);
            window.removeEventListener('resize', closeOnScrollOrResize);
            scrollRoot?.removeEventListener('scroll', closeOnScrollOrResize);
        };
    }, [isOpen, setOpenMenu]);

    return (
        <div
            class={`discover-table-header__cell discover-table-header__cell--${menuKind}${
                align === 'right' ? ' discover-table-header__cell--right' : ''
            }`}
        >
            <button
                ref={triggerRef}
                type="button"
                class="column-header__sort-btn"
                aria-label={ariaLabel}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                data-active={isOpen || undefined}
                onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenu(isOpen ? null : menuKind);
                }}
            >
                <SortIcon size={16} />
            </button>
            <button type="button" class="discover-table-header__label" onClick={onSort}>
                {label}
            </button>
            <span
                class="discover-table-header__arrow"
                style={{ visibility: active ? 'visible' : 'hidden' }}
                aria-hidden="true"
            >
                <EcosystemIcon
                    name={sortDir === 'asc' ? 'sorted-up' : 'sorted-down'}
                    size={12}
                    color="currentColor"
                    strokeWidth={2}
                />
            </span>
            {isOpen && (
                <ContextMenuSurface
                    menuRef={menuRef}
                    class={`context-menu--discover context-menu--discover-${menuKind}`}
                    onDismiss={() => {
                        setOpenMenu(null);
                        triggerRef.current?.focus();
                    }}
                >
                    {children}
                </ContextMenuSurface>
            )}
        </div>
    );
}

function MenuItem({
    selected,
    onClick,
    children,
}: {
    selected: boolean;
    onClick: () => void;
    children: ComponentChildren;
}) {
    return (
        <ContextMenuItemButton
            role="menuitemradio"
            selected={selected}
            onClick={() => {
                onClick();
            }}
        >
            {children}
        </ContextMenuItemButton>
    );
}

function getFreshCachedEntries(genesisHash: string): SubnetDiscoverEntry[] {
    if (
        discoverCache &&
        discoverCache.genesisHash === genesisHash &&
        Date.now() - discoverCache.fetchedAt < DISCOVER_CACHE_TTL_MS
    ) {
        return discoverCache.data.slice();
    }
    return EMPTY_ENTRIES;
}

function parseDiscoverPreferences(value: unknown): DiscoverPreferences {
    if (!value || typeof value !== 'object') return DEFAULT_DISCOVER_PREFERENCES;
    const raw = value as Partial<DiscoverPreferences>;
    return {
        subnetField: SUBNET_FIELD_OPTIONS.includes(raw.subnetField as SubnetField)
            ? (raw.subnetField as SubnetField)
            : DEFAULT_DISCOVER_PREFERENCES.subnetField,
        metric: METRIC_OPTIONS.includes(raw.metric as DiscoverMetric)
            ? (raw.metric as DiscoverMetric)
            : DEFAULT_DISCOVER_PREFERENCES.metric,
        period: SUBNET_PRICE_PERIODS.includes(raw.period as SubnetPricePeriod)
            ? (raw.period as SubnetPricePeriod)
            : DEFAULT_DISCOVER_PREFERENCES.period,
        priceMode: PRICE_MODE_OPTIONS.includes(raw.priceMode as PriceMode)
            ? (raw.priceMode as PriceMode)
            : DEFAULT_DISCOVER_PREFERENCES.priceMode,
        sortCol: SORT_COLUMN_OPTIONS.includes(raw.sortCol as SortColumn)
            ? (raw.sortCol as SortColumn)
            : DEFAULT_DISCOVER_PREFERENCES.sortCol,
        sortDir: raw.sortDir === 'asc' || raw.sortDir === 'desc' ? raw.sortDir : DEFAULT_DISCOVER_PREFERENCES.sortDir,
        watchlistOnly:
            typeof raw.watchlistOnly === 'boolean' ? raw.watchlistOnly : DEFAULT_DISCOVER_PREFERENCES.watchlistOnly,
        // Preferences stored before the search was remembered simply have no key here, and each
        // field falls back on its own, so older objects keep loading unchanged.
        search: typeof raw.search === 'string' ? raw.search : DEFAULT_DISCOVER_PREFERENCES.search,
    };
}

function arePreferencesEqual(a: DiscoverPreferences, b: DiscoverPreferences): boolean {
    return (
        a.subnetField === b.subnetField &&
        a.metric === b.metric &&
        a.period === b.period &&
        a.priceMode === b.priceMode &&
        a.sortCol === b.sortCol &&
        a.sortDir === b.sortDir &&
        a.watchlistOnly === b.watchlistOnly &&
        a.search === b.search
    );
}

function areEntriesEqual(a: readonly SubnetDiscoverEntry[], b: readonly SubnetDiscoverEntry[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const left = a[i];
        const right = b[i];
        if (
            left.netuid !== right.netuid ||
            left.name !== right.name ||
            left.logoUrl !== right.logoUrl ||
            left.tokenSymbol !== right.tokenSymbol ||
            left.priceTao !== right.priceTao ||
            left.marketCapTao !== right.marketCapTao ||
            left.emissionPct !== right.emissionPct ||
            left.taoInPool !== right.taoInPool ||
            left.subnetVolume !== right.subnetVolume
        ) {
            return false;
        }
        for (const period of SUBNET_PRICE_PERIODS) {
            if (left.changePct[period] !== right.changePct[period]) return false;
        }
    }
    return true;
}

function sortEntries(entries: readonly SubnetDiscoverEntry[], prefs: DiscoverPreferences): SubnetDiscoverEntry[] {
    return entries.slice().sort((a, b) => {
        let result = 0;
        if (prefs.sortCol === 'subnet') {
            result =
                prefs.subnetField === 'netuid'
                    ? a.netuid - b.netuid
                    : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        } else if (prefs.sortCol === 'metric') {
            result = compareNullableNumbers(
                getMetricValue(a, prefs.metric),
                getMetricValue(b, prefs.metric),
                prefs.sortDir,
            );
        } else {
            const period = prefs.priceMode === 'price' ? prefs.period : prefs.priceMode;
            result =
                prefs.priceMode === 'price'
                    ? compareNullableNumbers(a.priceTao, b.priceTao, prefs.sortDir)
                    : compareNullableNumbers(a.changePct[period], b.changePct[period], prefs.sortDir);
        }
        return prefs.sortDir === 'asc' || prefs.sortCol !== 'subnet' ? result : -result;
    });
}

function compareNullableNumbers(a: number | null, b: number | null, direction: SortDirection): number {
    const aMissing = a === null || !Number.isFinite(a);
    const bMissing = b === null || !Number.isFinite(b);
    if (aMissing && bMissing) return 0;
    if (aMissing) return 1;
    if (bMissing) return -1;
    return direction === 'asc' ? a - b : b - a;
}

function getMetricValue(entry: SubnetDiscoverEntry, metric: DiscoverMetric): number | null {
    if (metric === 'mcap') return entry.marketCapTao;
    if (metric === 'emission') return entry.emissionPct;
    if (metric === 'volume') return entry.subnetVolume;
    return entry.taoInPool;
}

function formatMetric(entry: SubnetDiscoverEntry, metric: DiscoverMetric, t: (key: string) => string): string {
    const value = getMetricValue(entry, metric);
    if (value == null) return t('noPriceLabel');
    if (metric === 'emission') return `${value.toFixed(2)}%`;
    return `τ${formatTaoAbbreviated(value)}`;
}

function formatPrice(priceTao: number | null, t: (key: string) => string): string {
    if (priceTao === null) return t('noPriceLabel');
    const formatted = Math.abs(priceTao) >= 1_000 ? formatTaoAbbreviated(priceTao) : formatTaoPriceCompact(priceTao);
    return `τ${formatted}`;
}

function invertSortDir(dir: SortDirection): SortDirection {
    return dir === 'asc' ? 'desc' : 'asc';
}

function getSelectedPeriod(p: DiscoverPreferences): SubnetPricePeriod {
    return p.priceMode === 'price' ? p.period : p.priceMode;
}

function mergePhaseOneEntries(
    current: readonly SubnetDiscoverEntry[],
    fresh: readonly SubnetDiscoverEntry[],
): SubnetDiscoverEntry[] {
    if (current.length === 0) return fresh as SubnetDiscoverEntry[];
    const currentByNetuid = new Map(current.map((e) => [e.netuid, e]));
    let anyMerged = false;
    const result = fresh.map((entry) => {
        const existing = currentByNetuid.get(entry.netuid);
        if (!existing) return entry;
        let needsMerge = false;
        for (const period of SUBNET_PRICE_PERIODS) {
            if (entry.changePct[period] === null && existing.changePct[period] !== null) {
                needsMerge = true;
                break;
            }
        }
        if (!needsMerge) return entry;
        anyMerged = true;
        const mergedPct = { ...entry.changePct };
        for (const period of SUBNET_PRICE_PERIODS) {
            if (mergedPct[period] === null) mergedPct[period] = existing.changePct[period];
        }
        return { ...entry, changePct: mergedPct };
    });
    return anyMerged ? result : (fresh as SubnetDiscoverEntry[]);
}

function mergeRemainingPrices(
    entries: readonly SubnetDiscoverEntry[],
    remaining: Record<number, SubnetChangeMap>,
): SubnetDiscoverEntry[] {
    let anyChanged = false;
    const merged = entries.map((entry) => {
        const changes = remaining[entry.netuid];
        if (!changes) return entry;
        let entryChanged = false;
        const mergedPct = { ...entry.changePct };
        for (const period of SUBNET_PRICE_PERIODS) {
            const incoming = changes[period];
            if (incoming !== null && mergedPct[period] !== incoming) {
                mergedPct[period] = incoming;
                entryChanged = true;
            }
        }
        if (!entryChanged) return entry;
        anyChanged = true;
        return { ...entry, changePct: mergedPct };
    });
    return anyChanged ? merged : (entries as SubnetDiscoverEntry[]);
}
