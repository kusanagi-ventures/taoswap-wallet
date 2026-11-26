/** Behavioral tests for Appearance navigation visibility preferences. */
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { showSwapTabSig, showPendingTabSig, setShowSwapTabMock, setShowPendingTabMock } = vi.hoisted(() => ({
    showSwapTabSig: { value: true },
    showPendingTabSig: { value: true },
    setShowSwapTabMock: vi.fn(),
    setShowPendingTabMock: vi.fn(),
}));

vi.mock('../../../lib/store', () => ({
    walletState: { value: { fiatCurrency: 'usd' } },
    showSwapTab: showSwapTabSig,
    showPendingTab: showPendingTabSig,
    setShowSwapTab: (...args: unknown[]) => setShowSwapTabMock(...args),
    setShowPendingTab: (...args: unknown[]) => setShowPendingTabMock(...args),
}));

vi.mock('../../../lib/ui-mode', () => ({
    canUseSidePanelApi: () => false,
    readUiMode: vi.fn().mockResolvedValue('popup'),
}));

vi.mock('../../../lib/theme', () => ({
    getStoredThemePreference: vi.fn().mockResolvedValue('system'),
    getThemeLabel: (theme: string) => theme,
    isHiddenThemePreference: () => false,
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title }: { title: string }) => <div>{title}</div>,
}));

import { SettingsDisplay } from '../SettingsDisplay';

beforeEach(() => {
    showSwapTabSig.value = true;
    showPendingTabSig.value = true;
    setShowSwapTabMock.mockReset();
    setShowPendingTabMock.mockReset();
});

afterEach(cleanup);

describe('SettingsDisplay navigation visibility', () => {
    it('renders Show Swap immediately above Show Pending tab', () => {
        render(<SettingsDisplay />);

        const switches = screen.getAllByRole('switch');
        expect(switches).toHaveLength(2);
        expect(switches[0].textContent).toContain('Show Swap');
        expect(switches[0].textContent).toContain('Show Swap in the navigation bar');
        expect(switches[0].getAttribute('aria-checked')).toBe('true');
        expect(switches[1].textContent).toContain('Show Pending tab');
    });

    it('persists the inverse of the current Show Swap preference', () => {
        render(<SettingsDisplay />);

        fireEvent.click(screen.getByRole('switch', { name: /Show Swap/ }));

        expect(setShowSwapTabMock).toHaveBeenCalledExactlyOnceWith(false);
        expect(setShowPendingTabMock).not.toHaveBeenCalled();
    });
});
