/**
 * Preact hook for reactive translations.
 * Listens for a DOM event dispatched by setLanguage() to force re-render.
 * Also listens to chrome.storage.onChanged so other open extension surfaces
 * pick up language changes without requiring a reload.
 */
import { useEffect, useState } from 'preact/hooks';
import { i18n, LANGUAGE_CHANGED_EVENT, STORAGE_KEYS, isSupportedLanguage } from './index';

export function useTranslation(ns?: string) {
    const [lang, setLang] = useState(() => i18n.language ?? 'en');

    useEffect(() => {
        const handler = () => setLang(i18n.language);
        document.addEventListener(LANGUAGE_CHANGED_EVENT, handler);

        let storageHandler: ((changes: Record<string, chrome.storage.StorageChange>) => void) | undefined;
        if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
            storageHandler = (changes) => {
                const change = changes[STORAGE_KEYS.language];
                const newLang = change?.newValue as string | undefined;
                if (newLang && isSupportedLanguage(newLang) && newLang !== i18n.language) {
                    i18n.changeLanguage(newLang);
                    document.dispatchEvent(new Event(LANGUAGE_CHANGED_EVENT));
                }
            };
            chrome.storage.onChanged.addListener(storageHandler);
        }

        return () => {
            document.removeEventListener(LANGUAGE_CHANGED_EVENT, handler);
            if (storageHandler && typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
                chrome.storage.onChanged.removeListener(storageHandler);
            }
        };
    }, []);

    function t<T>(key: string, options: Record<string, unknown> & { returnObjects: true }): T;
    function t(key: string, options?: Record<string, unknown>): string;
    function t<T>(key: string, options?: Record<string, unknown>): T | string {
        const fullKey = ns && !key.includes(':') ? `${ns}:${key}` : key;
        const result = i18n.t(fullKey, options as never);
        if (options?.returnObjects) return result as T;
        return String(result);
    }

    return { t, language: lang };
}
