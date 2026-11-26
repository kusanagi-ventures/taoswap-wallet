// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BottomSheet } from '../BottomSheet';

describe('BottomSheet keyboard behavior', () => {
    afterEach(cleanup);

    it('traps Tab focus and remains dismissible by default', () => {
        const onClose = vi.fn();
        render(
            <BottomSheet open title="Choose account" onClose={onClose}>
                <button type="button">First option</button>
                <button type="button">Last option</button>
            </BottomSheet>,
        );

        const dialog = screen.getByRole('dialog', { name: 'Choose account' });
        const first = screen.getByRole('button', { name: 'First option' });
        const last = screen.getByRole('button', { name: 'Last option' });
        expect(dialog.getAttribute('data-surface')).toBe('overlay');

        first.focus();
        fireEvent.keyDown(dialog.parentElement!, { key: 'Tab', shiftKey: true });
        expect(document.activeElement).toBe(last);

        fireEvent.keyDown(dialog.parentElement!, { key: 'Tab' });
        expect(document.activeElement).toBe(first);

        fireEvent.keyDown(dialog.parentElement!, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('traps focus and blocks implicit dismissal when dismissible is false', () => {
        const onClose = vi.fn();
        const { container } = render(
            <BottomSheet open title="Clipboard warning" onClose={onClose} dismissible={false}>
                <button type="button">I understand</button>
            </BottomSheet>,
        );

        const dialog = screen.getByRole('dialog', { name: 'Clipboard warning' });
        const acknowledgement = screen.getByRole('button', { name: 'I understand' });
        const backdrop = container.querySelector<HTMLElement>('.bottom-sheet-backdrop');

        expect(backdrop).not.toBeNull();
        expect(backdrop?.getAttribute('role')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Close dialog' })).toBeNull();
        expect(container.querySelector('.bottom-sheet-handle')).toBeNull();

        fireEvent.keyDown(dialog.parentElement!, { key: 'Escape' });
        fireEvent.click(backdrop!);
        expect(onClose).not.toHaveBeenCalled();

        acknowledgement.focus();
        fireEvent.keyDown(dialog.parentElement!, { key: 'Tab' });
        expect(document.activeElement).toBe(acknowledgement);
    });

    it('exposes a translated close label without changing the default label', () => {
        const onClose = vi.fn();
        const { rerender } = render(
            <BottomSheet open title="Guided tours" closeLabel="Close guided tours" onClose={onClose}>
                <button type="button">Home</button>
            </BottomSheet>,
        );

        expect(screen.getByRole('button', { name: 'Close guided tours' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Close dialog' })).toBeNull();

        rerender(
            <BottomSheet open title="Choose account" onClose={onClose}>
                <button type="button">Main</button>
            </BottomSheet>,
        );

        expect(screen.getByRole('button', { name: 'Close dialog' })).toBeTruthy();
    });
});
