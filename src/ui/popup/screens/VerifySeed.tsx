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
import { PasskeyOffer } from '../../components/PasskeyOffer';
import {
    clearOnboarding,
    onboardingMnemonic,
    onboardingPassword,
    onboardingLabel,
    onboardingCryptoType,
} from '../lib/onboardingFlow';
import { shouldOfferPasskey } from '../../lib/passkey-offer';
import { debug, errDetail } from '../../../shared/logger';
import { Button } from '../../components/ui';
import { i18n } from '../../../i18n';
import { defaultSoftwareAccountLabel } from '../../lib/account-labels';
import { markHomeFirstAccountTourPendingIfNeeded } from '../../tour/tourTriggers';

export function VerifySeed() {
    const words = onboardingMnemonic.value;
    const password = onboardingPassword.value;
    const [creating, setCreating] = useState(false);
    const [offered, setOffered] = useState(false);
    const [error, setError] = useState('');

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

            if (await shouldOfferPasskey(state.passkeyEnabled)) setOffered(true);
            else finishOnboarding();
        } catch (err) {
            debug('[VerifySeed]', 'create wallet from verified seed failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setCreating(false);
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
            {offered && <PasskeyOffer onDone={finishOnboarding} />}
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
