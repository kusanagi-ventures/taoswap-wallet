/**
 * Popup screen: ForgotPassword.
 */
import { useState } from 'preact/hooks';
import { Header } from '../../components/Header';
import { LockIcon } from '../../components/icons';
import { Button, Input } from '../../components/ui';
import { pop, replace } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { walletState } from '../../lib/store';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

type View = 'info' | 'confirm-delete';

export function ForgotPassword() {
    const { t } = useTranslation('onboarding');
    const [view, setView] = useState<View>('info');
    const [confirmDelete, setConfirmDelete] = useState('');
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState(false);

    const canDelete = confirmDelete.trim() === 'DELETE';

    const handleDelete = async () => {
        if (!canDelete || deleting) return;
        setDeleting(true);
        setError('');
        try {
            const newState = await sendMessage('delete_wallet', {});
            walletState.value = newState;
            replace('welcome');
        } catch (err) {
            debug('[ForgotPassword]', 'delete wallet failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setDeleting(false);
        }
    };

    if (view === 'confirm-delete') {
        return (
            <div class="screen-body">
                <Header title={t('forgot.deleteTitle')} showBack onBack={() => setView('info')} />
                <div class="screen-content">
                    <div class="inline-danger">
                        <div>
                            <div class="u-role-medium">{t('forgot.permanentAction')}</div>
                            <div class="u-mt-1">{t('forgot.deleteWarning')}</div>
                        </div>
                    </div>

                    <div class="card u-flex-col u-gap-3">
                        <div class="option-desc u-lh-relaxed">{t('settings:delete.uninstallAdvice')}</div>
                        <Input
                            label={t('forgot.typeDeleteLabel')}
                            value={confirmDelete}
                            onInput={(e) => {
                                setConfirmDelete((e.target as HTMLInputElement).value);
                                setError('');
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && canDelete) handleDelete();
                            }}
                            placeholder={t('forgot.deletePlaceholder')}
                        />
                    </div>
                    {error && <div class="u-text-xs u-color-danger">{error}</div>}
                </div>
                <div class="screen-footer">
                    <Button variant="danger" fullWidth disabled={!canDelete || deleting} onClick={handleDelete}>
                        {deleting ? t('forgot.deleting') : t('forgot.deleteButton')}
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={t('forgot.title')} showBack onBack={pop} />
            <div class="screen-content u-gap-4">
                <div
                    class="u-flex u-items-center u-justify-center u-r-lg u-bg-2 "
                    style={{ width: 56, height: 56, alignSelf: 'center' }}
                >
                    <LockIcon size={24} color="var(--accent)" />
                </div>

                <div class="u-text-center">
                    <div class="u-role-primary u-text-lg">{t('forgot.heading')}</div>
                    <div class="u-lh-relaxed u-mt-2 u-color-2 u-text-sm">
                        {t('forgot.description')}
                        <br />
                        {t('forgot.descriptionBackup')}
                    </div>
                </div>
            </div>
            <div class="screen-footer u-flex-col u-gap-2">
                <Button variant="primary" fullWidth onClick={pop}>
                    {t('forgot.tryRemember')}
                </Button>
                <Button variant="ghost-danger" fullWidth onClick={() => setView('confirm-delete')}>
                    {t('forgot.deleteAndStartOver')}
                </Button>
            </div>
        </div>
    );
}
