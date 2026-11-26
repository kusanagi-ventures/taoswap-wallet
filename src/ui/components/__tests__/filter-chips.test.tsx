/**
 * Unit tests for filter-chipsx (src/ui/components/__tests__/filter-chips.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { FilterChips, type FilterChipDef } from '../FilterChips';

afterEach(cleanup);

function makeChips(): FilterChipDef[] {
    return [
        { key: 'pure', label: 'Pure', count: 2 },
        { key: 'ledger', label: 'Ledger', count: 3 },
        { key: 'watch', label: 'Watch', count: 1 },
    ];
}

describe('FilterChips', () => {
    it('renders chips with labels', () => {
        render(<FilterChips chips={makeChips()} active={new Set()} onToggle={vi.fn()} />);
        expect(screen.getByText('Pure')).toBeDefined();
        expect(screen.getByText('Ledger')).toBeDefined();
        expect(screen.getByText('Watch')).toBeDefined();
    });

    it('calls onToggle with correct key on click', () => {
        const onToggle = vi.fn();
        render(<FilterChips chips={makeChips()} active={new Set()} onToggle={onToggle} />);
        fireEvent.click(screen.getByText('Pure'));
        expect(onToggle).toHaveBeenCalledWith('pure');
    });

    it('renders nothing when chips array is empty', () => {
        const { container } = render(<FilterChips chips={[]} active={new Set()} onToggle={vi.fn()} />);
        expect(container.innerHTML).toBe('');
    });
});
