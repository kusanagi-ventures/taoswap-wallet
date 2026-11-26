/**
 * Popup screen: CreatePassword.
 */
import { useEffect, useState } from 'preact/hooks';
import { push, pop, replace, canGoBack } from '../../lib/navigate';
import { PasswordInput } from '../../components/PasswordInput';
import { Button } from '../../components/ui';
import { Header } from '../../components/Header';
import { ShieldIcon, ICON_LG } from '../../components/icons';
import { OnboardingSteps } from '../components/OnboardingSteps';
import { validateNewPasswordStrength } from '../../../domain/crypto';
import { clearOnboarding, onboardingIntent, setOnboardingPassword } from '../lib/onboardingFlow';
import { i18n } from '../../../i18n';

export function CreatePassword() {
    const [password, setPassword] = useState('');
    const [confirm, setConfirm] = useState('');

    const strengthResult = validateNewPasswordStrength(password);
    const passwordsMatch = strengthResult.valid && password === confirm;
    const showReqs = password.length > 0;

    useEffect(() => {
        if (!onboardingIntent.value) {
            replace('welcome');
        }
    }, []);

    const handleBack = () => {
        if (canGoBack.value) {
            pop();
            return;
        }
        clearOnboarding();
        replace('welcome');
    };

    const handleContinue = () => {
        if (!passwordsMatch) return;
        setOnboardingPassword(password);
        if (onboardingIntent.value === 'create') {
            push('create-seed');
            return;
        }
        if (onboardingIntent.value === 'import') {
            push('import-seed');
            return;
        }
        if (onboardingIntent.value === 'ledger') {
            push('onboard-ledger');
            return;
        }
        if (onboardingIntent.value === 'vault') {
            push('onboard-vault');
            return;
        }
        replace('welcome');
    };

    return (
        <div class="screen-body">
            <Header
                title={i18n.t('onboarding:password.title')}
                showBack={!!onboardingIntent.value}
                onBack={handleBack}
            />
            <div class="screen-content u-gap-4">
                <OnboardingSteps current={1} total={onboardingIntent.value === 'create' ? 4 : 3} />
                <div class="u-flex u-items-center u-justify-center u-r-lg onboarding-hero-icon onboarding-hero-icon--accent">
                    <ShieldIcon size={ICON_LG} color="var(--accent)" />
                </div>
                <div class="u-text-center">
                    <div class="u-role-primary u-text-lg">{i18n.t('onboarding:password.subtitle')}</div>
                    <div class="u-lh-relaxed u-mt-2 u-color-2 u-text-sm">
                        {i18n.t('onboarding:password.description')}
                    </div>
                </div>

                <PasswordInput
                    value={password}
                    onInput={setPassword}
                    placeholder={i18n.t('onboarding:password.placeholder')}
                    showStrength
                    showRequirements={showReqs}
                    requirements={strengthResult.requirements}
                    autoFocus
                />

                <PasswordInput
                    value={confirm}
                    onInput={setConfirm}
                    placeholder={i18n.t('onboarding:password.repeatPlaceholder')}
                    error={confirm && confirm !== password ? i18n.t('onboarding:password.mismatch') : undefined}
                    onEnter={handleContinue}
                />
            </div>
            <div class="screen-footer">
                <Button variant="primary" fullWidth disabled={!passwordsMatch} onClick={handleContinue}>
                    {i18n.t('onboarding:password.continue')}
                </Button>
            </div>
        </div>
    );
}
