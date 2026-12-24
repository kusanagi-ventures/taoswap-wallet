/**
 * Unit tests for store (src/ui/lib/__tests__/store.test.ts).
 */
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../shared/staking-preferences';
import {
    walletState,
    portfolio,
    portfolioLoading,
    selectedAddress,
    activeAccount,
    totalBalance,
    selectAccount,
    updateState,
    updatePortfolio,
    networkHealth,
    isCustomNetwork,
    pendingBadgeCount,
    pendingTabVisible,
    showPendingTab,
    setShowPendingTab,
    showSwapTab,
    setShowSwapTab,
    showThemeShortcut,
    setShowThemeShortcut,
    showViewModeShortcut,
    setShowViewModeShortcut,
} from '../store';
import { KIND, type PortfolioSummary, type VaultAccountPublicInfo } from '../../../shared/types';
import { DEFAULT_AUTO_LOCK_MINUTES, DEFAULT_NETWORK } from '../../../shared/constants';

function mockPortfolio(overrides: Partial<PortfolioSummary> = {}): PortfolioSummary {
    return {
        address: '5Test',
        available: null,
        staked: null,
        reserved: 0,
        rewards: 0,
        lending: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        source: null,
        fetchedAt: Date.now(),
        ...overrides,
    };
}

const ALICE: VaultAccountPublicInfo = {
    id: 'acct_alice',
    label: 'Alice',
    address: '5Alice',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};
const BOB: VaultAccountPublicInfo = {
    id: 'acct_bob',
    label: 'Bob',
    address: '5Bob',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

function resetStore(): void {
    walletState.value = {
        hasVault: false,
        isLocked: true,
        accounts: [],
        network: { ...DEFAULT_NETWORK },
        autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
        blockTimeSeconds: 12,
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
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };
    portfolio.value = null;
    portfolioLoading.value = false;
    selectedAddress.value = null;
    showPendingTab.value = true;
    showSwapTab.value = true;
    showThemeShortcut.value = true;
    showViewModeShortcut.value = true;
}

describe('activeAccount', () => {
    beforeEach(resetStore);

    it('returns null when no accounts', () => {
        expect(activeAccount.value).toBeNull();
    });

    it('returns first account by default', () => {
        updateState({ ...walletState.value, accounts: [ALICE, BOB] });
        expect(activeAccount.value).toBe(ALICE);
    });

    it('returns selected account when valid', () => {
        updateState({ ...walletState.value, accounts: [ALICE, BOB] });
        selectAccount(BOB.address);
        expect(activeAccount.value).toBe(BOB);
    });

    it('falls back to first if selected address is unknown', () => {
        updateState({ ...walletState.value, accounts: [ALICE, BOB] });
        selectedAddress.value = '5Unknown';
        expect(activeAccount.value).toBe(ALICE);
    });
});

describe('totalBalance', () => {
    beforeEach(resetStore);

    it('returns null when no portfolio', () => {
        expect(totalBalance.value).toBeNull();
    });

    it('returns null when both unstaked and staked are null', () => {
        updatePortfolio(mockPortfolio());
        expect(totalBalance.value).toBeNull();
    });

    it('sums all an account holds: free, reserved, staked and the dividends owed', () => {
        updatePortfolio(mockPortfolio({ available: 10.5, reserved: 0.126, staked: 20.3, rewards: 0.25 }));
        expect(totalBalance.value).toBeCloseTo(31.176, 9);
    });

    it('counts what the account owns in its lending positions', () => {
        const short = { side: 'short' as const, netuid: 66, taoValue: 60, rootBacked: false };
        const losing = { side: 'short' as const, netuid: 9, taoValue: -5, rootBacked: true };
        updatePortfolio(mockPortfolio({ available: 1, staked: 100, lending: [short, losing] }));
        expect(totalBalance.value).toBe(156);
    });

    it('keeps the rest of the total when the positions could not be read', () => {
        updatePortfolio(mockPortfolio({ available: 1, staked: 100, lending: null }));
        expect(totalBalance.value).toBe(101);
    });

    it('counts every position it has a value for', () => {
        const short = { side: 'short' as const, netuid: 66, taoValue: 60, rootBacked: false };
        const unpriced = { side: 'long' as const, netuid: 9, taoValue: null, rootBacked: false };
        updatePortfolio(mockPortfolio({ available: 1, staked: 100, lending: [short, unpriced] }));
        expect(totalBalance.value).toBe(161);
    });

    it('is unknown without the free TAO or the stake, not smaller', () => {
        updatePortfolio(mockPortfolio({ available: 5, staked: null }));
        expect(totalBalance.value).toBeNull();
        updatePortfolio(mockPortfolio({ address: BOB.address, available: null, staked: 3.5 }));
        expect(totalBalance.value).toBeNull();
    });

    it('leaves out dividends it could not read, which show as unknown on their own', () => {
        updatePortfolio(mockPortfolio({ available: 1, staked: 100, rewards: null }));
        expect(totalBalance.value).toBe(101);
    });
});

describe('updatePortfolio', () => {
    beforeEach(resetStore);

    const read = { available: 5, reserved: 1, staked: 200, rewards: 2, lending: [] };
    const nothing = { available: null, reserved: null, staked: null, rewards: null, lending: null };

    it('keeps the last figures through a poll that failed, with their age, and says the node is out of reach', () => {
        updatePortfolio(mockPortfolio({ ...read, fetchedAt: 1_000 }));
        updatePortfolio(mockPortfolio({ ...nothing, error: 'RPC endpoint unavailable.', fetchedAt: 31_000 }));
        expect(portfolio.value).toMatchObject({ ...read, fetchedAt: 1_000 });
        expect(networkHealth.value).toBe('error');
    });

    it('takes the new figures beside the one it keeps', () => {
        updatePortfolio(mockPortfolio({ ...read, fetchedAt: 1_000 }));
        updatePortfolio(mockPortfolio({ ...read, available: 0, staked: null, fetchedAt: 31_000 }));
        expect(portfolio.value).toMatchObject({ available: 0, staked: 200, fetchedAt: 1_000 });
        updatePortfolio(mockPortfolio({ ...read, staked: 150, fetchedAt: 61_000 }));
        expect(portfolio.value).toMatchObject({ staked: 150, fetchedAt: 61_000 });
    });

    it('drops them after five minutes, and for another account', () => {
        updatePortfolio(mockPortfolio({ ...read, fetchedAt: 1_000 }));
        updatePortfolio(mockPortfolio({ ...nothing, address: BOB.address, fetchedAt: 31_000 }));
        expect(portfolio.value).toMatchObject(nothing);

        updatePortfolio(mockPortfolio({ ...read, fetchedAt: 1_000 }));
        updatePortfolio(mockPortfolio({ ...nothing, fetchedAt: 302_000 }));
        expect(portfolio.value).toMatchObject(nothing);
    });
});

describe('selectAccount', () => {
    beforeEach(resetStore);

    it('clears portfolio when switching accounts', () => {
        updatePortfolio(mockPortfolio({ available: 100, staked: 50, taoPriceInFiat: 200, fiatCurrency: 'usd' }));
        selectAccount(BOB.address);
        expect(portfolio.value).toBeNull();
    });

    it('skips update when address is already selected', () => {
        selectAccount(ALICE.address);
        updatePortfolio(mockPortfolio({ available: 42, taoPriceInFiat: 200, fiatCurrency: 'usd' }));
        selectAccount(ALICE.address);
        expect(portfolio.value).not.toBeNull();
        expect(selectedAddress.value).toBe(ALICE.address);
    });
});

describe('networkHealth', () => {
    beforeEach(resetStore);

    it('returns loading when portfolio is null and loading', () => {
        portfolioLoading.value = true;
        expect(networkHealth.value).toBe('loading');
    });

    it('returns connected when portfolio has data', () => {
        updatePortfolio(mockPortfolio({ available: 10, taoPriceInFiat: 200, fiatCurrency: 'usd' }));
        expect(networkHealth.value).toBe('connected');
    });

    it('returns error when portfolio has error and no data', () => {
        updatePortfolio(mockPortfolio({ error: 'timeout' }));
        expect(networkHealth.value).toBe('error');
    });

    it('returns connected when only a part could not be read', () => {
        updatePortfolio(mockPortfolio({ available: 5, staked: null }));
        expect(networkHealth.value).toBe('connected');
    });
});

describe('isCustomNetwork', () => {
    beforeEach(resetStore);

    it('returns false for default Latent network', () => {
        expect(isCustomNetwork.value).toBe(false);
    });

    it('returns true for custom endpoint', () => {
        updateState({
            ...walletState.value,
            network: { name: 'Custom', rpcEndpoint: 'ws://127.0.0.1:9944', genesisHash: '', chainId: '' },
        });
        expect(isCustomNetwork.value).toBe(true);
    });
});

describe('pendingBadgeCount verification gate', () => {
    beforeEach(resetStore);

    it('returns 0 before the snapshot is verified even when pendingCount > 0', () => {
        updateState({ ...walletState.value, hasVault: true, isLocked: false, pendingVerified: false, pendingCount: 5 });
        expect(pendingBadgeCount.value).toBe(0);
    });

    it('returns the pending count once the snapshot is verified', () => {
        updateState({ ...walletState.value, hasVault: true, isLocked: false, pendingVerified: true, pendingCount: 5 });
        expect(pendingBadgeCount.value).toBe(5);
    });

    it('returns 0 when locked regardless of a verified snapshot', () => {
        updateState({ ...walletState.value, hasVault: true, isLocked: true, pendingVerified: true, pendingCount: 5 });
        expect(pendingBadgeCount.value).toBe(0);
    });
});

describe('pendingTabVisible with showPendingTab', () => {
    beforeEach(resetStore);

    function unlockWithPendingOps() {
        updateState({ ...walletState.value, hasVault: true, isLocked: false, pendingVerified: true, pendingCount: 3 });
    }

    it('visible when showPendingTab=true and badge > 0', () => {
        unlockWithPendingOps();
        showPendingTab.value = true;
        expect(pendingTabVisible.value).toBe(true);
    });

    it('hidden when showPendingTab=false even with badge > 0', () => {
        unlockWithPendingOps();
        showPendingTab.value = false;
        expect(pendingTabVisible.value).toBe(false);
    });

    it('hidden when showPendingTab=true but badge = 0', () => {
        updateState({ ...walletState.value, hasVault: true, isLocked: false, pendingVerified: true, pendingCount: 0 });
        showPendingTab.value = true;
        expect(pendingTabVisible.value).toBe(false);
    });

    it('defaults to true', () => {
        expect(showPendingTab.value).toBe(true);
    });

    it('persists an explicit user preference', () => {
        const setItem = vi.fn();
        vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem });

        setShowPendingTab(false);

        expect(showPendingTab.value).toBe(false);
        expect(setItem).toHaveBeenCalledWith('tao_wallet_show_pending_tab', '0');
        vi.unstubAllGlobals();
    });
});

describe('showSwapTab', () => {
    beforeEach(resetStore);

    it('defaults to true', () => {
        expect(showSwapTab.value).toBe(true);
    });

    it.each([
        [null, true],
        ['0', false],
        ['1', true],
    ] as const)('restores %s as %s on startup', async (storedValue, expected) => {
        vi.resetModules();
        const getItem = vi.fn((key: string) => (key === 'tao_wallet_show_swap_tab' ? storedValue : null));
        vi.stubGlobal('localStorage', { getItem, setItem: vi.fn(), removeItem: vi.fn() });

        const { showSwapTab: reloadedShowSwapTab } = await import('../store');

        expect(reloadedShowSwapTab.value).toBe(expected);
        expect(getItem).toHaveBeenCalledWith('tao_wallet_show_swap_tab');
        vi.unstubAllGlobals();
    });

    it.each([
        [false, '0'],
        [true, '1'],
    ] as const)('persists %s as %s', (visible, storedValue) => {
        const setItem = vi.fn();
        vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem });

        setShowSwapTab(visible);

        expect(showSwapTab.value).toBe(visible);
        expect(setItem).toHaveBeenCalledExactlyOnceWith('tao_wallet_show_swap_tab', storedValue);
        vi.unstubAllGlobals();
    });
});

describe('showThemeShortcut', () => {
    beforeEach(resetStore);

    it('defaults to true', () => {
        expect(showThemeShortcut.value).toBe(true);
    });

    it('setShowThemeShortcut(false) updates signal', () => {
        setShowThemeShortcut(false);
        expect(showThemeShortcut.value).toBe(false);
    });

    it('setShowThemeShortcut(true) updates signal', () => {
        setShowThemeShortcut(false);
        setShowThemeShortcut(true);
        expect(showThemeShortcut.value).toBe(true);
    });
});

describe('showViewModeShortcut', () => {
    beforeEach(resetStore);

    it('defaults to true', () => {
        expect(showViewModeShortcut.value).toBe(true);
    });

    it('setShowViewModeShortcut(false) updates signal', () => {
        setShowViewModeShortcut(false);
        expect(showViewModeShortcut.value).toBe(false);
    });

    it('setShowViewModeShortcut(true) updates signal', () => {
        setShowViewModeShortcut(false);
        setShowViewModeShortcut(true);
        expect(showViewModeShortcut.value).toBe(true);
    });
});
