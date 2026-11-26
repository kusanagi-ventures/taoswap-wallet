// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';
import { MessageAuthoritySheet } from '../MessageAuthoritySheet';
import { sendMessage } from '../../lib/api';
import type { MessageAuthorityQuote } from '../../../shared/messages';
import type { TxOperationStatus } from '../../../shared/types';
vi.mock('../../lib/api', () => ({ sendMessage: vi.fn() }));
vi.mock('../../lib/usePasskeyReady', () => ({ usePasskeyReady: () => ({ ready: false }) }));
beforeAll(async () => {
    await initLanguage();
});
afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});
const base: MessageAuthorityQuote = {
    address: 'owner',
    profile: 'ed25519-hashed',
    genesisHash: 'genesis',
    rpcEndpoint: 'wss://original.invalid',
    status: 'setup_required',
    generation: '0',
    nonce: '4',
};
describe('explicit message setup approval', () => {
    it.each(['current', 'changed', 'unknown'])(
        'propagates receipt verification without false success: %s',
        async (mode) => {
            const quote: MessageAuthorityQuote = { ...base, action: 'retire', feeRao: '123', callDataHex: '0x1234' };
            const operation: TxOperationStatus = {
                operationId: 'setup',
                kind: 'transfer',
                signerKind: 'software',
                phase: 'error',
                dispatchOutcome: 'unknown',
                txHash: '0x1234567890',
                verificationContext: { genesisHash: base.genesisHash, rpcEndpoint: base.rpcEndpoint },
                createdAt: 1,
                updatedAt: 1,
            };
            let complete!: (value: TxOperationStatus) => void;
            vi.mocked(sendMessage).mockImplementation(async (action, payload: any) => {
                if (action === 'prepare_message_authority') return payload.action ? quote : base;
                if (action === 'submit_message_authority') return { operationId: 'setup' };
                if (action === 'get_tx_operation_status')
                    return payload.refresh
                        ? new Promise<TxOperationStatus>((resolve) => {
                              complete = resolve;
                          })
                        : operation;
                throw new Error(`Unexpected action ${action}`);
            });
            const view = render(<MessageAuthoritySheet address="owner" onClose={vi.fn()} />);
            fireEvent.click(screen.getByRole('button', { name: 'Refresh authority' }));
            fireEvent.click(await screen.findByRole('button', { name: 'Retire generation zero' }));
            const approve = await screen.findByRole('button', { name: 'Approve setup and fee' });
            fireEvent.input(view.container.querySelector('input[type="password"]')!, {
                target: { value: 'test-password' },
            });
            fireEvent.click(approve);
            const verify = await screen.findByRole('button', { name: 'Verify transaction again' });
            expect(
                screen.getByText('Unable to complete this action. Refresh and review the current terms.'),
            ).toBeDefined();
            fireEvent.click(verify);
            if (mode === 'changed') view.rerender(<MessageAuthoritySheet address="other" onClose={vi.fn()} />);
            await act(async () =>
                complete(mode === 'unknown' ? operation : { ...operation, phase: 'done', dispatchOutcome: 'success' }),
            );
            await waitFor(() => {
                const error = screen.queryByText(
                    'Unable to complete this action. Refresh and review the current terms.',
                );
                if (mode === 'unknown') expect(error).not.toBeNull();
                else expect(error).toBeNull();
                const finality = screen.queryByText('Transaction included. Refresh authority after finalization.');
                if (mode === 'current') expect(finality).not.toBeNull();
                else expect(finality).toBeNull();
            });
            expect(
                vi.mocked(sendMessage).mock.calls.filter(([action]) => action === 'submit_message_authority'),
            ).toHaveLength(1);
            expect(sendMessage).toHaveBeenCalledWith('get_tx_operation_status', {
                operationId: 'setup',
                refresh: true,
            });
        },
    );
    it('shows the retirement fee before the separate authenticated setup action', async () => {
        const quote: MessageAuthorityQuote = {
            ...base,
            action: 'retire',
            feeRao: '123000000',
            callDataHex: '0x1234',
        };
        vi.mocked(sendMessage).mockImplementation(async (action, payload: any) => {
            if (action === 'prepare_message_authority') return payload.action ? quote : base;
            if (action === 'submit_message_authority') return { operationId: 'setup' };
            if (action === 'get_tx_operation_status') return null;
            throw new Error(`Unexpected action ${action}`);
        });
        const { container } = render(<MessageAuthoritySheet address="owner" onClose={vi.fn()} />);
        expect(sendMessage).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Refresh authority' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Retire generation zero' }));
        await screen.findByText('Estimated fee: 0.123 TAO');
        expect(screen.getByText('Estimated fee: 0.123 TAO')).toBeDefined();
        expect(sendMessage).toHaveBeenLastCalledWith('prepare_message_authority', {
            address: 'owner',
            action: 'retire',
        });
        const confirm = screen.getByRole('button', { name: 'Approve setup and fee' });
        expect((confirm as HTMLButtonElement).disabled).toBe(true);
        fireEvent.input(container.querySelector('input[type="password"]')!, { target: { value: 'test-password' } });
        fireEvent.click(confirm);
        await waitFor(() =>
            expect(sendMessage).toHaveBeenCalledWith('submit_message_authority', { quote, password: 'test-password' }),
        );
        expect(vi.mocked(sendMessage).mock.calls.some(([action]) => action === 'approve_request')).toBe(false);
    });
    it('offers hashed retirement without a capability lifetime or revoke action', async () => {
        vi.mocked(sendMessage).mockResolvedValue({ ...base, profile: 'ed25519-hashed' });
        render(<MessageAuthoritySheet address="owner" onClose={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Refresh authority' }));
        await screen.findByRole('button', { name: 'Retire generation zero' });
        expect(screen.queryByRole('button', { name: 'Revoke capability' })).toBeNull();
        expect(screen.queryByText('Custom days')).toBeNull();
        expect(sendMessage).toHaveBeenCalledOnce();
    });
});
