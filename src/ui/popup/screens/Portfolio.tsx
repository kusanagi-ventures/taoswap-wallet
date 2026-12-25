import { useState, useEffect, useMemo } from 'preact/hooks';
import { walletState, showBalances, toggleShowBalances, selectAccount, activeAccount } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { pollWhileVisible } from '../../lib/poll-while-visible';
import { Header } from '../../components/Header';
import { ContextMenu, type ContextMenuItem } from '../../components/ContextMenu';
import { Identicon, OrbitSpinner, Tooltip, Badge } from '../../components/ui';
import { PieChartIcon, EyeIcon, EyeOffIcon } from '../../components/icons';
import { formatTao, formatFiat, formatFiatWithSymbol, truncateMiddle } from '../../lib/format';
import { switchTab, push } from '../../lib/navigate';

import { isMultisig } from '../../../shared/types';
import { DEFAULT_FIAT_CURRENCY } from '../../../shared/constants';
import type { PortfolioAggregate, PortfolioAccountEntry } from '../../../shared/types';
import { accountTotalTao } from '../../../shared/account-total';
import { lendingValueTao, mayHoldLending } from '../../../shared/lending';
import { FINNEY_GENESIS_HASH } from '../../../shared/constants';
import { taoswapPortfolioUrl } from '../../../shared/links';
import { openTaoswapPortfolio } from '../../lib/external-links';
import { keepLastFigures } from '../../lib/last-figures';
import { mayHoldFunds } from '../../lib/multisig-delete';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { resolveTranslation } from '../../../i18n/resolve-translation';
import { ListRow, ListRowAction } from '../../components/SurfaceButton';

const isPopup = typeof window !== 'undefined' && window.location.pathname.includes('/ui/popup/');

const REFRESH_MS = 30_000;

/** Adds figures up, null as soon as one is unknown. */
function sumOf(values: Array<number | null>): number | null {
    return values.reduce((sum, value) => (sum === null || value === null ? null : sum + value), 0);
}

export function Portfolio() {
    const { t } = useTranslation('home');
    const state = walletState.value;
    const balancesVisible = showBalances.value;
    const isFinney = state.network.genesisHash === FINNEY_GENESIS_HASH;
    // Default the multisig filter on when arriving with a multisig active (e.g. from
    // its detail card), so the account the user came from is not hidden.
    const [includeMultisig, setIncludeMultisig] = useState(() => {
        const account = activeAccount.value;
        return account ? isMultisig(account) : false;
    });
    const [showZero, setShowZero] = useState(false);
    const [data, setData] = useState<PortfolioAggregate | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [menuOpen, setMenuOpen] = useState(false);

    const allAccounts = useMemo(() => state.accounts.filter((a) => a.pinned !== false), [state.accounts]);

    const visibleAccounts = useMemo(
        () =>
            (includeMultisig ? allAccounts : allAccounts.filter((a) => !isMultisig(a)))
                .slice()
                .sort((a, b) => a.label.localeCompare(b.label)),
        [allAccounts, includeMultisig],
    );

    const multisigCount = useMemo(() => allAccounts.filter((a) => isMultisig(a)).length, [allAccounts]);

    const addressesKey = useMemo(
        () =>
            allAccounts
                .map((a) => a.address)
                .sort()
                .join(','),
        [allAccounts],
    );

    useEffect(() => {
        const addresses = allAccounts.map((a) => a.address);
        if (addresses.length === 0) {
            setLoading(false);
            return;
        }
        let cancelled = false;
        let shown: PortfolioAggregate | null = null;
        const read = async () => {
            try {
                const result = await sendMessage('get_portfolio_aggregate', { addresses });
                if (cancelled) return;
                shown = { ...result, ...keepLastFigures(result, shown) };
                setData(shown);
                const blank = shown.accounts.every(({ available, staked }) => available === null && staked === null);
                setError(blank ? resolveTranslation(result.error) : '');
            } catch (err) {
                debug('[Portfolio]', 'get_portfolio_aggregate failed', errDetail(err));
                if (!cancelled && !shown) setError((err as Error).message);
            }
            if (!cancelled) setLoading(false);
        };
        setLoading(true);
        setData(null);
        void read();
        const stopPolling = pollWhileVisible(() => void read(), REFRESH_MS);
        return () => {
            cancelled = true;
            stopPolling();
        };
    }, [addressesKey, state.network.rpcEndpoint]);

    const entryMap = useMemo(() => {
        if (!data) return new Map<string, PortfolioAccountEntry>();
        return new Map(data.accounts.map((e) => [e.address, e]));
    }, [data]);

    const zeroCount = useMemo(
        () =>
            visibleAccounts.filter((acc) => {
                const entry = entryMap.get(acc.address);
                return entry !== undefined && !mayHoldFunds(entry);
            }).length,
        [visibleAccounts, entryMap],
    );

    const displayedAccounts = useMemo(() => {
        if (showZero) return visibleAccounts;
        return visibleAccounts.filter((acc) => {
            const entry = entryMap.get(acc.address);
            return !entry || mayHoldFunds(entry);
        });
    }, [visibleAccounts, entryMap, showZero]);

    const taoPriceInFiat = data && (data.taoPriceInFiat ?? state.taoPriceInFiat);
    const fiatCurrency = data?.fiatCurrency ?? DEFAULT_FIAT_CURRENCY;

    const totals = useMemo(() => {
        const entries = displayedAccounts.flatMap((acc) => entryMap.get(acc.address) ?? []);
        return {
            hasData: entries.length > 0,
            available: sumOf(entries.map((entry) => entry.available)),
            staked: sumOf(entries.map((entry) => entry.staked)),
            reserved: sumOf(entries.map((entry) => entry.reserved)),
            rewards: sumOf(entries.map((entry) => entry.rewards)),
            hasLending: entries.some((entry) => mayHoldLending(entry.lending)),
            lending: sumOf(entries.map((entry) => lendingValueTao(entry.lending))),
            total: sumOf(entries.map(accountTotalTao)),
        };
    }, [displayedAccounts, entryMap]);

    function renderBalance(value: number | null | undefined): string {
        if (!balancesVisible) return t('portfolio.masked');
        if (value === null || value === undefined) return t('portfolio.noValue');
        return formatTao(value) ?? t('portfolio.defaultBalance');
    }

    const menuItems = useMemo<ContextMenuItem[]>(
        () => [
            {
                label: t('portfolio.includeMultisig'),
                checked: includeMultisig,
                trailing: <Badge variant="default">{multisigCount}</Badge>,
                onClick: () => setIncludeMultisig((prev) => !prev),
                hidden: multisigCount === 0,
            },
            {
                label: t('portfolio.showZeroBalances'),
                checked: showZero,
                trailing: zeroCount > 0 ? <Badge variant="default">{zeroCount}</Badge> : undefined,
                onClick: () => setShowZero((prev) => !prev),
            },
        ],
        [includeMultisig, multisigCount, showZero, t, zeroCount],
    );

    const headerActions = (
        <div class="u-flex u-items-center u-gap-1">
            <Tooltip text={balancesVisible ? t('portfolio.hideBalances') : t('portfolio.showBalances')}>
                <button
                    onClick={toggleShowBalances}
                    aria-label={balancesVisible ? t('portfolio.hideBalances') : t('portfolio.showBalances')}
                    class="portfolio-header-visibility-toggle u-flex-center u-r-sm"
                    data-hidden={!balancesVisible || undefined}
                >
                    {balancesVisible ? <EyeIcon size={16} /> : <EyeOffIcon size={16} />}
                </button>
            </Tooltip>
            <ContextMenu items={menuItems} isOpen={menuOpen} onToggle={() => setMenuOpen((prev) => !prev)} />
        </div>
    );

    return (
        <div class="screen-body">
            <Header
                title={
                    isFinney && taoPriceInFiat
                        ? t('portfolio.titleWithPrice', {
                              currency: fiatCurrency.toUpperCase(),
                              price: formatFiat(1, taoPriceInFiat, fiatCurrency),
                          })
                        : isFinney
                          ? t('portfolio.title')
                          : t('portfolio.titleNetwork', { name: state.network.name })
                }
                right={headerActions}
            />
            <div class="screen-content">
                {loading && (
                    <div class="u-flex-center u-flex-col u-gap-3 u-flex-1" style={{ padding: 'var(--sp-8) 0' }}>
                        <OrbitSpinner size={72} />
                        <span class="u-text-sm u-color-3" style={{ animation: 'text-pulse 2s ease-in-out infinite' }}>
                            {t('portfolio.syncing')}
                        </span>
                    </div>
                )}

                {!loading && error && <div class="u-text-sm u-color-danger u-text-center u-p-4">{error}</div>}

                {!loading &&
                    !error &&
                    displayedAccounts.map((acc) => {
                        const entry = entryMap.get(acc.address);
                        const otherParts = entry
                            ? [
                                  { label: t('portfolio.reservedLabel'), tao: entry.reserved },
                                  { label: t('portfolio.rewardsLabel'), tao: entry.rewards },
                              ].filter(({ tao }) => tao !== 0)
                            : [];
                        if (entry && mayHoldLending(entry.lending)) {
                            otherParts.push({
                                label: t('portfolio.lendingLabel'),
                                tao: lendingValueTao(entry.lending),
                            });
                        }
                        // The row holds two figures, each other one takes a line more.
                        const rowHeight = (isPopup ? 50 : 62) + 20 * otherParts.length;
                        const selectAndGoHome = () => {
                            selectAccount(acc.address);
                            switchTab('home');
                        };
                        return (
                            <ListRow
                                key={acc.address}
                                class="account-list-item"
                                style={
                                    {
                                        '--ali-h': `${rowHeight}px`,
                                        ...(isMultisig(acc) ? { background: 'var(--multisig-tint)' } : {}),
                                    } as Record<string, string>
                                }
                            >
                                <ListRowAction
                                    class="portfolio-account-row__main"
                                    aria-label={t('common:selectAriaLabel', {
                                        name: acc.label || truncateMiddle(acc.address, 6, 6),
                                    })}
                                    onClick={selectAndGoHome}
                                >
                                    <div class="ali-identity">
                                        <Identicon address={acc.address} size={isPopup ? 32 : 40} />
                                        <div class="ali-text">
                                            <div class="account-label truncate">
                                                {acc.label || truncateMiddle(acc.address, 6, 6)}
                                            </div>
                                            <div class="u-text-xs u-color-3 truncate u-role-address">
                                                {truncateMiddle(acc.address, 6, 6)}
                                            </div>
                                        </div>
                                    </div>
                                </ListRowAction>
                                <div class="u-text-right u-flex-shrink-0 u-flex u-flex-col u-gap-1 u-mr-2">
                                    <div class="u-text-xs u-color-2 u-role-address u-nowrap u-text-right">
                                        {t('portfolio.balanceLabel')} <span class="u-color-3">{'\u03C4'}</span>
                                        {renderBalance(entry?.available)}
                                    </div>
                                    <button
                                        type="button"
                                        class="u-text-xs u-color-2 u-role-address u-nowrap u-text-right"
                                        onClick={() => {
                                            selectAccount(acc.address);
                                            push('stakes');
                                        }}
                                    >
                                        {t('portfolio.stakeLabel')} <span class="u-color-3">{'\u03C4'}</span>
                                        {renderBalance(entry?.staked)}
                                    </button>
                                    {otherParts.map(({ label, tao }) => (
                                        <div
                                            key={label}
                                            class="u-text-xs u-color-2 u-role-address u-nowrap u-text-right"
                                        >
                                            {label} <span class="u-color-3">{'\u03C4'}</span>
                                            {renderBalance(tao)}
                                        </div>
                                    ))}
                                </div>
                                {isFinney && (
                                    <Tooltip text={t('portfolio.viewPortfolio')}>
                                        <a
                                            href={taoswapPortfolioUrl(acc.address)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={(e: MouseEvent) => {
                                                e.stopPropagation();
                                                // Preserve native link for modified / non-left clicks (open in
                                                // new tab, copy link, middle-click); dedupe plain left-clicks.
                                                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
                                                    return;
                                                e.preventDefault();
                                                openTaoswapPortfolio(acc.address);
                                            }}
                                            class="u-flex u-items-center u-flex-shrink-0 u-p-1 u-mr-2"
                                            aria-label={t('portfolio.viewPortfolio')}
                                        >
                                            <PieChartIcon size={14} color="var(--text-3)" />
                                        </a>
                                    </Tooltip>
                                )}
                            </ListRow>
                        );
                    })}

                {!loading && !error && totals.hasData && (
                    <div class="u-pt-2 u-flex-col u-gap-2">
                        {[
                            { label: t('portfolio.totalBalance'), tao: totals.available, shown: true },
                            { label: t('portfolio.totalStake'), tao: totals.staked, shown: true },
                            { label: t('tokenReserved'), tao: totals.reserved, shown: totals.reserved !== 0 },
                            { label: t('tokenRewards'), tao: totals.rewards, shown: totals.rewards !== 0 },
                            { label: t('portfolio.totalLending'), tao: totals.lending, shown: totals.hasLending },
                        ]
                            .filter(({ shown }) => shown)
                            .map(({ label, tao }) => (
                                <div key={label} class="u-flex u-justify-between u-items-baseline">
                                    <span class="u-text-sm u-color-2 u-uppercase">{label}</span>
                                    <span class="u-text-sm u-role-address">
                                        <span class="u-color-3">{'\u03C4'}</span>
                                        {renderBalance(tao)}
                                    </span>
                                </div>
                            ))}
                        <div class="u-pt-2 u-flex u-justify-between u-items-baseline">
                            <span class="u-text-sm u-role-primary u-uppercase">{t('portfolio.total')}</span>
                            <span class="u-text-sm u-role-amount">
                                <span class="u-color-3">{'\u03C4'}</span>
                                {renderBalance(totals.total)}
                            </span>
                        </div>
                        {taoPriceInFiat && balancesVisible && totals.total !== null && (
                            <div class="u-text-right">
                                <span class="u-text-xs u-color-3 u-role-address">
                                    {formatFiatWithSymbol(totals.total, taoPriceInFiat, fiatCurrency)}
                                </span>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
