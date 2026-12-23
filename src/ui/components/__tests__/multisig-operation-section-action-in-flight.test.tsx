/**
 * MultisigOperationSection onActionInFlightChange contract: reports true when an
 * action submission starts, and false only after the tracked tx op reaches a
 * terminal phase and the result has been delivered via onExecuteResult.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';
import { initLanguage, i18n } from '../../../i18n';
import { KIND, type PendingMultisigOp } from '../../../shared/types';
import { makePopupState } from '../../../test-helpers/popup-state';
import { walletState } from '../../lib/store';

const { sendMessageMock, txHookTestState } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    txHookTestState: {
        terminalDone: null as { txHash: string; blockHash?: string } | null,
    },
}));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: (params: { operationId?: string; enabled?: boolean }) => {
        const oid = params.operationId?.trim() ?? '';
        if (params.enabled === false || !oid) return { status: null, countdownSec: 0, refreshError: '' };
        if (txHookTestState.terminalDone) {
            return {
                status: {
                    phase: 'done' as const,
                    operationId: oid,
                    txHash: txHookTestState.terminalDone.txHash,
                    blockHash: txHookTestState.terminalDone.blockHash,
                    message: 'Done',
                },
                countdownSec: 0,
                refreshError: '',
            };
        }
        return { status: null, countdownSec: 0, refreshError: '' };
    },
}));

vi.mock('../../lib/useQrSigningFlow', () => ({
    useQrSigningFlow: () => ({
        showQrFlow: false,
        uosPayloadHex: null,
        dismissQrFlow: vi.fn(),
        regeneratePayload: vi.fn(),
    }),
}));

vi.mock('../BottomSheet', () => ({
    BottomSheet: ({ open, children }: { open: boolean; children?: ComponentChildren }) =>
        open ? <div data-testid="bottom-sheet">{children}</div> : null,
}));

vi.mock('../AuthConfirm', () => ({
    AuthConfirm: ({ onAuth, disabled }: { onAuth: (auth: { password: string }) => void; disabled?: boolean }) => (
        <button
            type="button"
            data-testid="auth-submit"
            disabled={disabled}
            onClick={() => onAuth({ password: 'pw' })}
        />
    ),
}));

vi.mock('../../popup/components/SignatoryPicker', () => ({
    SignatoryPicker: ({ onSelect }: { onSelect: (address: string) => void }) => (
        <button type="button" data-testid="pick-signatory" onClick={() => onSelect('ADDR_A')} />
    ),
}));

vi.mock('../PendingCard', () => ({
    PendingCard: ({ children }: { children?: ComponentChildren }) => <div data-testid="pending-card">{children}</div>,
}));

vi.mock('../TxProgressInline', () => ({ TxProgressInline: () => null }));
vi.mock('../QrSigningFlow', () => ({ QrSigningFlow: () => null }));
vi.mock('../DeviceErrorSheet', () => ({ DeviceErrorSheet: () => null }));
vi.mock('../OperationDetailsSheet', () => ({ OperationDetailsSheet: () => null }));
vi.mock('../BalanceAlertSheet', () => ({ BalanceAlertSheet: () => null }));
vi.mock('../AlertSheet', () => ({ AlertSheet: () => null }));
vi.mock('../FeeBreakdown', () => ({ FeeBreakdown: () => null, InfoLabel: () => null }));

import { MultisigOperationSection } from '../MultisigOperationSection';

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    txHookTestState.terminalDone = null;
    sendMessageMock.mockImplementation(async (type: unknown) => {
        if (type === 'get_account_balances') return { ADDR_A: '1000000000' };
        if (type === 'estimate_multisig_action_fee') return { estimatedFeeRao: '1000' };
        if (type === 'approve_multisig_operation') return { operationId: 'txop_1' };
        if (type === 'get_destroyed_holdings') return [];
        return {};
    });
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

const MULTISIG_ADDRESS = 'MSIG_ADDR';

function makeExecutableOp(): PendingMultisigOp {
    return {
        callHash: '0xhash1',
        when: { height: 100, index: 1 },
        depositRao: '1000000000',
        depositor: 'ADDR_B',
        approvals: ['ADDR_B'],
        callDataHex: '0x0400',
        decodedCall: { palletName: 'balances', callName: 'transferKeepAlive' },
    };
}

function setupState(): void {
    const base = makePopupState();
    walletState.value = {
        ...base,
        accounts: [
            ...base.accounts,
            {
                id: 'acct_msig',
                label: 'Treasury',
                address: MULTISIG_ADDRESS,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, threshold: 2, signatories: ['ADDR_A', 'ADDR_B'] },
            },
        ],
    };
}

describe('MultisigOperationSection onActionInFlightChange', () => {
    it('reports true on submit and false after the result is delivered', async () => {
        setupState();
        const onActionInFlightChange = vi.fn();
        const onExecuteResult = vi.fn();

        const view = render(
            <MultisigOperationSection
                multisigAddress={MULTISIG_ADDRESS}
                operations={[makeExecutableOp()]}
                onExecuteResult={onExecuteResult}
                onActionInFlightChange={onActionInFlightChange}
            />,
        );

        // Not notified while idle.
        expect(onActionInFlightChange).not.toHaveBeenCalled();

        // Open the execute sheet, pick a signatory, wait for the funding check, and authorize.
        fireEvent.click(screen.getByText(i18n.t('common:multisigOp.executeAction')));
        fireEvent.click(await screen.findByTestId('pick-signatory'));
        await waitFor(() => {
            expect((screen.getByTestId('auth-submit') as HTMLButtonElement).disabled).toBe(false);
        });
        fireEvent.click(screen.getByTestId('auth-submit'));

        await waitFor(() => {
            expect(onActionInFlightChange).toHaveBeenCalledWith(true);
        });
        expect(onActionInFlightChange).toHaveBeenCalledTimes(1);
        expect(onExecuteResult).not.toHaveBeenCalled();

        // The tracked tx op reaches `done`: the result is delivered, then the flag clears.
        txHookTestState.terminalDone = { txHash: '0xabc', blockHash: '0xblock' };
        view.rerender(
            <MultisigOperationSection
                multisigAddress={MULTISIG_ADDRESS}
                operations={[makeExecutableOp()]}
                onExecuteResult={onExecuteResult}
                onActionInFlightChange={onActionInFlightChange}
            />,
        );

        await waitFor(() => {
            expect(onExecuteResult).toHaveBeenCalledWith(
                expect.objectContaining({ status: 'success', kind: 'execute', txHash: '0xabc' }),
            );
        });
        await waitFor(() => {
            expect(onActionInFlightChange).toHaveBeenLastCalledWith(false);
        });
        expect(onActionInFlightChange).toHaveBeenCalledTimes(2);
    });
});
