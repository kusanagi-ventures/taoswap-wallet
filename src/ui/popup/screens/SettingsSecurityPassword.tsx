/**
 * Popup screen: Settings — SecurityPassword.
 */
import { useState, useMemo, useRef } from 'preact/hooks';
import { walletState, updateState } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { Button } from '../../components/ui';
import { PasswordInput } from '../../components/PasswordInput';
import { AuthConfirm } from '../../components/AuthConfirm';
import { Header } from '../../components/Header';
import { CheckIcon } from '../../components/icons';
import { BottomSheet } from '../../components/BottomSheet';
import { performPasskeySetup, PrfUnsupportedError } from '../../lib/passkey-setup';
import { PrfUnsupportedSheet } from '../../components/PrfUnsupportedSheet';
import { validateNewPasswordStrength } from '../../../domain/crypto';
import { isPasskeyUiAllowed } from '../../lib/passkey-host';
import { AUTH_COPY } from '../../../shared/constants';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

export function SettingsSecurityPassword() {
    const { t } = useTranslation('settings');
    const [currentPwd, setCurrentPwd] = useState('');
    const [newPwd, setNewPwd] = useState('');
    const [confirmPwd, setConfirmPwd] = useState('');
    const [changingPwd, setChangingPwd] = useState(false);
    const [currentPwdError, setCurrentPwdError] = useState('');
    const [newPwdError, setNewPwdError] = useState('');
    const [showSuccessSheet, setShowSuccessSheet] = useState(false);
    const [passkeyWasReset, setPasskeyWasReset] = useState(false);
    const [passkeyLoading, setPasskeyLoading] = useState(false);
    const [passkeyError, setPasskeyError] = useState('');
    const savedNewPwdRef = useRef('');
    const [showPrfSheet, setShowPrfSheet] = useState(false);

    const strength = useMemo(() => (newPwd ? validateNewPasswordStrength(newPwd) : null), [newPwd]);
    const passwordsMatch = !confirmPwd || newPwd === confirmPwd;

    const handleChangePassword = async () => {
        if (!currentPwd || !newPwd || changingPwd) return;

        setCurrentPwdError('');
        setNewPwdError('');

        if (!strength?.valid) return;
        if (confirmPwd !== newPwd) return;
        if (newPwd === currentPwd) {
            setNewPwdError(t('password.mustBeDifferent'));
            return;
        }

        const wasPasskeyEnabled = walletState.value.passkeyEnabled;
        setChangingPwd(true);
        try {
            const newState = await sendMessage('change_password', {
                currentPassword: currentPwd,
                newPassword: newPwd,
            });
            savedNewPwdRef.current = newPwd;
            walletState.value = newState;
            setCurrentPwd('');
            setNewPwd('');
            setConfirmPwd('');
            setPasskeyWasReset(wasPasskeyEnabled && !newState.passkeyEnabled);
            setShowSuccessSheet(true);
        } catch (err) {
            debug('[SettingsPassword]', 'change password failed', errDetail(err));
            setCurrentPwdError((err as Error).message);
        } finally {
            setChangingPwd(false);
        }
    };

    const handleSetupPasskey = async () => {
        setPasskeyLoading(true);
        setPasskeyError('');
        try {
            const state = await performPasskeySetup(savedNewPwdRef.current);
            updateState(state);
            setShowSuccessSheet(false);
            savedNewPwdRef.current = '';
        } catch (err) {
            debug('[SettingsPassword]', 'post-change passkey setup failed', errDetail(err));
            if (err instanceof PrfUnsupportedError) {
                setShowPrfSheet(true);
            } else {
                setPasskeyError((err as Error).message || AUTH_COPY.enableFailed);
            }
        } finally {
            setPasskeyLoading(false);
        }
    };

    const closeSuccessSheet = () => {
        setShowSuccessSheet(false);
        setPasskeyError('');
        savedNewPwdRef.current = '';
    };

    const canSubmit =
        !!currentPwd && !!newPwd && !!confirmPwd && newPwd === confirmPwd && !!strength?.valid && !changingPwd;

    return (
        <div class="screen-body">
            <Header title={t('password.title')} />
            <div class="screen-content">
                <div class="card u-flex-col u-gap-3">
                    <AuthConfirm
                        onAuth={() => void handleChangePassword()}
                        password={currentPwd}
                        onPasswordChange={(v) => {
                            setCurrentPwd(v);
                            setCurrentPwdError('');
                        }}
                        hidePasskey
                        disabled={!canSubmit}
                        error={currentPwdError}
                        placeholder={t('password.currentPlaceholder')}
                        autoFocus={false}
                    />
                    <PasswordInput
                        value={newPwd}
                        onInput={(v) => {
                            setNewPwd(v);
                            setNewPwdError('');
                        }}
                        placeholder={t('password.newPlaceholder')}
                        error={newPwdError}
                        showStrength
                        showRequirements
                        requirements={strength?.requirements}
                    />
                    <PasswordInput
                        value={confirmPwd}
                        onInput={setConfirmPwd}
                        placeholder={t('password.confirmPlaceholder')}
                        error={confirmPwd && !passwordsMatch ? t('password.mismatch') : ''}
                        onEnter={handleChangePassword}
                    />
                    <div class="option-desc u-lh-relaxed">{t('password.earlierCopies')}</div>
                </div>
            </div>
            <div class="screen-footer">
                <Button variant="primary" fullWidth disabled={!canSubmit} onClick={handleChangePassword}>
                    {changingPwd ? t('password.changing') : t('password.changeButton')}
                </Button>
            </div>

            <BottomSheet open={showSuccessSheet} onClose={closeSuccessSheet} title={t('password.successTitle')}>
                <div class="u-col-center u-gap-3">
                    <div class="proxy-result-icon proxy-result-icon--success">
                        <CheckIcon size={24} color="var(--success)" />
                    </div>
                    <div class="u-text-center u-text-sm u-color-2 u-lh-relaxed">
                        {passkeyWasReset
                            ? isPasskeyUiAllowed()
                                ? t('password.successDescWithPasskey')
                                : t('password.successDescWithPasskeySidePanel')
                            : t('password.successDesc')}
                    </div>
                    {passkeyError && <div class="u-text-xs u-color-danger u-text-center">{passkeyError}</div>}
                    <div class="u-flex-col u-gap-2 u-w-full">
                        {passkeyWasReset && isPasskeyUiAllowed() && (
                            <Button variant="primary" fullWidth onClick={handleSetupPasskey} disabled={passkeyLoading}>
                                {passkeyLoading ? t('password.settingUp') : t('password.setupPasskey')}
                            </Button>
                        )}
                        <Button variant="ghost" fullWidth onClick={closeSuccessSheet} disabled={passkeyLoading}>
                            {t('common:close')}
                        </Button>
                    </div>
                </div>
            </BottomSheet>
            <PrfUnsupportedSheet
                open={showPrfSheet}
                onRetry={() => {
                    setShowPrfSheet(false);
                    void handleSetupPasskey();
                }}
                onDismiss={() => setShowPrfSheet(false)}
                loading={passkeyLoading}
                zIndex={510}
            />
        </div>
    );
}
