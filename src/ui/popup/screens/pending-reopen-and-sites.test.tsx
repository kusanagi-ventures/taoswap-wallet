/**
 * Unit tests for src/ui/popup/screens/pending-reopen-and-sitesx (src/ui/popup/screens/pending-reopen-and-sites.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { Home } from './Home';
import { Sites } from './Sites';
import { NavBar } from '../../components/NavBar';
import {
    portfolio,
    portfolioLoading,
    selectedAddress,
    showBalances,
    showPendingTab,
    walletState,
} from '../../lib/store';
import { currentScreen, replace } from '../../lib/navigate';
import { APPROVAL_KIND, type ApprovalRequestRecord } from '../../../shared/types';
import { makePopupState } from '../../../test-helpers/popup-state';

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../platform/browser', () => ({
    webext: {
        runtime: {
            getURL: () => 'mock://icon-128.png',
        },
        storage: { local: { get: vi.fn(() => Promise.resolve({})) } },
    },
}));

interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function mockPortfolioResult(address: string) {
    return {
        address,
        available: null,
        staked: null,
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        source: null,
        fetchedAt: Date.now(),
    };
}

async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

describe('pending reopen and revoke dialog regressions', () => {
    const windowOpenMock = vi.fn();

    beforeEach(() => {
        sendMessageMock.mockReset();
        windowOpenMock.mockReset();
        vi.spyOn(window, 'open').mockImplementation(windowOpenMock as typeof window.open);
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

    it('shows only pending count in Home and routes to Sites on click', async () => {
        const pending: ApprovalRequestRecord[] = [
            {
                id: 'req_1',
                kind: APPROVAL_KIND.connect,
                origin: 'https://dapp.one',
                status: 'pending',
                approvalWindowId: 100,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                expiresAt: Date.now() + 60_000,
                data: { appName: 'DApp One' },
            },
            {
                id: 'req_2',
                kind: APPROVAL_KIND.sign_payload,
                origin: 'https://dapp.two',
                status: 'pending',
                approvalWindowId: 101,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                expiresAt: Date.now() + 120_000,
                data: { request: {} as never },
            },
        ];

        walletState.value = makePopupState({ pendingRequests: pending });
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'get_portfolio') return Promise.resolve(mockPortfolioResult('ADDR_A'));
            throw new Error(`Unexpected action: ${action} ${JSON.stringify(payload ?? {})}`);
        });

        render(<Home />);
        expect(screen.getByText('Pending approvals (2)')).toBeTruthy();
        expect(screen.queryByText('Open')).toBeNull();

        fireEvent.click(screen.getByLabelText('View pending approvals'));
        expect(currentScreen.value).toBe('sites');
    });

    it('uses accessible confirmation flow in Sites before revoke_origin', async () => {
        walletState.value = makePopupState({
            permissions: [
                {
                    origin: 'https://app.tao.test',
                    accountAddresses: ['ADDR_A'],
                },
            ],
        });

        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'revoke_origin') {
                return Promise.resolve(makePopupState({ permissions: [] }));
            }
            throw new Error(`Unexpected action: ${action}`);
        });

        render(<Sites />);

        fireEvent.click(screen.getByLabelText('Revoke app.tao.test'));
        expect(screen.getByText('Disconnect Site')).toBeTruthy();
        fireEvent.click(screen.getByText('Cancel'));

        const beforeConfirmCalls = sendMessageMock.mock.calls.filter(([action]) => action === 'revoke_origin');
        expect(beforeConfirmCalls).toHaveLength(0);

        fireEvent.click(screen.getByLabelText('Revoke app.tao.test'));
        fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
        await flushMicrotasks();

        const afterConfirmCalls = sendMessageMock.mock.calls.filter(([action]) => action === 'revoke_origin');
        expect(afterConfirmCalls).toHaveLength(1);
        expect(afterConfirmCalls[0]).toEqual(['revoke_origin', { origin: 'https://app.tao.test' }]);
    });

    it('pins Manage site Cancel and Save actions in the BottomSheet footer', () => {
        walletState.value = makePopupState({
            permissions: [
                {
                    origin: 'https://app.tao.test',
                    accountAddresses: ['ADDR_A'],
                },
            ],
        });

        render(<Sites />);

        fireEvent.click(screen.getByRole('button', { name: 'app.tao.test, 1 account' }));

        const cancelButton = screen.getByRole('button', { name: 'Cancel' });
        const saveButton = screen.getByRole('button', { name: 'Save' });
        const subtitle = screen.getByText('Select which accounts this site can access.');
        const footerRow = cancelButton.parentElement;

        expect(screen.getByText('Manage app.tao.test')).toBeTruthy();
        expect(subtitle.closest('.u-overflow-auto')).toBeNull();
        expect(footerRow).toBe(saveButton.parentElement);
        expect(footerRow?.querySelectorAll('button')).toHaveLength(2);
        expect(footerRow?.contains(subtitle)).toBe(false);
    });

    it('sorts all site cards by visible name and disambiguates origins across card types', () => {
        const now = Date.now();
        walletState.value = makePopupState({
            permissions: [
                { origin: 'https://zeta.test', accountAddresses: ['ADDR_A'] },
                { origin: 'http://localhost:5173', accountAddresses: ['ADDR_A'] },
                { origin: 'https://alpha.test', accountAddresses: ['ADDR_A'] },
            ],
            pendingRequests: [
                {
                    id: 'req_alpha',
                    kind: APPROVAL_KIND.sign_payload,
                    origin: 'https://alpha.test',
                    status: 'pending',
                    approvalWindowId: 100,
                    createdAt: now,
                    updatedAt: now,
                    expiresAt: now + 60_000,
                    data: { request: {} as never },
                },
                {
                    id: 'req_localhost',
                    kind: APPROVAL_KIND.sign_payload,
                    origin: 'http://localhost:3000',
                    status: 'pending',
                    approvalWindowId: 101,
                    createdAt: now,
                    updatedAt: now,
                    expiresAt: now + 60_000,
                    data: { request: {} as never },
                },
            ],
        });

        const { container } = render(<Sites />);
        const names = [...container.querySelectorAll('.connected-site-card .account-label')].map(
            (label) => label.textContent,
        );

        expect(names).toEqual(['alpha.test', 'localhost:3000', 'localhost:5173', 'zeta.test']);
        expect(screen.getByRole('region', { name: 'Pending Approvals for alpha.test' })).toBeTruthy();
        expect(screen.getByRole('region', { name: 'Pending Approvals for localhost:3000' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Open — Sign transaction — alpha.test' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Open — Sign transaction — localhost:3000' })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'localhost:5173, 1 account' }));
        expect(screen.getByText('Manage localhost:5173')).toBeTruthy();
    });

    it('keeps a unique hostname compact and disambiguates protocol-only collisions', () => {
        walletState.value = makePopupState({
            permissions: [
                { origin: 'http://localhost:3000', accountAddresses: ['ADDR_A'] },
                { origin: 'https://same.test', accountAddresses: ['ADDR_A'] },
                { origin: 'http://same.test', accountAddresses: ['ADDR_A'] },
            ],
        });

        render(<Sites />);

        expect(screen.getByText('localhost')).toBeTruthy();
        expect(screen.getByText('http://same.test')).toBeTruthy();
        expect(screen.getByText('https://same.test')).toBeTruthy();
    });

    it('renders pending-only approvals as one accessible nested site card', () => {
        const now = Date.now();
        walletState.value = makePopupState({
            pendingRequests: [
                {
                    id: 'req_pending_sign_1',
                    kind: APPROVAL_KIND.sign_payload,
                    origin: 'https://pending.test',
                    status: 'pending',
                    approvalWindowId: 100,
                    createdAt: now,
                    updatedAt: now,
                    expiresAt: now + 60_000,
                    data: { request: {} as never },
                },
                {
                    id: 'req_pending_sign_2',
                    kind: APPROVAL_KIND.sign_payload,
                    origin: 'https://pending.test',
                    status: 'pending',
                    approvalWindowId: 101,
                    createdAt: now,
                    updatedAt: now,
                    expiresAt: now + 120_000,
                    data: { request: {} as never },
                },
            ],
        });

        render(<Sites />);

        const originName = screen.getByText('pending.test');
        const pendingSection = screen.getByRole('region', { name: 'Pending Approvals for pending.test' });
        const pendingCard = pendingSection.closest('.connected-site-card');
        expect(pendingCard).not.toBeNull();
        expect(pendingCard?.contains(originName)).toBe(true);
        expect(within(pendingSection).getByText('2')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Open — Sign transaction — pending.test, 1 of 2' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Reject — Sign transaction — pending.test, 1 of 2' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Open — Sign transaction — pending.test, 2 of 2' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Reject — Sign transaction — pending.test, 2 of 2' })).toBeTruthy();
    });

    it('shows pending controls under connected site and prevents duplicate reopen calls', async () => {
        const pending: ApprovalRequestRecord[] = [
            {
                id: 'req_site_1',
                kind: APPROVAL_KIND.sign_payload,
                origin: 'https://app.tao.test',
                status: 'pending',
                approvalWindowId: 100,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                expiresAt: Date.now() + 60_000,
                data: { request: {} as never },
            },
        ];

        walletState.value = makePopupState({
            permissions: [
                {
                    origin: 'https://app.tao.test',
                    accountAddresses: ['ADDR_A'],
                },
            ],
            pendingRequests: pending,
        });

        const reopenDeferred = createDeferred<ApprovalRequestRecord>();
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'reopen_request') return reopenDeferred.promise;
            if (action === 'reject_request') return Promise.resolve();
            if (action === 'get_state') return Promise.resolve(makePopupState({ pendingRequests: pending }));
            throw new Error(`Unexpected action: ${action}`);
        });

        render(<Sites />);
        expect(screen.getByText('Pending Approvals')).toBeTruthy();
        const siteButton = screen.getByRole('button', { name: 'app.tao.test, 1 account' });
        const siteCard = siteButton.closest('.connected-site-card');
        const pendingSection = screen.getByRole('region', { name: 'Pending Approvals for app.tao.test' });
        expect(siteCard).not.toBeNull();
        expect(pendingSection).not.toBeNull();
        expect(siteCard?.contains(pendingSection)).toBe(true);
        expect(within(pendingSection).getByText('1')).toBeTruthy();
        const openButton = screen.getByRole('button', { name: 'Open — Sign transaction — app.tao.test' });
        fireEvent.click(openButton);
        fireEvent.click(openButton);

        const reopenCalls = sendMessageMock.mock.calls.filter(([action]) => action === 'reopen_request');
        expect(reopenCalls).toHaveLength(1);
        expect(reopenCalls[0]).toEqual(['reopen_request', { requestId: 'req_site_1' }]);

        reopenDeferred.resolve(pending[0]);
        await flushMicrotasks();

        fireEvent.click(screen.getByRole('button', { name: 'Reject — Sign transaction — app.tao.test' }));
        await flushMicrotasks();

        const rejectCalls = sendMessageMock.mock.calls.filter(([action]) => action === 'reject_request');
        expect(rejectCalls).toEqual([['reject_request', { requestId: 'req_site_1' }]]);
        expect(sendMessageMock.mock.calls.filter(([action]) => action === 'get_state')).toHaveLength(2);
    });

    it('shows pending count badge on Wallet tab icon', () => {
        walletState.value = makePopupState({
            pendingRequests: [
                {
                    id: 'req_badge',
                    kind: APPROVAL_KIND.connect,
                    origin: 'https://badge.test',
                    status: 'pending',
                    approvalWindowId: 12,
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                    expiresAt: Date.now() + 60_000,
                    data: { appName: 'Badge' },
                },
            ],
        });

        render(<NavBar />);
        const badge = screen.getByLabelText('Pending approvals count');
        expect(badge.textContent).toBe('1');
        expect(badge.classList.contains('navbar-badge--warning')).toBe(true);
    });

    it('shows Pending tab only when enabled and actionable items exist', () => {
        render(<NavBar />);
        expect(screen.queryByRole('button', { name: 'Pending' })).toBeNull();

        cleanup();
        walletState.value = makePopupState({ pendingCount: 1, pendingVerified: true });
        render(<NavBar />);
        expect(screen.getByRole('button', { name: 'Pending' })).toBeTruthy();

        cleanup();
        showPendingTab.value = false;
        render(<NavBar />);
        expect(screen.queryByRole('button', { name: 'Pending' })).toBeNull();
    });

    it('shows Pending tab when an on-chain announcement is the only actionable item', () => {
        walletState.value = makePopupState({
            pendingVerified: true,
            pendingCount: 1,
            pendingAnnouncements: [
                {
                    id: 'announcement_1',
                    callHash: '0x01',
                    callDataHex: '0x02',
                    description: 'Delayed proxy operation',
                    announcedAtBlock: 100,
                    delay: 10,
                    realAddress: 'ADDR_A',
                    delegateAddress: 'ADDR_B',
                    proxyType: 'Any',
                    status: 'pending',
                    createdAt: '2026-06-22T00:00:00.000Z',
                },
            ],
        });

        render(<NavBar />);

        expect(screen.getByRole('button', { name: 'Pending' })).toBeTruthy();
        expect(screen.getByLabelText('Pending announcements count').textContent).toBe('1');
    });

    it('keeps the active Pending tab mounted after the last actionable item disappears', () => {
        replace('announcements');

        render(<NavBar />);

        expect(screen.getByRole('button', { name: 'Pending' })).toBeTruthy();
    });

    it('toggles balance visibility and opens balance cards links', async () => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_portfolio') {
                return Promise.resolve({
                    address: 'ADDR_A',
                    available: 6.8262,
                    staked: 100.2874,
                    reserved: 0,
                    rewards: 0,
                    lending: [],
                    taoPriceInFiat: 186.48,
                    fiatCurrency: 'usd',
                    source: 'mock',
                    fetchedAt: Date.now(),
                });
            }
            throw new Error(`Unexpected action: ${action}`);
        });

        render(<Home />);
        await vi.waitFor(() => {
            expect(screen.getByText('107.11')).toBeTruthy();
        });

        fireEvent.click(screen.getByLabelText('Quick Controls'));
        fireEvent.click(screen.getByText('Hide balances'));
        expect(screen.getByText('Show balances')).toBeTruthy();
        expect(screen.queryByText('107.11')).toBeNull();

        fireEvent.click(screen.getByLabelText('TAO'));
        expect(currentScreen.value).toBe('portfolio');
    });
});
