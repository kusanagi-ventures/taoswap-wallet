/**
 * Popup screen: Home.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { EcosystemIcon } from '../../components/EcosystemIcon';
import {
    CardIcon,
    PlusCircleIcon,
    LockIcon,
    FullViewIcon,
    MoreVerticalIcon,
    PieChartIcon,
    SwapIcon,
    ChevronRightIcon,
    SendFundsIcon,
    WarningTriangleIcon,
    LedgerIcon,
    VaultIcon,
    MultisigGroupIcon,
} from '../../components/icons';
import {
    walletState,
    activeAccount,
    selectAccount,
    networkHealth,
    showBalances,
    requestPortfolioRefresh,
    selectedProxyDetailId,
    portfolio,
    portfolioLoading,
    displayCurrency,
    taoPriceInFiat,
} from '../../lib/store';
import { currentScreen, openFromHome, push, switchTab, type ScreenName } from '../../lib/navigate';
import { pollWhileVisible } from '../../lib/poll-while-visible';
import { hasRoomyRows, isTabSurface, openFullView } from '../../lib/ui-mode';
import { openStakingEntry } from '../../lib/staking-navigation';
import { truncateMiddle } from '../../lib/format';
import { isWatchOnly, type VaultAccountPublicInfo, type ProxyRelationship } from '../../../shared/types';
import type { StakingFormOperation } from '../../../shared/staking-transaction-routes';
import { hasCapability } from '../../../domain/capabilities';
import { maskedValue } from '../../lib/balance-display';
import {
    hasAccountDetails,
    navigateToAccountDetails,
    getAccountDetailsIconKind,
    getAvailableAccountDetailOptions,
    navigateToDetailOption,
    type AccountDetailsIconKind,
} from '../../lib/account-details-navigation';

import { ErrorSheet } from '../../components/ErrorSheet';
import { BalanceCard } from '../../components/BalanceCard';
import { BottomSheet } from '../../components/BottomSheet';
import { LendingPositionsSheet } from '../components/LendingPositionsSheet';
import { QuickControlsSheet } from '../../components/QuickControlsSheet';
import {
    BadgeBlocks,
    buildBadgeBlocks,
    Button,
    Identicon,
    AccountListItem,
    Badge,
    CopyButton,
    Tooltip,
} from '../../components/ui';
import {
    getNetworkDisplayName,
    DEFAULT_BLOCK_TIME_SECONDS,
    FINNEY_GENESIS_HASH,
    ROOT_SUBNET,
    ALPHA_SYMBOL,
} from '../../../shared/constants';
import { lendingValueTao, mayHoldLending } from '../../../shared/lending';
import { CONTRADICTORY_NODE_ERROR } from '../../../shared/tx-messages';
import { useTranslation } from '../../../i18n/useTranslation';
import { TOUR_TARGETS } from '../../tour/tourTargets';
import { ListRow, ListRowButton } from '../../components/SurfaceButton';

interface HomeProps {
    /** In the full view, where it stays beside the screen in use. */
    aside?: boolean;
}

export function Home({ aside = false }: HomeProps = {}) {
    const { t } = useTranslation('home');
    const account = activeAccount.value;
    const state = walletState.value;
    const baseNetworkName = getNetworkDisplayName(state.network.rpcEndpoint);
    const nodeError = portfolio.value?.error;
    const hasCustomBlockTime = state.blockTimeSeconds !== DEFAULT_BLOCK_TIME_SECONDS;
    const dotTooltip = nodeError
        ? t(nodeError === CONTRADICTORY_NODE_ERROR ? nodeError : 'networkOffline')
        : `${t('networkConnected')}: ${baseNetworkName}${hasCustomBlockTime ? ` · ${t('networkBlockTime', { ms: state.blockTimeSeconds * 1000 })}` : ''}`;
    const health = networkHealth.value;
    const balancesVisible = showBalances.value;
    const [showAccountSheet, setShowAccountSheet] = useState(false);
    const [showDetailsSheet, setShowDetailsSheet] = useState(false);
    const [showLendingSheet, setShowLendingSheet] = useState(false);
    const activeCardRef = useRef<HTMLDivElement>(null);
    const switcherAccounts = useMemo(
        () => [...state.accounts].filter((a) => a.pinned !== false).sort((a, b) => a.label.localeCompare(b.label)),
        [state.accounts],
    );
    const [error, setError] = useState('');
    const [showQuickControls, setShowQuickControls] = useState(false);
    const roomy = hasRoomyRows();
    const beside = aside ? currentScreen.value : null;
    const go = (screen: ScreenName) => openFromHome(() => push(screen));
    const choose = (address: string) => {
        selectAccount(address);
        setShowAccountSheet(false);
        switchTab('home');
    };

    const quickControlsTitle = t('quickControls.title');
    const networkButtonLabel = t('networkSettingsAria', { status: dotTooltip });

    const rpcEndpoint = state.network.rpcEndpoint;
    useEffect(() => {
        portfolioLoading.value = true;
        portfolio.value = null;
        if (!account) {
            portfolioLoading.value = false;
            return;
        }
        requestPortfolioRefresh(account.address, { force: true });
        return pollWhileVisible(() => requestPortfolioRefresh(account.address, { silent: true, force: true }), 30_000);
    }, [account?.address, rpcEndpoint]);

    useEffect(() => {
        if (showAccountSheet && activeCardRef.current) {
            requestAnimationFrame(() => {
                activeCardRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            });
        }
    }, [showAccountSheet]);

    const lending = portfolio.value?.lending;
    const holdsLending = mayHoldLending(lending);
    // Left open once its positions are gone, the sheet would come back by itself with the next ones.
    useEffect(() => {
        if (!holdsLending) setShowLendingSheet(false);
    }, [holdsLending]);

    const previousPendingCountRef = useRef<number>(state.pendingRequests.length);
    useEffect(() => {
        const previous = previousPendingCountRef.current;
        const current = state.pendingRequests.length;
        previousPendingCountRef.current = current;
        if (!account) return;
        if (current < previous) {
            // Fallback for dApps that do not emit wallet_notify_tx_submitted.
            requestPortfolioRefresh(account.address, { burst: true, force: true });
        }
    }, [state.pendingRequests.length, account?.address]);

    if (!account) {
        return (
            <div class="center u-flex-1 u-gap-4">
                <CardIcon size={48} color="var(--text-3)" strokeWidth={1.5} />
                <div class="u-text-center">
                    <div class="u-text-base u-role-display u-color-2">{t('noAccounts')}</div>
                    <div class="u-text-sm u-color-3 u-mt-1">{t('noAccountsHint')}</div>
                </div>
                <Button variant="secondary" onClick={() => go('add-account')}>
                    <PlusCircleIcon size={16} />
                    {t('addAccount')}
                </Button>
            </div>
        );
    }
    const isWatchOnlyAcc = isWatchOnly(account);
    const canLock = hasCapability(account, 'can_sign');
    const lendingTao = lendingValueTao(lending ?? null);
    const amount = (tao: number | null | undefined) =>
        maskedValue(
            balancesVisible,
            tao,
            taoPriceInFiat.value,
            portfolioLoading.value,
            displayCurrency.value,
            portfolio.value?.fiatCurrency ?? state.fiatCurrency,
            true,
            4,
        );
    /** What the total counts beside the free TAO and the stake: hidden at zero, not when it could not be read. */
    const reserved = portfolio.value?.reserved;
    const rewards = portfolio.value?.rewards;

    const handleStakingActionClick = (operation: StakingFormOperation) =>
        openFromHome(() => openStakingEntry({ operation, navigation: 'preserve-history' }));

    return (
        <div class="u-scroll-col u-flex-1">
            {/* [Network dot] [Account pill] [Quick controls] */}
            <div
                class="home-controls u-flex u-items-center"
                data-surface="card"
                data-tour-id={TOUR_TARGETS.homeFirstAccount.accountControls}
            >
                <Tooltip text={dotTooltip} position="bottom" class="home-controls__network-slot">
                    <button
                        type="button"
                        data-surface="control"
                        data-interactive="true"
                        onClick={() => go('settings-network')}
                        aria-label={networkButtonLabel}
                        class="account-action-btn u-cursor-pointer"
                    >
                        <span
                            class={`home-network-dot u-flex-shrink-0${health === 'error' ? ' home-network-dot--error' : state.network.genesisHash !== FINNEY_GENESIS_HASH ? ' home-network-dot--warning' : ''}`}
                        />
                    </button>
                </Tooltip>

                <div data-surface="control" data-interactive="false" class="account-pill">
                    <button
                        type="button"
                        data-interactive="true"
                        onClick={() => setShowAccountSheet(true)}
                        aria-label={t('switchAccountAria')}
                        class="account-pill__primary"
                    />
                    <span class="account-pill__visual">
                        <Identicon address={account.address} size={roomy ? 40 : 32} />
                        <span class="truncate wallet-account-name">
                            {account.label || truncateMiddle(account.address, 4, 4)}
                        </span>
                        <span class="spacer" />
                    </span>
                    <BadgeBlocks
                        blocks={buildBadgeBlocks(
                            account,
                            {
                                compact: !roomy,
                                clickable: true,
                                allAccounts: state.accounts,
                                proxyRelationships: state.proxyRelationships,
                                pureProxyMetas: state.pureProxyMetas,
                            },
                            {
                                onMultisigClick: () => {
                                    go('multisig-details');
                                },
                                onPureClick: () => {
                                    selectedProxyDetailId.value = account.address;
                                    go('pure-proxy-details');
                                },
                                onProxyClick: () => {
                                    selectedProxyDetailId.value = account.address;
                                    go('proxy-details');
                                },
                                onDevClick: () => {
                                    go('dev-accounts');
                                },
                                onLedgerClick: () => {
                                    go('ledger-details');
                                },
                                onVaultClick: () => {
                                    go('vault-details');
                                },
                            },
                        )}
                        onInertClick={() => setShowAccountSheet(true)}
                    />
                    <EcosystemIcon
                        name="expand"
                        size={12}
                        color="var(--text-3)"
                        strokeWidth={2}
                        class="u-flex-shrink-0"
                    />
                </div>

                {!isTabSurface() && (
                    <Tooltip text={t('openFullView')} position="bottom" class="home-controls__quick-slot">
                        <button
                            type="button"
                            onClick={() => void openFullView()}
                            aria-label={t('openFullView')}
                            class="account-action-btn"
                        >
                            <FullViewIcon size={16} />
                        </button>
                    </Tooltip>
                )}

                <Tooltip text={quickControlsTitle} position="bottom" class="home-controls__quick-slot">
                    <button
                        onClick={() => setShowQuickControls(true)}
                        aria-label={quickControlsTitle}
                        class="account-action-btn"
                    >
                        <MoreVerticalIcon size={16} />
                    </button>
                </Tooltip>
            </div>

            {/* Balance */}
            <BalanceCard showBalances={balancesVisible} />

            {/* Action buttons */}
            <div class="home-action-grid u-mb-2" data-tour-id={TOUR_TARGETS.homeFirstAccount.primaryActions}>
                <Tooltip text={t('swap')}>
                    <Button
                        variant="secondary"
                        fullWidth
                        onClick={() => handleStakingActionClick('swap')}
                        disabled={isWatchOnlyAcc}
                        class="action-link--vertical"
                    >
                        <SwapIcon size={20} strokeWidth={1.8} />
                        {t('swapLabel')}
                    </Button>
                </Tooltip>
                <Tooltip text={t('sendTao')}>
                    <Button
                        variant="secondary"
                        fullWidth
                        onClick={() => go('send')}
                        disabled={isWatchOnlyAcc}
                        class="action-link--vertical"
                    >
                        <SendFundsIcon size={20} />
                        {t('sendLabel')}
                    </Button>
                </Tooltip>
                <Tooltip text={t('receiveTao')}>
                    <Button variant="secondary" fullWidth onClick={() => go('receive')} class="action-link--vertical">
                        <VaultIcon size={20} />
                        {t('receiveLabel')}
                    </Button>
                </Tooltip>
                <Tooltip text={t('lockTooltip')}>
                    <Button
                        variant="secondary"
                        fullWidth
                        onClick={() => go('locked-stake')}
                        disabled={!canLock}
                        class="action-link--vertical"
                    >
                        <LockIcon size={20} strokeWidth={1.8} />
                        {t('locked')}
                    </Button>
                </Tooltip>
            </div>

            {/* Tokens */}
            <div class="list-group home-account-overview" data-tour-id={TOUR_TARGETS.homeFirstAccount.accountOverview}>
                <ListRowButton
                    onClick={() => go('portfolio')}
                    aria-label={ROOT_SUBNET.tokenName}
                    selected={beside === 'portfolio' || undefined}
                >
                    <CurrencyIcon kind="tau" />
                    <div class="u-flex-1 u-min-w-0">
                        <div class="u-text-base u-role-display">{t('availableBalance')}</div>
                    </div>
                    <div class="u-text-base u-role-display u-text-right u-nowrap">
                        {amount(portfolio.value?.available)}
                    </div>
                </ListRowButton>
                <ListRowButton
                    onClick={() => (aside ? switchTab('home') : go('stakes'))}
                    aria-label={t('tokenStakedTao')}
                    selected={beside === 'home' || beside === 'stakes' || undefined}
                >
                    <CurrencyIcon kind="alpha" />
                    <div class="u-flex-1 u-min-w-0">
                        <div class="u-text-base u-role-display">{t('tokenStakedTao')}</div>
                    </div>
                    <div class="u-text-base u-role-display u-text-right u-nowrap">
                        {amount(portfolio.value?.staked)}
                    </div>
                </ListRowButton>
                {reserved !== undefined && reserved !== 0 && (
                    <ListRow style={{ padding: 'var(--sp-2)' }}>
                        <CurrencyIcon kind="tau" />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="u-text-base u-role-display">{t('tokenReserved')}</div>
                        </div>
                        <div class="u-text-base u-role-display u-text-right u-nowrap">{amount(reserved)}</div>
                    </ListRow>
                )}
                {rewards !== undefined && rewards !== 0 && (
                    <ListRowButton
                        onClick={() => go('claim-root')}
                        aria-label={t('tokenRewards')}
                        selected={beside === 'claim-root' || undefined}
                    >
                        <CurrencyIcon kind="tau" />
                        <div class="u-flex-1 u-min-w-0 u-flex u-items-center u-gap-2">
                            <div class="u-text-base u-role-display">{t('tokenRewards')}</div>
                            {!isWatchOnlyAcc && <Badge variant="accent">{t('staking:claim.action')}</Badge>}
                        </div>
                        <div class="u-text-base u-role-display u-text-right u-nowrap">{amount(rewards)}</div>
                    </ListRowButton>
                )}
                {holdsLending && (
                    <ListRowButton onClick={() => setShowLendingSheet(true)} aria-label={t('tokenLending')}>
                        <CurrencyIcon kind="alpha" />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="u-text-base u-role-display">{t('tokenLending')}</div>
                        </div>
                        <div class="u-text-base u-role-display u-text-right u-nowrap">{amount(lendingTao)}</div>
                    </ListRowButton>
                )}
                {hasAccountDetails(account, { proxyRelationships: state.proxyRelationships }) && (
                    <ListRowButton
                        onClick={() => {
                            const options = getAvailableAccountDetailOptions(account, {
                                proxyRelationships: state.proxyRelationships,
                            });
                            if (options.length > 1) {
                                setShowDetailsSheet(true);
                            } else {
                                openFromHome(() =>
                                    navigateToAccountDetails(account, {
                                        proxyRelationships: state.proxyRelationships,
                                    }),
                                );
                            }
                        }}
                        aria-label={t('accountDetails')}
                    >
                        <AccountDetailsIcon account={account} proxyRelationships={state.proxyRelationships} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="u-text-base u-role-display">{t('accountDetails')}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-1)" />
                    </ListRowButton>
                )}
            </div>

            {/* Pending approvals */}
            {state.pendingRequests.length > 0 && (
                <button
                    onClick={() => go('sites')}
                    aria-label={t('viewPendingApprovalsAria')}
                    class="u-mt-2 inline-warning inline-warning--compact"
                >
                    <WarningTriangleIcon size={14} class="inline-warning__icon" />
                    <span class="u-role-medium">{t('pendingApprovals', { count: state.pendingRequests.length })}</span>
                </button>
            )}

            <div class="spacer" />

            {/* Account switcher sheet */}
            <BottomSheet
                open={showAccountSheet}
                onClose={() => setShowAccountSheet(false)}
                title={t('accountsSheetTitle')}
                footer={
                    <div class="accounts-sheet-footer u-flex u-items-center u-gap-1 u-pt-2">
                        <Button
                            onClick={() => {
                                setShowAccountSheet(false);
                                go('add-account');
                            }}
                            class="u-flex-1"
                        >
                            {t('addAccount')}
                        </Button>
                        <Tooltip text={t('manageAccounts')} position="top">
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setShowAccountSheet(false);
                                    go('accounts');
                                }}
                                class="btn--icon-square"
                                aria-label={t('manageAccounts')}
                            >
                                <EcosystemIcon name="accounts" size={16} color="currentColor" strokeWidth={1.8} />
                            </Button>
                        </Tooltip>
                    </div>
                }
            >
                <div class="u-flex u-flex-col u-gap-2">
                    {state.accounts.length > 1 && (
                        <div class="u-sheet-sticky-top u-py-2">
                            <button
                                type="button"
                                data-surface="row"
                                data-interactive="true"
                                onClick={() => {
                                    setShowAccountSheet(false);
                                    go('portfolio');
                                }}
                                class={`account-list-item ${roomy ? 'account-list-item--sidepanel' : 'account-list-item--popup'}`}
                            >
                                <div class="ali-identity">
                                    <div
                                        class={`portfolio-shortcut-icon u-flex-center u-flex-shrink-0 u-r-sm u-bg-3${roomy ? '' : ' portfolio-shortcut-icon--popup'}`}
                                    >
                                        <PieChartIcon size={16} color="var(--text-2)" />
                                    </div>
                                    <div class="ali-text">
                                        <div class="account-label">{t('portfolio.title')}</div>
                                        <div class="option-desc">{t('portfolio.allAccountsOverview')}</div>
                                    </div>
                                </div>
                                <div class="account-list-chevron u-flex u-items-center">
                                    <ChevronRightIcon size={14} color="var(--text-3)" />
                                </div>
                            </button>
                        </div>
                    )}
                    {switcherAccounts.map((acc) => {
                        const isSelected = acc.address === account.address;
                        return (
                            <div key={acc.address} ref={isSelected ? activeCardRef : undefined}>
                                <AccountListItem
                                    account={acc}
                                    selected={isSelected}
                                    onClick={() => choose(acc.address)}
                                    badgeClickable={true}
                                    allAccounts={state.accounts}
                                    proxyRelationships={state.proxyRelationships}
                                    badgeHandlers={{
                                        onMultisigClick: () => {
                                            selectAccount(acc.address);
                                            setShowAccountSheet(false);
                                            go('multisig-details');
                                        },
                                        onPureClick: () => {
                                            selectedProxyDetailId.value = acc.address;
                                            selectAccount(acc.address);
                                            setShowAccountSheet(false);
                                            go('pure-proxy-details');
                                        },
                                        onProxyClick: () => {
                                            selectedProxyDetailId.value = acc.address;
                                            selectAccount(acc.address);
                                            setShowAccountSheet(false);
                                            go('proxy-details');
                                        },
                                        onDevClick: () => {
                                            setShowAccountSheet(false);
                                            go('dev-accounts');
                                        },
                                        onLedgerClick: () => {
                                            selectAccount(acc.address);
                                            setShowAccountSheet(false);
                                            go('ledger-details');
                                        },
                                        onVaultClick: () => {
                                            selectAccount(acc.address);
                                            setShowAccountSheet(false);
                                            go('vault-details');
                                        },
                                    }}
                                    trailing={
                                        <CopyButton
                                            text={acc.address}
                                            ariaLabel={t('common:copyAddressForAccount', { name: acc.label })}
                                        />
                                    }
                                />
                            </div>
                        );
                    })}
                </div>
            </BottomSheet>

            <LendingPositionsSheet
                open={showLendingSheet}
                onClose={() => setShowLendingSheet(false)}
                positions={lending ?? null}
            />

            {/* Account details type picker sheet */}
            <BottomSheet open={showDetailsSheet} onClose={() => setShowDetailsSheet(false)} title={t('accountDetails')}>
                <div class="u-flex u-flex-col u-gap-1">
                    {getAvailableAccountDetailOptions(account, {
                        proxyRelationships: state.proxyRelationships,
                    }).map((option) => (
                        <ListRowButton
                            key={option.kind}
                            onClick={() => {
                                setShowDetailsSheet(false);
                                openFromHome(() => navigateToDetailOption(option, account.address));
                            }}
                        >
                            <DetailOptionIcon kind={option.kind} />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="u-text-base u-role-display">{option.label}</div>
                            </div>
                            <ChevronRightIcon size={14} color="var(--text-3)" />
                        </ListRowButton>
                    ))}
                </div>
            </BottomSheet>

            <QuickControlsSheet
                open={showQuickControls}
                onClose={() => setShowQuickControls(false)}
                onError={setError}
            />
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}

function CurrencyIcon({ kind }: { kind: 'tau' | 'alpha' }) {
    const symbol = kind === 'tau' ? ROOT_SUBNET.tokenSymbol : ALPHA_SYMBOL;

    return (
        <span class={`token-icon token-icon--${kind}`} aria-hidden="true">
            <svg class="token-icon__glyph" viewBox="0 0 24 24" focusable="false">
                <text x="12" y="12">
                    {symbol}
                </text>
            </svg>
        </span>
    );
}

function AccountDetailsIcon({
    account,
    proxyRelationships,
}: {
    account: VaultAccountPublicInfo;
    proxyRelationships: ProxyRelationship[];
}) {
    const iconKind = getAccountDetailsIconKind(account, { proxyRelationships });
    if (!iconKind) return null;
    return <DetailOptionIcon kind={iconKind} />;
}

const ICON_COLOR_MAP: Record<AccountDetailsIconKind, string> = {
    ledger: 'var(--ledger-text)',
    vault: 'var(--vault-text)',
    multisig: 'var(--multisig-text)',
    proxy: 'var(--proxy-text)',
    'pure-proxy': 'var(--pure-text)',
};

function DetailOptionIcon({ kind }: { kind: AccountDetailsIconKind }) {
    const color = ICON_COLOR_MAP[kind];
    const iconSize = 18;

    return (
        <span class="token-icon" aria-hidden="true">
            {kind === 'ledger' && <LedgerIcon size={iconSize} color={color} />}
            {kind === 'vault' && <VaultIcon size={iconSize} color={color} />}
            {kind === 'multisig' && <MultisigGroupIcon size={iconSize} color={color} />}
            {kind === 'proxy' && <EcosystemIcon name="proxy" size={iconSize} color={color} strokeWidth={1.8} />}
            {kind === 'pure-proxy' && (
                <EcosystemIcon name="pure-proxy" size={iconSize} color={color} strokeWidth={1.8} />
            )}
        </span>
    );
}
