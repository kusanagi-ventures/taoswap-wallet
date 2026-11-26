// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { SubnetSummaryCard } from '../SubnetSummaryCard';

beforeAll(async () => {
    await initLanguage();
});

vi.mock('../SubnetIcon', () => ({ SubnetIcon: () => <span data-testid="subnet-icon" /> }));

afterEach(cleanup);

describe('SubnetSummaryCard', () => {
    it('renders the subnet name, number, and total/locked/available context', () => {
        const { getByText } = render(
            <SubnetSummaryCard
                netuid={5}
                name="Alpha"
                tokenSymbol="α"
                totalDisplay="9.00"
                lockedDisplay="3.00"
                availableDisplay="6.00"
            />,
        );
        expect(getByText('Alpha')).toBeTruthy();
        expect(getByText('SN 5')).toBeTruthy();
        expect(getByText('Total')).toBeTruthy();
        expect(getByText('9.00 α')).toBeTruthy();
        expect(getByText('Locked')).toBeTruthy();
        expect(getByText('3.00 α')).toBeTruthy();
        expect(getByText('Available')).toBeTruthy();
        expect(getByText('6.00 α')).toBeTruthy();
    });

    it('emphasizes the available value as the actionable amount', () => {
        const { getByText } = render(
            <SubnetSummaryCard netuid={5} name="Alpha" tokenSymbol="α" availableDisplay="6.00" />,
        );
        expect(getByText('6.00 α').className).toContain('subnet-summary__ctx-value--strong');
    });

    it('shows the placeholder and no context when no subnet is selected', () => {
        const { getByText, queryByText } = render(
            <SubnetSummaryCard netuid={null} tokenSymbol="α" placeholder="Select subnet" totalDisplay="9.00" />,
        );
        expect(getByText('Select subnet')).toBeTruthy();
        expect(queryByText('Total')).toBeNull();
    });

    it('renders as a button and fires onClick when interactive', () => {
        const onClick = vi.fn();
        const { getByRole } = render(<SubnetSummaryCard netuid={1} name="Alpha" tokenSymbol="α" onClick={onClick} />);
        fireEvent.click(getByRole('button'));
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('falls back to "Subnet N" when no name is provided', () => {
        const { getByText } = render(<SubnetSummaryCard netuid={7} tokenSymbol="α" />);
        expect(getByText('Subnet 7')).toBeTruthy();
    });

    it('uses the shared picker surface contract for interactive and static variants', () => {
        const interactive = render(
            <SubnetSummaryCard netuid={1} name="Alpha" tokenSymbol="α" onClick={() => undefined} />,
        );
        const trigger = interactive.getByRole('button');
        expect(trigger.classList.contains('picker-surface')).toBe(true);
        expect(trigger.getAttribute('data-interactive')).toBe('true');
        interactive.unmount();

        const staticCard = render(<SubnetSummaryCard netuid={1} name="Alpha" tokenSymbol="α" />);
        const display = staticCard.container.querySelector('[data-surface="card"]');
        expect(display?.classList.contains('picker-surface')).toBe(true);
        expect(display?.classList.contains('picker-trigger')).toBe(false);
        expect(display?.getAttribute('data-interactive')).toBe('false');
    });
});
