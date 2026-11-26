// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { DataSummary, DataSummaryRow } from '../DataSummary';

afterEach(cleanup);

describe('DataSummary', () => {
    it('renders neutral key-value rows and forwards container interactions', () => {
        const onClick = vi.fn();
        const { container } = render(
            <DataSummary class="consumer" role="button" tabIndex={0} onClick={onClick}>
                <DataSummaryRow label="Network fee" value="0.001 TAO" valueRole="amount" />
            </DataSummary>,
        );

        const summary = container.querySelector('.data-summary.consumer');
        expect(summary?.getAttribute('role')).toBe('button');
        expect(summary?.getAttribute('tabindex')).toBe('0');
        fireEvent.click(summary!);
        expect(onClick).toHaveBeenCalledOnce();
        expect(screen.getByText('Network fee')).toBeDefined();
        expect(container.querySelector('.data-summary__value--amount')?.textContent).toBe('0.001 TAO');
    });

    it('maps presentation variants without domain-specific inputs', () => {
        const { container } = render(
            <DataSummary>
                <DataSummaryRow label="Address" value="5abc" valueRole="address" tone="danger" />
                <DataSummaryRow label="Unavailable" variant="note" />
                <DataSummaryRow label="Total" value="1 TAO" valueRole="amount" variant="total" />
            </DataSummary>,
        );

        expect(container.querySelector('.data-summary__value--address.data-summary__value--danger')).not.toBeNull();
        expect(container.querySelector('.data-summary__row--note .data-summary__value')).toBeNull();
        expect(container.querySelector('.data-summary__row--total')).not.toBeNull();
    });
});
