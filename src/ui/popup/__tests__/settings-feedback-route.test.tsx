// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { makePopupState } from '../../../test-helpers/popup-state';
import { screenStack } from '../../lib/navigate';
import { walletState } from '../../lib/store';

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(() => new Promise<never>(() => undefined)),
}));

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
vi.mock('../../components/AlertSheet', () => ({ AlertSheet: () => null }));
vi.mock('../../components/MatrixRainCanvas', () => ({ MatrixRainCanvas: () => null }));
vi.mock('../../tour/ProductTourHost', () => ({ ProductTourHost: () => null }));

import { App } from '../App';

describe('App feedback routing', () => {
    beforeEach(() => {
        sendMessageMock.mockClear();
        walletState.value = makePopupState({ hasVault: true, isLocked: false });
        screenStack.value = ['settings-feedback'];
    });

    afterEach(() => {
        cleanup();
        screenStack.value = ['loading'];
    });

    it('renders SettingsFeedback for the settings-feedback screen', () => {
        const { container } = render(<App />);

        expect(container.querySelector('.app-shell')?.getAttribute('data-screen')).toBe('settings-feedback');
        expect(screen.getByRole('heading', { name: 'Feedback' })).toBeTruthy();
    });
});
