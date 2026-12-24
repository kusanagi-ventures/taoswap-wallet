/**
 * Unit tests for fee-breakdownx (src/ui/components/__tests__/fee-breakdown.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { cleanup, fireEvent, render, screen, act, waitFor } from '@testing-library/preact';
import { FeeBreakdown } from '../FeeBreakdown';

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

describe('FeeBreakdown', () => {
    it('renders single item without total', () => {
        render(<FeeBreakdown items={[{ label: 'Transaction fee', amountRao: '1000000000', type: 'fee' }]} />);
        expect(screen.getByText('Transaction fee')).toBeDefined();
        expect(screen.queryByText('Total estimated cost')).toBeNull();
    });

    it('renders multiple items with total', () => {
        render(
            <FeeBreakdown
                items={[
                    { label: 'Transaction fee', amountRao: '1000000000', type: 'fee' },
                    { label: 'Deposit', amountRao: '2000000000', type: 'deposit' },
                ]}
            />,
        );
        expect(screen.getByText('Transaction fee')).toBeDefined();
        expect(screen.getByText('Deposit')).toBeDefined();
        expect(screen.getByText('Total estimated cost')).toBeDefined();
    });

    it('uses custom totalLabel when provided', () => {
        render(
            <FeeBreakdown
                items={[
                    { label: 'Fee', amountRao: '100', type: 'fee' },
                    { label: 'Deposit', amountRao: '200', type: 'deposit' },
                ]}
                totalLabel="Grand total"
            />,
        );
        expect(screen.getByText('Grand total')).toBeDefined();
        expect(screen.queryByText('Total estimated cost')).toBeNull();
    });

    it('shows compact copyable addresses and keeps required balance out of the total', async () => {
        const address = '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu';
        const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
        const writeText = vi.fn(async () => undefined);
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
        try {
            render(
                <FeeBreakdown
                    items={[
                        { label: 'Fee payer', displayValue: address, valueRole: 'address', type: 'info' },
                        {
                            label: 'Required remaining balance',
                            displayValue: '0.0000005 TAO',
                            valueRole: 'amount',
                            type: 'info',
                        },
                        { label: 'Amount', amountRao: '10000000000', type: 'transfer' },
                        { label: 'Network fee', amountRao: '101876', type: 'fee' },
                    ]}
                />,
            );
            const compactAddress = screen.getByText('5FWwAwGu...2Avabu');
            expect(compactAddress.closest('.data-summary__value--address')?.querySelector('.identicon')).not.toBeNull();
            expect(screen.queryByText(address)).toBeNull();
            expect(screen.getByText('0.0000005 TAO').classList.contains('data-summary__value--amount')).toBe(true);
            expect(screen.getByText('10.000101876 TAO').closest('.data-summary__row--total')).not.toBeNull();
            fireEvent.click(screen.getByRole('button', { name: 'Copy Fee payer' }));
            await waitFor(() => expect(writeText).toHaveBeenCalledWith(address));
        } finally {
            if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
            else Reflect.deleteProperty(navigator, 'clipboard');
        }
    });

    it('renders JSX labels with preserved class names', () => {
        render(
            <FeeBreakdown
                items={[
                    { label: 'Fee', amountRao: '100', type: 'fee' },
                    {
                        label: (
                            <>
                                Deposit <span class="custom-hint">refundable</span>
                            </>
                        ),
                        amountRao: '200',
                        type: 'deposit',
                    },
                ]}
            />,
        );
        const hint = screen.getByText('refundable');
        expect(hint).toBeDefined();
        expect(hint.className).toContain('custom-hint');
    });

    it('shows -- for invalid amountRao', () => {
        render(<FeeBreakdown items={[{ label: 'Bad fee', amountRao: 'not-a-number', type: 'fee' }]} />);
        expect(screen.getByText('--')).toBeDefined();
    });

    it('renders header row when provided', () => {
        const { container } = render(
            <FeeBreakdown
                items={[{ label: 'Fee', amountRao: '100', type: 'fee' }]}
                headerRow={{ label: 'Signatory balance', value: '10.5 TAO' }}
            />,
        );
        expect(screen.getByText('Signatory balance')).toBeDefined();
        expect(screen.getByText('10.5 TAO')).toBeDefined();
        expect(container.querySelector('.data-summary__row--header')).not.toBeNull();
    });

    it('renders loading and danger header states without changing the body structure', () => {
        const { container } = render(
            <FeeBreakdown
                items={[{ label: 'Fee', amountRao: '100', type: 'fee' }]}
                headerRow={{ label: 'Available balance', loading: true, danger: true }}
            />,
        );

        expect(container.querySelector('.data-summary__row--header.data-summary__row--danger')).not.toBeNull();
        expect(container.querySelector('.data-summary__row--header .balance-dots')).not.toBeNull();
        expect(container.querySelector('.data-summary > .data-summary__row')).not.toBeNull();
    });

    it('renders loading-only state in the shared body zone', () => {
        const { container } = render(<FeeBreakdown items={[]} loading />);

        expect(container.querySelector('.data-summary > .data-summary__row')).not.toBeNull();
        expect(container.querySelector('.data-summary__value--amount .balance-dots')).not.toBeNull();
    });

    it('opens the action from the whole summary when an action handler is provided', () => {
        const onClick = vi.fn();
        const { container } = render(
            <FeeBreakdown
                items={[{ label: 'Fee', amountRao: '100', type: 'fee' }]}
                action={<span>Advanced</span>}
                actionAriaLabel="Advanced options"
                onAction={onClick}
            />,
        );
        const action = container.querySelector('.fee-summary__action-badge');
        const summary = screen.getByRole('button', { name: 'Advanced options' });
        expect(action).not.toBeNull();
        expect(container.querySelector('.fee-summary--has-action')).toBeNull();
        expect(container.querySelector('.fee-summary--interactive')).not.toBeNull();
        fireEvent.click(summary);
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('supports keyboard activation for an interactive summary', () => {
        const onClick = vi.fn();
        render(
            <FeeBreakdown
                items={[{ label: 'Fee', amountRao: '100', type: 'fee' }]}
                action={<span>Advanced</span>}
                actionAriaLabel="Advanced options"
                onAction={onClick}
            />,
        );
        const summary = screen.getByRole('button', { name: 'Advanced options' });
        fireEvent.keyDown(summary, { key: 'Enter' });
        fireEvent.keyDown(summary, { key: ' ' });
        expect(onClick).toHaveBeenCalledTimes(2);
    });

    it('renders action-only wrapper when items are empty but action is provided', () => {
        const { container } = render(<FeeBreakdown items={[]} action={<span>Advanced</span>} />);
        expect(container.querySelector('.fee-summary--action-only')).not.toBeNull();
        expect(container.querySelector('.fee-summary--action-only > .fee-summary__action-badge')).not.toBeNull();
        expect(screen.getByText('Advanced')).toBeDefined();
    });

    it('returns null when items are empty and no action is provided', () => {
        const { container } = render(<FeeBreakdown items={[]} />);
        expect(container.querySelector('.fee-summary')).toBeNull();
    });

    it('renders paidBy as tooltip on label when provided', async () => {
        vi.useFakeTimers();
        const { container } = render(
            <FeeBreakdown
                items={[
                    {
                        label: 'Transaction fee',
                        amountRao: '1000000000',
                        type: 'fee',
                        paidBy: { address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', label: 'Pure proxy' },
                    },
                ]}
            />,
        );
        expect(screen.getByText('Transaction fee')).toBeDefined();
        const tooltip = container.querySelector('.fee-summary__info-label');
        expect(tooltip).toBeDefined();
        fireEvent.mouseEnter(container.querySelector('.u-relative')!);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(document.body.querySelector('.fee-summary__paid-by')?.textContent).toBe('Pure proxy');
        vi.useRealTimers();
    });

    it('renders paidBy info-label indicator when label omitted', async () => {
        vi.useFakeTimers();
        const addr = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
        const { container } = render(
            <FeeBreakdown items={[{ label: 'Fee', amountRao: '100', type: 'fee', paidBy: { address: addr } }]} />,
        );
        const infoLabel = container.querySelector('.fee-summary__info-label');
        expect(infoLabel).not.toBeNull();
        fireEvent.mouseEnter(container.querySelector('.u-relative')!);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        const paidByEl = document.body.querySelector('.fee-summary__paid-by');
        expect(paidByEl).not.toBeNull();
        expect(paidByEl!.textContent).toContain(addr.slice(0, 6));
        vi.useRealTimers();
    });

    it('renders "Refunded to" prefix in tooltip for refund type with paidBy', async () => {
        vi.useFakeTimers();
        const { container } = render(
            <FeeBreakdown
                items={[
                    {
                        label: 'Deposit refund',
                        amountRao: '5000000000',
                        type: 'refund',
                        paidBy: { address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', label: 'Depositor' },
                    },
                ]}
            />,
        );
        expect(screen.getByText('Deposit refund')).toBeDefined();
        const tooltip = container.querySelector('.fee-summary__info-label');
        expect(tooltip).not.toBeNull();
        fireEvent.mouseEnter(container.querySelector('.u-relative')!);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        const paidByEl = document.body.querySelector('.fee-summary__paid-by');
        expect(paidByEl).not.toBeNull();
        expect(paidByEl!.textContent).toBe('Depositor');
        const tooltipBubble = document.body.querySelector('.tooltip-bubble')?.textContent ?? '';
        expect(tooltipBubble).toContain('Refunded to');
        vi.useRealTimers();
    });

    it('does not render a phantom "0 TAO" value for info lines without a value', () => {
        const { container } = render(<FeeBreakdown items={[{ label: 'Fee from staked alpha', type: 'info' }]} />);
        expect(screen.getByText('Fee from staked alpha')).toBeDefined();
        expect(screen.queryByText('0 TAO')).toBeNull();
        expect(container.querySelector('.data-summary__row--note')).not.toBeNull();
        expect(container.querySelector('.data-summary__value')).toBeNull();
    });

    it('preserves the value column for an info line with an empty loading placeholder', () => {
        const { container } = render(
            <FeeBreakdown items={[{ label: 'Price impact', displayValue: '', type: 'info' }]} />,
        );
        const row = container.querySelector('.data-summary__row');
        expect(row?.classList.contains('data-summary__row--note')).toBe(false);
        expect(row?.querySelector('.data-summary__value--text')).not.toBeNull();
    });

    it('owns amount typography and semantic value tones without leaking utility classes', () => {
        const { container } = render(
            <FeeBreakdown
                items={[
                    { label: 'Network fee', amountRao: '100', type: 'fee' },
                    { label: 'Refund', amountRao: '20', type: 'refund' },
                    { label: 'Price impact', displayValue: '1.2%', tone: 'danger', type: 'info' },
                ]}
            />,
        );

        expect(container.querySelectorAll('.data-summary__value--amount')).toHaveLength(2);
        expect(container.querySelector('.data-summary__value--danger')?.textContent).toBe('1.2%');
        expect(container.querySelector('[class*="u-color-"]')).toBeNull();
    });

    it('renders an info line with a tooltip as a compact info-label chip', () => {
        const { container } = render(
            <FeeBreakdown
                items={[{ label: 'Fee from staked alpha', type: 'info', tooltip: 'Taken from your staked alpha.' }]}
            />,
        );
        const chip = container.querySelector('.fee-summary__info-label');
        expect(chip).not.toBeNull();
        expect(chip?.textContent).toContain('Fee from staked alpha');
        expect(screen.queryByText('0 TAO')).toBeNull();
    });

    it('leaves what is given back out of the total cost', () => {
        const { container } = render(
            <FeeBreakdown
                items={[
                    { label: 'Fee', amountRao: '200000', type: 'fee' },
                    { label: 'Deposit', amountRao: '68000000', type: 'deposit' },
                    { label: 'Refund', amountRao: '196000000', type: 'refund' },
                ]}
            />,
        );
        expect(container.querySelector('.data-summary__row--total')?.textContent).toContain('0.0682 TAO');
    });

    it('excludes excludeFromTotal items from total row', () => {
        const { container } = render(
            <FeeBreakdown
                items={[
                    { label: 'Network fee', amountRao: '100000000', type: 'fee' },
                    { label: 'MEV shield', amountRao: '50000000', type: 'fee', excludeFromTotal: true },
                ]}
            />,
        );
        expect(screen.getByText('Total estimated cost')).toBeDefined();
        const totalValue = container.querySelector('.data-summary__row--total .data-summary__value');
        expect(totalValue?.textContent).toBe('0.1 TAO');
    });
});
