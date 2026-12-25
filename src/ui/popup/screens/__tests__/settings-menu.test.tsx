// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { i18n, initLanguage } from '../../../../i18n';
import { screenStack } from '../../../lib/navigate';
import { selectedAddress, showPendingTab, walletState } from '../../../lib/store';
import { TOUR_TARGETS } from '../../../tour/tourTargets';
import { WALLET_REFERENCE_TOURS } from '../../../tour/tourRegistry';
import { productTourReplayRequest } from '../../../tour/tourReplay';
import { makePopupState } from '../../../../test-helpers/popup-state';
import { KIND, type VaultAccountPublicInfo } from '../../../../shared/types';
import { Settings } from '../Settings';

const storageMock = { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) };

const SOFTWARE_ACCOUNT: VaultAccountPublicInfo = {
    id: 'settings-account',
    label: 'Main',
    address: '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const REFERENCE_LABELS = {
    homeFirstAccount: 'Wallet',
    discover: 'Discover',
    pending: 'Pending',
    settings: 'Settings',
} as const;

function setWallet(accounts: VaultAccountPublicInfo[], pendingAvailable: boolean): void {
    walletState.value = makePopupState({
        accounts,
        pendingVerified: true,
        pendingCount: pendingAvailable ? 1 : 0,
    });
    selectedAddress.value = accounts[0]?.address ?? null;
    showPendingTab.value = true;
}

function openGuidedTours(): void {
    const trigger = screen.getAllByRole('button').find((button) => button.textContent?.includes('Guided tours'));
    expect(trigger).toBeTruthy();
    fireEvent.click(trigger!);
}

beforeAll(async () => {
    vi.stubGlobal('chrome', {
        storage: { local: storageMock },
        i18n: { getUILanguage: () => 'en' },
    });
    await initLanguage();
});

describe('Settings menu', () => {
    beforeEach(async () => {
        await i18n.changeLanguage('en');
        screenStack.value = ['settings'];
        productTourReplayRequest.value = null;
        setWallet([SOFTWARE_ACCOUNT], true);
        document.documentElement.dataset.uiMode = 'popup';
    });

    afterEach(() => {
        cleanup();
        productTourReplayRequest.value = null;
        delete document.documentElement.dataset.uiMode;
    });

    it('renders all groups in the agreed top-level order', () => {
        const { container } = render(<Settings />);
        const labels = Array.from(container.querySelectorAll('.section-label')).map((el) => el.textContent);
        expect(labels).toEqual(['Wallet', 'Security', 'Appearance', 'Network', 'Advanced', 'Help', 'Danger zone']);
        expect(labels).not.toContain('');
    });

    it.each(['popup', 'sidepanel'] as const)(
        'keeps Help directly before Danger zone without a Feedback shortcut in %s mode',
        (uiMode) => {
            document.documentElement.dataset.uiMode = uiMode;
            const { container } = render(<Settings />);

            const help = screen.getByRole('button', { name: /About\s+v\d/ });
            const deleteWallet = screen.getByRole('button', {
                name: /Delete Wallet\s+Remove the wallet from this extension/,
            });
            const content = container.querySelector('.screen-content');
            const sections = Array.from(container.querySelectorAll('.screen-content > section'));
            const helpSection = help.closest('section');
            const dangerSection = deleteWallet.closest('section');

            expect(screen.queryByRole('button', { name: /Share feedback/ })).toBeNull();
            expect(screen.queryByRole('button', { name: /Feedback\s+Help us improve Taoswap Wallet/ })).toBeNull();
            expect(content?.classList.contains('u-pb-2')).toBe(true);
            expect(helpSection?.querySelector('.section-label')?.textContent).toBe('Help');
            expect(sections.indexOf(dangerSection!)).toBe(sections.indexOf(helpSection!) + 1);

            fireEvent.click(help);
            expect(screenStack.value).toEqual(['settings', 'settings-about']);
        },
    );

    it('renders the wallet group items and isolates the destructive delete item', () => {
        const { container } = render(<Settings />);
        const text = container.textContent ?? '';
        expect(text).toContain('Manage accounts');
        expect(text).toContain('Backup & Restore');
        expect(text).toContain('Connected sites');
        expect(text).toContain('Developer Mode');
        expect(text).toContain('Delete Wallet');

        const dangerLabels = container.querySelectorAll('.account-label.u-color-danger');
        expect(dangerLabels).toHaveLength(1);
        expect(dangerLabels[0].textContent).toBe('Delete Wallet');
    });

    it.each(['popup', 'sidepanel'] as const)('distinguishes RPC network settings from sites in %s mode', (uiMode) => {
        document.documentElement.dataset.uiMode = uiMode;
        render(<Settings />);
        const network = screen.getByRole('button', { name: /^Network\b/ });
        const sites = screen.getByRole('button', { name: /^Connected sites\b/ });
        const networkIcon = network.querySelector('svg')!;
        const sitesIcon = sites.querySelector('svg')!;
        expect(
            [...networkIcon.querySelectorAll('rect')].map((rect) => [
                rect.getAttribute('y'),
                rect.getAttribute('height'),
            ]),
        ).toEqual([
            ['2', '8'],
            ['14', '8'],
        ]);
        expect(networkIcon.querySelector('circle')).toBeNull();
        expect(sitesIcon.querySelector('circle')?.getAttribute('r')).toBe('10');
        for (const icon of [networkIcon, sitesIcon]) {
            expect([
                icon.getAttribute('width'),
                icon.getAttribute('stroke'),
                icon.getAttribute('stroke-width'),
            ]).toEqual(['20', 'var(--text-2)', '2']);
        }
        fireEvent.click(network);
        expect(screenStack.value).toEqual(['settings', 'settings-network']);
        screenStack.value = ['settings'];
        fireEvent.click(sites);
        expect(screenStack.value).toEqual(['settings', 'sites']);
    });

    it('pushes Accounts screen when Manage accounts is clicked', () => {
        const { container } = render(<Settings />);
        const manageBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Manage accounts'),
        );
        expect(manageBtn).toBeTruthy();

        fireEvent.click(manageBtn!);

        expect(screenStack.value).toEqual(['settings', 'accounts']);
    });

    it('exposes the Settings overview and reference targets on always-mounted elements', () => {
        const { container } = render(<Settings />);

        expect(container.querySelector('header')?.getAttribute('data-tour-id')).toBe(TOUR_TARGETS.settings.overview);
        expect(container.querySelector(`[data-tour-id="${TOUR_TARGETS.settings.reference}"]`)?.textContent).toContain(
            'Guided tours',
        );
    });

    it.each(['popup', 'sidepanel'] as const)(
        'navigates and requests every registry tour from %s Help with an exact root stack',
        (uiMode) => {
            document.documentElement.dataset.uiMode = uiMode;

            for (const reference of WALLET_REFERENCE_TOURS) {
                screenStack.value = ['settings', 'settings-about'];
                productTourReplayRequest.value = null;
                const view = render(<Settings />);
                openGuidedTours();

                expect(screen.getByRole('dialog', { name: 'Guided tours' })).toBeTruthy();
                expect(screen.getByRole('button', { name: 'Close guided tours' })).toBeTruthy();
                fireEvent.click(
                    screen.getByRole('button', {
                        name: new RegExp(`^${REFERENCE_LABELS[reference.tourId]}\\b`),
                    }),
                );

                expect(screenStack.value).toEqual([reference.rootScreen]);
                expect(productTourReplayRequest.value).toMatchObject({ tourId: reference.tourId });
                expect(screen.queryByRole('dialog', { name: 'Guided tours' })).toBeNull();
                view.unmount();
            }
        },
    );

    it.each(['popup', 'sidepanel'] as const)('hides Pending from %s Help when it is unavailable', (uiMode) => {
        document.documentElement.dataset.uiMode = uiMode;
        setWallet([SOFTWARE_ACCOUNT], false);
        render(<Settings />);
        openGuidedTours();

        expect(screen.queryByRole('button', { name: /^Pending\b/ })).toBeNull();
        expect(screen.getByRole('button', { name: /^Wallet\b/ })).toBeTruthy();
    });

    it.each(['popup', 'sidepanel'] as const)('hides Wallet from %s Help when there is no active account', (uiMode) => {
        document.documentElement.dataset.uiMode = uiMode;
        setWallet([], true);
        render(<Settings />);
        openGuidedTours();

        expect(screen.queryByRole('button', { name: /^Wallet\b/ })).toBeNull();
        expect(screen.getByRole('button', { name: /^Pending\b/ })).toBeTruthy();
    });
});
