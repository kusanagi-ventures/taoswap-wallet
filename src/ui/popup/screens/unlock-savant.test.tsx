/**
 * Unit tests for the Unlock screen Savant input presence (unlock-savant.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage, i18n } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../lib/tabs', () => ({
    openOrFocusTab: vi.fn(),
}));

vi.mock('../../../platform/browser', () => ({
    webext: {
        runtime: { getURL: () => 'mock://icon-128.png' },
        storage: { local: { get: vi.fn(() => Promise.resolve({})) } },
    },
}));

import { Unlock } from './Unlock';
import { walletState } from '../../lib/store';
import { makePopupState } from '../../../test-helpers/popup-state';
import { APPROVAL_KIND, type ApprovalRequestRecord } from '../../../shared/types';

const PENDING_APPROVAL: ApprovalRequestRecord = {
    id: 'pending_unlock_request',
    kind: APPROVAL_KIND.connect,
    origin: 'https://dapp.example',
    status: 'pending',
    createdAt: 1,
    updatedAt: 1,
    expiresAt: 60_001,
    data: { appName: 'Example dApp' },
};

beforeEach(() => {
    sendMessageMock.mockReset();
    walletState.value = makePopupState({ isLocked: true });
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('Unlock screen Savant input', () => {
    it('renders the Savant footer input', () => {
        render(<Unlock />);
        expect(screen.getByRole('button', { name: i18n.t('home:askSavant') })).toBeTruthy();
    });

    it('reserves the pending approval slot above Savant when no approval exists', () => {
        const { container } = render(<Unlock />);
        const pendingSlot = container.querySelector('.unlock-screen__pending-slot');
        const savant = screen.getByRole('button', { name: i18n.t('home:askSavant') });

        expect(pendingSlot).toBeTruthy();
        if (!pendingSlot) throw new Error('Pending approval slot is missing.');
        expect(pendingSlot.querySelector('.unlock-screen__pending')).toBeNull();
        expect(pendingSlot.compareDocumentPosition(savant) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('renders a pending approval inside the existing slot without moving Savant', async () => {
        const { container } = render(<Unlock />);
        const pendingSlot = container.querySelector('.unlock-screen__pending-slot');
        const savant = screen.getByRole('button', { name: i18n.t('home:askSavant') });

        walletState.value = makePopupState({ isLocked: true, pendingRequests: [PENDING_APPROVAL] });
        const pendingButton = await screen.findByRole('button', {
            name: i18n.t('auth:unlock.pendingApproval', { count: 1 }),
        });

        if (!pendingSlot) throw new Error('Pending approval slot is missing.');
        await waitFor(() => expect(container.querySelector('.unlock-screen__pending-slot')).toBe(pendingSlot));
        expect(pendingSlot.contains(pendingButton)).toBe(true);
        expect(screen.getByRole('button', { name: i18n.t('home:askSavant') })).toBe(savant);
        expect(pendingSlot.compareDocumentPosition(savant) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        fireEvent.click(pendingButton);
        expect(sendMessageMock).toHaveBeenCalledWith('reopen_request', { requestId: PENDING_APPROVAL.id });
    });
});
