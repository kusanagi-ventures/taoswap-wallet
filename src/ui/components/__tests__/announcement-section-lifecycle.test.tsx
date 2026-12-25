/**
 * AnnouncementSection action lifecycle contract for Pending-owned result retention.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';
import { KIND, type PendingAnnouncement, type PopupState, type VaultAccountPublicInfo } from '../../../shared/types';
import { makePopupState } from '../../../test-helpers/popup-state';
import { walletState } from '../../lib/store';

const lifecycleControl = vi.hoisted(() => ({
    txStatus: null as Record<string, unknown> | null,
    operationId: null as string | null,
    qrVisible: false,
    dismissQrFlow: vi.fn(),
}));

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: ({ operationId }: { operationId?: string | null }) => {
        lifecycleControl.operationId = operationId ?? null;
        return { status: lifecycleControl.txStatus, countdownSec: 0 };
    },
}));

vi.mock('../../lib/useQrSigningFlow', () => ({
    useQrSigningFlow: ({ operationId }: { operationId?: string | null }) => ({
        showQrFlow: lifecycleControl.qrVisible && Boolean(operationId),
        uosPayloadHex: lifecycleControl.qrVisible && operationId ? '0xqr' : null,
        dismissQrFlow: lifecycleControl.dismissQrFlow,
        regeneratePayload: vi.fn(),
    }),
}));

vi.mock('../PendingAnnouncements', () => ({
    PendingAnnouncements: (props: { onExecute: (id: string) => void; onCancel: (id: string) => void }) => (
        <div>
            <button type="button" data-testid="choose-execute" onClick={() => props.onExecute('ann-1')} />
            <button type="button" data-testid="choose-cancel" onClick={() => props.onCancel('ann-1')} />
        </div>
    ),
}));

vi.mock('../BottomSheet', () => ({
    BottomSheet: (props: { open: boolean; onClose: () => void; children: ComponentChildren }) =>
        props.open ? (
            <div data-testid="action-sheet">
                {props.children}
                <button type="button" data-testid="close-action-sheet" onClick={props.onClose} />
            </div>
        ) : null,
}));

vi.mock('../AuthConfirm', () => ({
    AuthConfirm: (props: { onAuth: (auth: { password: string }) => void; disabled?: boolean }) => (
        <button
            type="button"
            data-testid="auth-submit"
            disabled={props.disabled}
            onClick={() => props.onAuth({ password: 'secret' })}
        />
    ),
}));

vi.mock('../QrSigningFlow', () => ({
    QrSigningFlow: (props: { onCancel: () => void; onBack: () => void }) => (
        <div data-testid="qr-flow">
            <button type="button" data-testid="qr-cancel" onClick={props.onCancel} />
            <button type="button" data-testid="qr-back" onClick={props.onBack} />
        </div>
    ),
}));

vi.mock('../TxProgressInline', () => ({ TxProgressInline: () => null }));
vi.mock('../DeviceErrorSheet', () => ({ DeviceErrorSheet: () => null }));
vi.mock('../AlertSheet', () => ({ AlertSheet: () => null }));
vi.mock('../OperationDetailsSheet', () => ({ OperationDetailsSheet: () => null }));
vi.mock('../FeeBreakdown', () => ({ FeeBreakdown: () => null }));
vi.mock('../../popup/components/SignatoryPicker', () => ({ SignatoryPicker: () => null }));
vi.mock('../ui', () => ({
    Button: (props: {
        children: ComponentChildren;
        onClick?: () => void;
        disabled?: boolean;
        type?: 'button' | 'submit';
    }) => (
        <button type={props.type ?? 'button'} disabled={props.disabled} onClick={props.onClick}>
            {props.children}
        </button>
    ),
    AccountListItem: ({ account, onClick }: { account: VaultAccountPublicInfo; onClick?: () => void }) => (
        <button type="button" data-testid={`executor-${account.address}`} onClick={onClick} />
    ),
    CopyButton: () => null,
    Badge: (props: { children: ComponentChildren }) => <span>{props.children}</span>,
}));

import { AnnouncementSection, type AnnouncementOperationResult } from '../AnnouncementSection';

const OWNER = 'ADDR_A';
const DELEGATE = 'ADDR_B';
const MULTISIG = 'MSIG_ADDR';

function makeAnnouncement(overrides: Partial<PendingAnnouncement> = {}): PendingAnnouncement {
    return {
        id: 'ann-1',
        realAddress: OWNER,
        delegateAddress: DELEGATE,
        proxyType: 'Any',
        delay: 10,
        announcedAtBlock: 1000,
        callHash: '0xabcdef',
        callDataHex: '0x0400',
        status: 'ready',
        description: 'balances.transferKeepAlive',
        createdAt: '2025-01-01T00:00:00.000Z',
        decodedArgs: [],
        ...overrides,
    };
}

function makeQrAccount(): VaultAccountPublicInfo {
    return {
        id: 'acct_qr',
        label: 'Vault',
        address: DELEGATE,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.qr_signer, publicKeyHex: '0xabcdef' },
    };
}

function makeMultisigAccount(threshold = 2): VaultAccountPublicInfo {
    return {
        id: 'acct_msig',
        label: 'Treasury',
        address: MULTISIG,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.multisig, threshold, signatories: [OWNER, DELEGATE] },
    };
}

function makeState(accounts?: VaultAccountPublicInfo[]): PopupState {
    return makePopupState({
        ...(accounts ? { accounts } : {}),
        pendingAnnouncements: [makeAnnouncement()],
        pendingVerified: true,
    });
}

function installDefaultApi(): void {
    sendMessageMock.mockImplementation((action: string) => {
        if (action === 'get_account_balances') return Promise.resolve({ [DELEGATE]: '100000000000' });
        if (action === 'estimate_execute_announcement_fee') {
            return Promise.resolve({ estimatedFeeRao: '1000', estimatedWrapperFeeRao: null });
        }
        if (action === 'execute_announcement' || action === 'cancel_announcement') {
            return Promise.resolve({ operationId: 'op-1' });
        }
        if (action === 'cancel_announcement_multisig') return Promise.resolve({ operationId: 'op-msig' });
        if (action === 'get_destroyed_holdings') return Promise.resolve([]);
        if (action === 'get_swept_rests') return Promise.resolve([]);
        if (action === 'refresh_announcements') {
            return Promise.resolve({ announcements: walletState.value.pendingAnnouncements, currentBlock: 1011 });
        }
        if (action === 'get_state') return Promise.resolve(walletState.value);
        return Promise.resolve(undefined);
    });
}

async function openAndSubmit(kind: 'execute' | 'cancel'): Promise<void> {
    fireEvent.click(screen.getByTestId(`choose-${kind}`));
    if (kind === 'execute') {
        const executor = await screen.findByTestId(`executor-${DELEGATE}`);
        fireEvent.click(executor);
    } else {
        const withdraw = await screen.findByText('Withdraw as delegate');
        fireEvent.click(withdraw);
    }
    await waitFor(() => expect(screen.getByTestId('auth-submit')).toBeTruthy());
    fireEvent.click(screen.getByTestId('auth-submit'));
}

function renderSection(
    options: {
        onResult?: (result: AnnouncementOperationResult) => void;
        onActionInFlightChange?: (active: boolean) => void;
        cancelMode?: 'direct' | 'multisig';
    } = {},
) {
    const props = {
        accountAddress: OWNER,
        cancelMode: options.cancelMode ?? ('direct' as const),
        ...(options.cancelMode === 'multisig' ? { multisigAddress: MULTISIG, signatoryAddress: DELEGATE } : {}),
        ...(options.cancelMode === 'multisig' ? { multisigAccount: makeMultisigAccount() } : {}),
        announcementIds: ['ann-1'],
        initialCurrentBlock: 1011,
        onResult: options.onResult ?? vi.fn(),
        onActionInFlightChange: options.onActionInFlightChange,
    };
    const view = render(<AnnouncementSection {...props} />);
    return { ...view, props };
}

beforeEach(() => {
    lifecycleControl.txStatus = null;
    lifecycleControl.operationId = null;
    lifecycleControl.qrVisible = false;
    lifecycleControl.dismissQrFlow.mockReset();
    sendMessageMock.mockReset();
    installDefaultApi();
    walletState.value = makeState();
});

afterEach(() => {
    cleanup();
});

describe('AnnouncementSection action lifecycle', () => {
    it.each([
        ['execute', 'execute_announcement'],
        ['cancel', 'cancel_announcement'],
    ] as const)('publishes true synchronously before the %s API starts', async (kind, apiAction) => {
        const events: string[] = [];
        const originalImplementation = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, ...args: unknown[]) => {
            if (action === apiAction) events.push('api');
            return originalImplementation(action, ...args);
        });
        renderSection({ onActionInFlightChange: (active) => events.push(String(active)) });

        await openAndSubmit(kind);

        await waitFor(() => expect(events).toContain('api'));
        expect(events.slice(0, 2)).toEqual(['true', 'api']);
    });

    it('publishes true before an immediately dispatched multisig cancel starts', async () => {
        const events: string[] = [];
        const originalImplementation = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, ...args: unknown[]) => {
            if (action === 'cancel_announcement_multisig') events.push('api');
            return originalImplementation(action, ...args);
        });
        const base = makeState();
        walletState.value = {
            ...base,
            accounts: [...base.accounts, makeMultisigAccount()],
            pendingAnnouncements: [makeAnnouncement({ delegateAddress: MULTISIG, multisigAddress: MULTISIG })],
        };
        renderSection({
            cancelMode: 'multisig',
            onActionInFlightChange: (active) => events.push(String(active)),
        });

        await openAndSubmit('cancel');

        await waitFor(() => expect(events).toContain('api'));
        expect(events.slice(0, 2)).toEqual(['true', 'api']);
    });

    // A first approval leaves the announcement on the chain: "cancelled" told of a transaction that could still run.
    it.each([
        [2, 'Operation submitted'],
        [1, 'Announcement cancelled'],
    ])('titles a withdrawal through a multisig of threshold %i: %s', async (threshold, title) => {
        const base = makeState();
        walletState.value = {
            ...base,
            accounts: [...base.accounts, makeMultisigAccount(threshold)],
            pendingAnnouncements: [makeAnnouncement({ delegateAddress: MULTISIG, multisigAddress: MULTISIG })],
        };
        const onResult = vi.fn();
        const view = renderSection({ cancelMode: 'multisig', onResult });
        await openAndSubmit('cancel');
        await waitFor(() => expect(lifecycleControl.operationId).toBe('op-msig'));
        lifecycleControl.txStatus = { phase: 'done', txHash: '0xtx', blockHash: '0xblock' };
        await act(async () => view.rerender(<AnnouncementSection {...view.props} initialCurrentBlock={1012} />));
        await waitFor(() => expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ title })));
    });

    it.each([
        ['done', { phase: 'done', txHash: '0xtx', blockHash: '0xblock' }, 'success'],
        ['error', { phase: 'error', txHash: '0xtx', blockHash: '0xblock', error: 'failed' }, 'error'],
    ] as const)(
        'reports terminal %s with a transaction hash and releases retention',
        async (_name, status, expected) => {
            const lifecycle = vi.fn();
            const onResult = vi.fn();
            const view = renderSection({ onResult, onActionInFlightChange: lifecycle });
            await openAndSubmit('cancel');
            await waitFor(() => expect(lifecycle).toHaveBeenCalledWith(true));
            await waitFor(() => expect(lifecycleControl.operationId).toBe('op-1'));

            lifecycleControl.txStatus = status;
            await act(async () => view.rerender(<AnnouncementSection {...view.props} initialCurrentBlock={1012} />));

            await waitFor(() => expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ status: expected })));
            await waitFor(() => expect(lifecycle.mock.calls.map(([active]) => active)).toEqual([true, false]));
        },
    );

    it.each([
        ['done without a hash', { phase: 'done' }],
        ['error without a hash', { phase: 'error', error: 'failed' }],
    ] as const)('releases retention for %s without reporting a result', async (_name, status) => {
        const lifecycle = vi.fn();
        const onResult = vi.fn();
        const view = renderSection({ onResult, onActionInFlightChange: lifecycle });
        await openAndSubmit('cancel');
        await waitFor(() => expect(lifecycle).toHaveBeenCalledWith(true));
        await waitFor(() => expect(lifecycleControl.operationId).toBe('op-1'));

        lifecycleControl.txStatus = status;
        await act(async () => view.rerender(<AnnouncementSection {...view.props} initialCurrentBlock={1012} />));

        await waitFor(() => expect(lifecycle.mock.calls.map(([active]) => active)).toEqual([true, false]));
        expect(onResult).not.toHaveBeenCalled();
    });

    it('releases retention when starting the action rejects synchronously', async () => {
        const lifecycle = vi.fn();
        const originalImplementation = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, ...args: unknown[]) => {
            if (action === 'execute_announcement') throw new Error('start rejected');
            return originalImplementation(action, ...args);
        });
        renderSection({ onActionInFlightChange: lifecycle });

        await openAndSubmit('execute');

        await waitFor(() => expect(lifecycle.mock.calls.map(([active]) => active)).toEqual([true, false]));
    });

    it.each(['cancel', 'back'] as const)('releases retention when the QR flow goes %s', async (action) => {
        const lifecycle = vi.fn();
        lifecycleControl.qrVisible = true;
        walletState.value = makeState([makeQrAccount()]);
        renderSection({ onActionInFlightChange: lifecycle });

        fireEvent.click(screen.getByTestId('choose-execute'));
        await waitFor(() => expect(screen.getByText('Execute & Sign with Vault')).toBeTruthy());
        fireEvent.click(screen.getByText('Execute & Sign with Vault'));
        await waitFor(() => expect(screen.getByTestId('qr-flow')).toBeTruthy());
        fireEvent.click(screen.getByTestId(`qr-${action}`));

        await waitFor(() => expect(lifecycle.mock.calls.map(([active]) => active)).toEqual([true, false]));
    });

    it('does not start retention when the fee/auth sheet is cancelled before submission', async () => {
        const lifecycle = vi.fn();
        renderSection({ onActionInFlightChange: lifecycle });

        fireEvent.click(screen.getByTestId('choose-execute'));
        await waitFor(() => expect(screen.getByTestId('action-sheet')).toBeTruthy());
        fireEvent.click(screen.getByTestId('close-action-sheet'));

        expect(lifecycle).not.toHaveBeenCalled();
    });
});
