// @vitest-environment jsdom
/** A connection window follows the wallet as it locks and opens, here or from another window. */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { setupI18nForTests } from '../../i18n/test-setup';
import { APPROVAL_KIND, KIND, type PopupState } from '../../shared/types';

const sendMessage = vi.hoisted(() => vi.fn());
const windows = vi.hoisted(() => ({ push: (_state: unknown) => {} }));
vi.mock('../lib/api', () => ({ sendMessage }));
vi.mock('../lib/usePasskeyReady', () => ({ usePasskeyReady: () => ({ ready: false }) }));
vi.mock('../lib/useActivityHeartbeat', () => ({ useActivityHeartbeat: () => undefined }));
vi.mock('../lib/state-subscription', () => ({
    subscribeToStateUpdates: (listener: (state: unknown) => void) => {
        windows.push = listener;
        return () => undefined;
    },
}));

import { ApprovalApp } from './App';

const ACCOUNT = {
    id: 'main',
    label: 'Main',
    address: '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX',
    createdAt: '',
    signer: { kind: KIND.software },
};
const REQUEST = {
    id: 'request',
    kind: APPROVAL_KIND.connect,
    origin: 'https://app.example.com',
    status: 'pending',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    expiresAt: Date.now() + 60_000,
    data: {},
};
let wallet: PopupState;
const stateOf = (isLocked: boolean) =>
    ({
        hasVault: true,
        isLocked,
        accounts: [ACCOUNT],
        proxyRelationships: [],
        network: { name: 'Finney', rpcEndpoint: 'wss://x', genesisHash: '0xabc', chainId: 'finney' },
    }) as unknown as PopupState;
const box = () => document.querySelector<HTMLInputElement>('input[type="password"]');
const push = (state: PopupState) =>
    act(() => {
        wallet = state;
        windows.push(state);
    });
/** The answers come under `act`, so that the first effects of the screen have run before anything is typed. */
const open = async (isLocked: boolean) => {
    wallet = stateOf(isLocked);
    render(<ApprovalApp />);
    await act(() => new Promise((resolve) => setTimeout(resolve)));
};
const unlock = async () => {
    fireEvent.input(box()!, { target: { value: 'typed' } });
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Unlock' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
};

beforeAll(setupI18nForTests);
beforeEach(() => {
    sendMessage.mockReset();
    window.history.replaceState(null, '', '/?requestId=request');
    sendMessage.mockImplementation(async (action: string) => {
        if (action === 'get_request') return REQUEST;
        if (action === 'unlock') wallet = stateOf(false);
        return wallet;
    });
});
afterEach(cleanup);

it('asks for the password again, in an empty box, after a lock from another window', async () => {
    await open(true);
    await unlock();
    await waitFor(() => expect(screen.getByText('Main')).toBeTruthy());

    push(stateOf(true));
    expect(screen.queryByText('Main')).toBeNull();
    expect(box()!.value).toBe('');
});

it('shows the accounts once another window has opened the wallet', async () => {
    await open(true);
    fireEvent.input(box()!, { target: { value: 'typed' } });
    push(stateOf(false));
    expect(screen.getByText('Main')).toBeTruthy();
    expect(box()).toBeNull();

    push(stateOf(true));
    expect(box()!.value).toBe('');
});

it('stays closed when the wallet locks as it is opened', async () => {
    await open(true);
    sendMessage.mockImplementation(async () => stateOf(true));
    await unlock();
    await waitFor(() => expect(box()!.value).toBe(''));
    expect(sendMessage).toHaveBeenCalledWith('unlock', { password: 'typed' });
    expect(screen.queryByText('Main')).toBeNull();
});
