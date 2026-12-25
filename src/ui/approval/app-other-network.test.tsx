/** A request for another network than the wallet's, in its window. */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/preact';
import { setupI18nForTests } from '../../i18n/test-setup';
import { DEFAULT_NETWORK, TESTNET_GENESIS_HASH } from '../../shared/constants';
import { APPROVAL_KIND, type ApprovalRequestRecord, type PopupState } from '../../shared/types';
import { ApprovalApp } from './App';

const { sendMessageMock, listener } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    listener: { tell: (_: unknown) => {} },
}));

vi.mock('../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));
vi.mock('../lib/useActivityHeartbeat', () => ({ useActivityHeartbeat: () => undefined }));
vi.mock('../lib/state-subscription', () => ({
    subscribeToStateUpdates: (tell: (state: unknown) => void) => {
        listener.tell = tell;
        return () => undefined;
    },
}));
vi.mock('./screens/SignRequest', () => ({
    SignRequest: ({ request }: { request: ApprovalRequestRecord }) => <p>review: {request.callDecodeStatus}</p>,
}));

const stateOn = (genesisHash: string) =>
    ({
        network: { ...DEFAULT_NETWORK, genesisHash },
        accounts: [],
        blockTimeSeconds: 12,
    }) as unknown as PopupState;
let wallet: PopupState;

/** The worker reads a request only once the wallet is on its network. */
function requestFor(genesisHash: string): ApprovalRequestRecord {
    const isRead = genesisHash.toLowerCase() === wallet.network.genesisHash;
    return {
        id: 'req-network',
        kind: APPROVAL_KIND.sign_payload,
        origin: 'https://app.example.com',
        status: 'pending',
        createdAt: 1,
        updatedAt: isRead ? 2 : 1,
        expiresAt: Date.now() + 600_000,
        ...(isRead ? { callDecodeStatus: 'ok' } : {}),
        data: { request: { address: '5Main', method: '0x0400', genesisHash } },
    } as unknown as ApprovalRequestRecord;
}

const open = async (genesisHash: string) => {
    sendMessageMock.mockImplementation(async (type: string) =>
        type === 'get_request' ? requestFor(genesisHash) : type === 'get_state' ? wallet : undefined,
    );
    await act(async () => {
        render(<ApprovalApp />);
    });
};

beforeAll(async () => {
    await setupI18nForTests();
});

beforeEach(() => {
    sendMessageMock.mockReset();
    vi.stubGlobal('chrome', {
        storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
        i18n: { getUILanguage: () => 'en' },
    });
    window.history.replaceState({}, '', '/?requestId=req-network');
    wallet = stateOn(DEFAULT_NETWORK.genesisHash);
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it('names both networks and approves nothing, then is read at once when the wallet joins its network', async () => {
    await open(TESTNET_GENESIS_HASH);
    expect(await screen.findByRole('heading', { name: 'Network mismatch' })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' }).disabled).toBe(true);

    wallet = stateOn(TESTNET_GENESIS_HASH);
    await act(async () => listener.tell(wallet));
    expect(await screen.findByText('review: ok')).toBeTruthy();
});

it('is for the wallet’s network in capitals too, and is asked for once', async () => {
    await open(DEFAULT_NETWORK.genesisHash.toUpperCase().replace('0X', '0x'));
    expect(await screen.findByText('review: ok')).toBeTruthy();
    expect(sendMessageMock.mock.calls.filter(([type]) => type === 'get_request')).toHaveLength(1);
});
