// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';
import type { TxOperationStatus } from '../../../shared/types';
import { TxVerificationStatus } from '../TxVerificationStatus';
import { sendMessage } from '../../lib/api';
vi.mock('../../lib/api', () => ({ sendMessage: vi.fn() }));
beforeAll(async () => {
    await initLanguage();
});
afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});
const operation: TxOperationStatus = {
    operationId: 'one',
    kind: 'transfer',
    signerKind: 'software',
    phase: 'error',
    dispatchOutcome: 'unknown',
    txHash: '0x1234567890',
    verificationContext: { genesisHash: 'original', rpcEndpoint: 'ws://original.invalid' },
    createdAt: 1,
    updatedAt: 1,
};
const verified: TxOperationStatus = {
    ...operation,
    phase: 'done',
    dispatchOutcome: 'success',
    message: { key: 'accounts:recipientRegistration.alreadyRegistered' },
};
describe('verification-only receipt propagation', () => {
    it('returns the complete matching receipt to the optional consumer', async () => {
        const onVerified = vi.fn();
        vi.mocked(sendMessage).mockResolvedValue(verified);
        render(<TxVerificationStatus operation={operation} onVerified={onVerified} />);
        fireEvent.click(screen.getByRole('button', { name: 'Verify transaction again' }));
        await waitFor(() => expect(onVerified).toHaveBeenCalledExactlyOnceWith(verified));
        expect(sendMessage).toHaveBeenCalledExactlyOnceWith('get_tx_operation_status', {
            operationId: 'one',
            refresh: true,
        });
    });
    it.each(['replace', 'unmount', 'mismatched-response'])(
        'ignores late or mismatched receipt after %s',
        async (mode) => {
            let resolve!: (value: any) => void;
            const onVerified = vi.fn();
            vi.mocked(sendMessage).mockImplementation(
                () =>
                    new Promise((r) => {
                        resolve = r;
                    }),
            );
            const view = render(<TxVerificationStatus operation={operation} onVerified={onVerified} />);
            fireEvent.click(screen.getByRole('button', { name: 'Verify transaction again' }));
            await waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
            if (mode === 'replace')
                view.rerender(
                    <TxVerificationStatus operation={{ ...operation, operationId: 'two' }} onVerified={onVerified} />,
                );
            if (mode === 'unmount') view.unmount();
            resolve(mode === 'mismatched-response' ? { ...verified, operationId: 'different' } : verified);
            await new Promise((r) => setTimeout(r, 0));
            expect(onVerified).not.toHaveBeenCalled();
        },
    );
});
