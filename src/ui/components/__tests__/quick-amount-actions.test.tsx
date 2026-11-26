/**
 * Unit tests for QuickAmountActions component.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { QuickAmountActions } from '../QuickAmountActions';

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

describe('QuickAmountActions', () => {
    it('renders default fractions and a Max action', () => {
        render(<QuickAmountActions onFraction={() => {}} onMax={() => {}} />);
        expect(screen.getByText('25%')).toBeDefined();
        expect(screen.getByText('50%')).toBeDefined();
        expect(screen.getByText('Max')).toBeDefined();
    });

    it('calls onFraction with the clicked percent', () => {
        const onFraction = vi.fn();
        render(<QuickAmountActions onFraction={onFraction} onMax={() => {}} />);
        fireEvent.click(screen.getByText('50%'));
        expect(onFraction).toHaveBeenCalledWith(50);
    });

    it('calls onMax when Max is clicked', () => {
        const onMax = vi.fn();
        render(<QuickAmountActions onFraction={() => {}} onMax={onMax} />);
        fireEvent.click(screen.getByText('Max'));
        expect(onMax).toHaveBeenCalledTimes(1);
    });

    it('highlights Max only when isMaxActive is true', () => {
        const { rerender } = render(<QuickAmountActions onFraction={() => {}} onMax={() => {}} />);
        expect(screen.getByText('Max').classList.contains('segmented__option--active')).toBe(false);

        rerender(<QuickAmountActions onFraction={() => {}} onMax={() => {}} isMaxActive />);
        expect(screen.getByText('Max').classList.contains('segmented__option--active')).toBe(true);
    });

    it('renders custom fractions when provided', () => {
        render(<QuickAmountActions fractions={[10, 75]} onFraction={() => {}} onMax={() => {}} />);
        expect(screen.getByText('10%')).toBeDefined();
        expect(screen.getByText('75%')).toBeDefined();
    });
});
