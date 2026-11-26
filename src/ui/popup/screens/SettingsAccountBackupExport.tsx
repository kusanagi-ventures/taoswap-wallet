/**
 * Popup screens: Settings — AccountBackupExport, and the transfer to TAOApp mobile built on it.
 *
 * Both run the same `export_backup` with the same password rules. A backup file is downloaded;
 * a transfer shows the same encrypted backup as looping QR codes for the phone to scan, and holds
 * it only while this screen does.
 */
import { useState, useMemo } from 'preact/hooks';
import { sendMessage } from '../../lib/api';
import { Button, Input } from '../../components/ui';
import { PasswordInput } from '../../components/PasswordInput';
import { Header } from '../../components/Header';
import { downloadWalletBackup, makeWalletBackupFilename } from '../../lib/backup';
import { validateNewPasswordStrength } from '../../../domain/crypto';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { ListRowButton, RadioGroup, RadioRow } from '../../components/SurfaceButton';
import { BackupQrDisplay } from '../../components/BackupQrDisplay';
import { ChevronRightIcon } from '../../components/icons';
import { pop, push } from '../../lib/navigate';

type PasswordMode = 'wallet' | 'custom';
/** A backup file to download, or a transfer to the mobile app over QR codes. */
type ExportMode = 'file' | 'transfer';

const HINT_MAX_LENGTH = 100;

export function SettingsAccountBackupExport() {
    return <BackupExport mode="file" />;
}

export function BackupExport({ mode }: { mode: ExportMode }) {
    const { t } = useTranslation('settings');
    const [passwordMode, setPasswordMode] = useState<PasswordMode>('wallet');
    const [walletPassword, setWalletPassword] = useState('');
    const [customPassword, setCustomPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [hint, setHint] = useState('');
    const [fileName, setFileName] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [success, setSuccess] = useState('');
    /**
     * The serialised backup while it is on screen as QR codes, and the password the phone will
     * ask for it. Held only by this screen: leaving it, Done or a lock drops both.
     */
    const [shown, setShown] = useState<{ message: string; passwordMode: PasswordMode; version: 1 | 2 } | null>(null);
    /** Why the codes could not be shown — kept apart from the password field's own error. */
    const [showError, setShowError] = useState('');

    const defaultFileName = useMemo(() => {
        const full = makeWalletBackupFilename();
        return full.replace(/\.tawb$/, '');
    }, []);

    const customStrength = useMemo(
        () => (customPassword ? validateNewPasswordStrength(customPassword) : null),
        [customPassword],
    );

    const passwordsMatch = customPassword === confirmPassword;
    const customValid = customStrength?.valid && passwordsMatch && confirmPassword.length > 0;

    const canSubmit = !loading && walletPassword.length > 0 && (passwordMode === 'wallet' || customValid);

    const handleCreateBackup = async () => {
        if (!canSubmit) return;
        setLoading(true);
        setError('');
        setShowError('');
        setSuccess('');
        try {
            const payload: { password: string; customPassword?: string; hint?: string } = {
                password: walletPassword,
            };
            if (passwordMode === 'custom') {
                payload.customPassword = customPassword;
            }
            const trimmedHint = hint.trim();
            if (trimmedHint) {
                payload.hint = trimmedHint;
            }
            const backup = await sendMessage('export_backup', payload);
            if (mode === 'transfer') {
                setShown({ message: JSON.stringify(backup), passwordMode, version: backup.version });
            } else {
                const customName = fileName.trim() || undefined;
                downloadWalletBackup(backup, customName);
                setSuccess(t('backup.success'));
            }
            setWalletPassword('');
            setCustomPassword('');
            setConfirmPassword('');
            setHint('');
        } catch (err) {
            debug('[SettingsBackup]', 'export backup failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setLoading(false);
        }
    };

    const title = mode === 'transfer' ? t('transfer.title') : t('backup.exportTitle');

    if (shown !== null) {
        return (
            <div class="screen-body">
                <Header title={title} showBack />
                <div class="screen-content">
                    <ol class="sheet-text u-flex u-flex-col u-gap-1">
                        <li class="u-flex u-gap-1">
                            <span>1.</span>
                            <span>{t('transfer.stepOpen')}</span>
                        </li>
                        <li class="u-flex u-gap-1">
                            <span>2.</span>
                            <span>
                                {shown.passwordMode === 'custom'
                                    ? t('transfer.stepScanCustom')
                                    : t('transfer.stepScanWallet')}
                            </span>
                        </li>
                    </ol>
                    {shown.version === 2 && <div class="sheet-text">{t('accounts:recovery.receiverVersion')}</div>}
                    <BackupQrDisplay
                        message={shown.message}
                        onError={(failure) => {
                            debug('[SettingsBackup]', 'backup cannot be shown as QR codes', failure);
                            setShown(null);
                            setShowError(
                                failure === 'render'
                                    ? t('transfer.drawFailed')
                                    : // The way out is named by its own row, so a rename follows.
                                      t('transfer.tooLarge', { action: t('backup.backupWallet') }),
                            );
                        }}
                    />
                </div>
                <div class="screen-footer">
                    {/* Done leaves the transfer: the codes go with the screen. */}
                    <Button variant="primary" fullWidth onClick={() => pop()}>
                        {t('common:done')}
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={title} showBack />
            <div class="screen-content">
                {mode === 'transfer' ? (
                    <>
                        <div class="sheet-text">{t('transfer.desc')}</div>
                        {/* The other way, before any password: one account goes from its own menu.
                            Both names are read from where they are defined, so a rename follows. */}
                        <div class="list-group">
                            <ListRowButton onClick={() => push('accounts')}>
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="account-label">{t('transfer.oneAccountTitle')}</div>
                                    <div class="option-desc">
                                        {t('transfer.oneAccountDesc', {
                                            screen: t('accounts:title'),
                                            action: t('accounts:menu.transferToMobile'),
                                        })}
                                    </div>
                                </div>
                                <ChevronRightIcon size={14} color="var(--text-3)" />
                            </ListRowButton>
                        </div>
                    </>
                ) : (
                    <>
                        <div class="sheet-text">{t('backup.exportDesc')}</div>
                        <div class="u-text-xs u-color-3 u-lh-relaxed">{t('backup.networkNote')}</div>
                    </>
                )}

                <RadioGroup class="list-group" aria-label={t('backup.passwordMode')}>
                    <RadioRow
                        selected={passwordMode === 'wallet'}
                        onReselect={() => setError('')}
                        onClick={() => {
                            setPasswordMode('wallet');
                            setError('');
                        }}
                    >
                        <span class="u-text-sm u-color-1">{t('backup.useWalletPassword')}</span>
                    </RadioRow>
                    <RadioRow
                        selected={passwordMode === 'custom'}
                        onReselect={() => setError('')}
                        onClick={() => {
                            setPasswordMode('custom');
                            setError('');
                        }}
                    >
                        <span class="u-text-sm u-color-1">{t('backup.useCustomPassword')}</span>
                    </RadioRow>
                </RadioGroup>

                <PasswordInput
                    value={walletPassword}
                    onInput={(v) => {
                        setWalletPassword(v);
                        setError('');
                    }}
                    placeholder={t('backup.walletPasswordPlaceholder')}
                    error={error}
                    onEnter={passwordMode === 'wallet' ? handleCreateBackup : undefined}
                />

                {passwordMode === 'custom' && (
                    <>
                        <PasswordInput
                            value={customPassword}
                            onInput={(v) => {
                                setCustomPassword(v);
                                setError('');
                            }}
                            placeholder={t('backup.customPasswordPlaceholder')}
                            showStrength
                            showRequirements
                            requirements={customStrength?.requirements}
                            autoFocus
                        />
                        <PasswordInput
                            value={confirmPassword}
                            onInput={(v) => {
                                setConfirmPassword(v);
                                setError('');
                            }}
                            placeholder={t('backup.confirmPasswordPlaceholder')}
                            error={confirmPassword && !passwordsMatch ? t('backup.passwordMismatch') : ''}
                            onEnter={handleCreateBackup}
                        />
                    </>
                )}

                {/* A hint helps a file opened months later; a transfer is typed in here and now. */}
                {mode === 'file' && (
                    <div class="u-flex u-flex-col u-gap-1">
                        <Input
                            label={t('backup.hintLabel')}
                            value={hint}
                            onInput={(e: Event) => setHint((e.target as HTMLInputElement).value)}
                            placeholder={t('backup.hintPlaceholder')}
                            maxLength={HINT_MAX_LENGTH}
                        />
                        <span class="u-text-xs u-color-3">{t('backup.hintWarning')}</span>
                    </div>
                )}

                {mode === 'file' && (
                    <Input
                        label={t('backup.filenameLabel')}
                        value={fileName}
                        onInput={(e: Event) => setFileName((e.target as HTMLInputElement).value)}
                        placeholder={defaultFileName}
                        suffix={<span class="u-color-3 u-text-sm">.tawb</span>}
                    />
                )}

                {success && <div class="u-text-xs u-color-success">{success}</div>}
                {showError && (
                    <div class="u-text-xs u-color-danger" role="alert">
                        {showError}
                    </div>
                )}
            </div>
            <div class="screen-footer">
                {/* Beside the button that shows the codes: the moment it is about. */}
                {mode === 'transfer' && (
                    <div class="u-text-xs u-color-warning u-lh-relaxed u-mb-2">{t('transfer.warning')}</div>
                )}
                <Button variant="primary" fullWidth disabled={!canSubmit} onClick={handleCreateBackup}>
                    {loading
                        ? t('backup.creating')
                        : mode === 'transfer'
                          ? t('transfer.showButton')
                          : t('backup.createButton')}
                </Button>
            </div>
        </div>
    );
}
