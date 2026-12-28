// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/preact';
import { PositionPicker } from '../PositionPicker';
import type { StakePositionEntry, SubnetMeta } from '../../../../../shared/types';

vi.mock('../../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, title }: { open: boolean; children: any; title?: string }) =>
        open ? (
            <div data-testid="bottom-sheet">
                {title && <span>{title}</span>}
                {children}
            </div>
        ) : null,
}));
vi.mock('../../../../components/SubnetIcon', () => ({
    SubnetIcon: () => <span data-testid="subnet-icon" />,
}));
vi.mock('../../../../lib/format', () => ({
    formatAmount: (n: number) => n.toFixed(9),
}));
vi.mock('../../../../components/icons', () => ({
    ChevronDownIcon: () => <span data-testid="chevron" />,
    CheckIcon: () => <span data-testid="check-icon" />,
}));

// The picker keeps the shared Skip dust preference where every other screen keeps it.
vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
});

const POSITIONS: StakePositionEntry[] = [
    { netuid: 1, hotkey: '5aaa', alphaAmount: 10, taoValue: 10, alphaAmountRao: '10000000000' },
    { netuid: 1, hotkey: '5bbb', alphaAmount: 5, taoValue: 5, alphaAmountRao: '5000000000' },
    { netuid: 2, hotkey: '5ccc', alphaAmount: 20, taoValue: 20, alphaAmountRao: '20000000000' },
];

const SUBNETS: SubnetMeta[] = [
    { netuid: 0, name: 'Root subnet', tokenSymbol: 'τ', logoUrl: '', isActive: true },
    { netuid: 1, name: 'Alpha', tokenSymbol: 'ALF', logoUrl: '', isActive: true },
    { netuid: 2, name: 'Beta', tokenSymbol: 'BET', logoUrl: '', isActive: true },
] as SubnetMeta[];

afterEach(cleanup);

describe('PositionPicker', () => {
    it('renders placeholder when no value selected', () => {
        render(<PositionPicker value={null} onChange={vi.fn()} positions={POSITIONS} subnets={SUBNETS} />);
        expect(screen.getAllByText('Select position').length).toBeGreaterThanOrEqual(1);
    });

    it('does not say that there is no position until they are read', () => {
        const picker = (known?: StakePositionEntry[]) => (
            <PositionPicker value={null} onChange={vi.fn()} positions={known} subnets={SUBNETS} open />
        );
        const { rerender } = render(picker());
        expect(screen.queryByText('No positions found.')).toBeNull();
        rerender(picker([]));
        expect(screen.getByText('No positions found.')).toBeTruthy();
        rerender(picker(POSITIONS));
        expect(screen.getByText('Beta')).toBeTruthy();
    });

    it('renders selected subnet name', () => {
        render(<PositionPicker value={1} onChange={vi.fn()} positions={POSITIONS} subnets={SUBNETS} />);
        expect(screen.getByText('Alpha')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Choose Select position' })).toBeTruthy();
    });

    it('opens bottom sheet on click', () => {
        render(<PositionPicker value={1} onChange={vi.fn()} positions={POSITIONS} subnets={SUBNETS} />);
        const trigger = screen.getByText('Alpha').closest('button');
        fireEvent.click(trigger!);
        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
    });

    it('calls onChange when a position is selected', () => {
        const onChange = vi.fn();
        render(<PositionPicker value={1} onChange={onChange} positions={POSITIONS} subnets={SUBNETS} />);
        const trigger = screen.getByText('Alpha').closest('button');
        fireEvent.click(trigger!);
        fireEvent.click(screen.getByText('Beta'));
        expect(onChange).toHaveBeenCalledWith(2);
    });

    it('auto-selects when only 1 aggregated position', () => {
        const onChange = vi.fn();
        const singlePos: StakePositionEntry[] = [
            { netuid: 2, hotkey: '5ccc', alphaAmount: 20, taoValue: 20, alphaAmountRao: '20000000000' },
        ];
        render(<PositionPicker value={null} onChange={onChange} positions={singlePos} subnets={SUBNETS} />);
        expect(onChange).toHaveBeenCalledWith(2);
    });

    it('preserves Available TAO when only 1 aggregated position exists', () => {
        const onChange = vi.fn();
        const singlePos: StakePositionEntry[] = [
            { netuid: 2, hotkey: '5ccc', alphaAmount: 20, taoValue: 20, alphaAmountRao: '20000000000' },
        ];
        render(
            <PositionPicker
                value={null}
                onChange={onChange}
                positions={singlePos}
                subnets={SUBNETS}
                availableTaoLabel="Available TAO"
                availableTaoSelected
                onSelectAvailableTao={vi.fn()}
            />,
        );
        expect(onChange).not.toHaveBeenCalled();
    });

    it('states how much free TAO the Available TAO row stands for', () => {
        render(
            <PositionPicker
                value={null}
                onChange={vi.fn()}
                positions={POSITIONS}
                subnets={SUBNETS}
                renderTrigger={false}
                open
                availableTaoLabel="Available TAO"
                availableTaoRao="34728760921"
                onSelectAvailableTao={vi.fn()}
            />,
        );
        expect(screen.getByText(/34\.728760921/)).toBeTruthy();
    });

    it('will not let a subnet the operation cannot use be picked', () => {
        // Offering a source the form is about to refuse is worse than saying so on the row.
        const onChange = vi.fn();
        render(
            <PositionPicker
                value={null}
                onChange={onChange}
                positions={POSITIONS}
                subnets={SUBNETS}
                renderTrigger={false}
                open
                unusableNetuids={[1]}
            />,
        );

        const row = screen.getByText('Alpha').closest('button')!;
        expect(row.hasAttribute('disabled')).toBe(true);
        fireEvent.click(row);
        expect(onChange).not.toHaveBeenCalled();
    });

    it('hides a dust-only subnet while Skip dust is on, and shows it when off', () => {
        render(
            <PositionPicker
                value={null}
                onChange={vi.fn()}
                positions={POSITIONS}
                subnets={SUBNETS}
                renderTrigger={false}
                open
                dustNetuids={[1]}
            />,
        );

        expect(screen.queryByText('Alpha')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Skip dust' }));
        expect(screen.getByText('Alpha')).toBeTruthy();
    });

    it('shows aggregated balance in trigger', () => {
        render(<PositionPicker value={1} onChange={vi.fn()} positions={POSITIONS} subnets={SUBNETS} />);
        expect(screen.getByText(/15\.0000/)).toBeTruthy();
    });

    it('renders only BottomSheet when renderTrigger=false', () => {
        const { container } = render(
            <PositionPicker
                value={null}
                onChange={vi.fn()}
                positions={POSITIONS}
                subnets={SUBNETS}
                renderTrigger={false}
            />,
        );
        expect(container.querySelector('.picker-trigger')).toBeNull();
        expect(container.querySelector('.form-label')).toBeNull();
    });

    it('uses controlled open prop to show sheet', () => {
        render(
            <PositionPicker
                value={null}
                onChange={vi.fn()}
                positions={POSITIONS}
                subnets={SUBNETS}
                open={true}
                onClose={vi.fn()}
                renderTrigger={false}
            />,
        );
        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
    });

    it('calls onClose when item selected in controlled mode', () => {
        const onClose = vi.fn();
        const onChange = vi.fn();
        render(
            <PositionPicker
                value={null}
                onChange={onChange}
                positions={POSITIONS}
                subnets={SUBNETS}
                open={true}
                onClose={onClose}
                renderTrigger={false}
            />,
        );
        fireEvent.click(screen.getByText('Beta'));
        expect(onChange).toHaveBeenCalledWith(2);
        expect(onClose).toHaveBeenCalled();
    });

    it('sortBy=stake sorts positions by descending stake (default)', () => {
        render(
            <PositionPicker
                value={null}
                onChange={vi.fn()}
                positions={POSITIONS}
                subnets={SUBNETS}
                open={true}
                onClose={vi.fn()}
                renderTrigger={false}
            />,
        );
        const beta = screen.getByText('Beta');
        const alpha = screen.getByText('Alpha');
        expect(beta.compareDocumentPosition(alpha) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('sortBy=netuid sorts positions by netuid ascending', () => {
        render(
            <PositionPicker
                value={null}
                onChange={vi.fn()}
                positions={POSITIONS}
                subnets={SUBNETS}
                open={true}
                onClose={vi.fn()}
                renderTrigger={false}
                sortBy="netuid"
            />,
        );
        const alpha = screen.getByText('Alpha');
        const beta = screen.getByText('Beta');
        expect(alpha.compareDocumentPosition(beta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('shows ROOT_SUBNET name and symbol for netuid 0', () => {
        const rootPos: StakePositionEntry[] = [
            { netuid: 0, hotkey: '5root', alphaAmount: 100, taoValue: 100, alphaAmountRao: '100000000000' },
        ];
        render(<PositionPicker value={0} onChange={vi.fn()} positions={rootPos} subnets={SUBNETS} />);
        expect(screen.getByText('Root subnet')).toBeTruthy();
        expect(screen.getByText(/100\.0000/)).toBeTruthy();
    });
});
