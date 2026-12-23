/**
 * Unit tests for DeviceErrorSheet component.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';
import { DeviceErrorSheet } from '../DeviceErrorSheet';
import { sendMessage } from '../../lib/api';
vi.mock('../../lib/api', () => ({ sendMessage: vi.fn() }));
import { LEDGER_ERROR } from '../../../shared/ledger-errors';

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

describe('DeviceErrorSheet', () => {
    it('renders nothing when error is empty', () => {
        render(<DeviceErrorSheet error="" errorCode={null} onRetry={vi.fn()} onDismiss={vi.fn()} />);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('renders error tone and fallback title for non-Ledger errors', () => {
        render(
            <DeviceErrorSheet error="Something went wrong" errorCode={null} onRetry={vi.fn()} onDismiss={vi.fn()} />,
        );
        expect(screen.getByText('Operation failed')).toBeDefined();
        expect(screen.getByText('Something went wrong')).toBeDefined();
        expect(screen.getByText('Try Again')).toBeDefined();
        expect(screen.getByText('Dismiss')).toBeDefined();
    });

    it('renders a deterministic cancellation translation key as localized copy', () => {
        render(
            <DeviceErrorSheet
                error="common:announcement.cancellationStorageVerificationFailed"
                errorCode={null}
                onRetry={vi.fn()}
                onDismiss={vi.fn()}
            />,
        );
        expect(screen.getByText('Unable to verify the announcement state after cancellation.')).toBeDefined();
        expect(screen.queryByText('common:announcement.cancellationStorageVerificationFailed')).toBeNull();
    });

    it('renders custom fallbackTitle', () => {
        render(
            <DeviceErrorSheet
                error="fail"
                errorCode={null}
                fallbackTitle="Custom Title"
                onRetry={vi.fn()}
                onDismiss={vi.fn()}
            />,
        );
        expect(screen.getByText('Custom Title')).toBeDefined();
    });

    it('renders warning tone and Ledger title for Ledger errors', () => {
        render(
            <DeviceErrorSheet
                error="Device is busy"
                errorCode={LEDGER_ERROR.DEVICE_BUSY}
                onRetry={vi.fn()}
                onDismiss={vi.fn()}
            />,
        );
        expect(screen.getByText('Device Busy')).toBeDefined();
        expect(screen.getByText('Device is busy')).toBeDefined();
    });

    it('calls onRetry when retry button is clicked', () => {
        const onRetry = vi.fn();
        render(<DeviceErrorSheet error="fail" errorCode={null} onRetry={onRetry} onDismiss={vi.fn()} />);
        fireEvent.click(screen.getByText('Try Again'));
        expect(onRetry).toHaveBeenCalledOnce();
    });

    it('calls onDismiss when dismiss button is clicked', () => {
        const onDismiss = vi.fn();
        render(<DeviceErrorSheet error="fail" errorCode={null} onRetry={vi.fn()} onDismiss={onDismiss} />);
        fireEvent.click(screen.getByText('Dismiss'));
        expect(onDismiss).toHaveBeenCalledOnce();
    });

    it('renders dismiss-only mode without retry and dismisses from the backdrop', () => {
        const onRetry = vi.fn();
        const onDismiss = vi.fn();
        render(<DeviceErrorSheet error="fail" errorCode={null} dismissOnly onRetry={onRetry} onDismiss={onDismiss} />);

        expect(screen.queryByText('Try Again')).toBeNull();
        expect(screen.getByText('Dismiss')).toBeDefined();
        fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
        expect(onDismiss).toHaveBeenCalledOnce();
        expect(onRetry).not.toHaveBeenCalled();
    });

    it('keeps retry as the default backdrop action', () => {
        const onRetry = vi.fn();
        const onDismiss = vi.fn();
        render(<DeviceErrorSheet error="fail" errorCode={null} onRetry={onRetry} onDismiss={onDismiss} />);

        fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
        expect(onRetry).toHaveBeenCalledOnce();
        expect(onDismiss).not.toHaveBeenCalled();
    });

    it('uses custom labels', () => {
        render(
            <DeviceErrorSheet
                error="fail"
                errorCode={null}
                retryLabel="Retry Now"
                dismissLabel="Cancel"
                onRetry={vi.fn()}
                onDismiss={vi.fn()}
            />,
        );
        expect(screen.getByText('Retry Now')).toBeDefined();
        expect(screen.getByText('Cancel')).toBeDefined();
    });

    it('uses custom dismissVariant', () => {
        const { container } = render(
            <DeviceErrorSheet
                error="fail"
                errorCode={null}
                dismissVariant="ghost-danger"
                onRetry={vi.fn()}
                onDismiss={vi.fn()}
            />,
        );
        const buttons = container.querySelectorAll('button');
        const dismissBtn = Array.from(buttons).find((b) => b.textContent === 'Dismiss');
        expect(dismissBtn).toBeDefined();
    });
});

describe('unknown transaction verification in the error sheet', () => {
    it('offers to try again what the node refused, under the title of the screen', () => {
        const refused = {
            operationId: 'refused',
            kind: 'stake' as const,
            signerKind: 'software' as const,
            phase: 'error' as const,
            createdAt: 1,
            updatedAt: 1,
            txHash: `0x${'11'.repeat(32)}`,
            dispatchOutcome: 'failure' as const,
            verificationContext: { genesisHash: 'pinned', rpcEndpoint: 'wss://pinned.invalid' },
        };
        render(
            <DeviceErrorSheet
                error="Invalid Transaction"
                errorCode={null}
                fallbackTitle="Staking failed"
                txOperation={refused}
                onRetry={vi.fn()}
                onDismiss={vi.fn()}
            />,
        );
        expect(screen.getByText('Staking failed')).toBeDefined();
        expect(screen.getByRole('button', { name: 'Try Again' })).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Verify transaction again' })).toBeNull();
    });

    it('offers only visible verification, sends refresh:true, and never invokes the signing retry', async () => {
        const retry = vi.fn();
        const operation = {
            operationId: 'persisted',
            kind: 'transfer' as const,
            signerKind: 'software' as const,
            phase: 'error' as const,
            createdAt: 1,
            updatedAt: 1,
            txHash: `0x${'11'.repeat(32)}`,
            dispatchOutcome: 'unknown' as const,
            verificationContext: { genesisHash: 'pinned', rpcEndpoint: 'wss://pinned.invalid' },
        };
        vi.mocked(sendMessage).mockResolvedValue({ ...operation, phase: 'done', dispatchOutcome: 'success' });
        render(
            <DeviceErrorSheet
                error="Outcome unavailable"
                errorCode={null}
                fallbackTitle="Staking failed"
                txOperation={operation}
                onRetry={retry}
                onDismiss={vi.fn()}
            />,
        );
        const verify = await screen.findByRole('button', { name: 'Verify transaction again' });
        expect(screen.getByText('Transaction result unverified')).toBeDefined();
        expect(screen.queryByText('Staking failed')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Try Again' })).toBeNull();
        fireEvent.click(verify);
        await waitFor(() =>
            expect(sendMessage).toHaveBeenCalledWith('get_tx_operation_status', {
                operationId: 'persisted',
                refresh: true,
            }),
        );
        expect(await screen.findByText('Transaction success verified.')).toBeDefined();
        expect(retry).not.toHaveBeenCalled();
        expect(vi.mocked(sendMessage).mock.calls.every(([action]) => action === 'get_tx_operation_status')).toBe(true);
    });
});
