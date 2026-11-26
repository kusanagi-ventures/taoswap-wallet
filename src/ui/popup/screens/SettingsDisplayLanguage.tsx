/**
 * Popup screen: Settings — Display Language.
 */
import { useState } from 'preact/hooks';
import { Header } from '../../components/Header';
import { SUPPORTED_LANGUAGES } from '../../../i18n/languages';
import { setLanguage, i18n } from '../../../i18n/index';
import { useTranslation } from '../../../i18n/useTranslation';
import { RadioGroup, RadioRow } from '../../components/SurfaceButton';

export function SettingsDisplayLanguage() {
    const { t } = useTranslation('settings');
    const [activeLang, setActiveLang] = useState(() => i18n.language ?? 'en');

    const applyLanguage = (code: string) => {
        if (code === activeLang) return;
        setLanguage(code);
        setActiveLang(code);
    };

    return (
        <div class="screen-body">
            <Header title={t('display.language')} />
            <div class="screen-content">
                <RadioGroup class="list-group" aria-label={t('display.language')}>
                    {SUPPORTED_LANGUAGES.map((lang) => (
                        <RadioRow
                            key={lang.code}
                            type="button"
                            onClick={() => applyLanguage(lang.code)}
                            selected={activeLang === lang.code}
                        >
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">{lang.nativeLabel}</div>
                                <div class="option-desc">{lang.label}</div>
                            </div>
                        </RadioRow>
                    ))}
                </RadioGroup>
            </div>
        </div>
    );
}
