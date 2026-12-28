import { isPostQuantumProfile } from '../../../domain/subtensor-crypto/types';
import { PQ_MNEMONIC_WORDS } from '../../../shared/constants';
/**
 * Popup screen: GenerateAccount.
 */
import { useState, useEffect, useRef, useMemo } from 'preact/hooks';
import { replace } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { walletState, selectAccount } from '../../lib/store';
import { ErrorSheet } from '../../components/ErrorSheet';
import { AlertSheet } from '../../components/AlertSheet';
import { Header } from '../../components/Header';
import { MnemonicGrid } from '../../components/MnemonicGrid';
import { MnemonicVerify } from '../../components/MnemonicVerify';
import { WordCountSelector } from '../../components/WordCountSelector';
import { Button, CopyButton, Identicon, Input, Spinner } from '../../components/ui';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { RefreshIcon } from '../../components/icons';
import { DEFAULT_CRYPTO_TYPE } from '../../../shared/constants';
import { debug, errDetail } from '../../../shared/logger';
import { CryptoTypeSelector } from '../../components/CryptoTypeSelector';
import type { AccountType } from '../../../shared/types';
import { useTranslation } from '../../../i18n/useTranslation';
import { i18n } from '../../../i18n';
import { defaultSoftwareAccountLabel } from '../../lib/account-labels';
import { markHomeFirstAccountTourPendingIfNeeded } from '../../tour/tourTriggers';
import { useSecretCopyWarningSession } from '../../lib/useSecretCopyWarningSession';
import { useIsMounted } from '../../lib/useIsMounted';
import { SecretClipboardWarningSheet } from '../../components/SecretClipboardWarning';

interface AccountPreview {
    mnemonic: string;
    address: string;
}

export function GenerateAccount() {
    const { t } = useTranslation('accounts');
    const isMounted = useIsMounted();
    const [preview, setPreview] = useState<AccountPreview | null>(null);
    const [accountName, setAccountName] = useState(() =>
        defaultSoftwareAccountLabel(walletState.value.accounts.length),
    );
    const [step, setStep] = useState<'show' | 'verify'>('show');
    const [loading, setLoading] = useState(false);
    const [showSkipConfirmation, setShowSkipConfirmation] = useState(false);
    const addingRef = useRef(false);
    const canSkipVerification = walletState.value.hasVault && !walletState.value.isLocked;
    const [generating, setGenerating] = useState(false);
    const [error, setError] = useState('');
    const [wordCount, setWordCount] = useState<12 | 15 | 18 | 21 | 24>(12);
    const [cryptoType, setCryptoType] = useState<AccountType>(DEFAULT_CRYPTO_TYPE);
    const [secretRevision, setSecretRevision] = useState(0);
    const [acknowledgedSecretRevision, setAcknowledgedSecretRevision] = useState<number | null>(null);
    const wordCountRef = useRef(wordCount);
    const cryptoTypeRef = useRef(cryptoType);
    const latestMnemonicRef = useRef<string | null>(null);
    const didMount = useRef(false);
    const words = useMemo(() => preview?.mnemonic.split(' ') ?? [], [preview?.mnemonic]);
    const copyWarning = useSecretCopyWarningSession({
        revision: secretRevision,
        acknowledgedRevision: acknowledgedSecretRevision,
        onAcknowledgedRevisionChange: setAcknowledgedSecretRevision,
    });

    useEffect(() => {
        if (didMount.current) return;
        didMount.current = true;
        void generate();
    }, []);

    useEffect(() => {
        if (!canSkipVerification) setShowSkipConfirmation(false);
    }, [canSkipVerification]);

    const generate = async (wc: 12 | 15 | 18 | 21 | 24 = wordCountRef.current) => {
        setGenerating(true);
        try {
            const result = await sendMessage('preview_generate_account', {
                wordCount: wc,
                cryptoType: cryptoTypeRef.current,
            });
            if (latestMnemonicRef.current !== result.mnemonic) {
                latestMnemonicRef.current = result.mnemonic;
                setSecretRevision((revision) => revision + 1);
            }
            setPreview({ mnemonic: result.mnemonic, address: result.address });
        } catch (err) {
            debug('[GenerateAccount]', 'preview generate account failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setGenerating(false);
        }
    };

    const handleWordCountChange = (wc: 12 | 15 | 18 | 21 | 24) => {
        setWordCount(wc);
        wordCountRef.current = wc;
        void generate(wc);
    };

    const handleCryptoTypeChange = async (ct: AccountType) => {
        setCryptoType(ct);
        cryptoTypeRef.current = ct;
        if (isPostQuantumProfile(ct) && words.length !== PQ_MNEMONIC_WORDS) {
            setWordCount(PQ_MNEMONIC_WORDS);
            wordCountRef.current = PQ_MNEMONIC_WORDS;
            await generate(PQ_MNEMONIC_WORDS);
            return;
        }
        if (preview) {
            setGenerating(true);
            try {
                const { address } = await sendMessage('derive_address', {
                    mnemonic: preview.mnemonic,
                    cryptoType: ct,
                });
                setPreview({ mnemonic: preview.mnemonic, address });
            } catch (err) {
                debug('[GenerateAccount]', 'derive address for crypto type change failed', errDetail(err));
                setError((err as Error).message);
            } finally {
                setGenerating(false);
            }
        }
    };

    const handleConfirmAdd = async () => {
        if (!preview || addingRef.current || !walletState.value.hasVault || walletState.value.isLocked) return;
        addingRef.current = true;
        setLoading(true);
        setShowSkipConfirmation(false);
        try {
            const previousAccountCount = walletState.value.accounts.length;
            const label = accountName.trim() || defaultSoftwareAccountLabel(walletState.value.accounts.length);
            const state = await sendMessage('add_account_import', {
                mnemonic: preview.mnemonic,
                label,
                cryptoType,
            });
            walletState.value = state;
            markHomeFirstAccountTourPendingIfNeeded(previousAccountCount, state.accounts);
            if (!isMounted()) return;
            selectAccount(preview.address);
            replace('home');
        } catch (err) {
            debug('[GenerateAccount]', 'add imported account failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            addingRef.current = false;
            setLoading(false);
        }
    };

    if (!preview) {
        return (
            <div class="screen-body">
                <Header title={t('generate.newAccountTitle')} />
                <div class="screen-content u-items-center u-justify-center">
                    <Spinner size={24} />
                </div>
                <ErrorSheet error={error} onClose={() => setError('')} />
            </div>
        );
    }

    if (step === 'verify') {
        return (
            <div class="screen-body">
                <Header title={t('generate.verifyTitle')} onBack={() => setStep('show')} />

                <div class="screen-content">
                    <div class="confirm-info-card">
                        <Identicon address={preview.address} size={36} />
                        <div class="u-flex-1 u-min-w-0">
                            <TruncatedAddress address={preview.address} class="u-role-address u-text-xs u-color-3" />
                        </div>
                    </div>

                    <MnemonicVerify
                        words={words}
                        onVerified={handleConfirmAdd}
                        disabled={loading}
                        submitLabel={t('generate.verifyAndAdd')}
                        loadingLabel={t('generate.addingAccount')}
                    />
                    {canSkipVerification && (
                        <Button
                            variant="ghost"
                            fullWidth
                            disabled={loading}
                            onClick={() => setShowSkipConfirmation(true)}
                        >
                            {t('generate.skipVerification')}
                        </Button>
                    )}
                </div>
                <AlertSheet
                    open={showSkipConfirmation && canSkipVerification}
                    onClose={() => setShowSkipConfirmation(false)}
                    tone="info"
                    title={t('generate.skipVerificationTitle')}
                    description={t('generate.skipVerificationDescription')}
                    actions={[
                        {
                            label: i18n.t('common:cancel'),
                            variant: 'secondary',
                            onClick: () => setShowSkipConfirmation(false),
                        },
                        {
                            label: t('generate.skipAndAdd'),
                            variant: 'primary',
                            disabled: loading,
                            onClick: () => void handleConfirmAdd(),
                        },
                    ]}
                />
                <ErrorSheet error={error} onClose={() => setError('')} />
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={t('generate.newAccountTitle')} />

            <div class="screen-content u-gap-4">
                <div class="confirm-info-card">
                    <Identicon address={preview.address} size={36} />
                    <div class="u-flex-1 u-min-w-0">
                        <TruncatedAddress address={preview.address} class="u-role-address u-text-xs u-color-3" />
                    </div>
                </div>

                <Input
                    label={t('generate.nameLabel')}
                    placeholder={t('generate.accountNamePlaceholder')}
                    value={accountName}
                    onInput={(e) => setAccountName((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !loading && !generating) setStep('verify');
                    }}
                />

                <CryptoTypeSelector
                    value={cryptoType}
                    onChange={(ct) => void handleCryptoTypeChange(ct)}
                    disabled={generating}
                />
                {!isPostQuantumProfile(cryptoType) && (
                    <WordCountSelector value={wordCount} onChange={handleWordCountChange} disabled={generating} />
                )}

                <MnemonicGrid words={words} />
            </div>

            <div class="screen-footer u-flex-col u-gap-2">
                <div class="u-flex u-gap-2">
                    <Button
                        variant="secondary"
                        fullWidth
                        disabled={generating}
                        onClick={() => void generate()}
                        class="u-flex-1"
                    >
                        <RefreshIcon size={14} />
                        {generating ? '...' : t('generate.regenerate')}
                    </Button>
                    <CopyButton
                        text={preview.mnemonic}
                        label={t('generate.copySeed')}
                        copiedLabel={i18n.t('common:copied')}
                        ariaLabel={t('generate.copySeedAriaLabel')}
                        prominent
                        variant="secondary"
                        class="u-flex-1"
                        onCopied={copyWarning.onCopySucceeded}
                    />
                </div>
                <Button variant="primary" fullWidth disabled={loading || generating} onClick={() => setStep('verify')}>
                    {t('generate.confirmAndAdd')}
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
