/**
 * Popup client utilities: store.
 */
import { signal, computed } from '@preact/signals';
import type { PopupState, PortfolioSummary, VaultAccountPublicInfo, MultisigOperationType } from '../../shared/types';
import type { StakingFormOperation } from '../../shared/staking-transaction-routes';
import type { SubnetPricePeriod } from '../../shared/subnet-discover';
import {
    DEFAULT_BLOCK_TIME_SECONDS,
    DEFAULT_NETWORK,
    DEFAULT_AUTO_LOCK_MINUTES,
    DEFAULT_FIAT_CURRENCY,
} from '../../shared/constants';
import { accountTotalTao } from '../../shared/account-total';
import { keepLastFigures } from './last-figures';
import { debug, errDetail } from '../../shared/logger';
import { DEFAULT_STAKING_PREFERENCES } from '../../shared/staking-preferences';

const SELECTED_ADDRESS_KEY = 'tao_wallet_selected_address';
const SHOW_BALANCES_KEY = 'tao_wallet_show_balances';
const DISPLAY_CURRENCY_KEY = 'tao_wallet_display_currency';
const SHOW_SWAP_TAB_KEY = 'tao_wallet_show_swap_tab';
const SHOW_PENDING_TAB_KEY = 'tao_wallet_show_pending_tab';
const SHOW_THEME_SHORTCUT_KEY = 'tao_wallet_show_theme_shortcut';
const SHOW_VIEW_MODE_SHORTCUT_KEY = 'tao_wallet_show_view_mode_shortcut';

/** Home screen balance display: native TAO or fiat estimate. */
export type DisplayCurrency = 'tao' | 'fiat';

function loadSelectedAddress(): string | null {
    try {
        return localStorage.getItem(SELECTED_ADDRESS_KEY);
    } catch (err) {
        debug('[store]', 'load selected address failed', errDetail(err));
        return null;
    }
}

function saveSelectedAddress(address: string | null): void {
    try {
        if (address) localStorage.setItem(SELECTED_ADDRESS_KEY, address);
        else localStorage.removeItem(SELECTED_ADDRESS_KEY);
    } catch (err) {
        debug('[store]', 'save selected address failed', errDetail(err));
    }
}

function loadShowBalances(): boolean {
    try {
        const raw = localStorage.getItem(SHOW_BALANCES_KEY);
        return raw !== '0';
    } catch (err) {
        debug('[store]', 'load show balances failed', errDetail(err));
        return true;
    }
}

function saveShowBalances(visible: boolean): void {
    try {
        localStorage.setItem(SHOW_BALANCES_KEY, visible ? '1' : '0');
    } catch (err) {
        debug('[store]', 'save show balances failed', errDetail(err));
    }
}

function loadDisplayCurrency(): DisplayCurrency {
    try {
        const raw = localStorage.getItem(DISPLAY_CURRENCY_KEY);
        // Migration: old stored value 'usd' (pre-multi-currency) maps to 'fiat'
        if (raw === 'usd' || raw === 'fiat') return 'fiat';
        return 'tao';
    } catch (err) {
        debug('[store]', 'load display currency failed', errDetail(err));
        return 'tao';
    }
}

function saveDisplayCurrency(currency: DisplayCurrency): void {
    try {
        localStorage.setItem(DISPLAY_CURRENCY_KEY, currency);
    } catch (err) {
        debug('[store]', 'save display currency failed', errDetail(err));
    }
}

function loadShowSwapTab(): boolean {
    try {
        const raw = localStorage.getItem(SHOW_SWAP_TAB_KEY);
        return raw !== '0';
    } catch (err) {
        debug('[store]', 'load show swap tab failed', errDetail(err));
        return true;
    }
}

function saveShowSwapTab(visible: boolean): void {
    try {
        localStorage.setItem(SHOW_SWAP_TAB_KEY, visible ? '1' : '0');
    } catch (err) {
        debug('[store]', 'save show swap tab failed', errDetail(err));
    }
}

function loadShowPendingTab(): boolean {
    try {
        const raw = localStorage.getItem(SHOW_PENDING_TAB_KEY);
        return raw !== '0';
    } catch (err) {
        debug('[store]', 'load show pending tab failed', errDetail(err));
        return true;
    }
}

function saveShowPendingTab(visible: boolean): void {
    try {
        localStorage.setItem(SHOW_PENDING_TAB_KEY, visible ? '1' : '0');
    } catch (err) {
        debug('[store]', 'save show pending tab failed', errDetail(err));
    }
}

function loadShowThemeShortcut(): boolean {
    try {
        const raw = localStorage.getItem(SHOW_THEME_SHORTCUT_KEY);
        return raw !== '0';
    } catch (err) {
        debug('[store]', 'load show theme shortcut failed', errDetail(err));
        return true;
    }
}

function saveShowThemeShortcut(visible: boolean): void {
    try {
        localStorage.setItem(SHOW_THEME_SHORTCUT_KEY, visible ? '1' : '0');
    } catch (err) {
        debug('[store]', 'save show theme shortcut failed', errDetail(err));
    }
}

function loadShowViewModeShortcut(): boolean {
    try {
        const raw = localStorage.getItem(SHOW_VIEW_MODE_SHORTCUT_KEY);
        return raw !== '0';
    } catch (err) {
        debug('[store]', 'load show view mode shortcut failed', errDetail(err));
        return true;
    }
}

function saveShowViewModeShortcut(visible: boolean): void {
    try {
        localStorage.setItem(SHOW_VIEW_MODE_SHORTCUT_KEY, visible ? '1' : '0');
    } catch (err) {
        debug('[store]', 'save show view mode shortcut failed', errDetail(err));
    }
}

const EMPTY_STATE: PopupState = {
    hasVault: false,
    isLocked: true,
    accounts: [],
    network: { ...DEFAULT_NETWORK },
    autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
    permissions: [],
    pendingRequests: [],
    developerMode: false,
    devModeAutoDisableHours: 4,
    devModeEnabledAt: null,
    devModeExpiredNotice: false,
    verboseLogging: false,
    showTxCountdown: false,
    passkeyEnabled: false,
    pendingPureProxySetup: null,
    enabledDevAccounts: [],
    proxyRelationships: [],
    pendingAnnouncements: [],
    pureProxyMetas: [],
    pureProxyChainStatuses: {},
    taoPriceInFiat: null,
    fiatCurrency: DEFAULT_FIAT_CURRENCY,
    blockTimeSeconds: DEFAULT_BLOCK_TIME_SECONDS,
    stakingPreferences: DEFAULT_STAKING_PREFERENCES,
    minStakeRao: null,
};

/** Latest `get_state` snapshot from the background. */
export const walletState = signal<PopupState>(EMPTY_STATE);
/** Cached portfolio row for the selected account (TAO + price). */
export const portfolio = signal<PortfolioSummary | null>(null);
export const portfolioLoading = signal(false);
/** Last-selected account in the popup (persisted in `localStorage`). */
export const selectedAddress = signal<string | null>(loadSelectedAddress());
export const showBalances = signal<boolean>(loadShowBalances());
// A window that stays open hides its amounts with the others.
if (typeof window !== 'undefined') {
    window.addEventListener('storage', ({ key }) => {
        if (key === SHOW_BALANCES_KEY) showBalances.value = loadShowBalances();
    });
}
export const displayCurrency = signal<DisplayCurrency>(loadDisplayCurrency());
export const showSwapTab = signal<boolean>(loadShowSwapTab());
export const showPendingTab = signal<boolean>(loadShowPendingTab());
export const showThemeShortcut = signal<boolean>(loadShowThemeShortcut());
export const showViewModeShortcut = signal<boolean>(loadShowViewModeShortcut());
/** Which proxy relationship row is expanded in details screens. */
export const selectedProxyDetailId = signal<string | null>(null);
export const stakingEntryIntentPrefill = signal<StakingFormOperation | null>(null);
export const stakingNetuidPrefill = signal<number | null>(null);
export const stakingHotkeyPrefill = signal<string | null>(null);
export const lockActionMode = signal<'lock' | 'move' | 'toggle-perpetual' | null>(null);
export const lockNetuidPrefill = signal<number | null>(null);
export const lockHotkeyPrefill = signal<string | null>(null);
export const lockPerpetualPrefill = signal<boolean | null>(null);

/** What the subnet detail screen needs to open. Discover fills it in; a deep link supplies the
 *  netuid alone and leaves the market figures for the background to resolve. */
export interface SubnetDetailPrefill {
    netuid: number;
    priceTao: number | null;
    selectedChangePeriod: SubnetPricePeriod;
    selectedChangePct: number | null;
    emissionPct: number | null;
}

export const subnetDetailPrefill = signal<SubnetDetailPrefill | null>(null);

export const activeAccount = computed<VaultAccountPublicInfo | null>(() => {
    const accounts = walletState.value.accounts;
    if (accounts.length === 0) return null;
    const addr = selectedAddress.value;
    if (addr) {
        const found = accounts.find((a) => a.address === addr);
        if (found) return found;
    }
    return accounts[0];
});

export function selectAccount(address: string): void {
    if (selectedAddress.value === address) return;
    const alreadyShown = activeAccount.value?.address === address;
    selectedAddress.value = address;
    saveSelectedAddress(address);
    if (!alreadyShown) portfolio.value = null;
}

export function setShowBalances(visible: boolean): void {
    showBalances.value = visible;
    saveShowBalances(visible);
}

export function toggleShowBalances(): void {
    setShowBalances(!showBalances.value);
}

export function toggleDisplayCurrency(): void {
    const next: DisplayCurrency = displayCurrency.value === 'tao' ? 'fiat' : 'tao';
    displayCurrency.value = next;
    saveDisplayCurrency(next);
}

export function setShowSwapTab(visible: boolean): void {
    showSwapTab.value = visible;
    saveShowSwapTab(visible);
}

export function setShowPendingTab(visible: boolean): void {
    showPendingTab.value = visible;
    saveShowPendingTab(visible);
}

export function setShowThemeShortcut(visible: boolean): void {
    showThemeShortcut.value = visible;
    saveShowThemeShortcut(visible);
}

export function setShowViewModeShortcut(visible: boolean): void {
    showViewModeShortcut.value = visible;
    saveShowViewModeShortcut(visible);
}

export const totalBalance = computed<number | null>(() => portfolio.value && accountTotalTao(portfolio.value));

/** The price comes on its own: balances read before it take the one the state brings next. */
export const taoPriceInFiat = computed<number | null>(
    () => portfolio.value?.taoPriceInFiat ?? walletState.value.taoPriceInFiat,
);

export function updateState(state: PopupState): void {
    walletState.value = state;
}

/** From the opening of a locked wallet to its first lock screen, the only one that asks for a passkey by itself. */
export const openedLocked = signal(false);

export function updatePortfolio(data: PortfolioSummary): void {
    const last = portfolio.value;
    const { accounts, fetchedAt } = keepLastFigures(
        { accounts: [data], fetchedAt: data.fetchedAt },
        last && { accounts: [last], fetchedAt: last.fetchedAt },
    );
    portfolio.value = { ...accounts[0], fetchedAt };
}

export type NetworkHealthStatus = 'loading' | 'connected' | 'error';

export const networkHealth = computed<NetworkHealthStatus>(() => {
    if (portfolioLoading.value && !portfolio.value) return 'loading';
    const p = portfolio.value;
    if (!p) return 'loading';
    if (p.error) return 'error';
    return 'connected';
});

async function fetchPortfolioSummary(address: string): Promise<PortfolioSummary> {
    const { sendMessage } = await import('./api');
    return sendMessage('get_portfolio', { address });
}

const REFRESH_BURST_STEPS_MS = [2_500, 7_500, 15_000] as const;
const MIN_REFRESH_GAP_MS = 750;
const scheduledBurst = new Map<string, number[]>();
const inFlightRefresh = new Map<string, Promise<PortfolioSummary | null>>();
const inFlightEndpoint = new Map<string, string>();
const lastRefreshAt = new Map<string, number>();
const refreshGeneration = new Map<string, number>();

function clearBurstTimers(address: string): void {
    const timers = scheduledBurst.get(address) ?? [];
    for (const timer of timers) {
        clearTimeout(timer);
    }
    scheduledBurst.delete(address);
}

export async function refreshPortfolioNow(
    address: string,
    options?: { silent?: boolean; force?: boolean },
): Promise<PortfolioSummary | null> {
    const normalized = String(address ?? '').trim();
    if (!normalized) return null;

    const now = Date.now();
    const force = Boolean(options?.force);
    const last = lastRefreshAt.get(normalized) ?? 0;
    if (!force && now - last < MIN_REFRESH_GAP_MS) {
        return portfolio.value && portfolio.value.address === normalized ? portfolio.value : null;
    }

    const snapshotEndpoint = walletState.value.network.rpcEndpoint;

    const existing = inFlightRefresh.get(normalized);
    if (existing && inFlightEndpoint.get(normalized) === snapshotEndpoint) return existing;

    const gen = (refreshGeneration.get(normalized) ?? 0) + 1;
    refreshGeneration.set(normalized, gen);

    const activeAddress = activeAccount.value?.address ?? null;
    const shouldFlipLoading = !options?.silent && activeAddress === normalized;
    if (shouldFlipLoading) {
        portfolioLoading.value = true;
    }
    const isLatest = () => refreshGeneration.get(normalized) === gen;

    const request = (async (): Promise<PortfolioSummary | null> => {
        try {
            const result = await fetchPortfolioSummary(normalized);
            if (!isLatest()) return result;
            lastRefreshAt.set(normalized, Date.now());
            if (
                activeAccount.value?.address === normalized &&
                walletState.value.network.rpcEndpoint === snapshotEndpoint
            ) {
                updatePortfolio(result);
            }
            return result;
        } catch (err) {
            debug('[store]', 'refresh portfolio failed', errDetail(err));
            return null;
        } finally {
            if (isLatest()) {
                inFlightRefresh.delete(normalized);
                inFlightEndpoint.delete(normalized);
                if (activeAccount.value?.address === normalized) {
                    portfolioLoading.value = false;
                }
            }
        }
    })();

    inFlightRefresh.set(normalized, request);
    inFlightEndpoint.set(normalized, snapshotEndpoint);
    return request;
}

export function requestPortfolioRefresh(
    address: string,
    options?: { burst?: boolean; silent?: boolean; force?: boolean },
): void {
    const normalized = String(address ?? '').trim();
    if (!normalized) return;

    void refreshPortfolioNow(normalized, { silent: options?.silent, force: options?.force });

    if (!options?.burst) return;
    clearBurstTimers(normalized);
    const timers = REFRESH_BURST_STEPS_MS.map((delay) =>
        window.setTimeout(() => {
            void refreshPortfolioNow(normalized, { silent: true, force: true });
        }, delay),
    );
    scheduledBurst.set(normalized, timers);
}

export const pureProxySetupMultisigAddress = signal<string>('');
export const pureProxySetupPrefill = signal<{ delay?: string; label?: string; mode?: 'create' | 'existing' } | null>(
    null,
);
export const sendTaoPrefilledRecipient = signal<string>('');
/** Prefill SendTao sender when navigating from pure proxy details ("Withdraw"). */
export const sendTaoPrefilledSender = signal<string>('');
export const killPureProxyTarget = signal<VaultAccountPublicInfo | null>(null);
export const createProxyPrefilledReal = signal<string>('');
export const createProxyPrefilledDelegate = signal<string>('');
/** Prefill ProxyImport with a pre-set real account address (e.g. multisig). */
export const proxyImportPrefilledReal = signal<string>('');
/** Lock ProxyCreate real-account picker when navigating from MultisigProxySetup hub. */
export const createProxyLockedReal = signal(false);
/** Lock ProxyImport mode selector when navigating from MultisigProxySetup hub. */
export const proxyImportLockedMode = signal<'proxy' | 'pure' | null>(null);
/** Prefill MultisigInitiate with a pre-selected regular proxy for new operations. */
export const newOperationRegularProxy = signal<string | null>(null);
/** Pre-fill MultisigInitiate for proxy creation when multisig is the real account. */
export const addProxyViaMultisig = signal<{ delegateAddress: string; proxyType: string; delay: number } | null>(null);
/** Pre-fill MultisigInitiate for proxy revocation when multisig is the real account. */
export const revokeProxyViaMultisig = signal<{
    definitions: Array<{ delegate: string; proxyType: string; delay: number }>;
} | null>(null);
/** Prefill MultisigInitiate for withdraw-from-pure-proxy flow. */
export const withdrawPureProxyTarget = signal<string | null>(null);
/** Prefill MultisigInitiate with a pre-selected pure proxy for new operations. */
export const newOperationPureProxy = signal<string | null>(null);
/** Auto-open destroy sheet when navigating to PureProxyDetails from Accounts context menu. */
export const destroyPureProxyOnOpen = signal<boolean>(false);
/**
 * Backend-verified pending count (announcements + actionable multisig ops) from the last chain
 * reconcile. Zero until the backend has produced a verified snapshot, so the badge never shows an
 * optimistic pre-verification value.
 */
export const pendingBadgeCount = computed(() => {
    const state = walletState.value;
    if (!state.hasVault || state.isLocked) return 0;
    // Stay at zero until the backend produces a chain-verified snapshot, so the badge never
    // flashes an optimistic pre-verification count (mirrors the Pending tab's verified gate).
    if (!state.pendingVerified) return 0;
    return state.pendingCount ?? 0;
});

/** True once the backend has produced a chain-verified pending snapshot for the active network. */
export const pendingVerified = computed(() => walletState.value.pendingVerified ?? false);

export const pendingTabVisible = computed(() => showPendingTab.value && pendingBadgeCount.value > 0);

/** Pre-selected operation type when redirecting to multisig-initiate from staking/other flows. */
export const newOperationPrefilledType = signal<MultisigOperationType | null>(null);
/** The call that a prefilled `raw` operation proposes. */
export const newOperationCallData = signal<string | null>(null);
