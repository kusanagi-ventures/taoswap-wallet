/**
 * Supported languages and resolution logic.
 * Single source of truth for language codes, labels, and matching.
 */

export interface LanguageOption {
    code: string;
    label: string;
    nativeLabel: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
    { code: 'en', label: 'English', nativeLabel: 'English' },
    { code: 'zh', label: 'Chinese', nativeLabel: '中文' },
    { code: 'ko', label: 'Korean', nativeLabel: '한국어' },
    { code: 'fr', label: 'French', nativeLabel: 'Français' },
    { code: 'es', label: 'Spanish', nativeLabel: 'Español' },
    { code: 'ja', label: 'Japanese', nativeLabel: '日本語' },
    { code: 'pt-BR', label: 'Portuguese (Brazil)', nativeLabel: 'Português (BR)' },
    { code: 'ru', label: 'Russian', nativeLabel: 'Русский' },
] as const;

export const DEFAULT_LANGUAGE = 'en';

const SUPPORTED_CODES = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));

export function isSupportedLanguage(code: string): boolean {
    return SUPPORTED_CODES.has(code);
}

/**
 * Resolve a browser/OS language tag to a supported language code.
 * Priority: exact match > base prefix match > pt->pt-BR special case > fallback.
 */
export function resolveLanguage(browserLang: string): string {
    const normalized = browserLang.trim().replace(/_/g, '-');

    if (SUPPORTED_CODES.has(normalized)) return normalized;

    const base = normalized.split('-')[0].toLowerCase();

    if (base === 'pt') return 'pt-BR';

    if (SUPPORTED_CODES.has(base)) return base;

    return DEFAULT_LANGUAGE;
}
