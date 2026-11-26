// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { RenameInput } from '../RenameInput';

afterEach(cleanup);

describe('RenameInput', () => {
    it('renders with value and has id attribute', () => {
        render(<RenameInput value="My Account" onInput={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} />);
        const input = screen.getByDisplayValue('My Account') as HTMLInputElement;
        expect(input.id).toBeTruthy();
    });

    it('calls onInput when typing', () => {
        const onInput = vi.fn();
        render(<RenameInput value="" onInput={onInput} onSave={vi.fn()} onCancel={vi.fn()} />);
        const input = screen.getByRole('textbox');
        fireEvent.input(input, { target: { value: 'New' } });
        expect(onInput).toHaveBeenCalledWith('New');
    });

    it('calls onSave when Enter is pressed', () => {
        const onSave = vi.fn();
        render(<RenameInput value="test" onInput={vi.fn()} onSave={onSave} onCancel={vi.fn()} />);
        const input = screen.getByDisplayValue('test');
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onSave).toHaveBeenCalledOnce();
    });

    it('calls onCancel when Escape is pressed', () => {
        const onCancel = vi.fn();
        render(<RenameInput value="test" onInput={vi.fn()} onSave={vi.fn()} onCancel={onCancel} />);
        const input = screen.getByDisplayValue('test');
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(onCancel).toHaveBeenCalledOnce();
    });

    it('calls onSave on blur', () => {
        const onSave = vi.fn();
        render(<RenameInput value="test" onInput={vi.fn()} onSave={onSave} onCancel={vi.fn()} />);
        const input = screen.getByDisplayValue('test');
        fireEvent.blur(input);
        expect(onSave).toHaveBeenCalledOnce();
    });

    it('stops propagation on click', () => {
        const outerClick = vi.fn();
        const { container } = render(
            <div onClick={outerClick}>
                <RenameInput value="test" onInput={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} />
            </div>,
        );
        const input = container.querySelector('input')!;
        fireEvent.click(input);
        expect(outerClick).not.toHaveBeenCalled();
    });

    it('stops propagation on keydown', () => {
        const outerKeyDown = vi.fn();
        const { container } = render(
            <div onKeyDown={outerKeyDown}>
                <RenameInput value="test" onInput={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} />
            </div>,
        );
        const input = container.querySelector('input')!;
        fireEvent.keyDown(input, { key: 'a' });
        expect(outerKeyDown).not.toHaveBeenCalled();
    });

    it('applies additional class when provided', () => {
        const { container } = render(
            <RenameInput value="" onInput={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} class="u-w-full" />,
        );
        const input = container.querySelector('input')!;
        expect(input.className).toContain('rename-input');
        expect(input.className).toContain('u-w-full');
    });

    it('has rename-input class by default', () => {
        const { container } = render(<RenameInput value="" onInput={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} />);
        const input = container.querySelector('input')!;
        expect(input.className).toBe('rename-input');
    });
});
