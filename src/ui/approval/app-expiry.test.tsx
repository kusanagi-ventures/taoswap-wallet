/**
 * Regression tests for ApprovalApp render precedence (src/ui/approval/app-expiry.test.tsx).
 *
 * A resolved request (approved/rejected/error) whose `expiresAt` is in the past must
 * surface its terminal outcome, not the generic "Request expired" screen.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import {
    APPROVAL_KIND,
    type ApprovalRequestRecord,
    type ApprovalRequestStatus,
    type PopupState,
} from '../../shared/types';
import { i18n } from '../../i18n';
import frApproval from '../../i18n/locales/fr/approval.json';
import { setupI18nForTests } from '../../i18n/test-setup';
import { APPROVAL_ERROR_MESSAGES } from '../../shared/tx-messages';
import { APPROVAL_PROXY_PLAN_POLL_MIN_MS, APPROVAL_PROXY_PLAN_POLL_MS, MS_PER_SECOND } from '../../shared/constants';
import { ApprovalApp } from './App';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    i18n: { getUILanguage: () => 'en' },
});

beforeAll(async () => {
    await setupI18nForTests();
});

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

vi.mock('../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../lib/useActivityHeartbeat', () => ({
    useActivityHeartbeat: () => undefined,
}));

vi.mock('../lib/state-subscription', () => ({
    subscribeToStateUpdates: () => () => undefined,
}));

vi.mock('./screens/ConnectRequest', () => ({
    ConnectRequest: () => <div data-testid="connect-request" />,
}));

vi.mock('./screens/SignRequest', () => ({
    SignRequest: () => <div data-testid="sign-request" />,
}));

const REQUEST_ID = 'req-expiry-1';

function buildRequest(status: ApprovalRequestStatus, expiresAt: number): ApprovalRequestRecord {
    return {
        id: REQUEST_ID,
        kind: APPROVAL_KIND.connect,
        origin: 'https://app.example.com',
        status,
        createdAt: Date.now() - 60_000,
        updatedAt: Date.now() - 30_000,
        expiresAt,
        data: {},
        error: status === 'error' ? 'boom' : undefined,
    } as ApprovalRequestRecord;
}

function buildState(): PopupState {
    return {
        network: { name: 'Finney', rpcEndpoint: 'wss://x', genesisHash: '0xabc', chainId: 'finney' },
        accounts: [],
        proxyRelationships: [],
    } as unknown as PopupState;
}

function primeMessages(request: ApprovalRequestRecord): void {
    sendMessageMock.mockImplementation((type: string) => {
        if (type === 'get_request') return Promise.resolve(request);
        if (type === 'get_state') return Promise.resolve(buildState());
        return Promise.resolve(undefined);
    });
}

describe('ApprovalApp expiry vs terminal status precedence', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        window.history.replaceState({}, '', `/?requestId=${REQUEST_ID}`);
    });

    afterEach(() => {
        cleanup();
    });

    it('signs on the network it shows, which it hands to the store the messages read', async () => {
        const { walletState } = await import('../lib/store');
        expect(walletState.value.network.genesisHash).not.toBe('0xabc');
        primeMessages(buildRequest('rejected', Date.now() - 10_000));
        render(<ApprovalApp />);
        await screen.findByText('Already rejected');
        expect(walletState.value.network.genesisHash).toBe('0xabc');
    });

    it('shows the resolved outcome (not "expired") for a rejected request whose expiry passed', async () => {
        primeMessages(buildRequest('rejected', Date.now() - 10_000));
        render(<ApprovalApp />);

        expect(await screen.findByText('Already rejected')).toBeTruthy();
        expect(screen.queryByText('Request expired')).toBeNull();
    });

    it('shows the resolved outcome for an approved request whose expiry passed', async () => {
        primeMessages(buildRequest('approved', Date.now() - 10_000));
        render(<ApprovalApp />);

        expect(await screen.findByText('Already approved')).toBeTruthy();
        expect(screen.queryByText('Request expired')).toBeNull();
    });

    it('shows the error outcome for an errored request whose expiry passed', async () => {
        primeMessages(buildRequest('error', Date.now() - 10_000));
        render(<ApprovalApp />);

        expect(await screen.findByText('Request failed')).toBeTruthy();
        expect(screen.queryByText('Request expired')).toBeNull();
    });

    it.each([
        ['approved', 'Approuvée'],
        ['rejected', 'Rejetée'],
        ['error', 'Échouée'],
        ['pending', 'Expirée'],
    ] as const)('names the state of a closed request in the language of the wallet: %s', async (status, shown) => {
        i18n.addResourceBundle('fr', 'approval', frApproval);
        await i18n.changeLanguage('fr');
        try {
            primeMessages(buildRequest(status, Date.now() - 10_000));
            render(<ApprovalApp />);
            expect(await screen.findByText(shown)).toBeTruthy();
        } finally {
            await i18n.changeLanguage('en');
        }
    });

    it('maps the internal regular-proxy classifier to the generic terminal message', async () => {
        const request = buildRequest('error', Date.now() - 10_000);
        request.error = APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable;
        primeMessages(request);
        render(<ApprovalApp />);

        expect(await screen.findByText('This request could not be completed.')).toBeTruthy();
        expect(screen.queryByText(APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable)).toBeNull();
    });

    it('translates a key-valued terminal error', async () => {
        const request = buildRequest('error', Date.now() - 10_000);
        request.error = APPROVAL_ERROR_MESSAGES.accountCannotSign;
        primeMessages(request);
        render(<ApprovalApp />);

        expect(await screen.findByText('This account has no signing key in this wallet.')).toBeTruthy();
    });

    it('passes a plain terminal error through untranslated', async () => {
        const request = buildRequest('error', Date.now() - 10_000);
        request.error = 'Signing request failed.';
        primeMessages(request);
        render(<ApprovalApp />);

        expect(await screen.findByText('Signing request failed.')).toBeTruthy();
    });

    it('keeps polling a pending sign request that already has a plan', async () => {
        const request = {
            ...buildRequest('pending', Date.now() + 600_000),
            kind: APPROVAL_KIND.sign_payload,
            proxyPlan: { kind: 'direct', feePayerAddress: '5Direct' },
            data: { request: { address: '5Direct', method: '0x0600' } },
        } as unknown as ApprovalRequestRecord;
        primeMessages(request);
        const getRequestCalls = () => sendMessageMock.mock.calls.filter((call) => call[0] === 'get_request').length;

        vi.useFakeTimers();
        try {
            render(<ApprovalApp />);
            await vi.advanceTimersByTimeAsync(0);
            const before = getRequestCalls();
            await vi.advanceTimersByTimeAsync(APPROVAL_PROXY_PLAN_POLL_MS * 2);
            expect(getRequestCalls()).toBeGreaterThan(before);
        } finally {
            vi.useRealTimers();
        }
    });

    it('stops asking for a request once it has expired', async () => {
        const request = {
            ...buildRequest('pending', Date.now() + 5_000),
            kind: APPROVAL_KIND.sign_payload,
            proxyPlan: { kind: 'direct', feePayerAddress: '5Direct' },
            data: { request: { address: '5Direct', method: '0x0600' } },
        } as unknown as ApprovalRequestRecord;
        primeMessages(request);
        const getRequestCalls = () => sendMessageMock.mock.calls.filter((call) => call[0] === 'get_request').length;

        vi.useFakeTimers();
        try {
            render(<ApprovalApp />);
            await vi.advanceTimersByTimeAsync(6_000);
            const before = getRequestCalls();
            await vi.advanceTimersByTimeAsync(APPROVAL_PROXY_PLAN_POLL_MS * 3);
            expect(getRequestCalls()).toBe(before);
        } finally {
            vi.useRealTimers();
        }
    });

    it('polls a pending sign request once per block', async () => {
        const request = {
            ...buildRequest('pending', Date.now() + 600_000),
            kind: APPROVAL_KIND.sign_payload,
            proxyPlan: { kind: 'direct', feePayerAddress: '5Direct' },
            data: { request: { address: '5Direct', method: '0x0600' } },
        } as unknown as ApprovalRequestRecord;
        const blockTimeSeconds = 6;
        const blocks = 5;
        sendMessageMock.mockImplementation((type: string) => {
            if (type === 'get_request') return Promise.resolve(request);
            if (type === 'get_state') return Promise.resolve({ ...buildState(), blockTimeSeconds });
            return Promise.resolve(undefined);
        });
        const getRequestCalls = () => sendMessageMock.mock.calls.filter((call) => call[0] === 'get_request').length;

        vi.useFakeTimers();
        try {
            render(<ApprovalApp />);
            await vi.advanceTimersByTimeAsync(0);
            const before = getRequestCalls();

            await vi.advanceTimersByTimeAsync(blockTimeSeconds * MS_PER_SECOND * blocks);

            // One poll per block, give or take where the first tick lands. The old fixed 2s cadence
            // would have produced fifteen here.
            const polls = getRequestCalls() - before;
            expect(polls).toBeGreaterThanOrEqual(blocks - 1);
            expect(polls).toBeLessThanOrEqual(blocks + 1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not poll faster than the floor on a chain with sub-second blocks', async () => {
        const request = {
            ...buildRequest('pending', Date.now() + 600_000),
            kind: APPROVAL_KIND.sign_payload,
            proxyPlan: { kind: 'direct', feePayerAddress: '5Direct' },
            data: { request: { address: '5Direct', method: '0x0600' } },
        } as unknown as ApprovalRequestRecord;
        sendMessageMock.mockImplementation((type: string) => {
            if (type === 'get_request') return Promise.resolve(request);
            if (type === 'get_state') return Promise.resolve({ ...buildState(), blockTimeSeconds: 0.25 });
            return Promise.resolve(undefined);
        });
        const getRequestCalls = () => sendMessageMock.mock.calls.filter((call) => call[0] === 'get_request').length;
        const window = APPROVAL_PROXY_PLAN_POLL_MIN_MS * 4;

        vi.useFakeTimers();
        try {
            render(<ApprovalApp />);
            await vi.advanceTimersByTimeAsync(0);
            const before = getRequestCalls();

            await vi.advanceTimersByTimeAsync(window);

            // Four floor-length slots, not the sixteen a 0.25s block would ask for.
            expect(getRequestCalls() - before).toBeLessThanOrEqual(5);
        } finally {
            vi.useRealTimers();
        }
    });

    it('still shows "expired" for a pending request whose expiry passed', async () => {
        primeMessages(buildRequest('pending', Date.now() - 10_000));
        render(<ApprovalApp />);

        expect(await screen.findByText('Request expired')).toBeTruthy();
    });
});
