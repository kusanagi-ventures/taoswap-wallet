/**
 * Quick Controls sheet — network info, balance visibility, theme, view mode, lock.
 *
 * Opened from the MoreVerticalIcon trigger on the Home screen.
 * Each open re-mounts (BottomSheet returns null when closed),
 * so useEffect loaders always fetch fresh data.
 */
import { useState, useEffect, useMemo } from 'preact/hooks';
import {
    EyeIcon,
    EyeOffIcon,
    LockIcon,
    CodeBracketsIcon,
    PopupWindowIcon,
    SidePanelIcon,
    ClockIcon,
    SettingsGearIcon,
} from './icons';
import {
    walletState,
    showBalances,
    toggleShowBalances,
    showThemeShortcut,
    showViewModeShortcut,
    showPendingTab,
    pendingBadgeCount,
} from '../lib/store';
import { sendMessage } from '../lib/api';
import { openFromHome, push, switchTab } from '../lib/navigate';
import { formatFiat } from '../lib/format';
import {
    type ThemePreference,
    getNextQuickTheme,
    getStoredThemePreference,
    getThemeLabel,
    setThemePreference,
} from '../lib/theme';
import { canUseSidePanelApi, isTabSurface, readUiMode, switchUiMode } from '../lib/ui-mode';
import { ThemeIcon } from './ThemeIcon';
import type { UiMode } from '../../shared/messages';
import { BottomSheet } from './BottomSheet';
import { getNetworkChainLabel, getNetworkDisplayName, FINNEY_GENESIS_HASH } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { useTranslation } from '../../i18n/useTranslation';
import { Badge } from './ui';
import { WarningCallout } from './WarningCallout';

import { ListRowButton } from './SurfaceButton';
interface QuickControlsSheetProps {
    open: boolean;
    onClose: () => void;
    onError: (message: string) => void;
}

export function QuickControlsSheet({ open, onClose, onError }: QuickControlsSheetProps) {
    const { t } = useTranslation('home');
    const state = walletState.value;
    const balancesVisible = showBalances.value;

    const [theme, setTheme] = useState<ThemePreference>('dark');
    const [uiMode, setUiMode] = useState<UiMode>('popup');
    const [modeSwitching, setModeSwitching] = useState(false);

    const canSwitchView = canUseSidePanelApi() && !isTabSurface();

    useEffect(() => {
        void (async () => {
            try {
                const saved = await getStoredThemePreference();
                setTheme(saved);
            } catch (err) {
                debug('[QuickControls]', 'load theme failed', errDetail(err));
            }
        })();
        if (canSwitchView) {
            void (async () => {
                try {
                    setUiMode(await readUiMode());
                } catch (err) {
                    debug('[QuickControls]', 'load ui mode failed', errDetail(err));
                }
            })();
        }
    }, [canSwitchView]);

    const devCountdown = useMemo(() => {
        if (!state.developerMode) return '';
        if (state.devModeAutoDisableHours === 0) return '∞';
        if (!state.devModeEnabledAt) return '';
        const elapsed = Date.now() - new Date(state.devModeEnabledAt).getTime();
        const totalMs = state.devModeAutoDisableHours * 60 * 60 * 1000;
        const remainMs = Math.max(0, totalMs - elapsed);
        if (remainMs === 0) return '';
        const totalMin = Math.ceil(remainMs / 60_000);
        const h = Math.floor(totalMin / 60);
        const m = totalMin % 60;
        return `${h}:${String(m).padStart(2, '0')}`;
    }, [state.developerMode, state.devModeAutoDisableHours, state.devModeEnabledAt]);

    const cycleTheme = async () => {
        const next = getNextQuickTheme(theme);
        try {
            await setThemePreference(next);
            setTheme(next);
        } catch (err) {
            debug('[QuickControls]', 'save theme failed', errDetail(err));
        }
    };

    const toggleViewMode = async () => {
        if (!canSwitchView || modeSwitching) return;
        const nextMode: UiMode = uiMode === 'sidepanel' ? 'popup' : 'sidepanel';
        setModeSwitching(true);
        try {
            const result = await switchUiMode(nextMode);
            setUiMode(result.mode);
        } catch (err) {
            debug('[QuickControls]', 'set ui mode failed', errDetail(err));
            onError((err as Error).message);
        } finally {
            setModeSwitching(false);
        }
    };

    const handleLock = async () => {
        try {
            await sendMessage('lock');
            const s = await sendMessage('get_state');
            walletState.value = s;
        } catch (err) {
            debug('[QuickControls]', 'lock wallet failed', errDetail(err));
            onError((err as Error).message);
        }
    };

    const chainLabel = getNetworkChainLabel(state.network.genesisHash);
    const presetLabel = getNetworkDisplayName(state.network.rpcEndpoint);
    const networkLabel = chainLabel === presetLabel ? chainLabel : `${chainLabel}: ${presetLabel}`;

    const isFinney = state.network.genesisHash === FINNEY_GENESIS_HASH;
    const subtitle =
        isFinney && state.taoPriceInFiat !== null
            ? `${networkLabel} • TAO/${state.fiatCurrency.toUpperCase()} ${formatFiat(1, state.taoPriceInFiat, state.fiatCurrency)}`
            : networkLabel;

    return (
        <BottomSheet
            open={open}
            onClose={onClose}
            title={t('quickControls.title')}
            subtitle={subtitle}
            contentClassName="quick-controls-sheet u-overflow-auto u-px-2 u-py-2 u-flex-col u-gap-2 u-flex-1 u-min-w-0 u-text-base"
        >
            {state.developerMode && devCountdown && (
                <WarningCallout
                    class="u-mb-3"
                    messages={[
                        state.devModeAutoDisableHours === 0
                            ? t('quickControls.devModeActiveNoExpiry')
                            : t('quickControls.devModeActive', { countdown: devCountdown }),
                    ]}
                />
            )}

            <div class="quick-controls-sheet__group list-group u-text-base">
                <ListRowButton onClick={toggleShowBalances} class="quick-controls-sheet__row " type="button">
                    {balancesVisible ? <EyeIcon size={16} /> : <EyeOffIcon size={16} />}
                    {balancesVisible ? t('hideBalances') : t('showBalances')}
                </ListRowButton>

                {showThemeShortcut.value && (
                    <ListRowButton onClick={() => void cycleTheme()} class="quick-controls-sheet__row " type="button">
                        <ThemeIcon theme={theme} size={16} />
                        {t('common:theme.label', { name: getThemeLabel(theme) })}
                    </ListRowButton>
                )}

                {showViewModeShortcut.value && canSwitchView && (
                    <ListRowButton
                        onClick={() => void toggleViewMode()}
                        disabled={modeSwitching}
                        class={`quick-controls-sheet__row ${modeSwitching ? ' quick-controls-sheet__row--disabled' : ''}`}
                        type="button"
                    >
                        {uiMode === 'sidepanel' ? <PopupWindowIcon size={16} /> : <SidePanelIcon size={16} />}
                        {uiMode === 'sidepanel' ? t('switchToPopup') : t('switchToSidePanel')}
                    </ListRowButton>
                )}

                {state.developerMode && (
                    <ListRowButton
                        onClick={() => {
                            onClose();
                            openFromHome(() => push('settings-developer'));
                        }}
                        class="quick-controls-sheet__row "
                        type="button"
                    >
                        <CodeBracketsIcon size={16} />
                        {t('quickControls.devModeSettings')}
                    </ListRowButton>
                )}

                {!showPendingTab.value && pendingBadgeCount.value > 0 && (
                    <ListRowButton
                        onClick={() => {
                            onClose();
                            openFromHome(() => push('announcements'));
                        }}
                        class="quick-controls-sheet__row "
                        type="button"
                    >
                        <ClockIcon size={16} />
                        {t('quickControls.pendingOperations')}
                        <div class="spacer" />
                        <Badge variant="info">{pendingBadgeCount.value}</Badge>
                    </ListRowButton>
                )}
            </div>

            <div class="quick-controls-sheet__group list-group u-text-base">
                <ListRowButton
                    onClick={() => {
                        onClose();
                        switchTab('settings');
                    }}
                    class="quick-controls-sheet__row "
                    type="button"
                >
                    <SettingsGearIcon size={16} />
                    {t('nav.settings')}
                </ListRowButton>

                <ListRowButton
                    onClick={() => void handleLock()}
                    class="quick-controls-sheet__row quick-controls-sheet__row--danger "
                    type="button"
                >
                    <LockIcon size={16} />
                    {t('lockWallet')}
                </ListRowButton>
            </div>
        </BottomSheet>
    );
}
