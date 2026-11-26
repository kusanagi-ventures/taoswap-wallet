/** Behavioral tests for the theme selector and its hidden-theme unlock gesture. */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../../i18n';
import { SettingsDisplayTheme } from '../SettingsDisplayTheme';

const { setThemePreferenceMock, getStoredThemePreferenceMock } = vi.hoisted(() => ({
    setThemePreferenceMock: vi.fn().mockResolvedValue(undefined),
    getStoredThemePreferenceMock: vi.fn().mockResolvedValue('dark'),
}));

vi.mock('../../../lib/theme', async () => {
    const actual = await vi.importActual<typeof import('../../../lib/theme')>('../../../lib/theme');
    return {
        ...actual,
        getStoredThemePreference: (...args: unknown[]) => getStoredThemePreferenceMock(...args),
        setThemePreference: (...args: unknown[]) => setThemePreferenceMock(...args),
    };
});

vi.mock('../../../components/Header', () => ({
    Header: ({ title, onTitleClick }: { title: string; onTitleClick?: () => void }) => (
        <div data-testid="header">
            <span data-testid="header-title" onClick={onTitleClick}>
                {title}
            </span>
        </div>
    ),
}));

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    vi.useFakeTimers();
    setThemePreferenceMock.mockReset().mockResolvedValue(undefined);
    getStoredThemePreferenceMock.mockReset().mockResolvedValue('dark');
});

afterEach(() => {
    vi.useRealTimers();
    cleanup();
});

function clickTitle(count: number) {
    const title = screen.getByTestId('header-title');
    for (let index = 0; index < count; index += 1) fireEvent.click(title);
}

describe('SettingsDisplayTheme', () => {
    it('keeps hidden themes unavailable before the unlock gesture', async () => {
        render(<SettingsDisplayTheme />);
        await waitFor(() => expect(screen.getByText('Dark')).toBeDefined());

        expect(screen.queryByText('Deep Subnet')).toBeNull();
        expect(screen.queryByText('Rich')).toBeNull();
    });

    it('reveals both hidden themes after five title clicks inside the unlock window', async () => {
        render(<SettingsDisplayTheme />);
        await waitFor(() => expect(screen.getByText('Dark')).toBeDefined());

        clickTitle(5);

        expect(screen.getByText('Deep Subnet')).toBeDefined();
        expect(screen.getByText('Rich')).toBeDefined();
    });

    it('keeps hidden themes unavailable below the click threshold', async () => {
        render(<SettingsDisplayTheme />);
        await waitFor(() => expect(screen.getByText('Dark')).toBeDefined());

        clickTitle(4);

        expect(screen.queryByText('Deep Subnet')).toBeNull();
        expect(screen.queryByText('Rich')).toBeNull();
    });

    it('resets the gesture when the unlock window expires', async () => {
        render(<SettingsDisplayTheme />);
        await waitFor(() => expect(screen.getByText('Dark')).toBeDefined());

        clickTitle(3);
        vi.advanceTimersByTime(2001);
        clickTitle(2);

        expect(screen.queryByText('Deep Subnet')).toBeNull();
        expect(screen.queryByText('Rich')).toBeNull();
    });

    it.each([
        ['deep-subnet', 'Deep Subnet'],
        ['rich', 'Rich'],
    ] as const)('keeps a stored %s theme available and selected', async (storedTheme, label) => {
        getStoredThemePreferenceMock.mockResolvedValue(storedTheme);
        render(<SettingsDisplayTheme />);

        const option = await screen.findByText(label);

        expect(option.closest('button')?.getAttribute('aria-checked')).toBe('true');
        expect(screen.getByText('Deep Subnet')).toBeDefined();
        expect(screen.getByText('Rich')).toBeDefined();
    });

    it.each([
        ['deep-subnet', 'Deep Subnet'],
        ['rich', 'Rich'],
    ] as const)('persists the unlocked %s theme when selected', async (theme, label) => {
        render(<SettingsDisplayTheme />);
        await waitFor(() => expect(screen.getByText('Dark')).toBeDefined());
        clickTitle(5);

        fireEvent.click(screen.getByText(label).closest('button')!);

        await waitFor(() => expect(setThemePreferenceMock).toHaveBeenCalledWith(theme));
    });

    it('keeps themes in one named group and persists only the arrow-selected theme', async () => {
        render(<SettingsDisplayTheme />);

        const group = screen.getByRole('radiogroup', { name: 'Theme' });
        await waitFor(() =>
            expect(screen.getByRole('radio', { name: /Dark/ }).getAttribute('aria-checked')).toBe('true'),
        );
        const options = screen.getAllByRole('radio');
        expect(options.filter((option) => option.getAttribute('aria-checked') === 'true')).toHaveLength(1);
        expect(options.filter((option) => option.tabIndex === 0)).toHaveLength(1);

        fireEvent.keyDown(screen.getByRole('radio', { name: /Dark/ }), { key: 'ArrowRight' });

        await waitFor(() => expect(setThemePreferenceMock).toHaveBeenCalledExactlyOnceWith('light'));
        expect(group.contains(document.activeElement)).toBe(true);
    });
});
