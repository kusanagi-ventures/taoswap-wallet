/**
 * Reusable popup/approval UI: AuthConfirm.
 */
import { useState, useEffect, useLayoutEffect, useRef } from 'preact/hooks';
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
import { lastPromptClosedItsWindow, markPromptUp } from '../lib/passkey-offer';
import { isSidePanelSurface } from '../lib/ui-mode';
import { usePasskeyReady } from '../lib/usePasskeyReady';
import {
    SHAKE_DURATION_MS,
    PASSKEY_AUTH_TIMEOUT_MS,
    AUTHENTICATOR_TYPE,
    passkeyMethodName,
} from '../../shared/constants';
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
    /** Overrides default "Confirm with Touch ID" (e.g. delayed proxy announce). */
    passkeyButtonLabel?: string | ((method: string) => string);
    /** Asks for the passkey without a press, once: for a window that the user has just opened. */
    autoStart?: boolean;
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
    autoStart = false,
    disabled = false,
    hidePasskey = false,
    submitLabel,
    submitLoadingLabel,
}: AuthConfirmProps) {
    const { t } = useTranslation('auth');
    const resolvedPlaceholder = placeholder ?? t('defaultPlaceholder');
    const passkey = usePasskeyReady();
    const method = passkeyMethodName(passkey.authenticatorType);
    const resolvedPasskeyLabel =
        typeof passkeyButtonLabel === 'function'
            ? passkeyButtonLabel(method)
            : (passkeyButtonLabel ?? t('defaultPasskeyLabel', { method }));
    const [passkeyLoading, setPasskeyLoading] = useState(false);
    const [localError, setLocalError] = useState('');
    const [shaking, setShaking] = useState(false);
    const [countdown, setCountdown] = useState(0);
    const [turnedDown, setTurnedDown] = useState(false);
    const autoStarted = useRef(false);

    // A key can answer minutes later, beside a window that went on: it confirms what is shown then, or nothing at all.
    const shown = useRef({ onAuth, isHeld: false });
    shown.current = { onAuth, isHeld: loading || disabled };
    const pendingAsk = useRef<symbol | null>(null);
    const giveUp = () => {
        if (!pendingAsk.current) return;
        pendingAsk.current = null;
        abortPendingPasskey();
    };
    useEffect(
        () => () => {
            pendingAsk.current = null;
            abortPendingPasskey();
        },
        [],
    );
    // Sent meanwhile by the button of the screen.
    useLayoutEffect(() => {
        if (loading) giveUp();
    }, [loading]);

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
        giveUp();
        setLocalError('');
        onAuth({ password });
    };

    const handlePasskey = async (byItself = false) => {
        if (!passkey.credentialId || !passkey.prfSalt || passkeyLoading || loading || disabled) return;
        setPasskeyLoading(true);
        setCountdown(isCrossPlatform && canRouteToWebAuthnTab() ? 0 : Math.ceil(PASSKEY_AUTH_TIMEOUT_MS / 1000));
        setLocalError('');
        if (byItself) markPromptUp(true);
        const ask = Symbol('ask');
        pendingAsk.current = ask;
        try {
            const salt = fromBase64(passkey.prfSalt!);
            const prfOutput = await getPasskeyPrfKey(
                passkey.credentialId!,
                salt,
                passkey.authenticatorType ?? undefined,
            );
            if (pendingAsk.current !== ask) return;
            pendingAsk.current = null;
            if (!shown.current.isHeld) shown.current.onAuth({ passkeyPrfOutput: toBase64(prfOutput) });
        } catch (err) {
            debug('[AuthConfirm]', 'getPasskeyPrfKey failed', errDetail(err));
            if (pendingAsk.current !== ask) return;
            pendingAsk.current = null;
            setTurnedDown(true);
            if (byItself || isPasskeyDismissed(err)) {
                setLocalError('');
            } else {
                setLocalError((err as Error).message || t('passkeyFailed'));
            }
        } finally {
            markPromptUp(false);
            setPasskeyLoading(false);
            setCountdown(0);
        }
    };

    const typed = password !== '';
    useEffect(() => {
        if (typed) autoStarted.current = true;
        // A security key is not at hand as a finger is, and the side panel opens a tab for it.
        if (!autoStart || !showPasskey || isCrossPlatform) return;
        const start = () => {
            // The side panel opens without the focus: waiting for it would ask as the user goes to type.
            if (autoStarted.current || !(document.hasFocus() || isSidePanelSurface())) return;
            autoStarted.current = true;
            // Asking again by itself could close this window as it closed the last one.
            if (!lastPromptClosedItsWindow()) void handlePasskey(true);
        };
        start();
        window.addEventListener('focus', start);
        return () => window.removeEventListener('focus', start);
    }, [autoStart, showPasskey, isCrossPlatform, typed]);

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
                autoFocus={autoFocus && (hidePasskey || !passkey.ready || turnedDown)}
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
