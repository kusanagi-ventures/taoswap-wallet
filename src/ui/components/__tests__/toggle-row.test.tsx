/**
 * Unit tests for ToggleRow — canonical labeled switch row.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { ToggleRow } from '../ToggleRow';

vi.mock('../ui', () => ({
    Tooltip: ({ text, children }: { text: string; children: any }) => (
        <span data-testid="tooltip" title={text}>
            {children}
        </span>
    ),
}));

vi.mock('../ToggleSwitch', () => ({
    ToggleSwitch: ({ checked, disabled }: { checked: boolean; disabled?: boolean }) => (
        <span data-testid="toggle" data-checked={String(checked)} data-disabled={String(Boolean(disabled))} />
    ),
}));

vi.mock('../icons', () => ({
    HelpCircleIcon: () => <span data-testid="help-icon" />,
}));

afterEach(cleanup);

describe('ToggleRow', () => {
    it('renders label and reflects checked state via role=switch', () => {
        render(<ToggleRow label="Allow Partial" checked={true} onChange={vi.fn()} />);
        const row = screen.getByRole('switch');
        expect(row.getAttribute('aria-checked')).toBe('true');
        expect(screen.getByText('Allow Partial')).toBeTruthy();
    });

    it('shows the help tooltip when tip is provided', () => {
        render(<ToggleRow label="Allow Partial" tip="Helpful explanation" checked={false} onChange={vi.fn()} />);
        expect(screen.getByTestId('help-icon')).toBeTruthy();
        expect(screen.getByTestId('tooltip').getAttribute('title')).toBe('Helpful explanation');
    });

    it('omits the help tooltip when no tip is provided', () => {
        render(<ToggleRow label="No tip" checked={false} onChange={vi.fn()} />);
        expect(screen.queryByTestId('help-icon')).toBeNull();
    });

    it('toggles the value on click', () => {
        const onChange = vi.fn();
        render(<ToggleRow label="Allow Partial" checked={false} onChange={onChange} />);
        fireEvent.click(screen.getByRole('switch'));
        expect(onChange).toHaveBeenCalledWith(true);
    });

    it('does not fire onChange when disabled', () => {
        const onChange = vi.fn();
        render(<ToggleRow label="Allow Partial" checked={false} onChange={onChange} disabled={true} />);
        const row = screen.getByRole('switch') as HTMLButtonElement;
        expect(row.disabled).toBe(false);
        expect(row.getAttribute('aria-disabled')).toBe('true');
        fireEvent.click(row);
        expect(onChange).not.toHaveBeenCalled();
    });

    it('prefers disabledTooltip over tip when disabled', () => {
        render(
            <ToggleRow
                label="Allow Partial"
                tip="Enabled tip"
                disabledTooltip="Why disabled"
                checked={false}
                onChange={vi.fn()}
                disabled={true}
            />,
        );
        expect(screen.getByTestId('tooltip').getAttribute('title')).toBe('Why disabled');
    });
});
