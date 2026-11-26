/** Unified account trigger card: interactivity, balance rendering, fallbacks. */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { AccountSummaryCard } from '../AccountSummaryCard';

const ADDRESS = '5FWwAwGuvJrf9bD8H6F5pXKLuZ1iVxGcVdr2bq9k3mNpQrS';

afterEach(cleanup);

describe('AccountSummaryCard', () => {
    it('renders a button and fires onClick when interactive', () => {
        const onClick = vi.fn();
        const { container } = render(
            <AccountSummaryCard address={ADDRESS} label="Main" balanceRao="1500000000" onClick={onClick} showChevron />,
        );
        const card = container.querySelector('button.stake-form-account-picker') as HTMLButtonElement;
        expect(card).toBeTruthy();
        expect(card.dataset.surface).toBe('card');
        expect(card.dataset.interactive).toBe('true');
        fireEvent.click(card);
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('renders a static div (no button) when not interactive', () => {
        const { container } = render(<AccountSummaryCard address={ADDRESS} label="Main" balanceRao="1500000000" />);
        expect(container.querySelector('button')).toBeNull();
        expect(container.querySelector('.card')).toBeTruthy();
    });

    it('formats the balance via raoToTaoString with a token label', () => {
        const { getByText } = render(<AccountSummaryCard address={ADDRESS} label="Main" balanceRao="1500000000" />);
        expect(getByText('1.5 TAO')).toBeTruthy();
    });

    it('shows a spinner while the balance is loading (null)', () => {
        const { container, queryByText } = render(
            <AccountSummaryCard address={ADDRESS} label="Main" balanceRao={null} />,
        );
        expect(container.querySelector('[aria-label="Loading balance"]')).toBeTruthy();
        expect(queryByText(/TAO/)).toBeTruthy();
    });

    it('hides the balance entirely when balanceRao is undefined', () => {
        const { queryByText } = render(<AccountSummaryCard address={ADDRESS} label="Main" />);
        expect(queryByText(/TAO/)).toBeNull();
    });

    it('falls back to a truncated address in the name slot when the label is empty', () => {
        const { container } = render(<AccountSummaryCard address={ADDRESS} label="" />);
        const nameSlot = container.querySelector('.account-label') as HTMLElement;
        // Name slot fallback uses fixed 8/6 middle truncation.
        expect(nameSlot.textContent).toBe('5FWwAwGu...mNpQrS');
    });

    it('renders a subline when provided', () => {
        const { getByText } = render(
            <AccountSummaryCard address={ADDRESS} label="Main" subline={<span>Signed by Cold</span>} />,
        );
        expect(getByText('Signed by Cold')).toBeTruthy();
    });
});
