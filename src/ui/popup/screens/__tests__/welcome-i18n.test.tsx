// @vitest-environment jsdom
import { describe, expect, it, beforeAll, beforeEach, vi } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/preact';
import { setupI18nForTests } from '../../../../i18n/test-setup';
import { i18n } from '../../../../i18n';
import { TOUR_TARGETS } from '../../../tour/tourTargets';
import { Welcome } from '../Welcome';

vi.mock('../../../lib/api', () => ({ sendMessage: vi.fn() }));
vi.mock('../../../../platform/browser', () => ({
    webext: {
        runtime: { getURL: () => '/mock-icon.png' },
        storage: { local: { get: vi.fn().mockResolvedValue({}) } },
    },
}));
vi.mock('../lib/onboardingFlow', () => ({
    clearOnboarding: vi.fn(),
    startOnboarding: vi.fn(),
}));

function welcomeText(key: string): string {
    return i18n.t(`welcome:${key}`);
}

beforeAll(async () => {
    vi.stubGlobal('chrome', {
        storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
        i18n: { getUILanguage: () => 'en' },
        sidePanel: {},
    });
    await setupI18nForTests();
});

beforeEach(() => {
    localStorage.clear();
});

describe('Welcome screen i18n', () => {
    it('renders translated title and subtitle', () => {
        const { container } = render(<Welcome />);
        expect(container.textContent).toContain(welcomeText('title'));
        expect(container.textContent).toContain(welcomeText('subtitle'));
    });

    it('renders translated action buttons', () => {
        const { container } = render(<Welcome />);
        expect(container.textContent).toContain(welcomeText('createWallet'));
        expect(container.textContent).toContain(welcomeText('importWallet'));
        expect(container.textContent).toContain(welcomeText('connectLedger'));
        expect(container.textContent).toContain(welcomeText('connectVault'));
        expect(container.textContent).toContain(welcomeText('restoreBackup'));
    });

    it('renders language toggle button with EN code', () => {
        const { container } = render(<Welcome />);
        const toggles = Array.from(container.querySelectorAll('.welcome-view-toggle'));
        const langBtn = toggles.find((b) => b.textContent?.includes('EN'));
        expect(langBtn).toBeTruthy();
    });

    it('renders the theme label from the shared theme helper', () => {
        const { container } = render(<Welcome />);
        const labels = Array.from(container.querySelectorAll('.welcome-view-toggle-label')).map((el) => el.textContent);
        expect(labels).toContain('Dark');
    });

    it('renders translated disclaimer text', () => {
        const { container } = render(<Welcome />);
        expect(container.textContent).toContain(welcomeText('disclaimer'));
        expect(container.textContent).toContain(welcomeText('disclaimerStorage'));
    });

    it('shows language dropdown on toggle click', async () => {
        const { container } = render(<Welcome />);
        const toggles = Array.from(container.querySelectorAll('.welcome-view-toggle'));
        const langBtn = toggles.find((b) => b.textContent?.includes('EN')) as HTMLButtonElement;
        fireEvent.click(langBtn);
        await waitFor(() => {
            expect(container.textContent).toContain('English');
        });
        expect(container.textContent).toContain('中文');
        expect(container.textContent).toContain('Русский');
    });

    it('does not show action descriptions until a button is hovered', () => {
        const { container } = render(<Welcome />);
        const hint = container.querySelector('.welcome-hint');

        expect(hint).toBeTruthy();
        expect(hint?.textContent).toBe('');
        expect(hint?.classList.contains('welcome-hint--visible')).toBe(false);
        expect(container.textContent).not.toContain(welcomeText('createDescription'));
        expect(container.textContent).not.toContain(welcomeText('importDescription'));
        expect(container.textContent).not.toContain(welcomeText('ledgerDescription'));
        expect(container.textContent).not.toContain(welcomeText('vaultDescription'));
        expect(container.textContent).not.toContain(welcomeText('restoreDescription'));
    });

    it('shows the matching description on button hover', () => {
        const { container } = render(<Welcome />);
        const createBtn = Array.from(container.querySelectorAll('.welcome-action')).find((btn) =>
            btn.textContent?.includes(welcomeText('createWallet')),
        ) as HTMLButtonElement;
        const hint = container.querySelector('.welcome-hint') as HTMLSpanElement;

        fireEvent.mouseEnter(createBtn);

        expect(hint.textContent).toBe(welcomeText('createDescription'));
        expect(hint.classList.contains('welcome-hint--visible')).toBe(true);
    });

    it('attaches first launch tour targets to real welcome actions', () => {
        const { container } = render(<Welcome />);

        expect(
            container.querySelector(`[data-tour-id="${TOUR_TARGETS.firstLaunch.preferences}"]`)?.textContent,
        ).toContain('Dark');
        expect(
            container.querySelector(`[data-tour-id="${TOUR_TARGETS.firstLaunch.preferences}"]`)?.textContent,
        ).toContain('EN');
        expect(
            container.querySelector(`[data-tour-id="${TOUR_TARGETS.firstLaunch.createWallet}"]`)?.textContent,
        ).toContain(welcomeText('createWallet'));
        expect(
            container.querySelector(`[data-tour-id="${TOUR_TARGETS.firstLaunch.importWallet}"]`)?.textContent,
        ).toContain(welcomeText('importWallet'));
        expect(
            container.querySelector(`[data-tour-id="${TOUR_TARGETS.firstLaunch.externalSigners}"]`)?.textContent,
        ).toContain(welcomeText('connectLedger'));
        expect(
            container.querySelector(`[data-tour-id="${TOUR_TARGETS.firstLaunch.externalSigners}"]`)?.textContent,
        ).toContain(welcomeText('connectVault'));
        expect(
            container.querySelector(`[data-tour-id="${TOUR_TARGETS.firstLaunch.restoreBackup}"]`)?.textContent,
        ).toContain(welcomeText('restoreBackup'));
    });

    it('shows ledger and vault descriptions on hover', () => {
        const { container } = render(<Welcome />);
        const hint = container.querySelector('.welcome-hint') as HTMLSpanElement;

        const ledgerBtn = Array.from(container.querySelectorAll('.welcome-action')).find((btn) =>
            btn.textContent?.includes(welcomeText('connectLedger')),
        ) as HTMLButtonElement;
        fireEvent.mouseEnter(ledgerBtn);
        expect(hint.textContent).toBe(welcomeText('ledgerDescription'));

        fireEvent.mouseLeave(ledgerBtn);

        const vaultBtn = Array.from(container.querySelectorAll('.welcome-action')).find((btn) =>
            btn.textContent?.includes(welcomeText('connectVault')),
        ) as HTMLButtonElement;
        fireEvent.mouseEnter(vaultBtn);
        expect(hint.textContent).toBe(welcomeText('vaultDescription'));
    });

    it('hides the description when the pointer leaves the button', () => {
        const { container } = render(<Welcome />);
        const importBtn = Array.from(container.querySelectorAll('.welcome-action')).find((btn) =>
            btn.textContent?.includes(welcomeText('importWallet')),
        ) as HTMLButtonElement;
        const hint = container.querySelector('.welcome-hint') as HTMLSpanElement;

        fireEvent.mouseEnter(importBtn);
        expect(hint.textContent).toBe(welcomeText('importDescription'));

        fireEvent.mouseLeave(importBtn);

        expect(hint.textContent).toBe('');
        expect(hint.classList.contains('welcome-hint--visible')).toBe(false);
    });
});
