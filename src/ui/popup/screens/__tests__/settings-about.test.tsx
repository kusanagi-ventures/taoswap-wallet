// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { i18n } from '../../../../i18n';
import { screenStack } from '../../../lib/navigate';
import { TAOSWAP_BASE_URL, TAOSWAP_PRIVACY_URL, WALLET_SOURCE_URL, STORE_REVIEW_URL } from '../../../../shared/links';

vi.mock('../../../../platform/browser', () => ({
    webext: { runtime: { getURL: (path: string) => `chrome-extension://test/${path}` } },
}));

import { SettingsAbout } from '../SettingsAbout';

describe('SettingsAbout', () => {
    beforeEach(async () => {
        await i18n.changeLanguage('en');
        screenStack.value = ['settings', 'settings-about'];
        document.documentElement.dataset.uiMode = 'popup';
    });

    afterEach(() => {
        cleanup();
        delete document.documentElement.dataset.uiMode;
    });

    it.each(['popup', 'sidepanel'] as const)(
        'renders Help navigation with Feedback after Privacy in %s mode',
        (uiMode) => {
            document.documentElement.dataset.uiMode = uiMode;
            const { container } = render(<SettingsAbout />);

            expect(screen.getByRole('heading', { name: 'About' })).toBeTruthy();
            expect(container.querySelector('header')?.className).toContain(
                uiMode === 'sidepanel' ? 'screen-header--sticky' : 'screen-header',
            );
            for (const paragraph of container.querySelectorAll('p')) {
                expect(paragraph.classList.contains('u-text-xs')).toBe(true);
                expect(paragraph.classList.contains('u-color-2')).toBe(true);
                expect(paragraph.classList.contains('sheet-text')).toBe(false);
            }

            const links = screen.getAllByRole('link');
            expect(links).toHaveLength(3);
            expect(links.map((link) => link.getAttribute('href'))).toEqual([
                TAOSWAP_BASE_URL,
                WALLET_SOURCE_URL,
                TAOSWAP_PRIVACY_URL,
            ]);
            for (const link of links) {
                expect(link.getAttribute('target')).toBe('_blank');
                expect(link.getAttribute('rel')).toBe('noopener noreferrer');
            }

            const feedback = screen.getByRole('button', { name: /Feedback\s+Help us improve Taoswap Wallet/ });
            const rows = Array.from(container.querySelector('.list-group')!.children);
            expect(STORE_REVIEW_URL).toBeNull();
            expect(screen.queryByRole('link', { name: /Leave a review/ })).toBeNull();
            expect(rows[rows.length - 2]).toBe(links[2]);
            expect(rows[rows.length - 1]).toBe(feedback);

            fireEvent.click(feedback);
            expect(screenStack.value).toEqual(['settings', 'settings-about', 'settings-feedback']);
        },
    );
});
