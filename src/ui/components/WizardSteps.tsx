import { Fragment } from 'preact';
import { Tooltip } from './ui';

interface WizardStepsProps {
    /**
     * Either the labelled steps (each label becomes a per-dot tooltip) or just
     * the number of steps when the dots only need to convey position.
     */
    steps: string[] | number;
    currentIndex: number;
    /**
     * When true (default), landing on the last step marks it as done.
     * Set to false for flows whose final step is an actionable screen
     * rather than a terminal "done" state, so it stays visually active.
     */
    completeOnLast?: boolean;
}

export function WizardSteps({ steps, currentIndex, completeOnLast = true }: WizardStepsProps) {
    const count = typeof steps === 'number' ? steps : steps.length;
    const labelAt = (i: number) => (typeof steps === 'number' ? undefined : steps[i]);
    const isComplete = completeOnLast && currentIndex >= count - 1;
    return (
        <div class="wizard-steps" role="progressbar" aria-valuenow={currentIndex + 1} aria-valuemax={count}>
            {Array.from({ length: count }, (_, i) => {
                const label = labelAt(i);
                const dot = (
                    <div
                        class={`wizard-step-dot${
                            i < currentIndex
                                ? ' wizard-step-dot--done'
                                : i === currentIndex
                                  ? isComplete
                                      ? ' wizard-step-dot--done'
                                      : ' wizard-step-dot--active'
                                  : ''
                        }`}
                    />
                );
                return (
                    <Fragment key={i}>
                        {i > 0 && (
                            <div
                                class={`wizard-step-connector${i <= currentIndex ? ' wizard-step-connector--done' : ''}`}
                            />
                        )}
                        {label ? <Tooltip text={label}>{dot}</Tooltip> : dot}
                    </Fragment>
                );
            })}
        </div>
    );
}
