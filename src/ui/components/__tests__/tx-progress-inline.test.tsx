/**
 * Tests for TxProgressInline.
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi, beforeAll } from 'vitest';
import { render } from '@testing-library/preact';

vi.mock('../../../platform/browser', () => ({
    webext: {
        storage: {
            local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
            session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
        },
    },
}));

import { initLanguage } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});

import { TxProgressInline } from '../TxProgressInline';
import type { TxOperationStatus } from '../../../shared/types';

function makeOperation(overrides: Partial<TxOperationStatus> = {}): TxOperationStatus {
    return {
        operationId: 'txop_test',
        kind: 'transfer',
        signerKind: 'software',
        phase: 'submitting',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...overrides,
    };
}

describe('TxProgressInline', () => {
    it('renders nothing when txOperation is null', () => {
        const { container } = render(<TxProgressInline txOperation={null} />);
        expect(container.innerHTML).toBe('');
    });

    it('renders nothing when message is absent', () => {
        const op = makeOperation();
        const { container } = render(<TxProgressInline txOperation={op} />);
        expect(container.innerHTML).toBe('');
    });

    it('renders nothing when phase is terminal (done)', () => {
        const op = makeOperation({
            phase: 'done',
            message: 'tx:status.inBlock',
        });
        const { container } = render(<TxProgressInline txOperation={op} />);
        expect(container.innerHTML).toBe('');
    });

    it('renders nothing when phase is error', () => {
        const op = makeOperation({
            phase: 'error',
            message: 'tx:transfer.signing',
        });
        const { container } = render(<TxProgressInline txOperation={op} />);
        expect(container.innerHTML).toBe('');
    });

    it('displays the current status message', () => {
        const op = makeOperation({
            phase: 'submitting',
            message: 'tx:status.ready',
        });
        const { container } = render(<TxProgressInline txOperation={op} />);
        const statusText = container.querySelector('[class*="u-color-2"]');
        expect(statusText?.textContent).toContain('Accepted by node.');
    });

    it('shows spinner for active status', () => {
        const op = makeOperation({
            phase: 'submitting',
            message: 'tx:status.submitting',
        });
        const { container } = render(<TxProgressInline txOperation={op} />);
        const spinners = container.querySelectorAll('[role="status"]');
        expect(spinners.length).toBe(1);
    });

    it('renders progress bar from stepsDone/totalSteps', () => {
        const op = makeOperation({
            phase: 'submitting',
            message: 'tx:status.submitting',
            totalSteps: 6,
            stepsDone: 2,
        });
        const { container } = render(<TxProgressInline txOperation={op} />);
        const progressTrack = container.querySelector('.tx-progress-track') as HTMLElement;
        expect(progressTrack).not.toBeNull();
        const fill = progressTrack?.firstElementChild as HTMLElement;
        expect(fill?.style.width).toBe('33%');
    });

    it('renders an empty bar when stepsDone is absent', () => {
        const op = makeOperation({
            phase: 'waiting_user',
            message: 'tx:button.signLedger',
            totalSteps: 6,
        });
        const { container } = render(<TxProgressInline txOperation={op} />);
        const progressTrack = container.querySelector('.tx-progress-track') as HTMLElement;
        const fill = progressTrack?.firstElementChild as HTMLElement;
        expect(fill?.style.width).toBe('0%');
    });

    it('does not render progress bar when totalSteps is 0', () => {
        const op = makeOperation({
            phase: 'submitting',
            message: 'tx:transfer.signing',
            totalSteps: 0,
        });
        const { container } = render(<TxProgressInline txOperation={op} />);
        const progressTrack = container.querySelector('.tx-progress-track');
        expect(progressTrack).toBeNull();
    });

    it('caps progress at 100%', () => {
        const op = makeOperation({
            phase: 'submitting',
            message: 'tx:status.submitting',
            totalSteps: 3,
            stepsDone: 5,
        });
        const { container } = render(<TxProgressInline txOperation={op} />);
        const progressTrack = container.querySelector('.tx-progress-track') as HTMLElement;
        const fill = progressTrack?.firstElementChild as HTMLElement;
        expect(fill?.style.width).toBe('100%');
    });

    it('renders a transparent interaction blocker overlay', () => {
        const op = makeOperation({
            phase: 'submitting',
            message: 'tx:status.submitting',
        });
        const { container } = render(<TxProgressInline txOperation={op} />);
        const blocker = container.querySelector('.tx-progress-blocker') as HTMLElement;
        expect(blocker).not.toBeNull();
        expect(blocker?.getAttribute('aria-hidden')).toBe('true');
    });

    it('resolves i18n keys to translated strings', () => {
        const op = makeOperation({
            phase: 'submitting',
            message: 'tx:status.broadcast',
        });
        const { container } = render(<TxProgressInline txOperation={op} />);
        expect(container.textContent).toContain('Broadcasting to network.');
    });

    it('stable re-render with same operation produces same output', () => {
        const op = makeOperation({
            phase: 'submitting',
            message: 'tx:status.submitting',
            totalSteps: 6,
            stepsDone: 2,
        });
        const { container: c1 } = render(<TxProgressInline txOperation={op} />);
        const { container: c2 } = render(<TxProgressInline txOperation={op} />);
        expect(c1.innerHTML).toBe(c2.innerHTML);
    });

    describe('countdown timer', () => {
        it('does not show countdown when showTxCountdown is false', async () => {
            const { walletState } = await import('../../lib/store');
            walletState.value = { ...walletState.value, showTxCountdown: false };

            const op = makeOperation({
                phase: 'submitting',
                message: 'tx:status.submitting',
                deadlineAt: Date.now() + 30_000,
            });
            const { container } = render(<TxProgressInline txOperation={op} />);
            expect(container.querySelector('.u-role-address')).toBeNull();
        });

        it('shows countdown when showTxCountdown is true and deadlineAt is set', async () => {
            const { walletState } = await import('../../lib/store');
            walletState.value = { ...walletState.value, showTxCountdown: true };

            const op = makeOperation({
                phase: 'submitting',
                message: 'tx:status.submitting',
                deadlineAt: Date.now() + 30_000,
            });
            const { container } = render(<TxProgressInline txOperation={op} />);
            const countdown = container.querySelector('.u-role-address');
            expect(countdown).not.toBeNull();
            expect(countdown?.textContent).toMatch(/\d+s/);
        });

        it('does not show countdown when deadlineAt is absent', async () => {
            const { walletState } = await import('../../lib/store');
            walletState.value = { ...walletState.value, showTxCountdown: true };

            const op = makeOperation({
                phase: 'submitting',
                message: 'tx:status.submitting',
            });
            const { container } = render(<TxProgressInline txOperation={op} />);
            expect(container.querySelector('.u-role-address')).toBeNull();
        });

        it('shows 0s when deadline has passed', async () => {
            const { walletState } = await import('../../lib/store');
            walletState.value = { ...walletState.value, showTxCountdown: true };

            const op = makeOperation({
                phase: 'submitting',
                message: 'tx:status.submitting',
                deadlineAt: Date.now() - 5000,
            });
            const { container } = render(<TxProgressInline txOperation={op} />);
            const countdown = container.querySelector('.u-role-address');
            expect(countdown?.textContent).toBe('0s');
        });
    });
});
