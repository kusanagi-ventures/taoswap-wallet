/**
 * Popup screen: Settings — Security.
 */
import { useState, useEffect } from 'preact/hooks';
import { walletState } from '../../lib/store';
import { push } from '../../lib/navigate';
import { Header } from '../../components/Header';
import { ChevronRightIcon } from '../../components/icons';

import { isPasskeyAvailable } from '../../../platform/passkey';
import { passkeyMethodName } from '../../../shared/constants';
import { useTranslation } from '../../../i18n/useTranslation';

import { ListRowButton } from '../../components/SurfaceButton';
export function SettingsSecurity() {
    const { t } = useTranslation('settings');
    const state = walletState.value;
    const savedMinutes = state.autoLockMinutes;
    const [passkeyAvailable, setPasskeyAvailable] = useState(false);

    useEffect(() => {
        void isPasskeyAvailable().then((r) => setPasskeyAvailable(r.available));
    }, []);

    const showPasskey = passkeyAvailable || state.passkeyEnabled;

    return (
        <div class="screen-body">
            <Header title={t('security.title')} />
            <div class="screen-content">
                <div class="list-group">
                    <ListRowButton onClick={() => push('settings-security-password')}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('security.changePassword')}</div>
                            <div class="option-desc">{t('security.changePasswordDesc')}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>
                    {showPasskey && (
                        <ListRowButton onClick={() => push('settings-security-passkey')}>
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">
                                    {t('auth:unlockPasskeyLabel', {
                                        method: passkeyMethodName(state.passkeyAuthenticatorType),
                                    })}
                                </div>
                                <div class="option-desc">
                                    {state.passkeyEnabled
                                        ? t('security.passkeyEnabled')
                                        : t('security.passkeyDisabled')}
                                </div>
                            </div>
                            <ChevronRightIcon size={14} color="var(--text-3)" />
                        </ListRowButton>
                    )}
                    <ListRowButton onClick={() => push('settings-security-autolock')}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('security.autoLock')}</div>
                            <div class="option-desc">{t('security.autoLockDesc', { minutes: savedMinutes })}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>
                </div>
            </div>
        </div>
    );
}
