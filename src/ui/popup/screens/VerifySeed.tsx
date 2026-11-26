/**
 * Popup screen: VerifySeed.
 */
import { useState } from 'preact/hooks';
import { replace } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { updateState, walletState } from '../../lib/store';
import { ErrorSheet } from '../../components/ErrorSheet';
import { MnemonicVerify } from '../../components/MnemonicVerify';
import { Header } from '../../components/Header';
import { OnboardingSteps } from '../components/OnboardingSteps';
import { PasskeySetupPrompt } from '../../components/PasskeySetupPrompt';
import {
    clearOnboarding,
    onboardingMnemonic,
    onboardingPassword,
    onboardingLabel,
    onboardingCryptoType,
} from '../lib/onboardingFlow';
import { isPasskeyAvailable } from '../../../platform/passkey';
import { performPasskeySetup, PrfUnsupportedError } from '../../lib/passkey-setup';
import { PrfUnsupportedSheet } from '../../components/PrfUnsupportedSheet';
import { isPasskeyUiAllowed } from '../../lib/passkey-host';
import { debug, errDetail } from '../../../shared/logger';
import { Button } from '../../components/ui';
import { i18n } from '../../../i18n';
import { defaultSoftwareAccountLabel } from '../../lib/account-labels';
import { markHomeFirstAccountTourPendingIfNeeded } from '../../tour/tourTriggers';

export function VerifySeed() {
    const words = onboardingMnemonic.value;
    const password = onboardingPassword.value;
    const [creating, setCreating] = useState(false);
    const [showPasskeyPrompt, setShowPasskeyPrompt] = useState(false);
    const [passkeyLoading, setPasskeyLoading] = useState(false);
    const [error, setError] = useState('');
    const [showPrfSheet, setShowPrfSheet] = useState(false);

    if (!words || !password) {
        return (
            <div class="screen-body">
                <Header title={i18n.t('onboarding:titles.verifyRecoveryPhrase')} showBack={false} />
                <div class="screen-content">
                    <OnboardingSteps current={3} total={4} />
                    <div class="u-flex-1 u-flex-col u-items-center u-justify-center u-text-center u-gap-3">
                        <span class="u-text-sm u-color-danger">
                            {i18n.t('onboarding:verifySeed.phraseUnavailable')}
                        </span>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                clearOnboarding();
                                replace('welcome');
                            }}
                        >
                            {i18n.t('onboarding:verifySeed.startOver')}
                        </Button>
                    </div>
                </div>
            </div>
        );
    }

    const finishOnboarding = () => {
        clearOnboarding();
        replace('home');
    };

    const handleVerified = async () => {
        setCreating(true);
        try {
            const label = onboardingLabel.value?.trim() || defaultSoftwareAccountLabel(0);
            const previousAccountCount = walletState.value.accounts.length;
            await sendMessage('create_wallet', {
                mode: 'import',
                password,
                mnemonic: words.join(' '),
                label,
                cryptoType: onboardingCryptoType.value,
            });
            const state = await sendMessage('get_state');
            updateState(state);
            markHomeFirstAccountTourPendingIfNeeded(previousAccountCount, state.accounts);

            const availability = await isPasskeyAvailable();
            if (availability.available && availability.platformAvailable && isPasskeyUiAllowed()) {
                setShowPasskeyPrompt(true);
            } else {
                finishOnboarding();
            }
        } catch (err) {
            debug('[VerifySeed]', 'create wallet from verified seed failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setCreating(false);
        }
    };

    const handleEnablePasskey = async () => {
        if (!password) return;
        setPasskeyLoading(true);
        let isPrfError = false;
        try {
            const state = await performPasskeySetup(password);
            updateState(state);
        } catch (err) {
            debug('[VerifySeed]', 'optional passkey setup after create failed', errDetail(err));
            if (err instanceof PrfUnsupportedError) {
                isPrfError = true;
                setShowPrfSheet(true);
            }
        } finally {
            setPasskeyLoading(false);
            setShowPasskeyPrompt(false);
            if (!isPrfError) finishOnboarding();
        }
    };

    return (
        <div class="screen-body">
            <Header title={i18n.t('onboarding:titles.verifyRecoveryPhrase')} />
            <div class="screen-content u-gap-0">
                <div class="u-mb-3">
                    <OnboardingSteps current={3} total={4} />
                </div>
                <div class="onboarding-titleblock u-mb-3">
                    <p>{i18n.t('onboarding:verifySeed.backupPrompt')}</p>
                </div>
                <MnemonicVerify words={words} onVerified={handleVerified} disabled={creating} />
            </div>
            {creating && <div class="center u-p-3 u-color-2 u-text-sm">{i18n.t('onboarding:verifySeed.creating')}</div>}
            <PasskeySetupPrompt
                open={showPasskeyPrompt}
                loading={passkeyLoading}
                onEnable={() => void handleEnablePasskey()}
                onDismiss={() => {
                    setShowPasskeyPrompt(false);
                    finishOnboarding();
                }}
            />
            <ErrorSheet error={error} onClose={() => setError('')} />
            <PrfUnsupportedSheet
                open={showPrfSheet}
                onRetry={() => {
                    setShowPrfSheet(false);
                    void handleEnablePasskey();
                }}
                onDismiss={() => {
                    setShowPrfSheet(false);
                    finishOnboarding();
                }}
                loading={passkeyLoading}
            />
        </div>
    );
}
