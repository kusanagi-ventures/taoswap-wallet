// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import { WizardSteps } from '../WizardSteps';

const STEPS = ['One', 'Two', 'Three'];

// The shared Tooltip reveals after an internal hover delay; advance past it.
const TOOLTIP_SHOW_DELAY_MS = 500;

describe('WizardSteps', () => {
    it('marks the last step as done when landing on it (default)', () => {
        const { container } = render(<WizardSteps steps={STEPS} currentIndex={2} />);
        const dots = container.querySelectorAll('.wizard-step-dot');
        expect(dots[2].classList.contains('wizard-step-dot--done')).toBe(true);
        expect(dots[2].classList.contains('wizard-step-dot--active')).toBe(false);
    });

    it('keeps the last step active when completeOnLast is false', () => {
        const { container } = render(<WizardSteps steps={STEPS} currentIndex={2} completeOnLast={false} />);
        const dots = container.querySelectorAll('.wizard-step-dot');
        expect(dots[0].classList.contains('wizard-step-dot--done')).toBe(true);
        expect(dots[1].classList.contains('wizard-step-dot--done')).toBe(true);
        expect(dots[2].classList.contains('wizard-step-dot--active')).toBe(true);
        expect(dots[2].classList.contains('wizard-step-dot--done')).toBe(false);
    });

    it('wraps only labelled dots in a hover tooltip (no native title)', async () => {
        vi.useFakeTimers();
        try {
            const { container } = render(<WizardSteps steps={['One', '', 'Three']} currentIndex={0} />);
            const track = container.querySelector('[role="progressbar"]') as HTMLElement;
            const dots = container.querySelectorAll('.wizard-step-dot');
            expect(dots).toHaveLength(3);

            // No native title tooltip on any dot.
            for (const dot of dots) {
                expect(dot.getAttribute('title')).toBeNull();
            }

            // An empty-label dot is rendered bare, directly inside the track.
            expect(dots[1].parentElement).toBe(track);

            // A labelled dot is wrapped (its parent is the Tooltip, not the track),
            // and hovering the wrapper reveals the label.
            const labelledWrapper = dots[0].parentElement as HTMLElement;
            expect(labelledWrapper).not.toBe(track);
            fireEvent.mouseEnter(labelledWrapper);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(TOOLTIP_SHOW_DELAY_MS);
            });
            expect(screen.getByRole('tooltip').textContent).toContain('One');
        } finally {
            vi.runOnlyPendingTimers();
            vi.useRealTimers();
        }
    });

    it('accepts a step count and renders label-less dots', () => {
        const { container } = render(<WizardSteps steps={3} currentIndex={1} />);
        const dots = container.querySelectorAll('.wizard-step-dot');
        expect(dots).toHaveLength(3);
        for (const dot of dots) {
            expect(dot.getAttribute('title')).toBeNull();
        }
        const bar = container.querySelector('[role="progressbar"]');
        expect(bar?.getAttribute('aria-valuemax')).toBe('3');
    });

    it('marks a non-final current step active regardless of completeOnLast', () => {
        const { container } = render(<WizardSteps steps={STEPS} currentIndex={1} completeOnLast={false} />);
        const dots = container.querySelectorAll('.wizard-step-dot');
        expect(dots[0].classList.contains('wizard-step-dot--done')).toBe(true);
        expect(dots[1].classList.contains('wizard-step-dot--active')).toBe(true);
        expect(dots[2].classList.contains('wizard-step-dot--done')).toBe(false);
        expect(dots[2].classList.contains('wizard-step-dot--active')).toBe(false);
    });
});
