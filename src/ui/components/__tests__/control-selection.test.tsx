/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/preact';
import { Checkbox, SelectCheckbox } from '../ui';

describe('control selection components', () => {
    it('SelectCheckbox applies checked class for selected state', () => {
        const { container: unchecked } = render(<SelectCheckbox checked={false} />);
        expect(unchecked.firstElementChild?.className).toContain('select-checkbox');
        expect(unchecked.firstElementChild?.className).not.toContain('select-checkbox--checked');

        const { container: checked } = render(<SelectCheckbox checked />);
        expect(checked.firstElementChild?.className).toContain('select-checkbox--checked');
    });

    it('Checkbox exposes checked, disabled, and accessible-name state through the native input', () => {
        const { container } = render(
            <Checkbox checked disabled ariaLabel="Select Ledger account" onChange={() => undefined} />,
        );
        expect(container.querySelector('.checkbox-box--checked')).toBeTruthy();
        const input = screen.getByRole('checkbox', { name: 'Select Ledger account' }) as HTMLInputElement;
        expect(input.checked).toBe(true);
        expect(input.disabled).toBe(true);
    });
});
