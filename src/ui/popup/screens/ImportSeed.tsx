import { PQ_MNEMONIC_WORDS } from '../../../shared/constants';
import { resolveUiErrorMessage } from '../../lib/error-message';
import { isCryptoProfile, isPostQuantumProfile } from '../../../domain/subtensor-crypto/types';
import { recoveryInputPayload } from '../../lib/recovery-input';
/**
 * Popup screen: ImportSeed.
 */
import { useState, useEffect, useRef } from 'preact/hooks';
import { replace } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { updateState, walletState } from '../../lib/store';
import { ErrorSheet } from '../../components/ErrorSheet';
import { Button, Identicon, Input, Textarea, OrbitSpinner } from '../../components/ui';
import { Header } from '../../components/Header';
import { OnboardingSteps } from '../components/OnboardingSteps';
import { PasskeySetupPrompt } from '../../components/PasskeySetupPrompt';
import { truncateMiddle } from '../../lib/format';
import { isHexLike, isHexSeed, isHexSr25519SecretKey } from '../../../shared/utils';
import { CheckIcon } from '../../components/icons';
import { clearOnboarding, onboardingPassword, startOnboarding } from '../lib/onboardingFlow';
import { i18n } from '../../../i18n';
import { CryptoTypeSelector } from '../../components/CryptoTypeSelector';
import { DEFAULT_CRYPTO_TYPE, DERIVE_ADDRESS_DEBOUNCE_MS } from '../../../shared/constants';
import type { AccountType } from '../../../shared/types';
import { CRYPTO_TYPE } from '../../../shared/types';
import { isPasskeyAvailable } from '../../../platform/passkey';
import { performPasskeySetup, PrfUnsupportedError } from '../../lib/passkey-setup';
import { PrfUnsupportedSheet } from '../../components/PrfUnsupportedSheet';
import { isPasskeyUiAllowed } from '../../lib/passkey-host';
import { debug, errDetail } from '../../../shared/logger';
import { defaultSoftwareAccountLabel } from '../../lib/account-labels';
import { WORD_COUNTS } from '../../components/WordCountSelector';
import { markHomeFirstAccountTourPendingIfNeeded } from '../../tour/tourTriggers';

export function ImportSeed() {
    const [mnemonic, setMnemonic] = useState('');
    const [walletName, setWalletName] = useState(() => defaultSoftwareAccountLabel(0));
    const [loading, setLoading] = useState(false);
    const [derivedAddress, setDerivedAddress] = useState<string | null>(null);
    const [deriving, setDeriving] = useState(false);
    const [deriveError, setDeriveError] = useState('');
    const deriveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const deriveRequestEpoch = useRef(0);
    const [showPasskeyPrompt, setShowPasskeyPrompt] = useState(false);
    const [passkeyLoading, setPasskeyLoading] = useState(false);
    const [error, setError] = useState('');
    const [showPrfSheet, setShowPrfSheet] = useState(false);
    const [cryptoType, setCryptoType] = useState<AccountType>(DEFAULT_CRYPTO_TYPE);
    const [recoveryPassphrase, setRecoveryPassphrase] = useState('');

    const trimmed = mnemonic.trim();
    const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
    const validWordCount = isPostQuantumProfile(cryptoType)
        ? wordCount === PQ_MNEMONIC_WORDS
        : (WORD_COUNTS as readonly number[]).includes(wordCount);
    const isExpandedHex = isHexSr25519SecretKey(trimmed);
    const validInput =
        (isCryptoProfile(cryptoType) && trimmed.startsWith('{')) ||
        validWordCount ||
        isHexSeed(trimmed) ||
        (isExpandedHex && cryptoType === CRYPTO_TYPE.sr25519);
    const sharedPassword = onboardingPassword.value;
    const canSubmit =
        validInput && (!isCryptoProfile(cryptoType) || (!!derivedAddress && !deriving)) && !!sharedPassword;

    useEffect(() => {
        if (!onboardingPassword.value) {
            startOnboarding('import');
            replace('create-password');
        }
    }, []);

    useEffect(() => {
        if (deriveTimer.current) clearTimeout(deriveTimer.current);
        deriveRequestEpoch.current += 1;
        if (!validInput) {
            setDerivedAddress(null);
            setDeriving(false);
            setDeriveError('');
            return;
        }
        setDeriving(true);
        setDerivedAddress(null);
        setDeriveError('');
        const requestEpoch = deriveRequestEpoch.current;
        deriveTimer.current = setTimeout(async () => {
            try {
                const { address } = await sendMessage('derive_address', {
                    ...recoveryInputPayload(mnemonic, cryptoType, recoveryPassphrase),
                    cryptoType,
                });
                if (requestEpoch !== deriveRequestEpoch.current) return;
                setDerivedAddress(address);
                setDeriveError('');
            } catch (err) {
                debug('[ImportSeed]', 'derive address failed', errDetail(err));
                if (requestEpoch !== deriveRequestEpoch.current) return;
                setDerivedAddress(null);
                setDeriveError(resolveUiErrorMessage(err));
            } finally {
                if (requestEpoch !== deriveRequestEpoch.current) return;
                setDeriving(false);
            }
        }, DERIVE_ADDRESS_DEBOUNCE_MS);
        return () => {
            if (deriveTimer.current) clearTimeout(deriveTimer.current);
        };
    }, [mnemonic, cryptoType, recoveryPassphrase]);

    if (!sharedPassword) {
        return (
            <div class="screen-body">
                <Header title={i18n.t('onboarding:titles.setPassword')} showBack={false} />
                <div class="screen-content">
                    <OnboardingSteps current={1} total={3} />
                    <div class="u-flex-1 u-flex-col u-items-center u-justify-center u-text-center u-gap-3">
                        <OrbitSpinner size={48} />
                        <p class="u-text-sm u-color-2">{i18n.t('onboarding:importSeed.returningToPassword')}</p>
                    </div>
                </div>
            </div>
        );
    }

    const finishOnboarding = () => {
        clearOnboarding();
        replace('home');
    };

    const handleImport = async () => {
        if (!canSubmit) return;
        if (!sharedPassword) return;
        setLoading(true);
        try {
            const label = walletName.trim() || defaultSoftwareAccountLabel(0);
            const previousAccountCount = walletState.value.accounts.length;
            await sendMessage('create_wallet', {
                mode: 'import',
                password: sharedPassword,
                ...recoveryInputPayload(mnemonic, cryptoType, recoveryPassphrase),
                label,
                cryptoType,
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
            debug('[ImportSeed]', 'import wallet failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
        } finally {
            setLoading(false);
        }
    };

    const handleEnablePasskey = async () => {
        if (!sharedPassword) return;
        setPasskeyLoading(true);
        let isPrfError = false;
        try {
            const state = await performPasskeySetup(sharedPassword);
            updateState(state);
        } catch (err) {
            debug('[ImportSeed]', 'passkey setup failed', errDetail(err));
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
            <Header title={i18n.t('onboarding:titles.importWallet')} />
            <div class="screen-content u-gap-2 u-py-2">
                <OnboardingSteps current={2} total={3} />
                <div class="onboarding-titleblock">
                    <p>{i18n.t('onboarding:importSeed.subtitle')}</p>
                </div>
                {derivedAddress && (
                    <div class="u-row-center u-gap-3 u-p-3 u-r-md derived-address-card">
                        <Identicon address={derivedAddress} size={32} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="option-title derived-address-card__title">
                                {i18n.t('onboarding:importSeed.walletAddress')}
                            </div>
                            <div class="account-address u-role-address u-color-2 u-break-all">
                                {truncateMiddle(derivedAddress, 12, 10)}
                            </div>
                        </div>
                        <CheckIcon size={16} color="var(--success)" strokeWidth={2} />
                    </div>
                )}
                {deriving && (
                    <div class="u-text-xs u-color-3 u-text-center u-py-1">
                        {i18n.t('onboarding:importSeed.deriving')}
                    </div>
                )}

                <CryptoTypeSelector value={cryptoType} onChange={setCryptoType} />
                {isCryptoProfile(cryptoType) && (
                    <Input
                        label={i18n.t('accounts:recovery.passphrase')}
                        type="password"
                        value={recoveryPassphrase}
                        onInput={(event) => setRecoveryPassphrase((event.target as HTMLInputElement).value)}
                    />
                )}

                <Textarea
                    label={i18n.t('onboarding:importSeed.seedPhraseLabel')}
                    placeholder={
                        isCryptoProfile(cryptoType)
                            ? i18n.t('accounts:recovery.inputHint')
                            : cryptoType === CRYPTO_TYPE.ed25519
                              ? i18n.t('onboarding:importSeed.placeholderEd25519')
                              : i18n.t('onboarding:importSeed.placeholderSr25519')
                    }
                    value={mnemonic}
                    onInput={(e) => setMnemonic((e.target as HTMLTextAreaElement).value)}
                    error={
                        isExpandedHex && cryptoType === CRYPTO_TYPE.ed25519
                            ? i18n.t('onboarding:importSeed.errorExpandedKey')
                            : deriveError
                              ? deriveError
                              : mnemonic && !validInput
                                ? isHexLike(trimmed)
                                    ? cryptoType === CRYPTO_TYPE.ed25519
                                        ? i18n.t('onboarding:importSeed.errorHexEd25519')
                                        : i18n.t('onboarding:importSeed.errorHexSr25519')
                                    : i18n.t('onboarding:importSeed.errorWordCount', { count: wordCount })
                                : undefined
                    }
                />

                <Input
                    label={i18n.t('onboarding:importSeed.walletNameLabel')}
                    placeholder={i18n.t('onboarding:importSeed.walletNamePlaceholder')}
                    value={walletName}
                    onInput={(e) => setWalletName((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && canSubmit && !loading) handleImport();
                    }}
                />
            </div>

            <div class="screen-footer u-pt-2 u-pb-3">
                <Button variant="primary" fullWidth disabled={!canSubmit || loading} onClick={handleImport}>
                    {loading ? i18n.t('onboarding:importSeed.importing') : i18n.t('onboarding:importSeed.importButton')}
                </Button>
            </div>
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
