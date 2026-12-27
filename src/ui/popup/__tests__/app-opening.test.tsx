// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { makePopupState } from '../../../test-helpers/popup-state';
import { screenStack } from '../../lib/navigate';
import { walletState } from '../../lib/store';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));

vi.mock('../../lib/api', () => ({ sendMessage: sendMessageMock }));
vi.mock('../../../platform/browser', () => ({
    webext: { runtime: { getURL: (path: string) => `chrome-extension://test/${path}` } },
}));
vi.mock('../../lib/useActivityHeartbeat', () => ({ useActivityHeartbeat: () => undefined }));
vi.mock('../../lib/state-subscription', () => ({ subscribeToStateUpdates: () => () => undefined }));
vi.mock('../lib/pendingReturnRoute', () => ({
    consumePendingReturnRoute: () => null,
    subscribeToPendingReturnRoute: () => () => undefined,
}));
vi.mock('../../components/AlertSheet', () => ({
    AlertSheet: ({ open, title }: { open: boolean; title: string }) => (open ? title : null),
}));
vi.mock('../../components/MatrixRainCanvas', () => ({ MatrixRainCanvas: () => null }));
vi.mock('../../tour/ProductTourHost', () => ({ ProductTourHost: () => null }));

import { App } from '../App';
import { clearOnboarding, onboardingMnemonic } from '../lib/onboardingFlow';

describe('when the wallet locks', () => {
    beforeEach(() => {
        sendMessageMock.mockReset().mockImplementation(() => new Promise(() => undefined));
    });
    afterEach(() => {
        cleanup();
        clearOnboarding();
        screenStack.value = ['loading'];
    });

    it('leaves the restore screen, and forgets the phrase of a wallet just created', async () => {
        walletState.value = makePopupState({ hasVault: true, isLocked: false });
        screenStack.value = ['settings', 'restore-backup'];
        onboardingMnemonic.value = ['abandon'];
        const { container } = render(<App />);
        expect(container.querySelector('.app-shell')?.getAttribute('data-screen')).toBe('restore-backup');

        walletState.value = makePopupState({ hasVault: true, isLocked: true });
        await waitFor(() => expect(container.querySelector('.app-shell')?.getAttribute('data-screen')).toBe('unlock'));
        expect(onboardingMnemonic.value).toBeNull();
    });

    it('still lets a locked wallet be restored from its forgotten password', async () => {
        walletState.value = makePopupState({ hasVault: true, isLocked: true });
        screenStack.value = ['restore-backup'];
        const { container } = render(<App />);
        await Promise.resolve();
        expect(container.querySelector('.app-shell')?.getAttribute('data-screen')).toBe('restore-backup');
    });
});

describe('when another window switches the network', () => {
    const on = (genesisHash: string) => {
        const state = makePopupState({ hasVault: true, isLocked: false });
        return { ...state, network: { ...state.network, genesisHash } };
    };
    beforeEach(() => {
        sendMessageMock.mockReset().mockImplementation(() => new Promise(() => undefined));
    });
    afterEach(() => {
        cleanup();
        screenStack.value = ['loading'];
    });

    it.each([
        ['multisig-initiate', 'home'],
        ['settings-network', 'settings-network'],
    ] as const)('takes %s to %s', async (screen, then) => {
        walletState.value = on('0xa');
        screenStack.value = ['home', screen];
        const { container } = render(<App />);
        const shown = () => container.querySelector('.app-shell')?.getAttribute('data-screen');
        await waitFor(() => expect(shown()).toBe(screen));

        walletState.value = { ...on('0xa'), autoLockMinutes: 7 };
        await Promise.resolve();
        expect(shown()).toBe(screen);

        walletState.value = on('0xb');
        await waitFor(() => expect(shown()).toBe(then));
    });
});

describe('opening the popup', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        walletState.value = makePopupState({ hasVault: false, isLocked: true });
        screenStack.value = ['loading'];
    });

    afterEach(() => {
        cleanup();
        screenStack.value = ['loading'];
    });

    it('asks again when the wallet does not answer, and offers no new wallet meanwhile', async () => {
        sendMessageMock
            .mockRejectedValueOnce(new Error('Could not establish connection.'))
            .mockResolvedValue(makePopupState({ hasVault: true, isLocked: true }));
        const { container } = render(<App />);
        const shown = () => container.querySelector('.app-shell')?.getAttribute('data-screen');

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledTimes(1));
        await Promise.resolve();
        expect(shown()).toBe('loading');
        await waitFor(() => expect(shown()).toBe('unlock'), { timeout: 3_000 });
    });

    it('tells the order that ended since before, and nothing of it once the wallet is deleted elsewhere', async () => {
        const order = { operationId: 'txop_earlier', askedAt: Date.now() - 1_000 };
        const record = { ...order, phase: 'done', message: 'tx:status.inBlock' };
        sendMessageMock.mockImplementation(async (action) =>
            action === 'get_tx_operation_status' ? record : { ...makePopupState(), unseenOrders: [order] },
        );
        render(<App />);
        await screen.findByText('Your transaction went through');
        walletState.value = makePopupState({ hasVault: false });
        await waitFor(() => expect(screen.queryByText('Your transaction went through')).toBeNull());
    });

    it('shows Welcome once the wallet says there is none', async () => {
        sendMessageMock.mockResolvedValue(makePopupState({ hasVault: false, isLocked: true }));
        const { container } = render(<App />);
        await waitFor(() => expect(container.querySelector('.app-shell')?.getAttribute('data-screen')).toBe('welcome'));
    });
});
