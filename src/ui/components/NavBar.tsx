/**
 * Reusable popup/approval UI: NavBar.
 */
import { activeTab, switchTab, type ScreenName } from '../lib/navigate';
import { walletState, pendingBadgeCount, pendingTabVisible, showSwapTab } from '../lib/store';
import { openStakingEntry } from '../lib/staking-navigation';
import { WalletIcon, SwapIcon, SubnetsIcon, SettingsGearIcon, ClockIcon } from './icons';
import { useTranslation } from '../../i18n/useTranslation';
import { TOUR_TARGETS } from '../tour/tourTargets';
import { STAKING_SWAP_TRANSLATION_KEY } from '../popup/screens/stake/stakeConstants';

interface TabDef {
    id: ScreenName;
    labelKey: string;
    icon: (props: any) => any;
}

const STATIC_TABS: TabDef[] = [
    { id: 'home', labelKey: 'nav.home', icon: WalletIcon },
    { id: 'swap', labelKey: STAKING_SWAP_TRANSLATION_KEY, icon: SwapIcon },
    { id: 'discover', labelKey: 'nav.discover', icon: SubnetsIcon },
];

const PENDING_TAB: TabDef = { id: 'announcements', labelKey: 'nav.pending', icon: ClockIcon };
const TRAILING_TABS: TabDef[] = [{ id: 'settings', labelKey: 'nav.settings', icon: SettingsGearIcon }];
const MAX_BADGE_COUNT = 9;
const NAV_ICON_SIZE = 20;

function formatBadgeCount(count: number): string {
    return count > MAX_BADGE_COUNT ? `${MAX_BADGE_COUNT}+` : String(count);
}

export function NavBar() {
    const { t } = useTranslation('home');
    const current = activeTab.value;
    const pendingCount = walletState.value.pendingRequests.length;
    const totalPendingCount = pendingBadgeCount.value;
    const showSwap = showSwapTab.value || current === 'swap';
    const showPending = pendingTabVisible.value || current === 'announcements';
    const staticTabs = showSwap ? STATIC_TABS : STATIC_TABS.filter((tab) => tab.id !== 'swap');
    const tabs = [...staticTabs, ...(showPending ? [PENDING_TAB] : []), ...TRAILING_TABS];

    const handleTabSelect = (tab: ScreenName): void => {
        if (tab === 'swap' && current !== tab) {
            openStakingEntry({ operation: 'swap', navigation: 'replace-history' });
            return;
        }
        switchTab(tab);
    };

    return (
        <nav
            class="navbar u-flex u-items-center u-flex-shrink-0  u-bg-1"
            data-tour-id={TOUR_TARGETS.homeFirstAccount.navigation}
        >
            {tabs.map((tab) => {
                const isActive = current === tab.id;
                return (
                    <button
                        key={tab.id}
                        onClick={() => handleTabSelect(tab.id)}
                        aria-label={t(tab.labelKey)}
                        aria-current={isActive ? 'page' : undefined}
                        class="navbar-btn u-flex-1 u-flex u-flex-col u-items-center u-pt-3 u-pb-1"
                        data-active={isActive || undefined}
                    >
                        <div class="navbar-icon u-relative">
                            <tab.icon size={NAV_ICON_SIZE} color="currentColor" />
                            {tab.id === 'home' && pendingCount > 0 && (
                                <span
                                    class="navbar-badge navbar-badge--warning u-role-medium"
                                    aria-label={t('pendingApprovalsCountAria')}
                                >
                                    {formatBadgeCount(pendingCount)}
                                </span>
                            )}
                            {tab.id === 'announcements' && totalPendingCount > 0 && (
                                <span
                                    class="navbar-badge navbar-badge--pending u-role-medium"
                                    aria-label={t('pendingAnnouncementsCountAria')}
                                >
                                    {formatBadgeCount(totalPendingCount)}
                                </span>
                            )}
                        </div>
                        <span class="navbar-label">{t(tab.labelKey)}</span>
                    </button>
                );
            })}
        </nav>
    );
}
