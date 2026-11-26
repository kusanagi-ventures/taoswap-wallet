/**
 * Unit tests for error-sheetx (src/ui/components/__tests__/error-sheet.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { ErrorSheet } from '../ErrorSheet';

afterEach(cleanup);

describe('ErrorSheet', () => {
    it('renders nothing when error is empty', () => {
        render(<ErrorSheet error="" onClose={vi.fn()} />);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('renders dialog with error message', () => {
        render(<ErrorSheet error="Something failed" onClose={vi.fn()} />);
        expect(screen.getByRole('dialog')).toBeDefined();
        expect(screen.getByText('Something failed')).toBeDefined();
        expect(screen.getByText('OK')).toBeDefined();
    });

    it('calls onClose when OK is clicked', () => {
        const onClose = vi.fn();
        render(<ErrorSheet error="fail" onClose={onClose} />);
        fireEvent.click(screen.getByText('OK'));
        expect(onClose).toHaveBeenCalledOnce();
    });
});
