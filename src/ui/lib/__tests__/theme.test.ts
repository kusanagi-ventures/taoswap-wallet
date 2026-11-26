/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getNextQuickTheme, getThemeLabel, usesDarkThemeIcon } from '../theme';
import enCommon from '../../../i18n/locales/en/common.json';
import ruCommon from '../../../i18n/locales/ru/common.json';
import zhCommon from '../../../i18n/locales/zh/common.json';
import frCommon from '../../../i18n/locales/fr/common.json';
import esCommon from '../../../i18n/locales/es/common.json';
import jaCommon from '../../../i18n/locales/ja/common.json';
import koCommon from '../../../i18n/locales/ko/common.json';
import ptBRCommon from '../../../i18n/locales/pt-BR/common.json';

type CommonBundle = Record<string, string>;

const LOCALE_COMMON: Record<string, CommonBundle> = {
    en: enCommon,
    ru: ruCommon,
    zh: zhCommon,
    fr: frCommon,
    es: esCommon,
    ja: jaCommon,
    ko: koCommon,
    'pt-BR': ptBRCommon,
};

describe('theme metadata', () => {
    it.each([
        ['dark', 'light'],
        ['light', 'system'],
        ['system', 'dark'],
        ['deep-subnet', 'dark'],
        ['rich', 'dark'],
    ] as const)('cycles %s through the public quick-theme sequence', (current, expected) => {
        expect(getNextQuickTheme(current)).toBe(expected);
    });

    // The test harness loads only the EN bundle (see i18n/vitest-global-setup),
    // so runtime resolution is asserted in English here. Per-locale translation
    // correctness is verified against the bundled resource files below.
    it('resolves theme labels from the shared common namespace (en)', () => {
        expect(getThemeLabel('system')).toBe('System');
        expect(getThemeLabel('dark')).toBe('Dark');
        expect(getThemeLabel('light')).toBe('Light');
        // Brand theme names stay in English in every locale.
        expect(getThemeLabel('deep-subnet')).toBe('Deep Subnet');
        expect(getThemeLabel('rich')).toBe('Rich');
    });

    it('keeps hidden themes visually distinct from System', () => {
        expect(usesDarkThemeIcon('deep-subnet')).toBe(true);
        expect(usesDarkThemeIcon('rich')).toBe(true);
        expect(usesDarkThemeIcon('system')).toBe(false);
    });
});

function stubChrome(themePreference: unknown) {
    const chromeMock = {
        storage: {
            local: {
                get: vi.fn(async () => ({ theme_preference: themePreference })),
                set: vi.fn(async () => undefined),
            },
        },
    };
    vi.stubGlobal('chrome', chromeMock);
    return chromeMock;
}

async function loadThemeModule(systemIsLight = false) {
    vi.resetModules();
    vi.stubGlobal(
        'matchMedia',
        vi.fn(() => ({ matches: systemIsLight, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    return import('../theme');
}

describe('theme preference persistence', () => {
    afterEach(() => {
        document.documentElement.dataset.theme = '';
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('keeps the existing storage key and accepted dark/light/system identifiers', async () => {
        stubChrome('dark');
        const { THEME_STORAGE_KEY, getStoredThemePreference } = await loadThemeModule();

        expect(THEME_STORAGE_KEY).toBe('theme_preference');
        await expect(getStoredThemePreference()).resolves.toBe('dark');
    });

    it('persists the selected identifier and applies it to the document dataset', async () => {
        const chromeMock = stubChrome('dark');
        const { setThemePreference } = await loadThemeModule();

        await setThemePreference('light');

        expect(chromeMock.storage.local.set).toHaveBeenCalledWith({ theme_preference: 'light' });
        expect(document.documentElement.dataset.theme).toBe('light');
    });

    it('resolves System against the current media query without changing the stored identifier', async () => {
        const chromeMock = stubChrome('system');
        const { initThemePreference } = await loadThemeModule(true);

        await expect(initThemePreference()).resolves.toBe('system');
        expect(chromeMock.storage.local.get).toHaveBeenCalledWith('theme_preference');
        expect(document.documentElement.dataset.theme).toBe('light');
    });

    it('falls back to Dark for an unknown persisted value', async () => {
        stubChrome('legacy-theme');
        const { initThemePreference } = await loadThemeModule();

        await expect(initThemePreference()).resolves.toBe('dark');
        expect(document.documentElement.dataset.theme).toBe('dark');
    });
});

describe('theme localization resources', () => {
    it.each(Object.keys(LOCALE_COMMON))('%s defines every theme key and a name-interpolated label', (locale) => {
        const bundle = LOCALE_COMMON[locale];
        for (const key of ['theme.system', 'theme.dark', 'theme.light'] as const) {
            expect(bundle[key]?.length ?? 0).toBeGreaterThan(0);
        }
        expect(bundle['theme.label']).toContain('{{name}}');
    });

    it.each(Object.keys(LOCALE_COMMON))('%s keeps brand theme names in English', (locale) => {
        const bundle = LOCALE_COMMON[locale];
        expect(bundle['theme.deep-subnet']).toBe('Deep Subnet');
        expect(bundle['theme.rich']).toBe('Rich');
    });

    it.each(['ru', 'zh', 'ja', 'ko'])('%s translates generic theme names instead of copying English', (locale) => {
        const bundle = LOCALE_COMMON[locale];
        expect(bundle['theme.system']).not.toBe(enCommon['theme.system']);
        expect(bundle['theme.dark']).not.toBe(enCommon['theme.dark']);
        expect(bundle['theme.light']).not.toBe(enCommon['theme.light']);
    });
});
