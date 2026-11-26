/**
 * Popup screen: Settings — DisplayTheme.
 */
import { useState, useEffect, useRef } from 'preact/hooks';
import { Header } from '../../components/Header';
import {
    type ThemePreference,
    getStoredThemePreference,
    getThemeLabel,
    isHiddenThemePreference,
    setThemePreference,
} from '../../lib/theme';
import { showThemeShortcut, setShowThemeShortcut } from '../../lib/store';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

import { ListRowButton, RadioGroup, RadioRow } from '../../components/SurfaceButton';
const HIDDEN_THEME_UNLOCK_CLICK_COUNT = 5;
const HIDDEN_THEME_UNLOCK_WINDOW_MS = 2000;

export function SettingsDisplayTheme() {
    const { t } = useTranslation('settings');
    const [theme, setTheme] = useState<ThemePreference>('system');
    const [savingTheme, setSavingTheme] = useState<ThemePreference | null>(null);
    const [hiddenThemesUnlocked, setHiddenThemesUnlocked] = useState(false);
    const titleClickCount = useRef(0);
    const titleClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        void (async () => {
            const savedTheme = await getStoredThemePreference();
            setTheme(savedTheme);
        })();
    }, []);

    useEffect(
        () => () => {
            if (titleClickTimer.current) clearTimeout(titleClickTimer.current);
        },
        [],
    );

    const applyTheme = async (nextTheme: ThemePreference) => {
        if (nextTheme === theme || savingTheme) return;
        setSavingTheme(nextTheme);
        try {
            await setThemePreference(nextTheme);
            setTheme(nextTheme);
        } catch (err) {
            debug('[SettingsTheme]', 'set theme preference failed', errDetail(err));
        } finally {
            setSavingTheme(null);
        }
    };

    const handleTitleClick = () => {
        titleClickCount.current += 1;
        if (titleClickTimer.current) clearTimeout(titleClickTimer.current);
        if (titleClickCount.current >= HIDDEN_THEME_UNLOCK_CLICK_COUNT) {
            setHiddenThemesUnlocked(true);
            titleClickCount.current = 0;
            titleClickTimer.current = null;
            return;
        }
        titleClickTimer.current = setTimeout(() => {
            titleClickCount.current = 0;
            titleClickTimer.current = null;
        }, HIDDEN_THEME_UNLOCK_WINDOW_MS);
    };

    const showHiddenThemes = hiddenThemesUnlocked || isHiddenThemePreference(theme);

    return (
        <div class="screen-body">
            <Header title={t('theme.title')} onTitleClick={handleTitleClick} />
            <div class="screen-content">
                <RadioGroup class="list-group" aria-label={t('theme.title')}>
                    <RadioRow
                        onClick={() => applyTheme('system')}
                        selected={theme === 'system'}
                        disabled={savingTheme !== null}
                    >
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{getThemeLabel('system')}</div>
                            <div class="option-desc">{t('theme.systemDesc')}</div>
                        </div>
                    </RadioRow>

                    <RadioRow
                        onClick={() => applyTheme('dark')}
                        selected={theme === 'dark'}
                        disabled={savingTheme !== null}
                    >
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{getThemeLabel('dark')}</div>
                            <div class="option-desc">{t('theme.darkDesc')}</div>
                        </div>
                    </RadioRow>

                    <RadioRow
                        onClick={() => applyTheme('light')}
                        selected={theme === 'light'}
                        disabled={savingTheme !== null}
                    >
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{getThemeLabel('light')}</div>
                            <div class="option-desc">{t('theme.lightDesc')}</div>
                        </div>
                    </RadioRow>

                    {showHiddenThemes && (
                        <RadioRow
                            onClick={() => applyTheme('deep-subnet')}
                            selected={theme === 'deep-subnet'}
                            disabled={savingTheme !== null}
                        >
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">{getThemeLabel('deep-subnet')}</div>
                                <div class="option-desc">{t('theme.deepSubnetDesc')}</div>
                            </div>
                        </RadioRow>
                    )}

                    {showHiddenThemes && (
                        <RadioRow
                            onClick={() => applyTheme('rich')}
                            selected={theme === 'rich'}
                            disabled={savingTheme !== null}
                        >
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">{getThemeLabel('rich')}</div>
                                <div class="option-desc">{t('theme.richDesc')}</div>
                            </div>
                        </RadioRow>
                    )}
                </RadioGroup>

                <ListRowButton
                    onClick={() => setShowThemeShortcut(!showThemeShortcut.value)}
                    role="switch"
                    aria-checked={showThemeShortcut.value}
                >
                    <div class="u-flex-1 u-min-w-0">
                        <div class="account-label">{t('theme.showShortcut')}</div>
                        <div class="option-desc">{t('theme.showShortcutDesc')}</div>
                    </div>
                    <ToggleSwitch checked={showThemeShortcut.value} />
                </ListRowButton>
            </div>
        </div>
    );
}
