/**
 * Popup screen: Settings — SecurityPasskey.
 */
import { useState, useEffect } from 'preact/hooks';
import { pop } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { walletState, updateState } from '../../lib/store';
import { Header } from '../../components/Header';
import { Button } from '../../components/ui';
import { PasswordInput } from '../../components/PasswordInput';
import { FingerprintIcon, KeyIcon } from '../../components/icons';
import { BottomSheet } from '../../components/BottomSheet';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { acceptsGooglePasskeys, isPasskeyAvailable, isPasskeyDismissed } from '../../../platform/passkey';
import { performPasskeySetup, PrfUnsupportedError } from '../../lib/passkey-setup';
import { PrfUnsupportedSheet } from '../../components/PrfUnsupportedSheet';
import { isPasskeyUiAllowed } from '../../lib/passkey-host';
import { closePasskeyOffer } from '../../lib/passkey-offer';
import { passkeyPlaces } from '../../lib/passkey-places';
import { canUseSidePanelApi, switchUiMode } from '../../lib/ui-mode';
import { useIsMounted } from '../../lib/useIsMounted';
import { AUTHENTICATOR_TYPE, AUTH_COPY, passkeyMethodName, type AuthenticatorType } from '../../../shared/constants';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { i18n } from '../../../i18n';

export function SettingsSecurityPasskey() {
    const { t } = useTranslation('settings');
    const isMounted = useIsMounted();
    const state = walletState.value;
    const [passkeyAvailable, setPasskeyAvailable] = useState(true);
    const [unavailableReason, setUnavailableReason] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [showDisableSheet, setShowDisableSheet] = useState(false);
    const [disablePassword, setDisablePassword] = useState('');
    const [disableError, setDisableError] = useState('');
    const [disableLoading, setDisableLoading] = useState(false);
    const [showKeychainHint, setShowKeychainHint] = useState(false);
    const [showPrfSheet, setShowPrfSheet] = useState(false);
    const [disabledAuthType, setDisabledAuthType] = useState<AuthenticatorType | undefined>();
    const [showReconfigureSheet, setShowReconfigureSheet] = useState(false);
    const [reconfigurePassword, setReconfigurePassword] = useState('');
    const [reconfigureError, setReconfigureError] = useState('');
    const [reconfigureLoading, setReconfigureLoading] = useState(false);

    const method = passkeyMethodName(state.passkeyAuthenticatorType);
    const title = t('auth:unlockPasskeyLabel', { method });
    const isPopup = !isPasskeyUiAllowed();
    const canSwitchView = canUseSidePanelApi();
    const [switching, setSwitching] = useState(false);

    const switchToSidePanel = async () => {
        if (!canSwitchView || switching) return;
        setSwitching(true);
        try {
            await switchUiMode('sidepanel');
        } catch (err) {
            debug('[SettingsPasskey]', 'switch to side panel failed', errDetail(err));
            setSwitching(false);
        }
    };

    useEffect(() => {
        void (async () => {
            const result = await isPasskeyAvailable();
            setPasskeyAvailable(result.available);
            if (!result.available) {
                switch (result.reason) {
                    case 'no_prf_support':
                        setUnavailableReason(t('passkey.noPrfSupport'));
                        break;
                    case 'no_webauthn':
                        setUnavailableReason(t('passkey.noWebauthn'));
                        break;
                    default:
                        setUnavailableReason(t('passkey.unavailableDefault'));
                }
            }
        })();
    }, []);

    const closeReconfigureSheet = () => {
        setShowReconfigureSheet(false);
        setReconfigurePassword('');
        setReconfigureError('');
    };

    const handleSetup = async () => {
        if (!password || loading) return;
        setLoading(true);
        setError('');

        try {
            await sendMessage('unlock', { password });
        } catch (err) {
            debug('[SettingsPasskey]', 'unlock before passkey setup failed', errDetail(err));
            const msg = (err as Error).message || AUTH_COPY.incorrectPassword;
            setError(msg.includes('Too many') ? msg : AUTH_COPY.incorrectPassword);
            setLoading(false);
            return;
        }

        try {
            const result = await performPasskeySetup(password);
            updateState(result);
            if (isMounted()) pop();
        } catch (err) {
            debug('[SettingsPasskey]', 'passkey setup failed', errDetail(err));
            if (err instanceof PrfUnsupportedError) {
                setShowPrfSheet(true);
            } else if (isPasskeyDismissed(err)) {
                setError(AUTH_COPY.setupCancelled);
            } else {
                setError((err as Error).message || AUTH_COPY.enableFailed);
            }
        } finally {
            setLoading(false);
        }
    };

    const doReconfigure = async (authPassword?: string) => {
        const oldAuthType = state.passkeyAuthenticatorType;
        try {
            const result = await performPasskeySetup(authPassword, { skipExclude: true });
            updateState(result);
            setShowReconfigureSheet(false);
            setShowPrfSheet(false);
            setReconfigurePassword('');
            if (oldAuthType === AUTHENTICATOR_TYPE.PLATFORM) {
                setDisabledAuthType(AUTHENTICATOR_TYPE.PLATFORM);
                setShowKeychainHint(true);
            }
        } catch (err) {
            debug('[SettingsPasskey]', 'passkey reconfigure failed', errDetail(err));
            if (err instanceof PrfUnsupportedError) {
                setShowReconfigureSheet(false);
                setShowPrfSheet(true);
            } else if (isPasskeyDismissed(err)) {
                setReconfigureError(AUTH_COPY.setupCancelled);
            } else {
                setReconfigureError((err as Error).message || AUTH_COPY.reconfigureFailed);
            }
        } finally {
            setReconfigureLoading(false);
        }
    };

    const handleReconfigureAuth = async (auth: AuthResult) => {
        if (reconfigureLoading) return;
        setReconfigureLoading(true);
        setReconfigureError('');

        if (auth.password) {
            try {
                await sendMessage('unlock', { password: auth.password });
            } catch (err) {
                debug('[SettingsPasskey]', 'unlock before reconfigure failed', errDetail(err));
                const msg = (err as Error).message || AUTH_COPY.incorrectPassword;
                setReconfigureError(msg.includes('Too many') ? msg : AUTH_COPY.incorrectPassword);
                setReconfigureLoading(false);
                return;
            }
        }

        await doReconfigure(auth.password);
    };

    const handleReconfigurePasswordConfirm = () => {
        if (!reconfigurePassword) return;
        void handleReconfigureAuth({ password: reconfigurePassword });
    };

    const executeDisable = async () => {
        const prevAuthType = state.passkeyAuthenticatorType;
        const result = await sendMessage('disable_passkey');
        closePasskeyOffer();
        updateState(result);
        setShowDisableSheet(false);
        setDisabledAuthType(prevAuthType);
        setShowKeychainHint(true);
    };

    const handleDisableWithAuth = async (auth: AuthResult) => {
        if (disableLoading) return;
        setDisableLoading(true);
        setDisableError('');

        if (auth.passkeyPrfOutput) {
            try {
                await executeDisable();
            } catch (err) {
                debug('[SettingsPasskey]', 'disable passkey (PRF) failed', errDetail(err));
                setDisableError((err as Error).message || AUTH_COPY.disableFailed);
            } finally {
                setDisableLoading(false);
            }
            return;
        }

        if (auth.password) {
            try {
                await sendMessage('unlock', { password: auth.password });
            } catch (err) {
                debug('[SettingsPasskey]', 'unlock before disable passkey failed', errDetail(err));
                const msg = (err as Error).message || AUTH_COPY.incorrectPassword;
                setDisableError(msg.includes('Too many') ? msg : AUTH_COPY.incorrectPassword);
                setDisableLoading(false);
                return;
            }
            try {
                await executeDisable();
            } catch (err) {
                debug('[SettingsPasskey]', 'disable passkey (password) failed', errDetail(err));
                setDisableError((err as Error).message || AUTH_COPY.disableFailed);
            } finally {
                setDisableLoading(false);
            }
        }
    };

    const handleDisablePasswordConfirm = () => {
        if (!disablePassword) return;
        void handleDisableWithAuth({ password: disablePassword });
    };

    const closeDisableSheet = () => {
        setShowDisableSheet(false);
        setDisablePassword('');
        setDisableError('');
    };

    const popupWarning = isPopup && (
        <>
            <div class="inline-warning">{t('passkey.popupWarning')}</div>
            {canSwitchView && (
                <Button variant="ghost" fullWidth onClick={() => void switchToSidePanel()} disabled={switching}>
                    {switching ? t('passkey.switching') : t('passkey.switchToSidePanel')}
                </Button>
            )}
        </>
    );

    if (state.passkeyEnabled || showKeychainHint) {
        return (
            <div class="screen-body">
                <Header title={title} />
                {state.passkeyEnabled && (
                    <>
                        <div class="screen-content">
                            {popupWarning}
                            <div class="u-flex u-flex-col u-items-center u-gap-4 u-py-4">
                                {state.passkeyAuthenticatorType === AUTHENTICATOR_TYPE.CROSS_PLATFORM ? (
                                    <KeyIcon size={48} color="var(--success)" />
                                ) : (
                                    <FingerprintIcon size={48} color="var(--success)" />
                                )}
                                <div class="u-text-center">
                                    <div class="u-text-sm u-role-medium">{t('security.passkeyEnabled')}</div>
                                    <div class="u-text-xs u-color-3 u-mt-1">
                                        {t('auth:passkeySetup.description', { method })}
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div class="screen-footer u-flex u-flex-col u-gap-2">
                            {!isPopup && (
                                <Button variant="secondary" fullWidth onClick={() => setShowReconfigureSheet(true)}>
                                    {t('passkey.reconfigureButton')}
                                </Button>
                            )}
                            <Button variant="ghost-danger" fullWidth onClick={() => setShowDisableSheet(true)}>
                                {t('passkey.disableButton', { method })}
                            </Button>
                        </div>
                        <BottomSheet
                            open={showDisableSheet}
                            onClose={closeDisableSheet}
                            title={t('passkey.confirmDisableTitle')}
                            footer={
                                <div class="u-flex-col u-gap-2">
                                    <Button
                                        variant="danger"
                                        fullWidth
                                        onClick={handleDisablePasswordConfirm}
                                        disabled={!disablePassword || disableLoading}
                                    >
                                        {disableLoading ? t('passkey.disabling') : t('passkey.confirm')}
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        fullWidth
                                        onClick={closeDisableSheet}
                                        disabled={disableLoading}
                                    >
                                        {t('passkey.cancel')}
                                    </Button>
                                </div>
                            }
                        >
                            <AuthConfirm
                                onAuth={(auth) => void handleDisableWithAuth(auth)}
                                password={disablePassword}
                                onPasswordChange={(v) => {
                                    setDisablePassword(v);
                                    setDisableError('');
                                }}
                                loading={disableLoading}
                                error={disableError}
                                placeholder={t('passkey.enterPassword')}
                                autoFocus
                            />
                        </BottomSheet>
                        <BottomSheet
                            open={showReconfigureSheet}
                            onClose={closeReconfigureSheet}
                            title={t('passkey.reconfigureTitle')}
                            footer={
                                <div class="u-flex-col u-gap-2">
                                    <Button
                                        variant="primary"
                                        fullWidth
                                        onClick={handleReconfigurePasswordConfirm}
                                        disabled={!reconfigurePassword || reconfigureLoading}
                                    >
                                        {reconfigureLoading
                                            ? t('passkey.reconfiguring')
                                            : t('passkey.reconfigureConfirm')}
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        fullWidth
                                        onClick={closeReconfigureSheet}
                                        disabled={reconfigureLoading}
                                    >
                                        {t('passkey.cancel')}
                                    </Button>
                                </div>
                            }
                        >
                            <AuthConfirm
                                onAuth={(auth) => void handleReconfigureAuth(auth)}
                                password={reconfigurePassword}
                                onPasswordChange={(v) => {
                                    setReconfigurePassword(v);
                                    setReconfigureError('');
                                }}
                                loading={reconfigureLoading}
                                error={reconfigureError}
                                placeholder={t('passkey.enterPassword')}
                                autoFocus
                            />
                        </BottomSheet>
                    </>
                )}
                <BottomSheet
                    open={showKeychainHint}
                    onClose={() => {
                        setShowKeychainHint(false);
                        if (!state.passkeyEnabled) pop();
                    }}
                    title={state.passkeyEnabled ? t('passkey.reconfiguredTitle') : t('passkey.disabledTitle')}
                    footer={
                        <Button
                            variant="primary"
                            fullWidth
                            onClick={() => {
                                setShowKeychainHint(false);
                                if (!state.passkeyEnabled) pop();
                            }}
                        >
                            {t('passkey.done')}
                        </Button>
                    }
                >
                    <div class="u-flex u-flex-col u-gap-3">
                        <div class="u-text-sm u-color-1 u-lh-relaxed">
                            {state.passkeyEnabled ? t('passkey.reconfiguredDesc') : t('passkey.disabledDesc')}
                            {disabledAuthType === AUTHENTICATOR_TYPE.CROSS_PLATFORM
                                ? t('passkey.crossPlatformHint')
                                : t('passkey.platformHint')}
                        </div>
                        {disabledAuthType !== AUTHENTICATOR_TYPE.CROSS_PLATFORM && (
                            <div
                                class="u-text-xs u-color-2 u-px-3 u-py-2 u-lh-relaxed u-bg-3 u-r-md"
                                dangerouslySetInnerHTML={{ __html: t('passkey.keychainRemoval') }}
                            />
                        )}
                    </div>
                </BottomSheet>
                <PrfUnsupportedSheet
                    open={showPrfSheet}
                    onRetry={() => {
                        setReconfigureLoading(true);
                        setReconfigureError('');
                        void doReconfigure();
                    }}
                    onDismiss={() => setShowPrfSheet(false)}
                    loading={reconfigureLoading}
                />
            </div>
        );
    }

    if (!passkeyAvailable) {
        return (
            <div class="screen-body">
                <Header title={title} />
                <div class="screen-content">
                    {popupWarning}
                    <div class="u-flex u-flex-col u-items-center u-gap-4 u-py-4">
                        <FingerprintIcon size={48} color="var(--text-3)" />
                        <div class="u-text-center">
                            <div class="u-type-caption">{t('passkey.notAvailable')}</div>
                            <div class="u-text-xs u-color-3 u-mt-1">{unavailableReason}</div>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    if (isPopup) {
        return (
            <div class="screen-body">
                <Header title={title} />
                <div class="screen-content u-items-center u-justify-center">
                    <FingerprintIcon size={48} color="var(--text-3)" />
                    <div class="u-text-center">
                        <div class="u-type-caption">{t('passkey.notAvailablePopup')}</div>
                        <div class="u-text-xs u-color-3 u-mt-1">{t('passkey.popupExplanation')}</div>
                    </div>
                </div>
                {canSwitchView && (
                    <div class="screen-footer">
                        <Button
                            variant="primary"
                            fullWidth
                            onClick={() => void switchToSidePanel()}
                            disabled={switching}
                        >
                            {switching ? t('passkey.switching') : t('passkey.openSidePanel')}
                        </Button>
                    </div>
                )}
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={title} />
            <div class="screen-content">
                <div class="u-flex u-flex-col u-items-center u-gap-3 u-py-3">
                    <FingerprintIcon size={40} color="var(--text-2)" />
                    <div class="u-text-center">
                        <div class="u-text-xs u-color-3">{t('auth:passkeySetup.description', { method })}</div>
                    </div>
                </div>
                <PasswordInput
                    value={password}
                    onInput={(v) => {
                        setPassword(v);
                        setError('');
                    }}
                    placeholder={t('passkey.enterPassword')}
                    error={error}
                    autoFocus
                    onEnter={handleSetup}
                />
                <div class="u-text-xs u-color-2 u-px-3 u-py-2 u-lh-relaxed u-bg-3 u-r-md">
                    <div>
                        <strong>{t('passkey.supported')}</strong>
                        <ul style={{ margin: '2px 0 0', paddingLeft: '18px', listStyle: 'disc' }}>
                            {passkeyPlaces().map((place) => (
                                <li key={place}>{place}</li>
                            ))}
                            <li>{i18n.t('settings:passkey.supportedHardware')}</li>
                        </ul>
                    </div>
                    <div class="u-color-3" style={{ marginTop: '6px' }}>
                        <strong>{t('passkey.notCompatible')}</strong>
                        <ul style={{ margin: '2px 0 0', paddingLeft: '18px', listStyle: 'disc' }}>
                            {!acceptsGooglePasskeys() && <li>{t('passkey.google')}</li>}
                            <li>{i18n.t('settings:passkey.notCompatibleChrome')}</li>
                            <li>{i18n.t('settings:passkey.notCompatiblePhone')}</li>
                            <li>{i18n.t('settings:passkey.notCompatibleOlder')}</li>
                        </ul>
                    </div>
                </div>
            </div>
            <div class="screen-footer">
                <Button variant="primary" fullWidth onClick={() => void handleSetup()} disabled={!password || loading}>
                    {loading ? t('passkey.settingUp') : t('passkey.enableButton', { method })}
                </Button>
            </div>
            <PrfUnsupportedSheet
                open={showPrfSheet}
                onRetry={() => {
                    setShowPrfSheet(false);
                    void handleSetup();
                }}
                onDismiss={() => setShowPrfSheet(false)}
                loading={loading}
            />
        </div>
    );
}
