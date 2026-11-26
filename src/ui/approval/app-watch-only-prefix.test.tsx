/**
 * Regression tests for the ApprovalApp watch-only guard (src/ui/approval/app-watch-only-prefix.test.tsx).
 *
 * A dApp may re-encode an injected address with its own chain prefix. The watch-only
 * screen must still appear for the same AccountId, otherwise the wizard offers to sign
 * with an account that holds no key.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { fromBufferToBase58 } from '@polkadot-api/substrate-bindings';
import { APPROVAL_KIND, KIND, type ApprovalRequestRecord, type PopupState } from '../../shared/types';
import { setupI18nForTests } from '../../i18n/test-setup';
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

const REQUEST_ID = 'req-watch-only-1';
const NATIVE_PREFIX = 42;
const POLKADOT_PREFIX = 0;
const WATCHED_KEY = new Uint8Array(32).fill(7);
const SIGNING_KEY = new Uint8Array(32).fill(9);
const WATCHED_ADDRESS = fromBufferToBase58(NATIVE_PREFIX)(WATCHED_KEY);
const WATCHED_FOREIGN_ADDRESS = fromBufferToBase58(POLKADOT_PREFIX)(WATCHED_KEY);
const SIGNING_ADDRESS = fromBufferToBase58(NATIVE_PREFIX)(SIGNING_KEY);
const SIGNING_FOREIGN_ADDRESS = fromBufferToBase58(POLKADOT_PREFIX)(SIGNING_KEY);
const WATCH_ONLY_TITLE = 'Cannot sign with watch-only account';

function buildRequest(address: string): ApprovalRequestRecord {
    return {
        id: REQUEST_ID,
        kind: APPROVAL_KIND.sign_payload,
        origin: 'https://app.example.com',
        status: 'pending',
        createdAt: Date.now() - 1_000,
        updatedAt: Date.now(),
        expiresAt: Date.now() + 600_000,
        data: { request: { address, method: '0x0400', genesisHash: '0xabc' } },
    } as unknown as ApprovalRequestRecord;
}

function buildState(): PopupState {
    return {
        network: { name: 'Finney', rpcEndpoint: 'wss://x', genesisHash: '0xabc', chainId: 'finney' },
        accounts: [
            {
                id: 'w1',
                label: 'Watched',
                address: WATCHED_ADDRESS,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.watch_only },
            },
            {
                id: 's1',
                label: 'Signer',
                address: SIGNING_ADDRESS,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
        ],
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

describe('ApprovalApp watch-only guard across ss58 prefixes', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        window.history.replaceState({}, '', `/?requestId=${REQUEST_ID}`);
    });

    afterEach(() => {
        cleanup();
    });

    it('blocks a watch-only account addressed in vault format', async () => {
        primeMessages(buildRequest(WATCHED_ADDRESS));
        render(<ApprovalApp />);

        expect(await screen.findByText(WATCH_ONLY_TITLE)).toBeTruthy();
        expect(screen.queryByTestId('sign-request')).toBeNull();
    });

    it('blocks the same watch-only account addressed in a foreign ss58 prefix', async () => {
        primeMessages(buildRequest(WATCHED_FOREIGN_ADDRESS));
        render(<ApprovalApp />);

        expect(await screen.findByText(WATCH_ONLY_TITLE)).toBeTruthy();
        expect(screen.queryByTestId('sign-request')).toBeNull();
    });

    it('still renders the wizard for a signing account in a foreign ss58 prefix', async () => {
        primeMessages(buildRequest(SIGNING_FOREIGN_ADDRESS));
        render(<ApprovalApp />);

        expect(await screen.findByTestId('sign-request')).toBeTruthy();
        expect(screen.queryByText(WATCH_ONLY_TITLE)).toBeNull();
    });
});
