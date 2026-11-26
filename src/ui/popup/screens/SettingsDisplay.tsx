/**
 * Popup screen: Settings — Display.
 */
import { useState, useEffect } from 'preact/hooks';
import { push } from '../../lib/navigate';
import { walletState, showSwapTab, setShowSwapTab, showPendingTab, setShowPendingTab } from '../../lib/store';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { Header } from '../../components/Header';
import { ChevronRightIcon } from '../../components/icons';
import { canUseSidePanelApi, readUiMode } from '../../lib/ui-mode';
import {
    type ThemePreference,
    getStoredThemePreference,
    getThemeLabel,
    isHiddenThemePreference,
} from '../../lib/theme';
import { getCurrencyDisplayName } from '../../../shared/utils';
import type { UiMode } from '../../../shared/messages';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { SUPPORTED_LANGUAGES } from '../../../i18n/languages';

import { ListRowButton } from '../../components/SurfaceButton';
export function SettingsDisplay() {
    const { t, language } = useTranslation('settings');
    const [mode, setMode] = useState<UiMode>('popup');
    const [theme, setTheme] = useState<ThemePreference>('system');
    const currentLangNative = SUPPORTED_LANGUAGES.find((l) => l.code === language)?.nativeLabel ?? 'English';

    useEffect(() => {
        if (!canUseSidePanelApi()) return;
        void (async () => {
            try {
                setMode(await readUiMode());
            } catch (err) {
                debug('[SettingsDisplay]', 'read ui mode failed', errDetail(err));
            }
        })();
    }, []);

    useEffect(() => {
        void (async () => {
            const savedTheme = await getStoredThemePreference();
            setTheme(savedTheme);
        })();
    }, []);

    const viewModeDesc = canUseSidePanelApi()
        ? mode === 'sidepanel'
            ? t('display.viewModeSidePanel')
            : t('display.viewModePopup')
        : t('display.viewModeNotSupported');

    const themeDesc = isHiddenThemePreference(theme)
        ? t('display.themeSelected', { name: getThemeLabel(theme) })
        : (['system', 'dark', 'light'] as const)
              .map((preference) =>
                  preference === theme
                      ? t('display.themeSelected', { name: getThemeLabel(preference) })
                      : getThemeLabel(preference),
              )
              .join(', ');

    return (
        <div class="screen-body">
            <Header title={t('display.title')} />
            <div class="screen-content">
                <div class="list-group">
                    <ListRowButton onClick={() => push('settings-display-theme')}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('display.theme')}</div>
                            <div class="option-desc">{themeDesc}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>

                    <ListRowButton onClick={() => push('settings-display-viewmode')}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('display.viewMode')}</div>
                            <div class="option-desc">{viewModeDesc}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>

                    <ListRowButton onClick={() => push('settings-display-language')}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('display.language')}</div>
                            <div class="option-desc">{currentLangNative}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>

                    <ListRowButton onClick={() => push('settings-display-currency')}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('display.currency')}</div>
                            <div class="option-desc">
                                {getCurrencyDisplayName(walletState.value.fiatCurrency)} (
                                {walletState.value.fiatCurrency.toUpperCase()})
                            </div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>

                    <ListRowButton
                        type="button"
                        onClick={() => setShowSwapTab(!showSwapTab.value)}
                        role="switch"
                        aria-checked={showSwapTab.value}
                    >
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('display.showSwapTab')}</div>
                            <div class="option-desc">{t('display.showSwapTabDesc')}</div>
                        </div>
                        <ToggleSwitch checked={showSwapTab.value} />
                    </ListRowButton>

                    <ListRowButton
                        type="button"
                        onClick={() => setShowPendingTab(!showPendingTab.value)}
                        role="switch"
                        aria-checked={showPendingTab.value}
                    >
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('display.showPendingTab')}</div>
                            <div class="option-desc">{t('display.showPendingTabDesc')}</div>
                        </div>
                        <ToggleSwitch checked={showPendingTab.value} />
                    </ListRowButton>
                </div>
            </div>
        </div>
    );
}
