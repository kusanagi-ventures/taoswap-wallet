/**
 * Popup screen: Settings — SecurityAutolock.
 */
import { useState } from 'preact/hooks';
import { walletState } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { ErrorSheet } from '../../components/ErrorSheet';
import { Button } from '../../components/ui';
import { Header } from '../../components/Header';
import { filterIntegerInput } from '../../lib/input-filters';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

export function SettingsSecurityAutolock() {
    const { t } = useTranslation('settings');
    const state = walletState.value;
    const savedMinutes = state.autoLockMinutes;
    const [autoLock, setAutoLock] = useState(String(savedMinutes));
    const [error, setError] = useState('');

    const autoLockDirty = autoLock !== '' && parseInt(autoLock) !== savedMinutes;

    const handleSaveAutoLock = async () => {
        const minutes = Math.max(1, parseInt(autoLock));
        try {
            const newState = await sendMessage('update_auto_lock', { minutes });
            walletState.value = newState;
            setAutoLock(String(minutes));
        } catch (err) {
            debug('[SettingsAutolock]', 'update auto-lock failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const handleLock = async () => {
        try {
            await sendMessage('lock');
            const newState = await sendMessage('get_state');
            walletState.value = newState;
        } catch (err) {
            debug('[SettingsAutolock]', 'lock or refresh state failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    return (
        <div class="screen-body">
            <Header title={t('autolock.title')} />
            <div class="screen-content">
                <div class="card u-flex-col u-gap-3">
                    <div class="u-flex u-items-center u-gap-3">
                        <label htmlFor="auto-lock-minutes" class="u-text-sm u-flex-1">
                            {t('autolock.lockAfter')}
                        </label>
                        <input
                            id="auto-lock-minutes"
                            inputMode="numeric"
                            value={autoLock}
                            onInput={(e: Event) => filterIntegerInput(e, setAutoLock)}
                            onKeyDown={(e: KeyboardEvent) => {
                                if (e.key === 'Enter' && autoLockDirty) handleSaveAutoLock();
                            }}
                            class="u-text-center u-py-2 u-bg-3  u-r-sm u-color-1 u-text-sm"
                            style={{ width: '60px' }}
                        />
                        <span class="u-text-sm u-color-2">{t('autolock.min')}</span>
                    </div>
                    {autoLockDirty && <div class="option-desc">{t('autolock.current', { minutes: savedMinutes })}</div>}
                </div>
            </div>
            <div class="screen-footer u-flex-col u-gap-2">
                {autoLockDirty && (
                    <Button variant="primary" fullWidth onClick={handleSaveAutoLock}>
                        {t('autolock.saveChanges')}
                    </Button>
                )}
                <Button variant="danger" fullWidth onClick={handleLock}>
                    {t('autolock.lockNow')}
                </Button>
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
