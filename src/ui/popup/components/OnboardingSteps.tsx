import { WizardSteps } from '../../components/WizardSteps';

interface OnboardingStepsProps {
    current: number;
    total: number;
}

export function OnboardingSteps({ current, total }: OnboardingStepsProps) {
    // Dots convey position only (no per-step labels or tooltips). The final
    // onboarding step is an actionable screen, not a terminal "done" state, so
    // keep it visually active rather than completed.
    return <WizardSteps steps={total} currentIndex={current - 1} completeOnLast={false} />;
}
