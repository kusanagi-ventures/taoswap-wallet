// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { i18n } from '../../../../i18n';
import { screenStack } from '../../../lib/navigate';
import { SettingsFeedback } from '../SettingsFeedback';
import { TAO_APP_REVIEW_URL } from '../../../../shared/links';

const DISCORD_HREF = 'https://discord.com/channels/1363354957390024704/1539614295002718299';
const EMAIL_HREF = 'mailto:feedback@tao.app?subject=Feedback%20for%20TAOApp%20Wallet%20Extension';

describe('SettingsFeedback', () => {
    beforeEach(async () => {
        await i18n.changeLanguage('en');
        screenStack.value = ['settings', 'settings-feedback'];
        document.documentElement.dataset.uiMode = 'popup';
    });

    afterEach(() => {
        cleanup();
        delete document.documentElement.dataset.uiMode;
    });

    it.each(['popup', 'sidepanel'] as const)('renders the Feedback screen in %s mode', (uiMode) => {
        document.documentElement.dataset.uiMode = uiMode;
        const { container } = render(<SettingsFeedback />);

        expect(screen.getByRole('heading', { name: 'Feedback' })).toBeTruthy();
        expect(container.querySelector('header')?.className).toContain(
            uiMode === 'sidepanel' ? 'screen-header--sticky' : 'screen-header',
        );
    });

    it('renders exactly the approved permanent navigation options', () => {
        const { container } = render(<SettingsFeedback />);

        const links = screen.getAllByRole('link');
        expect(links).toHaveLength(3);

        const review = screen.getByRole('link', { name: /Leave a review\s+Chrome Web Store/ });
        expect(review.getAttribute('href')).toBe(TAO_APP_REVIEW_URL);
        expect(review.getAttribute('target')).toBe('_blank');
        expect(review.getAttribute('rel')).toBe('noopener noreferrer');

        const discord = screen.getByRole('link', { name: /Discord\s+Share feedback with the community/ });
        expect(discord.getAttribute('href')).toBe(DISCORD_HREF);
        expect(discord.getAttribute('target')).toBe('_blank');
        expect(discord.getAttribute('rel')).toBe('noopener noreferrer');

        const email = screen.getByRole('link', { name: /Email\s+feedback@tao.app/ });
        expect(email.getAttribute('href')).toBe(EMAIL_HREF);
        expect(email.getAttribute('target')).toBeNull();
        expect(email.getAttribute('rel')).toBeNull();
        expect(new URL(email.getAttribute('href')!).searchParams.get('subject')).toBe(
            'Feedback for TAOApp Wallet Extension',
        );

        const options = container.querySelector('.screen-content > .list-group');
        expect(options?.querySelectorAll(':scope > .list-row')).toHaveLength(3);
        expect(Array.from(options?.querySelectorAll(':scope > a, :scope > button') ?? [])).toEqual([
            review,
            discord,
            email,
        ]);
    });
});
