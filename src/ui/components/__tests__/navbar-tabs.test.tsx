/**
 * Unit tests for the root navigation tabs.
 */
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';

const {
    activeTabSig,
    walletStateSig,
    pendingBadgeCountSig,
    pendingTabVisibleSig,
    showSwapTabSig,
    stakingEntryIntentPrefillSig,
    stakingNetuidPrefillSig,
    stakingHotkeyPrefillSig,
    switchTabMock,
} = vi.hoisted(() => ({
    activeTabSig: { value: 'home' },
    walletStateSig: { value: { pendingRequests: [] } },
    pendingBadgeCountSig: { value: 0 },
    pendingTabVisibleSig: { value: false },
    showSwapTabSig: { value: true },
    stakingEntryIntentPrefillSig: { value: null as 'stake' | 'unstake' | 'swap' | null },
    stakingNetuidPrefillSig: { value: null as number | null },
    stakingHotkeyPrefillSig: { value: null as string | null },
    switchTabMock: vi.fn(),
}));

vi.mock('../../lib/navigate', () => ({
    activeTab: activeTabSig,
    switchTab: (...args: unknown[]) => switchTabMock(...args),
}));

vi.mock('../../lib/store', () => ({
    walletState: walletStateSig,
    pendingBadgeCount: pendingBadgeCountSig,
    pendingTabVisible: pendingTabVisibleSig,
    showSwapTab: showSwapTabSig,
    stakingEntryIntentPrefill: stakingEntryIntentPrefillSig,
    stakingNetuidPrefill: stakingNetuidPrefillSig,
    stakingHotkeyPrefill: stakingHotkeyPrefillSig,
}));

import { NavBar } from '../NavBar';
import { STAKING_SWAP_TRANSLATION_KEY } from '../../popup/screens/stake/stakeConstants';

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    activeTabSig.value = 'home';
    pendingTabVisibleSig.value = false;
    pendingBadgeCountSig.value = 0;
    showSwapTabSig.value = true;
    stakingEntryIntentPrefillSig.value = null;
    stakingNetuidPrefillSig.value = null;
    stakingHotkeyPrefillSig.value = null;
    switchTabMock.mockReset();
});

afterEach(cleanup);

describe('NavBar root tabs', () => {
    it('places Swap between Wallet and Discover using the Swap title translation', () => {
        render(<NavBar />);

        expect(STAKING_SWAP_TRANSLATION_KEY).toBe('staking:tab.swap');
        expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
            'Wallet',
            'Swap',
            'Discover',
            'Settings',
        ]);

        stakingNetuidPrefillSig.value = 42;
        stakingHotkeyPrefillSig.value = '5StaleHotkey';
        switchTabMock.mockImplementationOnce(() => {
            expect(stakingEntryIntentPrefillSig.value).toBe('swap');
            expect(stakingNetuidPrefillSig.value).toBeNull();
            expect(stakingHotkeyPrefillSig.value).toBeNull();
        });

        fireEvent.click(screen.getByRole('button', { name: 'Swap' }));

        expect(stakingEntryIntentPrefillSig.value).toBe('swap');
        expect(stakingNetuidPrefillSig.value).toBeNull();
        expect(stakingHotkeyPrefillSig.value).toBeNull();
        expect(switchTabMock).toHaveBeenCalledExactlyOnceWith('swap');
    });

    it('does not leave a deferred Swap intent when the active Swap tab is clicked again', () => {
        activeTabSig.value = 'swap';
        render(<NavBar />);

        fireEvent.click(screen.getByRole('button', { name: 'Swap' }));

        expect(stakingEntryIntentPrefillSig.value).toBeNull();
        expect(switchTabMock).toHaveBeenCalledExactlyOnceWith('swap');
    });

    it('preserves the root-tab order when Pending is visible', () => {
        pendingTabVisibleSig.value = true;
        render(<NavBar />);

        expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
            'Wallet',
            'Swap',
            'Discover',
            'Pending',
            'Settings',
        ]);
    });

    it('hides Swap without changing the order of the remaining root tabs', () => {
        showSwapTabSig.value = false;
        render(<NavBar />);

        expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
            'Wallet',
            'Discover',
            'Settings',
        ]);
    });

    it('keeps the active Swap root visible until the user leaves it', () => {
        activeTabSig.value = 'swap';
        showSwapTabSig.value = false;
        render(<NavBar />);

        expect(screen.getByRole('button', { name: 'Swap' }).getAttribute('aria-current')).toBe('page');
    });

    it('preserves Pending placement when Swap is hidden', () => {
        showSwapTabSig.value = false;
        pendingTabVisibleSig.value = true;
        render(<NavBar />);

        expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
            'Wallet',
            'Discover',
            'Pending',
            'Settings',
        ]);
    });
});
