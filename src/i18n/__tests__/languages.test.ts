import { describe, expect, it } from 'vitest';
import { DEFAULT_LANGUAGE, isSupportedLanguage, resolveLanguage, SUPPORTED_LANGUAGES } from '../languages';

describe('SUPPORTED_LANGUAGES', () => {
    it('contains exactly 8 entries', () => {
        expect(SUPPORTED_LANGUAGES).toHaveLength(8);
    });

    it('starts with English as default', () => {
        expect(SUPPORTED_LANGUAGES[0].code).toBe('en');
    });

    it('each entry has code, label, and nativeLabel', () => {
        for (const lang of SUPPORTED_LANGUAGES) {
            expect(lang.code).toBeTruthy();
            expect(lang.label).toBeTruthy();
            expect(lang.nativeLabel).toBeTruthy();
        }
    });
});

describe('DEFAULT_LANGUAGE', () => {
    it('is "en"', () => {
        expect(DEFAULT_LANGUAGE).toBe('en');
    });
});

describe('isSupportedLanguage', () => {
    it('returns true for supported codes', () => {
        expect(isSupportedLanguage('en')).toBe(true);
        expect(isSupportedLanguage('zh')).toBe(true);
        expect(isSupportedLanguage('fr')).toBe(true);
        expect(isSupportedLanguage('pt-BR')).toBe(true);
        expect(isSupportedLanguage('ru')).toBe(true);
    });

    it('returns false for unsupported codes', () => {
        expect(isSupportedLanguage('de')).toBe(false);
        expect(isSupportedLanguage('it')).toBe(false);
        expect(isSupportedLanguage('pt')).toBe(false);
        expect(isSupportedLanguage('')).toBe(false);
    });
});

describe('resolveLanguage', () => {
    it('returns exact match for supported code', () => {
        expect(resolveLanguage('en')).toBe('en');
        expect(resolveLanguage('zh')).toBe('zh');
        expect(resolveLanguage('ko')).toBe('ko');
        expect(resolveLanguage('pt-BR')).toBe('pt-BR');
    });

    it('resolves base prefix to supported language', () => {
        expect(resolveLanguage('en-US')).toBe('en');
        expect(resolveLanguage('zh-CN')).toBe('zh');
        expect(resolveLanguage('fr-CA')).toBe('fr');
        expect(resolveLanguage('es-MX')).toBe('es');
    });

    it('resolves "pt" variants to "pt-BR"', () => {
        expect(resolveLanguage('pt')).toBe('pt-BR');
        expect(resolveLanguage('pt-PT')).toBe('pt-BR');
    });

    it('falls back to default for unsupported languages', () => {
        expect(resolveLanguage('de')).toBe('en');
        expect(resolveLanguage('it')).toBe('en');
        expect(resolveLanguage('ar')).toBe('en');
    });

    it('handles whitespace in input', () => {
        expect(resolveLanguage(' en ')).toBe('en');
    });

    it('resolves underscore-form locales (e.g. zh_CN, pt_BR)', () => {
        expect(resolveLanguage('zh_CN')).toBe('zh');
        expect(resolveLanguage('pt_BR')).toBe('pt-BR');
        expect(resolveLanguage('ko_KR')).toBe('ko');
        expect(resolveLanguage('fr_FR')).toBe('fr');
    });
});
