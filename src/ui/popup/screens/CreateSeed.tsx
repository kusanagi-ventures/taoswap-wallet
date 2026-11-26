import { isPostQuantumProfile } from '../../../domain/subtensor-crypto/types';
import { PQ_MNEMONIC_WORDS } from '../../../shared/constants';
/**
 * Popup screen: CreateSeed.
 */
import { useState, useEffect, useRef } from 'preact/hooks';
import { pop, push } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { ErrorSheet } from '../../components/ErrorSheet';
import { MnemonicGrid } from '../../components/MnemonicGrid';
import { WordCountSelector, resolveWordCount } from '../../components/WordCountSelector';
import { Button, Checkbox, CopyButton, Identicon, Input, OrbitSpinner } from '../../components/ui';
import { Header } from '../../components/Header';
import { OnboardingSteps } from '../components/OnboardingSteps';
import { RefreshIcon } from '../../components/icons';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import {
    onboardingMnemonic,
    onboardingPassword,
    onboardingAddress,
    onboardingLabel,
    onboardingCryptoType,
    onboardingSecretAcknowledgedRevision,
    onboardingSecretRevision,
} from '../lib/onboardingFlow';
import { debug, errDetail } from '../../../shared/logger';
import { WarningCallout } from '../../components/WarningCallout';
import { CryptoTypeSelector } from '../../components/CryptoTypeSelector';
import type { AccountType } from '../../../shared/types';
import { i18n } from '../../../i18n';
import { defaultSoftwareAccountLabel } from '../../lib/account-labels';
import { useSecretCopyWarningSession } from '../../lib/useSecretCopyWarningSession';
import { SecretClipboardWarningSheet } from '../../components/SecretClipboardWarning';

export function CreateSeed() {
    const initialWordCount = resolveWordCount(onboardingMnemonic.value?.length);
    const [confirmed, setConfirmed] = useState(false);
    const [generating, setGenerating] = useState(false);
    const [accountName, setAccountName] = useState(
        () => onboardingLabel.value?.trim() || defaultSoftwareAccountLabel(0),
    );
    const [wordCount, setWordCount] = useState(initialWordCount);
    const [error, setError] = useState('');
    const wordCountRef = useRef(initialWordCount);
    const didMount = useRef(false);

    const words = onboardingMnemonic.value;
    const address = onboardingAddress.value;
    const password = onboardingPassword.value;
    const copyWarning = useSecretCopyWarningSession({
        revision: onboardingSecretRevision.value,
        acknowledgedRevision: onboardingSecretAcknowledgedRevision.value,
        onAcknowledgedRevisionChange: (revision) => {
            onboardingSecretAcknowledgedRevision.value = revision;
        },
    });

    useEffect(() => {
        if (didMount.current) return;
        didMount.current = true;

        const wc = resolveWordCount(onboardingMnemonic.value?.length);
        setWordCount(wc);
        wordCountRef.current = wc;
        if (!onboardingMnemonic.value) {
            void generateNew(wc);
        }
    }, []);

    async function generateNew(wc: 12 | 15 | 18 | 21 | 24 = wordCountRef.current) {
        setGenerating(true);
        try {
            const result = await sendMessage('preview_generate_account', {
                wordCount: wc,
                cryptoType: onboardingCryptoType.value,
            });
            if (onboardingMnemonic.value?.join(' ') !== result.mnemonic) {
                onboardingSecretRevision.value += 1;
            }
            onboardingMnemonic.value = result.mnemonic.split(' ');
            onboardingAddress.value = result.address;
        } catch (err) {
            debug('[CreateSeed]', 'preview generate account failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setGenerating(false);
        }
    }

    const handleWordCountChange = (wc: 12 | 15 | 18 | 21 | 24) => {
        setWordCount(wc);
        wordCountRef.current = wc;
        setConfirmed(false);
        void generateNew(wc);
    };

    const handleCryptoTypeChange = async (ct: AccountType) => {
        onboardingCryptoType.value = ct;
        setConfirmed(false);
        if (isPostQuantumProfile(ct) && words?.length !== PQ_MNEMONIC_WORDS) {
            setWordCount(PQ_MNEMONIC_WORDS);
            wordCountRef.current = PQ_MNEMONIC_WORDS;
            await generateNew(PQ_MNEMONIC_WORDS);
            return;
        }
        if (words) {
            setGenerating(true);
            try {
                const { address } = await sendMessage('derive_address', {
                    mnemonic: words.join(' '),
                    cryptoType: ct,
                });
                onboardingAddress.value = address;
            } catch (err) {
                debug('[CreateSeed]', 'derive address for crypto type change failed', errDetail(err));
                setError((err as Error).message);
            } finally {
                setGenerating(false);
            }
        }
    };

    const handleRegenerate = async () => {
        setConfirmed(false);
        await generateNew();
    };

    const handleContinue = () => {
        if (!words || !password || !confirmed) return;
        onboardingLabel.value = accountName.trim() || defaultSoftwareAccountLabel(0);
        push('verify-seed');
    };

    if (!words || !address) {
        return (
            <div class="screen-body">
                <Header title={i18n.t('onboarding:titles.recoveryPhrase')} onBack={() => pop()} />
                <div class="screen-content">
                    <OnboardingSteps current={2} total={4} />
                    <div class="u-flex-1 u-flex-col u-items-center u-justify-center u-text-center u-gap-3">
                        {generating ? (
                            <>
                                <OrbitSpinner size={32} />
                                <span class="u-text-sm u-color-3">{i18n.t('onboarding:createSeed.generating')}</span>
                            </>
                        ) : (
                            <>
                                <span class="u-text-sm u-color-danger">
                                    {i18n.t('onboarding:createSeed.generateFailed')}
                                </span>
                                <Button variant="secondary" onClick={() => void generateNew()}>
                                    {i18n.t('onboarding:createSeed.tryAgain')}
                                </Button>
                            </>
                        )}
                    </div>
                </div>
                <ErrorSheet error={error} onClose={() => setError('')} />
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={i18n.t('onboarding:titles.recoveryPhrase')} onBack={() => pop()} />

            <div class="screen-content u-gap-4">
                <OnboardingSteps current={2} total={4} />
                <div class="u-text-center">
                    <div class="u-lh-relaxed u-color-2 u-text-sm">{i18n.t('onboarding:createSeed.subtitle')}</div>
                </div>
                <div class="confirm-info-card">
                    <Identicon address={address} size={36} />
                    <div class="u-flex-1 u-min-w-0">
                        <TruncatedAddress address={address} class="u-role-address u-text-xs u-color-3" />
                    </div>
                </div>

                <Input
                    label={i18n.t('onboarding:createSeed.accountNameLabel')}
                    placeholder={i18n.t('onboarding:createSeed.accountNamePlaceholder')}
                    value={accountName}
                    onInput={(e) => setAccountName((e.target as HTMLInputElement).value)}
                />

                <CryptoTypeSelector
                    value={onboardingCryptoType.value}
                    onChange={(ct) => void handleCryptoTypeChange(ct)}
                    disabled={generating}
                />
                {!isPostQuantumProfile(onboardingCryptoType.value) && (
                    <WordCountSelector value={wordCount} onChange={handleWordCountChange} disabled={generating} />
                )}

                <MnemonicGrid words={words} />

                <WarningCallout messages={[i18n.t('onboarding:createSeed.neverShare')]} />

                <div class="seed-confirm-row">
                    <Checkbox
                        id="saved-seed-confirm"
                        checked={confirmed}
                        onChange={setConfirmed}
                        label={i18n.t('onboarding:createSeed.confirmLabel')}
                    />
                </div>
            </div>

            <div class="screen-footer u-flex-col u-gap-2">
                <div class="u-flex u-gap-2">
                    <Button
                        variant="secondary"
                        fullWidth
                        disabled={generating}
                        onClick={() => void handleRegenerate()}
                        class="u-flex-1"
                    >
                        <RefreshIcon size={14} />
                        {generating ? '...' : i18n.t('onboarding:createSeed.regenerate')}
                    </Button>
                    <CopyButton
                        text={words.join(' ')}
                        label={i18n.t('onboarding:createSeed.copySeed')}
                        copiedLabel={i18n.t('common:copied')}
                        ariaLabel={i18n.t('onboarding:createSeed.copySeedAria')}
                        prominent
                        variant="secondary"
                        class="u-flex-1"
                        onCopied={copyWarning.onCopySucceeded}
                    />
                </div>
                <Button variant="primary" fullWidth disabled={!confirmed} onClick={handleContinue}>
                    {i18n.t('onboarding:createSeed.verify')}
                </Button>
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
            <SecretClipboardWarningSheet
                open={copyWarning.warningOpen}
                secretKind="recoveryPhrase"
                onAcknowledge={copyWarning.acknowledge}
            />
        </div>
    );
}
