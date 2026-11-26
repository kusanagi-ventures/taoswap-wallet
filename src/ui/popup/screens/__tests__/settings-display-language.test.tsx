// @vitest-environment jsdom
import { afterEach, describe, expect, it, beforeAll, beforeEach, vi } from 'vitest';
import { cleanup, render, fireEvent, screen, waitFor } from '@testing-library/preact';
import { i18n, initLanguage } from '../../../../i18n';
import { SettingsDisplayLanguage } from '../SettingsDisplayLanguage';

vi.mock('../../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: (err: unknown) => (err instanceof Error ? err.message : err),
}));

const storageMock = { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) };

beforeAll(async () => {
    vi.stubGlobal('chrome', {
        storage: { local: storageMock },
        i18n: { getUILanguage: () => 'en' },
    });
    await initLanguage();
});

afterEach(cleanup);

describe('SettingsDisplayLanguage', () => {
    beforeEach(async () => {
        await i18n.changeLanguage('en');
        storageMock.get.mockClear();
        storageMock.set.mockClear();
    });

    it('renders all 8 supported languages', () => {
        const { container } = render(<SettingsDisplayLanguage />);
        expect(container.textContent).toContain('English');
        expect(container.textContent).toContain('中文');
        expect(container.textContent).toContain('한국어');
        expect(container.textContent).toContain('Français');
        expect(container.textContent).toContain('Español');
        expect(container.textContent).toContain('日本語');
        expect(container.textContent).toContain('Português (BR)');
        expect(container.textContent).toContain('Русский');
    });

    it('marks English as active by default', () => {
        const { container } = render(<SettingsDisplayLanguage />);
        const activeOption = container.querySelector('[role="radio"][aria-checked="true"]');
        expect(activeOption).toBeTruthy();
        expect(activeOption!.textContent).toContain('English');
    });

    it('changes language on radio option click', async () => {
        const { container } = render(<SettingsDisplayLanguage />);
        const buttons = container.querySelectorAll('[role="radio"]');
        const koreanBtn = Array.from(buttons).find((b) => b.textContent?.includes('한국어'));
        expect(koreanBtn).toBeTruthy();
        fireEvent.click(koreanBtn!);
        await waitFor(() => {
            expect(storageMock.set).toHaveBeenCalledWith({ tao_wallet_language: 'ko' });
        });
    });

    it('shows Header with title "Language"', () => {
        const { container } = render(<SettingsDisplayLanguage />);
        expect(container.textContent).toContain('Language');
    });

    it('keeps languages in one named group and persists only the arrow-selected language', async () => {
        render(<SettingsDisplayLanguage />);

        const group = screen.getByRole('radiogroup', { name: 'Language' });
        const options = screen.getAllByRole('radio');
        expect(options.filter((option) => option.getAttribute('aria-checked') === 'true')).toHaveLength(1);
        expect(options.filter((option) => option.tabIndex === 0)).toHaveLength(1);

        fireEvent.keyDown(screen.getByRole('radio', { name: /English/ }), { key: 'ArrowRight' });

        await waitFor(() => expect(storageMock.set).toHaveBeenCalledExactlyOnceWith({ tao_wallet_language: 'zh' }));
        expect(group.contains(document.activeElement)).toBe(true);
    });
});
