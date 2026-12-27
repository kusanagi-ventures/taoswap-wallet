/**
 * Popup screen: Welcome.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { push } from '../../lib/navigate';
import { webext } from '../../../platform/browser';
import { canUseSidePanelApi, isTabSurface, readUiMode, switchUiMode } from '../../lib/ui-mode';
import {
    PlusIcon,
    DownloadIcon,
    RestoreBackupIcon,
    SidePanelIcon,
    PopupWindowIcon,
    LedgerIcon,
    VaultIcon,
    GlobeIcon,
    ICON_LG,
} from '../../components/icons';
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
import { clearOnboarding, startOnboarding } from '../lib/onboardingFlow';
import { APP_VERSION } from '../../../shared/constants';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { setLanguage } from '../../../i18n/index';
import { SUPPORTED_LANGUAGES } from '../../../i18n/languages';
import { TOUR_TARGETS } from '../../tour/tourTargets';
import { setProductTourSuppressed } from '../../tour/tourSuppression';
import { MenuItemButton, MenuSurface } from '../../components/Menu';
import { Button } from '../../components/ui';

const iconUrl = webext.runtime.getURL('icons/icon-128.png');

export function Welcome() {
    const { t, language } = useTranslation('welcome');
    const [mode, setMode] = useState<UiMode>('popup');
    const [switching, setSwitching] = useState(false);
    const [theme, setTheme] = useState<ThemePreference>('dark');
    const [langOpen, setLangOpen] = useState(false);
    const [hint, setHint] = useState<string | null>(null);
    const langRef = useRef<HTMLDivElement>(null);
    const canSwitchView = canUseSidePanelApi() && !isTabSurface();
    const modeLabel = mode === 'sidepanel' ? t('viewSidePanel') : t('viewPopup');
    const themeLabel = getThemeLabel(theme);
    const currentLangLabel = SUPPORTED_LANGUAGES.find((l) => l.code === language)?.code.toUpperCase() ?? 'EN';

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (langRef.current && !langRef.current.contains(e.target as Node)) {
                setLangOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => {
        setProductTourSuppressed(langOpen);
        return () => setProductTourSuppressed(false);
    }, [langOpen]);

    const handleLanguageChange = (code: string) => {
        setLanguage(code);
        setLangOpen(false);
    };

    useEffect(() => {
        clearOnboarding();
        void (async () => {
            try {
                const savedTheme = await getStoredThemePreference();
                setTheme(savedTheme);
            } catch (err) {
                debug('[Welcome]', 'read theme preference failed', errDetail(err));
            }
        })();
        if (!canSwitchView) return;
        void (async () => {
            try {
                setMode(await readUiMode());
            } catch (err) {
                debug('[Welcome]', 'read ui mode failed', errDetail(err));
            }
        })();
    }, [canSwitchView]);

    const startCreateFlow = () => {
        clearOnboarding();
        startOnboarding('create');
        push('create-password');
    };

    const startImportFlow = () => {
        clearOnboarding();
        startOnboarding('import');
        push('create-password');
    };

    const startLedgerFlow = () => {
        clearOnboarding();
        startOnboarding('ledger');
        push('create-password');
    };

    const startVaultFlow = () => {
        clearOnboarding();
        startOnboarding('vault');
        push('create-password');
    };

    const toggleViewMode = async () => {
        if (!canSwitchView || switching) return;
        const nextMode: UiMode = mode === 'sidepanel' ? 'popup' : 'sidepanel';
        setSwitching(true);
        try {
            const result = await switchUiMode(nextMode);
            setMode(result.mode);
        } catch (err) {
            debug('[Welcome]', 'toggle view mode failed', errDetail(err));
        } finally {
            setSwitching(false);
        }
    };

    const cycleTheme = async () => {
        const next = getNextQuickTheme(theme);
        try {
            await setThemePreference(next);
            setTheme(next);
        } catch (err) {
            debug('[Welcome]', 'cycle theme failed', errDetail(err));
        }
    };

    const hintProps = (text: string) => ({
        onMouseEnter: () => setHint(text),
        onMouseLeave: () => setHint(null),
        onFocus: () => setHint(text),
        onBlur: () => setHint(null),
    });

    return (
        <div class="welcome-screen">
            <ParticleNetwork />
            {/* Top: logo + title + toggles */}
            <div
                class="u-relative u-flex-col u-items-center u-text-center u-gap-4 u-flex-shrink-0 u-z-above"
                style={langOpen ? { zIndex: 10 } : undefined}
            >
                <div
                    class="u-absolute u-flex-col u-items-end"
                    style={{ top: 0, right: 0 }}
                    data-tour-id={TOUR_TARGETS.firstLaunch.preferences}
                >
                    {canSwitchView && (
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void toggleViewMode()}
                            disabled={switching}
                            class="welcome-view-toggle"
                        >
                            <span class="welcome-view-toggle-label">{modeLabel}</span>
                            <span class="welcome-view-toggle-icon">
                                {mode === 'sidepanel' ? <SidePanelIcon size={18} /> : <PopupWindowIcon size={18} />}
                            </span>
                        </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => void cycleTheme()} class="welcome-view-toggle">
                        <span class="welcome-view-toggle-label">{themeLabel}</span>
                        <span class="welcome-view-toggle-icon">
                            <ThemeIcon theme={theme} size={18} />
                        </span>
                    </Button>
                    <div
                        ref={langRef}
                        class="u-relative"
                        // MenuSurface only hears keys pressed inside itself; Escape on the still-
                        // focused trigger must also close. Fires at most once per press: the
                        // surface's own Escape handling marks the event defaultPrevented.
                        onKeyDown={(e) => {
                            if (e.key !== 'Escape' || e.defaultPrevented || !langOpen) return;
                            e.preventDefault();
                            setLangOpen(false);
                        }}
                    >
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setLangOpen(!langOpen)}
                            class="welcome-view-toggle"
                        >
                            <span class="welcome-view-toggle-label">{currentLangLabel}</span>
                            <span class="welcome-view-toggle-icon">
                                <GlobeIcon size={18} />
                            </span>
                        </Button>
                        {langOpen && (
                            <MenuSurface
                                role="menu"
                                class="welcome-lang-dropdown"
                                onDismiss={() => {
                                    setLangOpen(false);
                                    langRef.current?.querySelector('button')?.focus();
                                }}
                            >
                                {SUPPORTED_LANGUAGES.map((lang) => (
                                    <MenuItemButton
                                        key={lang.code}
                                        role="menuitemradio"
                                        selected={lang.code === language}
                                        class="welcome-lang-dropdown__item"
                                        onClick={() => handleLanguageChange(lang.code)}
                                    >
                                        {lang.nativeLabel}
                                    </MenuItemButton>
                                ))}
                            </MenuSurface>
                        )}
                    </div>
                </div>

                <img src={iconUrl} alt="Taoswap Wallet" width={72} height={72} class="u-r-lg" />
                <div>
                    <h1 class="u-text-lg u-role-primary u-mb-1">{t('title')}</h1>
                    <p class="u-text-sm u-color-3">{t('subtitle')}</p>
                </div>
            </div>

            {/* Center: action buttons + hint */}
            <div class="u-flex-1 u-flex-col u-items-center u-justify-center u-relative u-z-above">
                <div class="u-flex-col u-gap-3 u-w-full">
                    <Button
                        onClick={startCreateFlow}
                        class="welcome-action"
                        data-tour-id={TOUR_TARGETS.firstLaunch.createWallet}
                        {...hintProps(t('createDescription'))}
                    >
                        <PlusIcon size={ICON_LG} class="welcome-action__icon" />
                        <span>{t('createWallet')}</span>
                    </Button>

                    <Button
                        variant="secondary"
                        onClick={startImportFlow}
                        class="welcome-action"
                        data-tour-id={TOUR_TARGETS.firstLaunch.importWallet}
                        {...hintProps(t('importDescription'))}
                    >
                        <DownloadIcon size={ICON_LG} class="welcome-action__icon" />
                        <span>{t('importWallet')}</span>
                    </Button>

                    <div
                        class="welcome-tour-action-group u-flex-col u-gap-3"
                        data-tour-id={TOUR_TARGETS.firstLaunch.externalSigners}
                    >
                        <Button
                            variant="ledger"
                            onClick={startLedgerFlow}
                            class="welcome-action"
                            {...hintProps(t('ledgerDescription'))}
                        >
                            <LedgerIcon size={ICON_LG} class="welcome-action__icon" />
                            <span>{t('connectLedger')}</span>
                        </Button>

                        <Button
                            variant="vault"
                            onClick={startVaultFlow}
                            class="welcome-action"
                            {...hintProps(t('vaultDescription'))}
                        >
                            <VaultIcon size={ICON_LG} class="welcome-action__icon" />
                            <span>{t('connectVault')}</span>
                        </Button>
                    </div>
                </div>
                <div class="welcome-hint-area">
                    <span class={`welcome-hint${hint ? ' welcome-hint--visible' : ''}`}>{hint}</span>
                </div>
            </div>

            {/* Bottom: restore + disclaimer */}
            <div class="u-flex-col u-items-center u-flex-shrink-0 u-relative u-z-above">
                <Button
                    variant="ghost"
                    onClick={() => push('restore-backup')}
                    class="welcome-action"
                    data-tour-id={TOUR_TARGETS.firstLaunch.restoreBackup}
                    {...hintProps(t('restoreDescription'))}
                >
                    <RestoreBackupIcon size={ICON_LG} class="welcome-action__icon" />
                    <span>{t('restoreBackup')}</span>
                </Button>
                <div class="u-text-xs u-color-3 u-text-center u-lh-normal u-mt-3">
                    <p class="u-m-0">
                        {t('disclaimer')}
                        <br />
                        {t('disclaimerStorage')}
                    </p>
                    <p class="u-color-4 u-mt-1">v{APP_VERSION}</p>
                </div>
            </div>
        </div>
    );
}
