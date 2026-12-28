/**
 * Unit tests for navigate (src/ui/lib/__tests__/navigate.test.ts).
 */
import { describe, expect, it, beforeEach } from 'vitest';
import {
    screenStack,
    navDirection,
    currentScreen,
    canGoBack,
    activeTab,
    isRootScreen,
    push,
    openFromHome,
    pop,
    replace,
    replaceStack,
    switchTab,
    goBackOrHome,
    visitId,
} from '../navigate';

function resetNavigation(): void {
    screenStack.value = ['welcome'];
    navDirection.value = 'none';
}

describe('navigation state machine', () => {
    beforeEach(resetNavigation);

    it('starts at welcome', () => {
        expect(currentScreen.value).toBe('welcome');
        expect(canGoBack.value).toBe(false);
    });

    it('puts what the home opens in place of the screen beside it', () => {
        screenStack.value = ['settings', 'settings-security'];
        const seen: string[] = [];
        const stop = currentScreen.subscribe((screen) => seen.push(screen));
        openFromHome(() => push('send'));
        stop();
        expect(screenStack.value).toEqual(['home', 'send']);
        expect(seen).toEqual(['settings-security', 'send']);
    });

    it('names each opening of a screen, the same one opened again too', () => {
        const openings = [
            () => push('send'),
            () => push('send'),
            () => pop(),
            () => switchTab('home'),
            () => switchTab('home'),
            () => openFromHome(() => undefined),
        ];
        const ids = openings.map((open) => {
            open();
            expect(visitId()).toBe(visitId());
            return visitId();
        });
        expect(new Set(ids).size).toBe(openings.length);
    });

    it('push adds to stack and sets forward direction', () => {
        push('create-password');
        expect(currentScreen.value).toBe('create-password');
        expect(screenStack.value).toHaveLength(2);
        expect(navDirection.value).toBe('forward');
        expect(canGoBack.value).toBe(true);
    });

    it('pop returns to previous screen', () => {
        push('create-password');
        push('create-seed');
        pop();
        expect(currentScreen.value).toBe('create-password');
        expect(navDirection.value).toBe('back');
    });

    it('pop on single-item stack is no-op', () => {
        pop();
        expect(currentScreen.value).toBe('welcome');
        expect(screenStack.value).toHaveLength(1);
    });

    it('replace resets stack to single screen', () => {
        push('create-password');
        push('create-seed');
        replace('home');
        expect(screenStack.value).toEqual(['home']);
        expect(canGoBack.value).toBe(false);
        expect(navDirection.value).toBe('none');
    });

    it('replaceStack sets the full stack and enables back navigation', () => {
        replaceStack(['home', 'add-account', 'account-ledger']);
        expect(screenStack.value).toEqual(['home', 'add-account', 'account-ledger']);
        expect(currentScreen.value).toBe('account-ledger');
        expect(canGoBack.value).toBe(true);
        expect(navDirection.value).toBe('none');
    });

    it('switchTab only works for tab roots', () => {
        replace('home');
        switchTab('settings');
        expect(currentScreen.value).toBe('settings');
    });

    it('opens Swap as a root tab', () => {
        replace('home');
        switchTab('swap');
        expect(screenStack.value).toEqual(['swap']);
        expect(currentScreen.value).toBe('swap');
        expect(activeTab.value).toBe('swap');
    });

    it('returns to the previous screen from a nested flow', () => {
        replaceStack(['home', 'send']);
        goBackOrHome();
        expect(screenStack.value).toEqual(['home']);
        expect(navDirection.value).toBe('back');
    });

    it('returns to Wallet from a root flow without history', () => {
        replace('swap');
        goBackOrHome();
        expect(screenStack.value).toEqual(['home']);
        expect(navDirection.value).toBe('none');
    });

    it('shows root navigation on the correct screens', () => {
        expect(isRootScreen('home')).toBe(true);
        expect(isRootScreen('accounts')).toBe(false);
        expect(isRootScreen('announcements')).toBe(true);
        expect(isRootScreen('settings')).toBe(true);
        expect(isRootScreen('discover')).toBe(true);
        expect(isRootScreen('swap')).toBe(true);
        expect(isRootScreen('send')).toBe(false);
        expect(isRootScreen('multisig-details')).toBe(false);
        expect(isRootScreen('settings-security')).toBe(false);
    });
});

describe('activeTab computed', () => {
    beforeEach(resetNavigation);

    it('returns null for non-tab screens', () => {
        expect(activeTab.value).toBeNull();
    });

    it('returns home for home screen', () => {
        replace('home');
        expect(activeTab.value).toBe('home');
    });

    it('returns settings for add-account screen', () => {
        screenStack.value = ['add-account'];
        expect(activeTab.value).toBe('settings');
    });

    it('returns settings for account sub-screens', () => {
        screenStack.value = ['accounts', 'add-account', 'account-generate'];
        expect(activeTab.value).toBe('settings');
    });

    it('returns settings for settings sub-screens', () => {
        screenStack.value = ['settings', 'settings-network'];
        expect(activeTab.value).toBe('settings');
    });

    it('returns settings for deep settings sub-screens', () => {
        screenStack.value = ['settings', 'settings-security', 'settings-security-password'];
        expect(activeTab.value).toBe('settings');
    });

    it('returns settings for accounts screen (now pushed from settings)', () => {
        screenStack.value = ['settings', 'accounts'];
        expect(activeTab.value).toBe('settings');
    });

    it('returns settings when sites is pushed from settings', () => {
        screenStack.value = ['settings', 'sites'];
        expect(activeTab.value).toBe('settings');
    });

    it('returns discover for discover screen', () => {
        replace('discover');
        expect(activeTab.value).toBe('discover');
    });

    it('uses the latest root screen when a root flow preserves history', () => {
        screenStack.value = ['home', 'swap'];
        expect(activeTab.value).toBe('swap');
    });

    it('returns settings for account-generate sub-screen', () => {
        screenStack.value = ['account-generate'];
        expect(activeTab.value).toBe('settings');
    });
});
