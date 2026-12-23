import { resolveUiErrorMessage } from '../../lib/error-message';
/**
 * Popup screen: RestoreBackup.
 */
import { useRef, useState, useMemo } from 'preact/hooks';
import { Header } from '../../components/Header';
import { UploadIcon, ShieldIcon, ICON_LG } from '../../components/icons';
import { Button, Spinner } from '../../components/ui';
import { SurfaceButton, ListRowButton } from '../../components/SurfaceButton';
import { PasswordInput } from '../../components/PasswordInput';
import { PasskeySetupPrompt } from '../../components/PasskeySetupPrompt';
import { pop, replace } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { walletState } from '../../lib/store';
import { parseWalletBackupFile } from '../../lib/backup';
import { isPasskeyAvailable } from '../../../platform/passkey';
import { performPasskeySetup, PrfUnsupportedError } from '../../lib/passkey-setup';
import { PrfUnsupportedSheet } from '../../components/PrfUnsupportedSheet';
import { isPasskeyUiAllowed } from '../../lib/passkey-host';
import { decryptVault, validateNewPasswordStrength } from '../../../domain/crypto';
import { validateEncryptedVault } from '../../../shared/guards';
import type { WalletBackupEnvelope } from '../../../shared/types';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

type Stage =
    | 'select-file'
    | 'enter-password'
    | 'validating'
    | 'choose-password'
    | 'set-new-password'
    | 'restoring'
    | 'restoring-keep';

function formatBackupDate(value: string): string {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
        return value;
    }
    return parsed.toLocaleString();
}

export function RestoreBackup() {
    const { t } = useTranslation('onboarding');
    const [stage, setStage] = useState<Stage>('select-file');
    const [backup, setBackup] = useState<WalletBackupEnvelope | null>(null);
    const [fileName, setFileName] = useState('');
    const [backupPassword, setBackupPassword] = useState('');
    const [newWalletPwd, setNewWalletPwd] = useState('');
    const [confirmWalletPwd, setConfirmWalletPwd] = useState('');
    const [error, setError] = useState('');
    const [showPasskeyPrompt, setShowPasskeyPrompt] = useState(false);
    const [passkeyLoading, setPasskeyLoading] = useState(false);
    const [showPrfSheet, setShowPrfSheet] = useState(false);
    const restoredPasswordRef = useRef('');
    const fileInputRef = useRef<HTMLInputElement>(null);
    const hasExistingWallet = walletState.value.hasVault;

    const strength = useMemo(() => (newWalletPwd ? validateNewPasswordStrength(newWalletPwd) : null), [newWalletPwd]);
    const passwordsMatch = !confirmWalletPwd || newWalletPwd === confirmWalletPwd;

    const handlePickFile = () => {
        fileInputRef.current?.click();
    };

    const handleFileSelected = async (event: Event) => {
        const target = event.target as HTMLInputElement;
        const file = target.files?.[0];
        target.value = '';
        if (!file) return;

        setError('');
        try {
            const parsed = await parseWalletBackupFile(file);
            setBackup(parsed);
            setFileName(file.name);
            setBackupPassword('');
            setStage('enter-password');
        } catch (err) {
            debug('[RestoreBackup]', 'parse backup file failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
        }
    };

    const handleContinueToNewPassword = async () => {
        if (!backupPassword || !backup || stage === 'validating') return;
        setError('');
        setStage('validating');
        try {
            const vault = validateEncryptedVault(backup.vault);
            await decryptVault(vault, backupPassword.trim());
        } catch (err) {
            debug('[RestoreBackup]', 'decrypt vault / verify backup password failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
            setStage('enter-password');
            return;
        }
        setNewWalletPwd('');
        setConfirmWalletPwd('');
        setStage('choose-password');
    };

    const handleRestore = async () => {
        if (!backup || !backupPassword || !newWalletPwd || stage === 'restoring') return;
        if (!strength?.valid || newWalletPwd !== confirmWalletPwd) return;
        setStage('restoring');
        setError('');
        try {
            const newState = await sendMessage('restore_backup', {
                backup,
                password: backupPassword,
                newPassword: newWalletPwd,
            });
            walletState.value = newState;
            restoredPasswordRef.current = newWalletPwd;

            const availability = await isPasskeyAvailable();
            if (availability.available && availability.platformAvailable && isPasskeyUiAllowed()) {
                setShowPasskeyPrompt(true);
            } else {
                replace('home');
            }
        } catch (err) {
            debug('[RestoreBackup]', 'restore_backup with new password failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
            setStage('enter-password');
        }
    };

    const handleRestoreKeepCurrent = async () => {
        if (!backup || !backupPassword || stage === 'restoring-keep') return;
        setStage('restoring-keep');
        setError('');
        try {
            const newState = await sendMessage('restore_backup', {
                backup,
                password: backupPassword,
            });
            walletState.value = newState;
            replace('home');
        } catch (err) {
            debug('[RestoreBackup]', 'restore_backup keep current password failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
            setStage('choose-password');
        }
    };

    const handleRestoreWithBackupPassword = async () => {
        if (!backup || !backupPassword || stage === 'restoring-keep') return;
        setStage('restoring-keep');
        setError('');
        try {
            const newState = await sendMessage('restore_backup', {
                backup,
                password: backupPassword,
                newPassword: backupPassword,
            });
            walletState.value = newState;
            restoredPasswordRef.current = backupPassword;
            const availability = await isPasskeyAvailable();
            if (availability.available && availability.platformAvailable && isPasskeyUiAllowed()) {
                setShowPasskeyPrompt(true);
            } else {
                replace('home');
            }
        } catch (err) {
            debug('[RestoreBackup]', 'restore_backup with backup password failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
            setStage('choose-password');
        }
    };

    const handleEnablePasskey = async () => {
        const pwd = restoredPasswordRef.current;
        if (!pwd) return;
        setPasskeyLoading(true);
        let isPrfError = false;
        try {
            const state = await performPasskeySetup(pwd);
            walletState.value = state;
        } catch (err) {
            debug('[RestoreBackup]', 'perform passkey setup after restore failed', errDetail(err));
            if (err instanceof PrfUnsupportedError) {
                isPrfError = true;
                setShowPrfSheet(true);
            }
        } finally {
            setPasskeyLoading(false);
            setShowPasskeyPrompt(false);
            if (!isPrfError) replace('home');
        }
    };

    if (stage === 'choose-password' || stage === 'restoring-keep') {
        const restoring = stage === 'restoring-keep';
        return (
            <div class="screen-body">
                <Header
                    title={t('restore.walletPasswordTitle')}
                    showBack
                    onBack={() => {
                        if (restoring) return;
                        setStage('enter-password');
                        setError('');
                    }}
                />

                <div class="screen-content u-gap-4">
                    <div class="u-flex u-items-center u-justify-center u-r-lg onboarding-hero-icon onboarding-hero-icon--accent">
                        <ShieldIcon size={ICON_LG} color="var(--accent)" />
                    </div>
                    <div class="u-text-center">
                        <div class="u-role-primary u-text-lg">{t('restore.choosePassword')}</div>
                        <div class="u-lh-relaxed u-mt-2 u-color-2 u-text-sm">{t('restore.choosePasswordDesc')}</div>
                    </div>

                    <div class="list-group">
                        {hasExistingWallet && (
                            <ListRowButton
                                type="button"
                                disabled={restoring}
                                onClick={() => void handleRestoreKeepCurrent()}
                            >
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="account-label">{t('restore.keepPassword')}</div>
                                    <div class="option-desc">
                                        {restoring ? t('restore.restoringWallet') : t('restore.keepPasswordDesc')}
                                    </div>
                                </div>
                            </ListRowButton>
                        )}

                        <ListRowButton
                            type="button"
                            disabled={restoring}
                            onClick={() => void handleRestoreWithBackupPassword()}
                        >
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">{t('restore.useBackupPassword')}</div>
                                <div class="option-desc">
                                    {restoring && !hasExistingWallet
                                        ? t('restore.restoringWallet')
                                        : t('restore.useBackupPasswordDesc')}
                                </div>
                            </div>
                        </ListRowButton>

                        <ListRowButton
                            type="button"
                            disabled={restoring}
                            onClick={() => {
                                setStage('set-new-password');
                                setError('');
                            }}
                        >
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">{t('restore.newPassword')}</div>
                                <div class="option-desc">{t('restore.newPasswordDesc')}</div>
                            </div>
                        </ListRowButton>
                    </div>

                    {error && <div class="u-text-xs u-color-danger">{error}</div>}

                    {restoring && (
                        <div class="u-flex u-items-center u-gap-2 u-color-2 u-text-sm">
                            <Spinner size={16} />
                            {t('restore.restoringWallet')}
                        </div>
                    )}
                </div>

                <PasskeySetupPrompt
                    open={showPasskeyPrompt}
                    loading={passkeyLoading}
                    onEnable={() => void handleEnablePasskey()}
                    onDismiss={() => {
                        setShowPasskeyPrompt(false);
                        replace('home');
                    }}
                />
                <PrfUnsupportedSheet
                    open={showPrfSheet}
                    onRetry={() => {
                        setShowPrfSheet(false);
                        void handleEnablePasskey();
                    }}
                    onDismiss={() => {
                        setShowPrfSheet(false);
                        replace('home');
                    }}
                    loading={passkeyLoading}
                />
            </div>
        );
    }

    if (stage === 'set-new-password' || stage === 'restoring') {
        const restoring = stage === 'restoring';
        const canRestore =
            !!newWalletPwd &&
            !!confirmWalletPwd &&
            newWalletPwd === confirmWalletPwd &&
            !!strength?.valid &&
            !restoring;

        return (
            <div class="screen-body">
                <Header
                    title={t('restore.setWalletPasswordTitle')}
                    showBack
                    onBack={() => {
                        if (restoring) return;
                        setStage('choose-password');
                        setNewWalletPwd('');
                        setConfirmWalletPwd('');
                        setError('');
                    }}
                />

                <div class="screen-content">
                    <div class="card u-flex-col u-gap-3">
                        <div class="u-text-xs u-color-3 u-lh-relaxed">{t('restore.setPasswordDesc')}</div>
                        <PasswordInput
                            value={newWalletPwd}
                            onInput={(v) => {
                                setNewWalletPwd(v);
                                setError('');
                            }}
                            placeholder={t('restore.enterWalletPassword')}
                            showStrength
                            showRequirements
                            requirements={strength?.requirements}
                            autoFocus
                        />
                        <PasswordInput
                            value={confirmWalletPwd}
                            onInput={setConfirmWalletPwd}
                            placeholder={t('restore.repeatWalletPassword')}
                            error={confirmWalletPwd && !passwordsMatch ? t('password.mismatch') : ''}
                            onEnter={handleRestore}
                        />

                        {error && <div class="u-text-xs u-color-danger">{error}</div>}

                        {restoring && (
                            <div class="u-flex u-items-center u-gap-2 u-color-2 u-text-sm">
                                <Spinner size={16} />
                                {t('restore.restoringWallet')}
                            </div>
                        )}
                    </div>
                </div>
                <div class="screen-footer">
                    <Button variant="primary" fullWidth disabled={!canRestore} onClick={handleRestore}>
                        {restoring ? t('restore.restoring') : t('restore.restoreButton')}
                    </Button>
                </div>
                <PasskeySetupPrompt
                    open={showPasskeyPrompt}
                    loading={passkeyLoading}
                    onEnable={() => void handleEnablePasskey()}
                    onDismiss={() => {
                        setShowPasskeyPrompt(false);
                        replace('home');
                    }}
                />
                <PrfUnsupportedSheet
                    open={showPrfSheet}
                    onRetry={() => {
                        setShowPrfSheet(false);
                        void handleEnablePasskey();
                    }}
                    onDismiss={() => {
                        setShowPrfSheet(false);
                        replace('home');
                    }}
                    loading={passkeyLoading}
                />
            </div>
        );
    }

    if (stage === 'enter-password' || stage === 'validating') {
        return (
            <div class="screen-body">
                <Header
                    title={t('restore.title')}
                    showBack
                    onBack={() => {
                        setStage('select-file');
                        setBackupPassword('');
                        setError('');
                    }}
                />

                <div class="screen-content">
                    <div class="card u-flex-col u-gap-2">
                        <div class="account-label">{t('restore.selectedFileLabel')}</div>
                        <div class="u-text-sm u-color-1">{fileName || t('restore.defaultFileName')}</div>
                        {backup && (
                            <div class="u-text-sm u-color-2 u-lh-relaxed">
                                {t('restore.backupDate', { date: formatBackupDate(backup.createdAt) })}
                                <br />
                                {t('restore.accountsLabel', { count: backup.accountCount })}
                            </div>
                        )}
                        {backup?.hint && (
                            <div class="u-text-sm u-color-2 u-lh-relaxed">
                                {t('restore.hintLabel', { hint: backup.hint })}
                            </div>
                        )}
                    </div>

                    <div class="card u-flex-col u-gap-3">
                        <PasswordInput
                            value={backupPassword}
                            onInput={(v) => {
                                setBackupPassword(v);
                                setError('');
                            }}
                            placeholder={t('restore.passwordPlaceholder')}
                            hint={t('restore.passwordHint')}
                            error={error}
                            onEnter={handleContinueToNewPassword}
                            autoFocus
                        />
                    </div>
                </div>
                <div class="screen-footer">
                    <Button
                        variant="primary"
                        fullWidth
                        disabled={!backupPassword || stage === 'validating'}
                        onClick={handleContinueToNewPassword}
                    >
                        {stage === 'validating' ? t('restore.verifying') : t('restore.continueButton')}
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={t('restore.title')} showBack onBack={pop} />

            <div class="screen-content">
                {hasExistingWallet && <p class="u-text-sm u-color-2 u-lh-relaxed">{t('restore.replaceWarning')}</p>}

                <SurfaceButton
                    surface="control"
                    onClick={handlePickFile}
                    class="u-flex u-flex-col u-items-center u-justify-center u-gap-2 u-r-md u-cursor-pointer u-text-center u-p-4 u-w-full"
                    style={{
                        minHeight: 140,
                    }}
                >
                    <UploadIcon size={22} color="var(--text-2)" />
                    <div class="account-label">{t('restore.selectFile')}</div>
                    <div class="option-desc">{t('restore.selectFileDesc')}</div>
                </SurfaceButton>

                {error && <div class="u-text-xs u-color-danger">{error}</div>}

                <input
                    ref={fileInputRef}
                    type="file"
                    accept=".tawb"
                    style={{ display: 'none' }}
                    onChange={handleFileSelected}
                />
            </div>
        </div>
    );
}
