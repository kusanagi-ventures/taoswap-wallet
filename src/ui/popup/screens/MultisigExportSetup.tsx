/**
 * Popup screen: Multisig ExportSetup.
 */
import { useState, useEffect, useRef } from 'preact/hooks';
import { Header } from '../../components/Header';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { Button, CopyButton, OrbitSpinner, Textarea } from '../../components/ui';
import { PasswordInput } from '../../components/PasswordInput';
import { sendMessage } from '../../lib/api';
import { pop } from '../../lib/navigate';
import { activeAccount, walletState } from '../../lib/store';
import { isSoftwareSigningReady } from '../../lib/transaction-signing-ready';
import { isMultisig } from '../../../shared/types';
import { MIN_PASSPHRASE_LENGTH, multisigSetupQrMessage } from '../../../background/multisig-sharing';
import { ACCOUNT_TRANSFER_CHUNK_BYTES } from '../../../shared/constants';
import { MOBILE_TRANSFER_ENABLED } from '../../../shared/mobile-transfer';
import { BackupQrDisplay } from '../../components/BackupQrDisplay';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

export function MultisigExportSetup() {
    const { t } = useTranslation('accounts');
    const account = activeAccount.value;
    const [loading, setLoading] = useState(false);
    const [encryptedData, setEncryptedData] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [passphrase, setPassphrase] = useState('');
    const [confirmPassphrase, setConfirmPassphrase] = useState('');
    const [generated, setGenerated] = useState(false);
    const [password, setPassword] = useState('');
    const [passkeyAuthed, setPasskeyAuthed] = useState(false);
    // The generated setup shown as QR codes for a mobile wallet, in place of its text.
    const [showQr, setShowQr] = useState(false);
    // The button that switches the view hands the focus to its twin in the other one: the
    // pressed button leaves the page with the view it belonged to.
    const toggleRef = useRef<HTMLDivElement>(null);
    const switched = useRef(false);
    useEffect(() => {
        if (!switched.current) return;
        switched.current = false;
        toggleRef.current?.querySelector('button')?.focus();
    }, [showQr]);
    const switchView = (qr: boolean) => {
        switched.current = true;
        if (qr) setError(null);
        setShowQr(qr);
    };

    useEffect(() => {
        if (!account || !isMultisig(account)) {
            pop();
        }
    }, [account?.address]);

    if (!account || !isMultisig(account)) {
        return (
            <div class="screen-body">
                <Header title={t('multisig.exportLoadingTitle')} showBack={false} />
                <div class="screen-content u-items-center u-justify-center u-text-center u-gap-3">
                    <OrbitSpinner size={48} />
                    <p class="u-text-sm u-color-2">{t('multisig.exportLoading')}</p>
                </div>
            </div>
        );
    }

    const networkName = walletState.value.network.name;
    const trimmedPass = passphrase.trim();
    const trimmedConfirm = confirmPassphrase.trim();

    const passError =
        trimmedPass.length > 0 && trimmedPass.length < MIN_PASSPHRASE_LENGTH
            ? t('multisig.exportPassphraseMinLength', { count: MIN_PASSPHRASE_LENGTH })
            : undefined;

    const confirmError =
        trimmedConfirm.length > 0 && trimmedConfirm !== trimmedPass
            ? t('multisig.exportPassphraseMismatch')
            : undefined;

    const canGenerate = trimmedPass.length >= MIN_PASSPHRASE_LENGTH && trimmedConfirm === trimmedPass;

    const canSubmit = canGenerate && isSoftwareSigningReady(undefined, { password, passkeyAuthed });

    const handleGenerate = async (auth?: AuthResult) => {
        if (!account || !canGenerate) return;
        if (!isSoftwareSigningReady(auth, { password, passkeyAuthed })) return;
        setLoading(true);
        setError(null);
        try {
            const result = await sendMessage('export_multisig_setup', {
                multisigAddress: account.address,
                passphrase: trimmedPass,
                password: auth?.password ?? password,
                passkeyPrfOutput: auth?.passkeyPrfOutput,
            });
            setEncryptedData(result.encryptedData);
            setGenerated(true);
        } catch (err) {
            debug('[MultisigExport]', 'export multisig setup failed', errDetail(err));
            setError((err as Error).message);
            setPasskeyAuthed(false);
        } finally {
            setLoading(false);
        }
    };

    const handleAuth = (auth: AuthResult) => {
        if (auth.passkeyPrfOutput) setPasskeyAuthed(true);
        void handleGenerate(auth);
    };

    return (
        <div class="screen-body">
            <Header title={t('multisig.exportTitle')} onBack={() => pop()} />
            <div class="screen-content">
                <div class="u-text-xs u-color-2 u-p-3 u-bg-2 u-r-md  u-lh-relaxed">
                    <div class="u-role-primary u-mb-2 u-color-1 u-text-sm">{t('multisig.exportWhyTitle')}</div>
                    <div>{t('multisig.exportWhyDesc')}</div>
                    <div class="u-flex-col u-gap-1 u-mt-2">
                        <div>· {t('multisig.importInfo1')}</div>
                        <div>· {t('multisig.importInfo2')}</div>
                        <div>· {t('multisig.importInfo3')}</div>
                    </div>
                    <div class="u-mt-2 u-role-primary">{t('multisig.exportForNetwork', { network: networkName })}</div>
                </div>

                <div class="u-flex-col u-gap-4">
                    {!generated ? (
                        <>
                            <PasswordInput
                                value={passphrase}
                                onInput={setPassphrase}
                                placeholder={t('multisig.exportMinChars', { count: MIN_PASSPHRASE_LENGTH })}
                                error={passError}
                            />
                            <PasswordInput
                                value={confirmPassphrase}
                                onInput={setConfirmPassphrase}
                                placeholder={t('multisig.exportReEnterPassphrase')}
                                error={confirmError}
                            />
                            {canGenerate && (
                                <AuthConfirm
                                    onAuth={handleAuth}
                                    password={password}
                                    onPasswordChange={setPassword}
                                    loading={loading}
                                    placeholder={t('multisig.exportEnterWalletPassword')}
                                    autoFocus={false}
                                />
                            )}
                            {error && <p class="u-color-3">{error}</p>}
                        </>
                    ) : encryptedData ? (
                        <>
                            {showQr ? (
                                <>
                                    {/* The same series the phone collects from a transfer, at the
                                        single account's frame size (docs/technical/qr-transfer.md). */}
                                    <BackupQrDisplay
                                        message={multisigSetupQrMessage(encryptedData)}
                                        chunkBytes={ACCOUNT_TRANSFER_CHUNK_BYTES}
                                        onError={() => {
                                            setShowQr(false);
                                            setError(t('multisig.exportQrError'));
                                        }}
                                    />
                                    <p class="u-text-xs u-color-2">{t('multisig.exportQrHint')}</p>
                                    <div ref={toggleRef}>
                                        <Button fullWidth variant="secondary" onClick={() => switchView(false)}>
                                            {t('multisig.exportShowText')}
                                        </Button>
                                    </div>
                                </>
                            ) : (
                                <>
                                    <Textarea
                                        value={encryptedData}
                                        readOnly
                                        rows={6}
                                        autoSize={false}
                                        textareaClass="u-role-address"
                                        style={{ fontSize: 'var(--fs-sm)', minHeight: '120px' }}
                                    />
                                    <CopyButton
                                        text={encryptedData}
                                        ariaLabel={t('multisig.exportCopyAriaLabel')}
                                        label={t('common:copy')}
                                    />
                                    {MOBILE_TRANSFER_ENABLED && (
                                        <div ref={toggleRef}>
                                            <Button fullWidth variant="secondary" onClick={() => switchView(true)}>
                                                {t('multisig.exportShareQr')}
                                            </Button>
                                        </div>
                                    )}
                                </>
                            )}
                            {error && <p class="u-color-3">{error}</p>}
                            <p class="u-text-xs u-color-2">
                                {t('multisig.exportedForNetwork', { network: networkName })}
                            </p>
                            <p class="multisig-share-warning">{t('multisig.exportShareWarning')}</p>
                        </>
                    ) : null}
                </div>
            </div>
            <div class="screen-footer">
                {!generated ? (
                    <Button
                        fullWidth
                        variant="primary"
                        disabled={loading || !canSubmit}
                        onClick={() => void handleGenerate()}
                    >
                        {loading ? t('multisig.exportGenerating') : t('multisig.exportGenerate')}
                    </Button>
                ) : (
                    <Button fullWidth variant="secondary" onClick={() => pop()}>
                        {t('multisig.exportDone')}
                    </Button>
                )}
            </div>
        </div>
    );
}
