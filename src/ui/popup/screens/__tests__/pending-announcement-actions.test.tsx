/**
 * Pending's announcement card must delegate the action decision to the real
 * AnnouncementSection so unsupported owner-side Reject routes stay hidden.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { KIND, type PendingAnnouncement, type PopupState } from '../../../../shared/types';
import { makePopupState } from '../../../../test-helpers/popup-state';
import { initLanguage } from '../../../../i18n';
import { walletState } from '../../../lib/store';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({ replace: vi.fn() }));
vi.mock('../../../lib/account-navigation', () => ({ navigateToAccount: vi.fn() }));
vi.mock('../../../components/Header', () => ({ Header: ({ title }: { title: string }) => <h1>{title}</h1> }));

import { Pending } from '../Pending';

const REAL_MULTISIG = 'MSIG_ADDR';
const ANNOUNCEMENT_ID = 'ann_1';

function makeRealMultisigAnnouncementState(): PopupState {
    const state = makePopupState({ pendingVerified: true });
    const announcement: PendingAnnouncement = {
        id: ANNOUNCEMENT_ID,
        realAddress: REAL_MULTISIG,
        delegateAddress: 'ADDR_A',
        callHash: '0x1234',
        callDataHex: '0x0400',
        description: 'proxy.proxy',
        announcedAtBlock: 100,
        delay: 10,
        proxyType: 'Any',
        status: 'pending',
        createdAt: '2024-01-01T00:00:00.000Z',
    };
    return {
        ...state,
        accounts: [
            ...state.accounts,
            {
                id: 'acct_msig',
                label: 'Treasury',
                address: REAL_MULTISIG,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, threshold: 2, signatories: ['ADDR_A', 'ADDR_B'] },
            },
        ],
        pendingAnnouncements: [announcement],
    };
}

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    sendMessageMock.mockReset();
    sendMessageMock.mockImplementation(async (action: string) => {
        if (action === 'refresh_announcements') {
            return { announcements: walletState.value.pendingAnnouncements, currentBlock: 101, removedIds: [] };
        }
        if (action === 'get_state' || action === 'refresh_pending') return walletState.value;
        if (action === 'get_account_balances') return { ADDR_A: '1000000000' };
        if (action === 'estimate_execute_announcement_fee') return { estimatedFeeRao: '1000' };
        if (action === 'cancel_announcement') return { operationId: 'op_withdraw' };
        return undefined;
    });
});

afterEach(cleanup);

describe('Pending — real multisig announcement actions', () => {
    it('submits direct delegate Withdraw from a real-multisig Pending group and never offers Reject', async () => {
        walletState.value = makeRealMultisigAnnouncementState();

        render(<Pending />);

        fireEvent.click(await screen.findByText('Cancel'));
        expect(await screen.findByText('Withdraw announcement')).toBeDefined();
        expect(screen.queryByText('Reject as account owner')).toBeNull();
        expect(screen.queryByText('Reject announcement')).toBeNull();
        expect(screen.queryByText('Select signatory')).toBeNull();
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('estimate_execute_announcement_fee', {
                accountAddress: 'ADDR_A',
                announcementId: ANNOUNCEMENT_ID,
                executorAddress: undefined,
                kind: 'cancel',
            }),
        );

        fireEvent.input(screen.getByPlaceholderText('Enter wallet password'), { target: { value: 'secret' } });
        fireEvent.click(screen.getByText('Withdraw announcement'));

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('cancel_announcement', {
                accountAddress: 'ADDR_A',
                announcementId: ANNOUNCEMENT_ID,
                password: 'secret',
            }),
        );
        expect(sendMessageMock.mock.calls.some(([action]) => action === 'cancel_announcement_multisig')).toBe(false);
    });

    it('offers to verify a withdrawal whose outcome the chain has not told', async () => {
        const answer = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string) =>
            action === 'get_tx_operation_status'
                ? {
                      operationId: 'op_withdraw',
                      phase: 'error',
                      error: 'accounts:messageAuthority.verificationUnknown',
                      txHash: `0x${'ab'.repeat(32)}`,
                      dispatchOutcome: 'unknown',
                      verificationContext: {},
                  }
                : answer(action),
        );
        walletState.value = makeRealMultisigAnnouncementState();
        render(<Pending />);
        fireEvent.click(await screen.findByText('Cancel'));
        await screen.findByText('Withdraw announcement');
        fireEvent.input(screen.getByPlaceholderText('Enter wallet password'), { target: { value: 'secret' } });
        fireEvent.click(screen.getByText('Withdraw announcement'));
        await screen.findByText('Cancel failed');
        expect(screen.getByRole('button', { name: 'Verify transaction again' })).toBeDefined();
    });

    it("lists another account's announcement the wallet can only watch, as its badge counts it", async () => {
        const state = makeRealMultisigAnnouncementState();
        const [announcement] = state.pendingAnnouncements;
        walletState.value = {
            ...state,
            pendingAnnouncements: [{ ...announcement, delegateAddress: 'OUTSIDE_ADDR', callDataHex: '' }],
        };

        render(<Pending />);

        expect(await screen.findAllByText('Treasury')).not.toHaveLength(0);
        expect(screen.queryByText('No pending items')).toBeNull();
        expect(screen.queryByText('Cancel')).toBeNull();
    });
});
