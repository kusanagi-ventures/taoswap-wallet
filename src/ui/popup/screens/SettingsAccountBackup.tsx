/**
 * Popup screen: Settings — AccountBackup.
 */
import { push } from '../../lib/navigate';
import { Header } from '../../components/Header';
import { ChevronRightIcon } from '../../components/icons';
import { useTranslation } from '../../../i18n/useTranslation';
import { MOBILE_TRANSFER_ENABLED } from '../../../shared/mobile-transfer';

import { ListRowButton } from '../../components/SurfaceButton';
export function SettingsAccountBackup() {
    const { t } = useTranslation('settings');
    return (
        <div class="screen-body">
            <Header title={t('backup.title')} showBack />
            <div class="screen-content">
                <div class="list-group">
                    <ListRowButton onClick={() => push('settings-account-backup-export')}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('backup.backupWallet')}</div>
                            <div class="option-desc">{t('backup.backupWalletDesc')}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>

                    {MOBILE_TRANSFER_ENABLED && (
                        <ListRowButton onClick={() => push('settings-account-transfer')}>
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">{t('transfer.title')}</div>
                                <div class="option-desc">{t('transfer.rowDesc')}</div>
                            </div>
                            <ChevronRightIcon size={14} color="var(--text-3)" />
                        </ListRowButton>
                    )}

                    <ListRowButton onClick={() => push('restore-backup')}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('backup.restoreWallet')}</div>
                            <div class="option-desc">{t('backup.restoreWalletDesc')}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>
                </div>
            </div>
        </div>
    );
}
