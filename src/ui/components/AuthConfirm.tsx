/**
 * Reusable popup/approval UI: AuthConfirm.
 */
import { useState, useEffect } from 'preact/hooks';
import { PasswordInput } from './PasswordInput';
import { Button } from './ui';
import { FingerprintIcon, KeyIcon } from './icons';
import {
    getPasskeyPrfKey,
    abortPendingPasskey,
    isPasskeyDismissed,
    canRouteToWebAuthnTab,
} from '../../platform/passkey';
import { toBase64, fromBase64 } from '../../shared/base64';
import { usePasskeyReady } from '../lib/usePasskeyReady';
import { SHAKE_DURATION_MS, PASSKEY_AUTH_TIMEOUT_MS, AUTHENTICATOR_TYPE } from '../../shared/constants';
import { useTranslation } from '../../i18n/useTranslation';
import { debug, errDetail } from '../../shared/logger';

export interface AuthResult {
    password?: string;
    passkeyPrfOutput?: string;
}

interface AuthConfirmProps {
    onAuth: (result: AuthResult) => void;
    password: string;
    onPasswordChange: (value: string) => void;
    loading?: boolean;
    error?: string;
    placeholder?: string;
    hint?: string;
    autoFocus?: boolean;
    /** Overrides default "Confirm with passkey" (e.g. delayed proxy announce). */
    passkeyButtonLabel?: string;
    disabled?: boolean;
    hidePasskey?: boolean;
    submitLabel?: string;
    submitLoadingLabel?: string;
}

export function AuthConfirm({
    onAuth,
    password,
    onPasswordChange,
    loading = false,
    error = '',
    placeholder,
    hint,
    autoFocus = true,
    passkeyButtonLabel,
    disabled = false,
    hidePasskey = false,
    submitLabel,
    submitLoadingLabel,
}: AuthConfirmProps) {
    const { t } = useTranslation('auth');
    const resolvedPlaceholder = placeholder ?? t('defaultPlaceholder');
    const resolvedPasskeyLabel = passkeyButtonLabel ?? t('defaultPasskeyLabel');
    const passkey = usePasskeyReady();
    const [passkeyLoading, setPasskeyLoading] = useState(false);
    const [localError, setLocalError] = useState('');
    const [shaking, setShaking] = useState(false);
    const [countdown, setCountdown] = useState(0);

    useEffect(() => {
        return () => abortPendingPasskey();
    }, []);

    const displayError = error || localError;
    const showPasskey = passkey.ready && !hidePasskey;
    const isCrossPlatform = passkey.authenticatorType === AUTHENTICATOR_TYPE.CROSS_PLATFORM;
    const PasskeyIcon = isCrossPlatform ? KeyIcon : FingerprintIcon;

    useEffect(() => {
        if (displayError) {
            setShaking(true);
            const timer = setTimeout(() => setShaking(false), SHAKE_DURATION_MS);
            return () => clearTimeout(timer);
        }
    }, [displayError]);

    const countdownActive = countdown > 0;
    useEffect(() => {
        if (!countdownActive) return;
        const id = setInterval(() => {
            setCountdown((prev) => {
                if (prev <= 1) {
                    clearInterval(id);
                    return 0;
                }
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(id);
    }, [countdownActive]);

    const handlePasswordSubmit = () => {
        if (!password || loading || disabled) return;
        setLocalError('');
        onAuth({ password });
    };

    const handlePasskey = async () => {
        if (!passkey.credentialId || !passkey.prfSalt || passkeyLoading || loading || disabled) return;
        setPasskeyLoading(true);
        setCountdown(isCrossPlatform && canRouteToWebAuthnTab() ? 0 : Math.ceil(PASSKEY_AUTH_TIMEOUT_MS / 1000));
        setLocalError('');
        try {
            const salt = fromBase64(passkey.prfSalt!);
            const prfOutput = await getPasskeyPrfKey(
                passkey.credentialId!,
                salt,
                passkey.authenticatorType ?? undefined,
            );
            onAuth({ passkeyPrfOutput: toBase64(prfOutput) });
        } catch (err) {
            debug('[AuthConfirm]', 'getPasskeyPrfKey failed', errDetail(err));
            if (isPasskeyDismissed(err)) {
                setLocalError('');
            } else {
                setLocalError((err as Error).message || t('passkeyFailed'));
            }
        } finally {
            setPasskeyLoading(false);
            setCountdown(0);
        }
    };

    return (
        <div class={`u-flex-col u-gap-1 u-w-full${shaking ? ' shake' : ''}`}>
            {showPasskey && (
                <Button
                    variant="primary"
                    fullWidth
                    type="button"
                    class="auth-confirm__passkey"
                    onClick={() => void handlePasskey()}
                    disabled={passkeyLoading || loading || disabled}
                >
                    <PasskeyIcon size={18} />
                    {passkeyLoading
                        ? isCrossPlatform && canRouteToWebAuthnTab()
                            ? t('verifyingInTab')
                            : countdown > 0
                              ? `${t('verifyingCountdown')} \u00b7 ${countdown}s`
                              : t('verifying')
                        : resolvedPasskeyLabel}
                </Button>
            )}
            {!hidePasskey && <div class="passkey-divider">{showPasskey ? t('divider') : t('dividerNoPasskey')}</div>}
            <PasswordInput
                value={password}
                onInput={(v) => {
                    onPasswordChange(v);
                    setLocalError('');
                }}
                placeholder={resolvedPlaceholder}
                hint={hint}
                error={displayError}
                autoFocus={autoFocus && (hidePasskey || !passkey.ready)}
                onEnter={handlePasswordSubmit}
            />
            {submitLabel && (
                <Button
                    variant="primary"
                    size="sm"
                    fullWidth
                    disabled={!password || loading || disabled}
                    onClick={handlePasswordSubmit}
                    class="u-mt-3"
                >
                    {loading ? (submitLoadingLabel ?? submitLabel) : submitLabel}
                </Button>
            )}
        </div>
    );
}
