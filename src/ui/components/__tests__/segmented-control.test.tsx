/**
 * Unit tests for SegmentedControl component.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { SegmentedControl } from '../SegmentedControl';

afterEach(cleanup);

const OPTIONS = [
    { value: 'a' as const, label: 'Alpha' },
    { value: 'b' as const, label: 'Beta' },
] as const;

describe('SegmentedControl', () => {
    it('renders all option labels', () => {
        render(<SegmentedControl options={OPTIONS} value="a" onChange={() => {}} />);
        expect(screen.getByText('Alpha')).toBeDefined();
        expect(screen.getByText('Beta')).toBeDefined();
    });

    it('calls onChange with the clicked value', () => {
        const onChange = vi.fn();
        render(<SegmentedControl options={OPTIONS} value="a" onChange={onChange} />);
        fireEvent.click(screen.getByText('Beta'));
        expect(onChange).toHaveBeenCalledWith('b');
    });

    it('disables all buttons when disabled=true', () => {
        render(<SegmentedControl options={OPTIONS} value="a" onChange={() => {}} disabled />);
        const buttons = screen.getAllByRole('button');
        expect(buttons.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    });

    it('exposes option count and active index for the sliding indicator', () => {
        const { container } = render(<SegmentedControl options={OPTIONS} value="b" onChange={() => {}} />);
        const root = container.querySelector('.segmented') as HTMLElement;
        expect(root.style.getPropertyValue('--seg-count')).toBe('2');
        expect(root.style.getPropertyValue('--seg-index')).toBe('1');
        expect(root.querySelector('.segmented__indicator')).not.toBeNull();
    });

    it('marks the control inactive when value matches no option', () => {
        const { container } = render(<SegmentedControl options={OPTIONS} value={'z' as 'a'} onChange={() => {}} />);
        const root = container.querySelector('.segmented') as HTMLElement;
        expect(root.classList.contains('segmented--no-active')).toBe(true);
        expect(root.style.getPropertyValue('--seg-index')).toBe('0');
    });

    it('adds the small size modifier when size="sm"', () => {
        const { container } = render(<SegmentedControl options={OPTIONS} value="a" onChange={() => {}} size="sm" />);
        expect(container.querySelector('.segmented--sm')).not.toBeNull();
    });

    it('wrapOption wraps each option and keeps onChange wiring', () => {
        const onChange = vi.fn();
        const { container } = render(
            <SegmentedControl
                options={OPTIONS}
                value="a"
                onChange={onChange}
                wrapOption={(opt, button) => <div data-testid={`wrap-${opt.value}`}>{button}</div>}
            />,
        );
        expect(container.querySelectorAll('.segmented__option-wrap')).toHaveLength(2);
        expect(screen.getByTestId('wrap-a')).toBeTruthy();
        expect(screen.getByTestId('wrap-b')).toBeTruthy();
        fireEvent.click(screen.getByText('Beta'));
        expect(onChange).toHaveBeenCalledWith('b');
    });

    it('exposes the selected option and accessible group name', () => {
        render(<SegmentedControl options={OPTIONS} value="b" onChange={() => {}} ariaLabel="Execution mode" />);

        expect(screen.getByRole('group', { name: 'Execution mode' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Alpha' }).getAttribute('aria-pressed')).toBe('false');
        expect(screen.getByRole('button', { name: 'Beta' }).getAttribute('aria-pressed')).toBe('true');
    });
});
