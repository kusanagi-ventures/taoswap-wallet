/**
 * Unit tests for the Home screen Savant submit wiring (home-savant.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage, i18n } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});

import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { Home } from './Home';
import {
    portfolio,
    portfolioLoading,
    selectedAddress,
    showBalances,
    showPendingTab,
    walletState,
} from '../../lib/store';
import { replace } from '../../lib/navigate';
import { taoAppSavantUrl, TAO_APP_SAVANT_MATCH_PATTERNS } from '../../../shared/links';
import { makePopupState } from '../../../test-helpers/popup-state';

const { sendMessageMock, openOrFocusTabMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    openOrFocusTabMock: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../lib/tabs', () => ({
    openOrFocusTab: (...args: unknown[]) => openOrFocusTabMock(...args),
}));

vi.mock('../../../platform/browser', () => ({
    webext: {
        runtime: { getURL: () => 'mock://icon-128.png' },
        storage: { local: { get: vi.fn(() => Promise.resolve({})) } },
    },
}));

beforeEach(() => {
    sendMessageMock.mockReset();
    openOrFocusTabMock.mockReset();
    sendMessageMock.mockImplementation((action: string) => {
        if (action === 'get_portfolio') {
            return Promise.resolve({
                address: 'ADDR_A',
                unstakedTao: null,
                stakedTao: null,
                taoPriceInFiat: null,
                fiatCurrency: 'usd',
                source: null,
                fetchedAt: Date.now(),
            });
        }
        return Promise.resolve(undefined);
    });
    walletState.value = makePopupState();
    selectedAddress.value = 'ADDR_A';
    portfolio.value = null;
    portfolioLoading.value = false;
    showBalances.value = true;
    showPendingTab.value = true;
    replace('home');
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('Home Savant submit', () => {
    it('focuses the input when the field shell is clicked', async () => {
        const { container } = render(<Home />);
        const fieldShell = container.querySelector('.savant-field-shell');
        const label = container.querySelector('.savant-pulse');
        const placeholder = container.querySelector('.savant-placeholder');
        if (!fieldShell) throw new Error('Savant field shell is missing.');

        expect(label?.classList.contains('u-justify-center')).toBe(true);
        expect(placeholder?.classList.contains('u-color-2')).toBe(true);
        fireEvent.click(fieldShell);

        const input = await screen.findByRole('textbox', { name: i18n.t('home:savantInputAriaLabel') });
        expect(document.activeElement).toBe(input);
    });

    it('opens Savant in a reusable tab with the typed query', async () => {
        render(<Home />);

        // Reveal the input by activating the Savant control, then type a query.
        fireEvent.click(screen.getByRole('button', { name: i18n.t('home:savantInputAriaLabel') }));
        const input = await screen.findByRole('textbox', { name: i18n.t('home:savantInputAriaLabel') });
        fireEvent.input(input, { target: { value: 'How does staking work?' } });
        fireEvent.keyDown(input, { key: 'Enter' });

        expect(openOrFocusTabMock).toHaveBeenCalledTimes(1);
        expect(openOrFocusTabMock).toHaveBeenCalledWith({
            url: taoAppSavantUrl('How does staking work?'),
            matchUrl: TAO_APP_SAVANT_MATCH_PATTERNS,
            navigateOnReuse: true,
            logTag: '[savant]',
        });
    });
});
