/**
 * Popup screen: Unlock.
 */
import { useEffect, useState } from 'preact/hooks';
import { push, replace } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { openedLocked, walletState, updateState } from '../../lib/store';
import { shouldOfferPasskey } from '../../lib/passkey-offer';
import { canUseSidePanelApi, isTabSurface, openFullView, readUiMode, switchUiMode } from '../../lib/ui-mode';
import { formatFiat } from '../../lib/format';
import { FullViewIcon, LockIcon, PopupWindowIcon, SidePanelIcon } from '../../components/icons';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { PasskeyOffer } from '../../components/PasskeyOffer';
import { Badge, TaoPrice, Tooltip } from '../../components/ui';
import { ParticleNetwork } from '../../components/ParticleNetwork';
import { ThemeIcon } from '../../components/ThemeIcon';
import {
    type ThemePreference,
    getNextQuickTheme,
    getStoredThemePreference,
    getThemeLabel,
    setThemePreference,
} from '../../lib/theme';
import type { UiMode } from '../../../shared/messages';
import { AUTH_COPY, FINNEY_GENESIS_HASH, getNetworkDisplayName } from '../../../shared/constants';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

export function Unlock() {
    const { t } = useTranslation('auth');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [lockedUntil, setLockedUntil] = useState(0);
    const [secondsLeft, setSecondsLeft] = useState(0);
    const [hidePasskey, setHidePasskey] = useState(false);
    const [mode, setMode] = useState<UiMode>('popup');
    const [switchingMode, setSwitchingMode] = useState(false);
    const [theme, setTheme] = useState<ThemePreference>('dark');
    const [offered, setOffered] = useState(false);
    const [justOpened] = useState(() => openedLocked.value);

    const state = walletState.value;
    const pendingCount = state.pendingRequests.length;
    const isFinney = state.network.genesisHash === FINNEY_GENESIS_HASH;
    const networkName = getNetworkDisplayName(state.network.rpcEndpoint);
    const canSwitchView = canUseSidePanelApi() && !isTabSurface();

    useEffect(() => {
        openedLocked.value = false;
    }, []);

    useEffect(() => {
        if (state.isLocked) setOffered(false);
    }, [state.isLocked]);

    // Opened from another window, the wallet has nothing left to ask here.
    useEffect(() => {
        if (state.hasVault && !state.isLocked && !loading && !offered) replace('home');
    }, [state.hasVault, state.isLocked, loading, offered]);

    useEffect(() => {
        void getStoredThemePreference()
            .then(setTheme)
            .catch((error) => debug('[Unlock]', 'read theme preference failed', errDetail(error)));
        if (!canSwitchView) return;
        void readUiMode()
            .then(setMode)
            .catch((error: unknown) => debug('[Unlock]', 'read ui mode failed', errDetail(error)));
    }, [canSwitchView]);

    const cycleTheme = async () => {
        const next = getNextQuickTheme(theme);
        try {
            await setThemePreference(next);
            setTheme(next);
        } catch (error) {
            debug('[Unlock]', 'change theme failed', errDetail(error));
        }
    };

    const toggleViewMode = async () => {
        if (!canSwitchView || switchingMode) return;
        setSwitchingMode(true);
        try {
            const result = await switchUiMode(mode === 'sidepanel' ? 'popup' : 'sidepanel');
            setMode(result.mode);
        } catch (error) {
            debug('[Unlock]', 'change ui mode failed', errDetail(error));
        } finally {
            setSwitchingMode(false);
        }
    };

    useEffect(() => {
        if (lockedUntil <= 0) return;
        const tick = () => {
            const remaining = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
            setSecondsLeft(remaining);
            if (remaining === 0) setLockedUntil(0);
        };
        tick();
        const id = setInterval(tick, 1000);
        return () => clearInterval(id);
    }, [lockedUntil]);

    const isThrottled = lockedUntil > 0 && secondsLeft > 0;
    const formatCountdown = (seconds: number): string =>
        seconds >= 60 ? `${Math.ceil(seconds / 60)} min` : `${seconds} s`;

    const handleAuthUnlock = async (auth: AuthResult) => {
        if (isThrottled) return;
        setLoading(true);
        setError('');
        try {
            let state;
            if (auth.passkeyPrfOutput) {
                state = await sendMessage('unlock_passkey', { prfOutput: auth.passkeyPrfOutput });
            } else if (auth.password) {
                state = await sendMessage('unlock', { password: auth.password });
            } else {
                return;
            }
            updateState(state);
            setPassword('');
            const offers = Boolean(auth.password) && (await shouldOfferPasskey(state.passkeyEnabled));
            // A lock may have fallen meanwhile: this screen is then the one to stay on.
            if (walletState.value.isLocked) return;
            if (offers) setOffered(true);
            else replace('home');
        } catch (err) {
            debug('[Unlock]', 'unlock failed', errDetail(err));
            const typed = err as { lockedUntil?: number; message?: string };
            if (typed.lockedUntil && typed.lockedUntil > Date.now()) {
                setLockedUntil(typed.lockedUntil);
                setError(AUTH_COPY.tooManyAttempts);
            } else if (auth.passkeyPrfOutput) {
                const message = typed.message || AUTH_COPY.unlockFailed;
                if (message.includes('outdated') || message.includes('not set up')) setHidePasskey(true);
                setError(message);
            } else {
                setError(AUTH_COPY.incorrectPassword);
            }
            setPassword('');
        } finally {
            setLoading(false);
        }
    };

    const waitLabel = t('unlock.wait', { countdown: formatCountdown(secondsLeft) });
    const viewToggleLabel = mode === 'sidepanel' ? t('unlock.switchToPopup') : t('unlock.switchToSidePanel');
    const themeToggleLabel = t('common:theme.label', { name: getThemeLabel(theme) });

    return (
        <div class="unlock-screen">
            <ParticleNetwork />

            <div class="unlock-screen__toolbar">
                <div class="unlock-screen__price">
                    {isFinney && state.taoPriceInFiat !== null ? (
                        <TaoPrice
                            fiatCurrency={state.fiatCurrency}
                            formattedPrice={formatFiat(1, state.taoPriceInFiat, state.fiatCurrency)!}
                        />
                    ) : !isFinney ? (
                        <Badge variant="default">{networkName}</Badge>
                    ) : null}
                </div>
                <div class="unlock-screen__tools">
                    {!isTabSurface() && (
                        <Tooltip text={t('home:openFullView')} position="bottom">
                            <button
                                type="button"
                                class="unlock-screen__tool"
                                onClick={() => void openFullView()}
                                aria-label={t('home:openFullView')}
                            >
                                <FullViewIcon size={18} />
                            </button>
                        </Tooltip>
                    )}
                    {canSwitchView && (
                        <Tooltip text={viewToggleLabel} position="bottom">
                            <button
                                type="button"
                                class="unlock-screen__tool"
                                disabled={switchingMode}
                                onClick={() => void toggleViewMode()}
                                aria-label={viewToggleLabel}
                            >
                                {mode === 'sidepanel' ? <PopupWindowIcon size={18} /> : <SidePanelIcon size={18} />}
                            </button>
                        </Tooltip>
                    )}
                    <Tooltip text={themeToggleLabel} position="bottom">
                        <button
                            type="button"
                            class="unlock-screen__tool"
                            onClick={() => void cycleTheme()}
                            aria-label={themeToggleLabel}
                        >
                            <ThemeIcon theme={theme} size={18} />
                        </button>
                    </Tooltip>
                </div>
            </div>

            <div class="unlock-screen__content">
                <div class="unlock-screen__tile" aria-hidden="true">
                    <LockIcon size={26} color="var(--accent)" />
                </div>
                <div class="approval-titleblock">
                    <h1>{t('unlock.welcomeBack')}</h1>
                    <p>{t('unlock.subtitle')}</p>
                </div>

                <AuthConfirm
                    onAuth={handleAuthUnlock}
                    password={password}
                    onPasswordChange={(value) => {
                        setPassword(value);
                        setError('');
                    }}
                    loading={loading}
                    error={error}
                    placeholder={AUTH_COPY.unlockPlaceholder}
                    disabled={isThrottled}
                    hidePasskey={hidePasskey}
                    passkeyButtonLabel={(method) => (isThrottled ? waitLabel : t('unlockPasskeyLabel', { method }))}
                    autoStart={justOpened}
                    submitLabel={isThrottled ? waitLabel : t('common:unlock')}
                    submitLoadingLabel={t('unlock.unlocking')}
                    autoFocus
                />

                {isThrottled && (
                    <p class="u-text-xs u-color-danger u-text-center">
                        {t('unlock.throttled', { countdown: formatCountdown(secondsLeft) })}
                    </p>
                )}

                <button type="button" onClick={() => push('forgot-password')} class="unlock-screen__forgot">
                    {t('unlock.forgotPassword')}
                </button>
            </div>

            <div class="unlock-screen__pending-slot">
                {pendingCount > 0 && (
                    <button
                        type="button"
                        class="unlock-screen__pending"
                        onClick={() => {
                            const first = walletState.value.pendingRequests[0];
                            if (first) void sendMessage('reopen_request', { requestId: first.id });
                        }}
                    >
                        {pendingCount !== 1
                            ? t('unlock.pendingApprovals', { count: pendingCount })
                            : t('unlock.pendingApproval', { count: pendingCount })}
                    </button>
                )}
            </div>

            {offered && <PasskeyOffer onDone={() => replace('home')} />}
        </div>
    );
}
