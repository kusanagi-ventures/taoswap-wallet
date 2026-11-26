import { describe, expect, it } from 'vitest';
import { calculateTourPlacement } from '../calculateTourPlacement';

describe('calculateTourPlacement', () => {
    it('uses the preferred placement when it fits the viewport', () => {
        const result = calculateTourPlacement({
            targetRect: { top: 200, left: 120, width: 120, height: 48 },
            popoverRect: { width: 220, height: 120 },
            viewport: { width: 420, height: 640 },
            preferredPlacement: 'bottom',
        });

        expect(result.placement).toBe('bottom');
        expect(result.top).toBeGreaterThan(248);
        expect(result.left).toBeGreaterThanOrEqual(12);
    });

    it('falls back when the preferred placement would leave the viewport', () => {
        const result = calculateTourPlacement({
            targetRect: { top: 520, left: 120, width: 120, height: 48 },
            popoverRect: { width: 220, height: 120 },
            viewport: { width: 420, height: 640 },
            preferredPlacement: 'bottom',
        });

        expect(result.placement).toBe('top');
        expect(result.top).toBeGreaterThanOrEqual(12);
        expect(result.top + 120).toBeLessThanOrEqual(628);
    });

    it('clamps the popover inside narrow popup viewports', () => {
        const result = calculateTourPlacement({
            targetRect: { top: 160, left: 8, width: 80, height: 48 },
            popoverRect: { width: 280, height: 150 },
            viewport: { width: 320, height: 600 },
            preferredPlacement: 'left',
        });

        expect(result.left).toBeGreaterThanOrEqual(12);
        expect(result.left + 280).toBeLessThanOrEqual(308);
    });
});
