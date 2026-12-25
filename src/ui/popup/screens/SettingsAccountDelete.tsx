/**
 * Popup screen: Settings — AccountDelete.
 */
import { useState } from 'preact/hooks';
import { replace } from '../../lib/navigate';
import { walletState } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { ErrorSheet } from '../../components/ErrorSheet';
import { Button, Input } from '../../components/ui';
import { AuthConfirm } from '../../components/AuthConfirm';
import { Header } from '../../components/Header';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

export function SettingsAccountDelete() {
    const { t } = useTranslation('settings');
    const [deletePassword, setDeletePassword] = useState('');
    const [deleteConfirm, setDeleteConfirm] = useState('');
    const [deleteError, setDeleteError] = useState('');
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState('');

    const handleDeleteWallet = async () => {
        if (!deletePassword || deleting) return;
        if (deleteConfirm.trim() !== 'DELETE') {
            setDeleteError(t('delete.confirmError'));
            return;
        }

        setDeleting(true);
        setDeleteError('');
        try {
            const newState = await sendMessage('delete_wallet', { password: deletePassword });
            walletState.value = newState;
            replace('welcome');
        } catch (err) {
            debug('[SettingsDelete]', 'delete wallet failed', errDetail(err));
            setDeleteError((err as Error).message);
        } finally {
            setDeleting(false);
        }
    };

    return (
        <div class="screen-body">
            <Header title={t('delete.title')} />
            <div class="screen-content">
                <div class="inline-danger">
                    <div>
                        <div class="u-role-medium">{t('delete.permanentAction')}</div>
                        <div class="u-mt-1">{t('delete.warningText')}</div>
                    </div>
                </div>

                <div class="card u-flex-col u-gap-3">
                    <div class="option-desc u-lh-relaxed">{t('delete.backupAdvice')}</div>
                    <div class="option-desc u-lh-relaxed">{t('delete.uninstallAdvice')}</div>
                    <AuthConfirm
                        onAuth={() => void handleDeleteWallet()}
                        password={deletePassword}
                        onPasswordChange={(value) => {
                            setDeletePassword(value);
                            setDeleteError('');
                        }}
                        hidePasskey
                        disabled={deleteConfirm.trim() !== 'DELETE' || deleting}
                        error={deleteError}
                        placeholder={t('delete.enterPassword')}
                        autoFocus={false}
                    />
                    <Input
                        label={t('delete.confirmLabel')}
                        value={deleteConfirm}
                        onInput={(e) => {
                            setDeleteConfirm((e.target as HTMLInputElement).value);
                            setDeleteError('');
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') handleDeleteWallet();
                        }}
                        placeholder={t('delete.confirmPlaceholder')}
                    />
                </div>
            </div>
            <div class="screen-footer">
                <Button
                    variant="danger"
                    fullWidth
                    disabled={!deletePassword || deleteConfirm.trim() !== 'DELETE' || deleting}
                    onClick={handleDeleteWallet}
                >
                    {deleting ? t('delete.deleting') : t('delete.button')}
                </Button>
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
