// @vitest-environment jsdom
import { render } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { OnboardingSteps } from '../OnboardingSteps';

describe('OnboardingSteps', () => {
    it('renders one dot per step', () => {
        const { container } = render(<OnboardingSteps current={1} total={4} />);
        expect(container.querySelectorAll('.wizard-step-dot')).toHaveLength(4);
    });

    it('does not attach per-dot tooltips', () => {
        const { container } = render(<OnboardingSteps current={1} total={4} />);
        for (const dot of container.querySelectorAll('.wizard-step-dot')) {
            expect(dot.getAttribute('title')).toBeNull();
        }
    });

    it('marks completed steps and the active step from the 1-based current', () => {
        const { container } = render(<OnboardingSteps current={3} total={4} />);
        const dots = container.querySelectorAll('.wizard-step-dot');

        // Steps before current are done; the current step is active.
        expect(dots[0].classList.contains('wizard-step-dot--done')).toBe(true);
        expect(dots[1].classList.contains('wizard-step-dot--done')).toBe(true);
        expect(dots[2].classList.contains('wizard-step-dot--active')).toBe(true);
        expect(dots[3].classList.contains('wizard-step-dot--done')).toBe(false);
        expect(dots[3].classList.contains('wizard-step-dot--active')).toBe(false);
    });

    it('keeps the final step active rather than marking it done', () => {
        const { container } = render(<OnboardingSteps current={3} total={3} />);
        const dots = container.querySelectorAll('.wizard-step-dot');

        expect(dots[0].classList.contains('wizard-step-dot--done')).toBe(true);
        expect(dots[1].classList.contains('wizard-step-dot--done')).toBe(true);
        expect(dots[2].classList.contains('wizard-step-dot--active')).toBe(true);
        expect(dots[2].classList.contains('wizard-step-dot--done')).toBe(false);
    });

    it('exposes progress semantics for assistive tech', () => {
        const { container } = render(<OnboardingSteps current={2} total={3} />);
        const bar = container.querySelector('[role="progressbar"]');
        expect(bar?.getAttribute('aria-valuenow')).toBe('2');
        expect(bar?.getAttribute('aria-valuemax')).toBe('3');
    });
});
