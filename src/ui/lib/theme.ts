/**
 * Popup client utilities: theme.
 */
import { webext } from '../../platform/browser';
import { i18n } from '../../i18n';

export type ThemePreference = 'system' | 'dark' | 'light' | 'deep-subnet' | 'rich';

export const QUICK_THEME_CYCLE = ['dark', 'light', 'system'] as const satisfies readonly ThemePreference[];
export const HIDDEN_THEME_PREFERENCES = ['deep-subnet', 'rich'] as const satisfies readonly ThemePreference[];

export const THEME_STORAGE_KEY = 'theme_preference';

const mql =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: light)')
        : null;

function normalizeThemePreference(value: unknown): ThemePreference {
    if (value === 'dark' || value === 'light' || value === 'system' || value === 'deep-subnet' || value === 'rich') {
        return value;
    }
    return 'dark';
}

export function isHiddenThemePreference(value: ThemePreference): boolean {
    return HIDDEN_THEME_PREFERENCES.some((theme) => theme === value);
}

export function getNextQuickTheme(preference: ThemePreference): ThemePreference {
    const currentIndex = QUICK_THEME_CYCLE.findIndex((theme) => theme === preference);
    return QUICK_THEME_CYCLE[(currentIndex + 1) % QUICK_THEME_CYCLE.length];
}

export function getThemeLabel(preference: ThemePreference): string {
    // Brand theme names (deep-subnet, rich) stay English; generic ones are localized.
    // Keys live in the shared `common` namespace (i18next defaultNS).
    return i18n.t(`theme.${preference}`);
}

export function usesDarkThemeIcon(preference: ThemePreference): boolean {
    return preference !== 'system' && preference !== 'light';
}

export function applyThemePreference(preference: ThemePreference): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (preference === 'system') {
        root.dataset.theme = mql?.matches ? 'light' : 'dark';
        return;
    }
    root.dataset.theme = preference;
}

export async function getStoredThemePreference(): Promise<ThemePreference> {
    const stored = await webext.storage.local.get(THEME_STORAGE_KEY);
    return normalizeThemePreference(stored[THEME_STORAGE_KEY]);
}

export async function initThemePreference(): Promise<ThemePreference> {
    const preference = await getStoredThemePreference();
    applyThemePreference(preference);
    return preference;
}

export async function setThemePreference(preference: ThemePreference): Promise<void> {
    await webext.storage.local.set({ [THEME_STORAGE_KEY]: preference });
    applyThemePreference(preference);
}

if (mql) {
    mql.addEventListener('change', async () => {
        const pref = await getStoredThemePreference();
        if (pref === 'system') applyThemePreference('system');
    });
}
