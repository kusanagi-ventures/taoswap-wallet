// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { encodeAddress } from '@polkadot/util-crypto';
import { initLanguage } from '../../../i18n';
import { RecipientRegistrationSheet } from '../RecipientRegistrationSheet';
import { sendMessage } from '../../lib/api';
import { walletState } from '../../lib/store';
import type { TxOperationStatus } from '../../../shared/types';
import type { RecipientRegistrationQuote } from '../../../shared/messages';
vi.mock('../../lib/api', () => ({ sendMessage: vi.fn() }));
vi.mock('../../lib/usePasskeyReady', () => ({ usePasskeyReady: () => ({ ready: false }) }));
vi.mock('../QrPayloadDisplay', () => ({
    QrPayloadDisplay: ({ uosPayloadHex }: { uosPayloadHex: string }) => <div>Signing payload {uosPayloadHex}</div>,
    QR_SIZE: 200,
}));
vi.mock('../QrScanner', () => ({
    QrScanner: ({ onScan }: { onScan: (value: string) => void }) => (
        <button onClick={() => onScan(`0x01${'ab'.repeat(64)}`)}>Scan fixture signature</button>
    ),
}));
vi.mock('../VaultV7Toggle', () => ({ VaultV7Toggle: () => null }));
const address = encodeAddress(new Uint8Array(32).fill(1), 42);
const sponsorAddress = encodeAddress(new Uint8Array(32).fill(2), 42);
const base: RecipientRegistrationQuote = {
    recipient: 'tao_receiver',
    address,
    status: 'registration_required',
    genesisHash: 'genesis',
    rpcEndpoint: 'ws://test.invalid',
    sessionRevision: 0,
    quoteSession: 'session',
    feeRao: '0',
    depositRao: '0',
};
beforeAll(async () => {
    await initLanguage();
});
beforeEach(() => {
    walletState.value = {
        ...walletState.value,
        accounts: [
            {
                id: 'receiver',
                address,
                label: 'Receiver',
                cryptoType: 'ed25519-hashed',
                createdAt: '',
                signer: { kind: 'software' },
            },
            {
                id: 'sponsor',
                address: sponsorAddress,
                label: 'Sponsor',
                cryptoType: 'sr25519',
                createdAt: '',
                signer: { kind: 'software' },
            },
        ],
    };
});
afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});
describe('explicit registration sheet', () => {
    it('requires sponsor selection and shows separate recipient, payer, fee and permanent reserve before authentication', async () => {
        const quote = { ...base, sponsorAddress, feeRao: '123000000', depositRao: '1000000000', callDataHex: '0x1234' };
        vi.mocked(sendMessage).mockImplementation(async (action, payload: any) => {
            if (action === 'prepare_recipient_registration') return payload.sponsorAddress ? quote : base;
            if (action === 'submit_recipient_registration') return { operationId: 'registration' };
            if (action === 'get_tx_operation_status') return null;
            throw new Error(`Unexpected action ${action}`);
        });
        const { container } = render(<RecipientRegistrationSheet recipient="tao_receiver" onClose={vi.fn()} />);
        const sponsor = await screen.findByText('Sponsor');
        expect(screen.queryByRole('button', { name: 'Approve registration' })).toBeNull();
        fireEvent.click(sponsor);
        const fee = await screen.findByText('Transaction fee');
        expect(fee.closest('.data-summary__row')?.querySelector('.data-summary__value--amount')?.textContent).toBe(
            '0.123 TAO',
        );
        const reserve = screen.getByText('Permanent reserve (not refundable)');
        expect(reserve.closest('.data-summary__row')?.querySelector('.data-summary__value--amount')?.textContent).toBe(
            '1 TAO',
        );
        expect(screen.getByRole('button', { name: 'Copy Receiving account' })).toBeDefined();
        expect(screen.getByRole('button', { name: 'Copy Sponsor and fee payer' })).toBeDefined();
        expect(screen.queryByText(address)).toBeNull();
        expect(screen.queryByText(sponsorAddress)).toBeNull();
        const approve = screen.getByRole('button', { name: 'Approve registration' });
        expect((approve as HTMLButtonElement).disabled).toBe(true);
        fireEvent.input(container.querySelector('input[type="password"]')!, { target: { value: 'password' } });
        fireEvent.click(approve);
        await waitFor(() =>
            expect(sendMessage).toHaveBeenCalledWith('submit_recipient_registration', { quote, password: 'password' }),
        );
    });
    it('explains the unavailable path when only recipient and watch-only accounts exist', async () => {
        walletState.value = {
            ...walletState.value,
            accounts: [
                walletState.value.accounts[0],
                { ...walletState.value.accounts[1], signer: { kind: 'watch_only' } },
            ],
        };
        vi.mocked(sendMessage).mockResolvedValue(base);
        render(<RecipientRegistrationSheet recipient="tao_receiver" onClose={vi.fn()} />);
        await screen.findByText(
            'No separate direct signer is available. Add or fund a signing account, then try again.',
        );
        expect(screen.queryByText('Sponsor')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Approve registration' })).toBeNull();
    });
    it('does not offer another payment for an already registered recipient', async () => {
        vi.mocked(sendMessage).mockResolvedValue({ ...base, status: 'registered' });
        render(<RecipientRegistrationSheet recipient="tao_receiver" onClose={vi.fn()} />);
        await screen.findByText('No registration payment is needed.');
        expect(screen.queryByRole('button', { name: 'Approve registration' })).toBeNull();
    });
    it('discards stale quotes when the recipient changes while preparing', async () => {
        let resolve!: (value: any) => void;
        vi.mocked(sendMessage)
            .mockImplementationOnce(
                () =>
                    new Promise((r) => {
                        resolve = r;
                    }),
            )
            .mockResolvedValue({ ...base, recipient: 'tao_new', status: 'registered' });
        const view = render(<RecipientRegistrationSheet recipient="tao_old" onClose={vi.fn()} />);
        await waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
        view.rerender(<RecipientRegistrationSheet recipient="tao_new" onClose={vi.fn()} />);
        await screen.findByText('No registration payment is needed.');
        resolve(base);
        await Promise.resolve();
        expect(screen.queryByText('Sponsor')).toBeNull();
    });
});

async function startRegistration() {
    const view = render(<RecipientRegistrationSheet recipient="tao_receiver" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByText('Sponsor'));
    const approve = await screen.findByRole('button', { name: 'Approve registration' });
    fireEvent.input(view.container.querySelector('input[type="password"]')!, { target: { value: 'password' } });
    fireEvent.click(approve);
    return view;
}
function receipt(patch: Partial<TxOperationStatus> = {}): TxOperationStatus {
    return {
        operationId: 'registration',
        kind: 'transfer',
        signerKind: 'qr_signer',
        phase: 'signing',
        createdAt: 1,
        updatedAt: 1,
        ...patch,
    };
}
function quoteReply(payload: any) {
    return payload.sponsorAddress
        ? { ...base, sponsorAddress, sponsorKind: 'qr_signer', feeRao: '100', depositRao: '500', callDataHex: '0x1234' }
        : base;
}
describe('registration device and receipt integration', () => {
    it('retrieves the QR sponsor payload and completes its signature through the existing flow', async () => {
        walletState.value = {
            ...walletState.value,
            accounts: [
                walletState.value.accounts[0],
                { ...walletState.value.accounts[1], signer: { kind: 'qr_signer', publicKey: sponsorAddress } as any },
            ],
        };
        let signed = false;
        vi.mocked(sendMessage).mockImplementation(async (action, payload: any) => {
            if (action === 'prepare_recipient_registration') return quoteReply(payload);
            if (action === 'submit_recipient_registration') return { operationId: 'registration' };
            if (action === 'get_tx_operation_status')
                return signed
                    ? receipt({ phase: 'done', message: { key: 'accounts:recipientRegistration.finality' } })
                    : receipt();
            if (action === 'get_qr_signing_payload') return { uosPayload: '0x1234' };
            if (action === 'submit_qr_signature') {
                signed = true;
                return null;
            }
            throw new Error(`Unexpected action ${action}`);
        });
        const view = await startRegistration();
        await screen.findByText('Signing payload 0x1234');
        expect(sendMessage).toHaveBeenCalledWith('get_qr_signing_payload', { requestId: 'registration' });
        expect(view.container.querySelector('.tx-progress-blocker')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Scan signed QR' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Scan fixture signature' }));
        await waitFor(() =>
            expect(sendMessage).toHaveBeenCalledWith('submit_qr_signature', {
                requestId: 'registration',
                signature: `0x01${'ab'.repeat(64)}`,
            }),
        );
        await screen.findByText(
            'Registration finalized. Refresh registration before continuing with a transfer.',
            {},
            { timeout: 2500 },
        );
    });
    it('offers payload retry and allows cancelling the QR flow without submitting a signature', async () => {
        let attempts = 0;
        vi.mocked(sendMessage).mockImplementation(async (action, payload: any) => {
            if (action === 'prepare_recipient_registration') return quoteReply(payload);
            if (action === 'submit_recipient_registration') return { operationId: 'registration' };
            if (action === 'get_tx_operation_status') return receipt();
            if (action === 'get_qr_signing_payload') {
                if (++attempts === 1) throw new Error('RPC unavailable');
                return { uosPayload: '0x1234' };
            }
            throw new Error(`Unexpected action ${action}`);
        });
        const view = await startRegistration();
        await screen.findByText('Failed to load signing payload. Please try again.');
        expect(view.container.querySelector('.tx-progress-blocker')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
        await screen.findByText('Signing payload 0x1234');
        fireEvent.click(screen.getByRole('button', { name: 'Scan signed QR' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Scan fixture signature' })).toBeNull());
        expect((screen.getByRole('button', { name: 'Refresh registration' }) as HTMLButtonElement).disabled).toBe(
            false,
        );
        expect(vi.mocked(sendMessage).mock.calls.filter(([action]) => action === 'submit_qr_signature')).toHaveLength(
            0,
        );
    });
    it.each(['replace', 'close'])(
        'discards a late verification result when the sheet context changes: %s',
        async (mode) => {
            let resolve!: (value: any) => void;
            const unknown = receipt({
                signerKind: 'software',
                phase: 'error',
                dispatchOutcome: 'unknown',
                txHash: '0x1234567890',
                verificationContext: { genesisHash: 'genesis', rpcEndpoint: 'ws://test.invalid' },
            });
            vi.mocked(sendMessage).mockImplementation(async (action, payload: any) => {
                if (action === 'prepare_recipient_registration')
                    return payload.recipient === 'tao_new'
                        ? { ...base, recipient: 'tao_new', status: 'registered' }
                        : quoteReply(payload);
                if (action === 'submit_recipient_registration') return { operationId: 'registration' };
                if (action === 'get_tx_operation_status')
                    return payload.refresh
                        ? new Promise((r) => {
                              resolve = r;
                          })
                        : unknown;
                throw new Error(`Unexpected action ${action}`);
            });
            const view = await startRegistration();
            fireEvent.click(await screen.findByRole('button', { name: 'Verify transaction again' }));
            await waitFor(() => expect(resolve).toBeDefined());
            view.rerender(
                <RecipientRegistrationSheet recipient={mode === 'close' ? null : 'tao_new'} onClose={vi.fn()} />,
            );
            if (mode === 'replace') await screen.findByText('No registration payment is needed.');
            resolve({
                ...unknown,
                phase: 'done',
                dispatchOutcome: 'success',
                message: { key: 'accounts:recipientRegistration.alreadyRegistered' },
            });
            await new Promise((r) => setTimeout(r, 0));
            expect(screen.queryByText(/No new registration reserve was charged/)).toBeNull();
        },
    );
    it.each(['finality', 'alreadyRegistered'])(
        'surfaces verification-only %s recovery and clears stale registration failure',
        async (message) => {
            const unknown = receipt({
                signerKind: 'software',
                phase: 'error',
                dispatchOutcome: 'unknown',
                txHash: '0x1234567890',
                verificationContext: { genesisHash: 'genesis', rpcEndpoint: 'ws://test.invalid' },
            });
            vi.mocked(sendMessage).mockImplementation(async (action, payload: any) => {
                if (action === 'prepare_recipient_registration') return quoteReply(payload);
                if (action === 'submit_recipient_registration') return { operationId: 'registration' };
                if (action === 'get_tx_operation_status')
                    return payload.refresh
                        ? {
                              ...unknown,
                              phase: 'done',
                              dispatchOutcome: 'success',
                              message: { key: `accounts:recipientRegistration.${message}` },
                          }
                        : unknown;
                throw new Error(`Unexpected action ${action}`);
            });
            await startRegistration();
            const staleError = 'Registration could not be completed or verified. Refresh and review the costs again.';
            await screen.findByText(staleError);
            const before = vi.mocked(sendMessage).mock.calls.length;
            fireEvent.click(screen.getByRole('button', { name: 'Verify transaction again' }));
            await screen.findByText(
                message === 'finality'
                    ? 'Registration finalized. Refresh registration before continuing with a transfer.'
                    : 'The recipient was already registered when this transaction executed. No new registration reserve was charged; the transaction fee still applies.',
            );
            expect(screen.queryByText(staleError)).toBeNull();
            expect(vi.mocked(sendMessage).mock.calls.slice(before)).toEqual([
                ['get_tx_operation_status', { operationId: 'registration', refresh: true }],
            ]);
        },
    );
});
