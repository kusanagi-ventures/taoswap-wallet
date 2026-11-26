import { SunIcon, MoonIcon, MonitorIcon } from './icons';
import { type ThemePreference, usesDarkThemeIcon } from '../lib/theme';

interface ThemeIconProps {
    theme: ThemePreference;
    size?: number;
}

/** Renders the glyph that represents the active theme preference for quick-toggle controls. */
export function ThemeIcon({ theme, size = 16 }: ThemeIconProps) {
    if (theme === 'light') return <SunIcon size={size} />;
    if (usesDarkThemeIcon(theme)) return <MoonIcon size={size} />;
    return <MonitorIcon size={size} />;
}
