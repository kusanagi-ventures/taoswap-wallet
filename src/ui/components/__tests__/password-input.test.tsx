/**
 * Unit tests for password-inputx (src/ui/components/__tests__/password-input.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { PasswordInput } from '../PasswordInput';

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

describe('PasswordInput rendering', () => {
    it('renders input with placeholder', () => {
        render(<PasswordInput value="" onInput={vi.fn()} placeholder="Enter password" />);
        expect(screen.getByPlaceholderText('Enter password')).toBeDefined();
    });

    it('renders default "Password" placeholder when none specified', () => {
        render(<PasswordInput value="" onInput={vi.fn()} />);
        expect(screen.getByPlaceholderText('Password')).toBeDefined();
    });

    it('uses the shared password shell height token', () => {
        const { container } = render(<PasswordInput value="" onInput={vi.fn()} />);
        expect(container.querySelector('.password-input-shell')).toBeTruthy();
    });

    it('renders error message', () => {
        render(<PasswordInput value="" onInput={vi.fn()} error="Password too short" />);
        expect(screen.getByText('Password too short')).toBeDefined();
    });

    it('renders hint when no error', () => {
        render(<PasswordInput value="" onInput={vi.fn()} hint="Use a strong password" />);
        expect(screen.getByText('Use a strong password')).toBeDefined();
    });

    it('hides hint when error is present', () => {
        render(<PasswordInput value="" onInput={vi.fn()} hint="Use a strong password" error="Too short" />);
        expect(screen.queryByText('Use a strong password')).toBeNull();
        expect(screen.getByText('Too short')).toBeDefined();
    });
});

describe('PasswordInput toggle visibility', () => {
    it('starts with password hidden (type="password")', () => {
        render(<PasswordInput value="test" onInput={vi.fn()} />);
        const input = screen.getByPlaceholderText('Password') as HTMLInputElement;
        expect(input.type).toBe('password');
    });

    it('toggles to text on button click', () => {
        render(<PasswordInput value="test" onInput={vi.fn()} />);
        const toggleBtn = screen.getByLabelText('Show password');
        fireEvent.click(toggleBtn);
        const input = screen.getByPlaceholderText('Password') as HTMLInputElement;
        expect(input.type).toBe('text');
    });

    it('toggles back to password on second click', () => {
        render(<PasswordInput value="test" onInput={vi.fn()} />);
        const toggleBtn = screen.getByLabelText('Show password');
        fireEvent.click(toggleBtn);
        const hideBtn = screen.getByLabelText('Hide password');
        fireEvent.click(hideBtn);
        const input = screen.getByPlaceholderText('Password') as HTMLInputElement;
        expect(input.type).toBe('password');
    });
});

describe('PasswordInput events', () => {
    it('calls onInput when typing', () => {
        const onInput = vi.fn();
        render(<PasswordInput value="" onInput={onInput} />);
        const input = screen.getByPlaceholderText('Password');
        fireEvent.input(input, { target: { value: 'x' } });
        expect(onInput).toHaveBeenCalledWith('x');
    });

    it('calls onEnter when Enter key pressed', () => {
        const onEnter = vi.fn();
        render(<PasswordInput value="test" onInput={vi.fn()} onEnter={onEnter} />);
        const input = screen.getByPlaceholderText('Password');
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onEnter).toHaveBeenCalledOnce();
    });

    it('does not call onEnter for non-Enter keys', () => {
        const onEnter = vi.fn();
        render(<PasswordInput value="test" onInput={vi.fn()} onEnter={onEnter} />);
        const input = screen.getByPlaceholderText('Password');
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(onEnter).not.toHaveBeenCalled();
    });
});

describe('PasswordInput strength indicator', () => {
    it('shows strength bar when showStrength is true and value present', () => {
        render(<PasswordInput value="1234" onInput={vi.fn()} showStrength />);
        expect(screen.getByText('Weak')).toBeDefined();
    });

    it('shows "Fair" for 2-criteria password', () => {
        render(<PasswordInput value="abcdefgh1" onInput={vi.fn()} showStrength />);
        expect(screen.getByText('Fair')).toBeDefined();
    });

    it('shows "Good" for 3-criteria password', () => {
        render(<PasswordInput value="Abcdefgh1" onInput={vi.fn()} showStrength />);
        expect(screen.getByText('Good')).toBeDefined();
    });

    it('shows "Strong" for 4-criteria password', () => {
        render(<PasswordInput value="Abcdefgh1!" onInput={vi.fn()} showStrength />);
        expect(screen.getByText('Strong')).toBeDefined();
    });

    it('shows "Very strong" for 5-criteria password', () => {
        render(<PasswordInput value="AbcdefghijklMN1!" onInput={vi.fn()} showStrength />);
        expect(screen.getByText('Very strong')).toBeDefined();
    });

    it('hides strength bar when value is empty', () => {
        render(<PasswordInput value="" onInput={vi.fn()} showStrength />);
        expect(screen.queryByText('Weak')).toBeNull();
        expect(screen.queryByText('Strong')).toBeNull();
    });

    it('hides strength bar when showStrength is false', () => {
        render(<PasswordInput value="test" onInput={vi.fn()} />);
        expect(screen.queryByText('Weak')).toBeNull();
    });
});

describe('PasswordInput requirements', () => {
    it('shows requirement labels when showRequirements is true', () => {
        const requirements = { minLength: true, hasUppercase: false, hasDigit: true, hasSpecial: false };
        render(<PasswordInput value="test" onInput={vi.fn()} showRequirements requirements={requirements} />);

        expect(screen.getByText('At least 8 characters')).toBeDefined();
        expect(screen.getByText('One uppercase letter')).toBeDefined();
        expect(screen.getByText('One number')).toBeDefined();
        expect(screen.getByText('One special character (!@#$...)')).toBeDefined();
    });

    it('hides requirements when showRequirements is false', () => {
        render(<PasswordInput value="test" onInput={vi.fn()} />);
        expect(screen.queryByText('At least 8 characters')).toBeNull();
    });
});
