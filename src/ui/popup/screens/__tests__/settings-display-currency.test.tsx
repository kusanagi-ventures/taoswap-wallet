// @vitest-environment jsdom

import { signal } from '@preact/signals';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';
import { DEFAULT_AUTO_LOCK_MINUTES, DEFAULT_BLOCK_TIME_SECONDS, DEFAULT_NETWORK } from '../../../../shared/constants';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import type { PopupState } from '../../../../shared/types';

const walletStateSig = signal({
    hasVault: true,
    isLocked: false,
    accounts: [],
    network: DEFAULT_NETWORK,
    autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
    blockTimeSeconds: DEFAULT_BLOCK_TIME_SECONDS,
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
} as PopupState);

const portfolioSig = signal(null);
const activeAccountSig = signal(null);
const { sendMessageMock, updateStateMock, refreshPortfolioNowMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    updateStateMock: vi.fn(),
    refreshPortfolioNowMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));
vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
    portfolio: portfolioSig,
    activeAccount: activeAccountSig,
    updateState: (...args: unknown[]) => updateStateMock(...args),
    refreshPortfolioNow: (...args: unknown[]) => refreshPortfolioNowMock(...args),
}));
vi.mock('../../../components/Header', () => ({
    Header: ({ title }: { title: string }) => <div>{title}</div>,
}));

let SettingsDisplayCurrency: typeof import('../SettingsDisplayCurrency').SettingsDisplayCurrency;

beforeAll(async () => {
    await initLanguage();
    ({ SettingsDisplayCurrency } = await import('../SettingsDisplayCurrency'));
});

beforeEach(() => {
    walletStateSig.value = { ...walletStateSig.value, fiatCurrency: 'usd' };
    sendMessageMock.mockReset().mockImplementation(async (action: string, payload?: { currency?: string }) => {
        if (action === 'get_supported_currencies') return ['usd', 'eur', 'jpy'];
        if (action === 'update_fiat_currency') {
            return { ...walletStateSig.value, fiatCurrency: payload?.currency ?? 'usd' };
        }
        return undefined;
    });
    updateStateMock.mockReset().mockImplementation((state: PopupState) => {
        walletStateSig.value = state;
    });
    refreshPortfolioNowMock.mockReset();
    vi.stubGlobal(
        'requestAnimationFrame',
        vi.fn(() => 1),
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('SettingsDisplayCurrency', () => {
    it('keeps currency choices named and persists only the arrow-selected currency', async () => {
        render(<SettingsDisplayCurrency />);

        await screen.findByRole('radiogroup', { name: 'Currency' });
        const options = screen.getAllByRole('radio');

        const usd = options.find((option) => option.textContent?.includes('USD'))!;
        fireEvent.keyDown(usd, { key: 'ArrowRight' });

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('update_fiat_currency', { currency: 'eur' }));
        expect(sendMessageMock.mock.calls.filter(([action]) => action === 'update_fiat_currency')).toEqual([
            ['update_fiat_currency', { currency: 'eur' }],
        ]);
        expect(updateStateMock).toHaveBeenCalledOnce();
        expect(refreshPortfolioNowMock).not.toHaveBeenCalled();
    });

    it('keeps one enabled tab stop without changing filtered-out persisted selection, then restores it', async () => {
        render(<SettingsDisplayCurrency />);

        await screen.findByRole('radiogroup', { name: 'Currency' });
        const search = screen.getByPlaceholderText('Search currencies...');
        fireEvent.input(search, { target: { value: 'eur' } });

        await waitFor(() => expect(screen.getAllByRole('radio')).toHaveLength(1));
        const eur = screen.getByRole('radio');
        expect(eur.getAttribute('aria-checked')).toBe('false');
        expect(eur.tabIndex).toBe(0);
        expect(walletStateSig.value.fiatCurrency).toBe('usd');
        expect(sendMessageMock.mock.calls.some(([action]) => action === 'update_fiat_currency')).toBe(false);

        fireEvent.input(search, { target: { value: '' } });

        const usd = await screen.findByRole('radio', { name: /US Dollar/ });
        await waitFor(() => expect(usd.getAttribute('aria-checked')).toBe('true'));
        expect(usd.tabIndex).toBe(0);
        expect(walletStateSig.value.fiatCurrency).toBe('usd');
        expect(sendMessageMock.mock.calls.some(([action]) => action === 'update_fiat_currency')).toBe(false);
    });
});
