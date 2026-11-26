// @vitest-environment jsdom

import { signal } from '@preact/signals';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';

const showViewModeShortcutSig = signal(true);
const { readUiModeMock, switchUiModeMock, setShowViewModeShortcutMock } = vi.hoisted(() => ({
    readUiModeMock: vi.fn(),
    switchUiModeMock: vi.fn(),
    setShowViewModeShortcutMock: vi.fn(),
}));

vi.mock('../../../lib/ui-mode', () => ({
    canUseSidePanelApi: () => true,
    readUiMode: (...args: unknown[]) => readUiModeMock(...args),
    switchUiMode: (...args: unknown[]) => switchUiModeMock(...args),
}));
vi.mock('../../../lib/store', () => ({
    showViewModeShortcut: showViewModeShortcutSig,
    setShowViewModeShortcut: (...args: unknown[]) => setShowViewModeShortcutMock(...args),
}));
vi.mock('../../../components/Header', () => ({
    Header: ({ title }: { title: string }) => <div>{title}</div>,
}));
vi.mock('../../../components/ToggleSwitch', () => ({
    ToggleSwitch: ({ checked }: { checked: boolean }) => <span data-checked={checked} />,
}));

let SettingsDisplayViewmode: typeof import('../SettingsDisplayViewmode').SettingsDisplayViewmode;

beforeAll(async () => {
    await initLanguage();
    ({ SettingsDisplayViewmode } = await import('../SettingsDisplayViewmode'));
});

beforeEach(() => {
    readUiModeMock.mockReset().mockResolvedValue('popup');
    switchUiModeMock.mockReset().mockResolvedValue({ mode: 'sidepanel' });
    setShowViewModeShortcutMock.mockReset();
});

afterEach(cleanup);

describe('SettingsDisplayViewmode', () => {
    it('keeps view choices named and switches only to the arrow-selected mode', async () => {
        render(<SettingsDisplayViewmode />);

        await screen.findByRole('radiogroup', { name: 'View mode' });
        await waitFor(() =>
            expect(screen.getByRole('radio', { name: /Legacy view/ }).getAttribute('aria-checked')).toBe('true'),
        );
        fireEvent.keyDown(screen.getByRole('radio', { name: /Legacy view/ }), { key: 'ArrowLeft' });

        await waitFor(() => expect(switchUiModeMock).toHaveBeenCalledExactlyOnceWith('sidepanel'));
        expect(setShowViewModeShortcutMock).not.toHaveBeenCalled();
    });
});
