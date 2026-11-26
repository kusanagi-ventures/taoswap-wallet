import { useTranslation } from '../../../../i18n/useTranslation';
import { WizardStep } from './types';
import { Button } from '../../../components/ui';

export function WizardStepper({
    stepIndex,
    onBack,
}: {
    steps: WizardStep[];
    currentStep: WizardStep;
    stepIndex: number;
    onBack: () => void;
}) {
    const { t } = useTranslation('approval');
    if (stepIndex === 0) return null;

    return (
        <nav class="wizard-stepper" aria-label="Signing steps">
            <Button variant="ghost" size="sm" class="wizard-stepper__back" onClick={onBack}>
                {t('sign.buttonBack')}
            </Button>
        </nav>
    );
}
