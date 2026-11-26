/**
 * Popup screen: Settings — DisplayViewmode.
 */
import { useState, useEffect } from 'preact/hooks';
import { Header } from '../../components/Header';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { showViewModeShortcut, setShowViewModeShortcut } from '../../lib/store';
import { canUseSidePanelApi, readUiMode, switchUiMode } from '../../lib/ui-mode';
import type { UiMode } from '../../../shared/messages';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

import { ListRowButton, RadioGroup, RadioRow } from '../../components/SurfaceButton';
export function SettingsDisplayViewmode() {
    const { t } = useTranslation('settings');
    const [mode, setMode] = useState<UiMode>('popup');
    const [savingMode, setSavingMode] = useState<UiMode | null>(null);

    useEffect(() => {
        if (!canUseSidePanelApi()) return;
        void (async () => {
            try {
                setMode(await readUiMode());
            } catch (err) {
                debug('[SettingsDisplayViewmode]', 'read ui mode failed', errDetail(err));
            }
        })();
    }, []);

    const applyMode = async (nextMode: UiMode) => {
        if (nextMode === mode || savingMode) return;
        setSavingMode(nextMode);
        try {
            const result = await switchUiMode(nextMode);
            setMode(result.mode);
        } catch (err) {
            debug('[SettingsViewmode]', 'set UI mode failed', errDetail(err));
        } finally {
            setSavingMode(null);
        }
    };

    return (
        <div class="screen-body">
            <Header title={t('viewmode.title')} />
            <div class="screen-content">
                {!canUseSidePanelApi() && (
                    <div class="u-text-sm u-color-3 u-lh-relaxed">{t('viewmode.notSupported')}</div>
                )}

                {canUseSidePanelApi() && (
                    <>
                        <div class="u-text-sm u-color-2 u-lh-relaxed">{t('viewmode.description')}</div>

                        <RadioGroup class="list-group" aria-label={t('viewmode.title')}>
                            <RadioRow
                                onClick={() => applyMode('sidepanel')}
                                selected={mode === 'sidepanel'}
                                disabled={savingMode !== null}
                            >
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="account-label">{t('viewmode.modern')}</div>
                                    <div class="option-desc">{t('viewmode.modernDesc')}</div>
                                </div>
                            </RadioRow>

                            <RadioRow
                                onClick={() => applyMode('popup')}
                                selected={mode === 'popup'}
                                disabled={savingMode !== null}
                            >
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="account-label">{t('viewmode.legacy')}</div>
                                    <div class="option-desc">{t('viewmode.legacyDesc')}</div>
                                </div>
                            </RadioRow>
                        </RadioGroup>
                    </>
                )}

                {canUseSidePanelApi() && (
                    <ListRowButton
                        onClick={() => setShowViewModeShortcut(!showViewModeShortcut.value)}
                        role="switch"
                        aria-checked={showViewModeShortcut.value}
                    >
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('viewmode.showShortcut')}</div>
                            <div class="option-desc">{t('viewmode.showShortcutDesc')}</div>
                        </div>
                        <ToggleSwitch checked={showViewModeShortcut.value} />
                    </ListRowButton>
                )}
            </div>
        </div>
    );
}
