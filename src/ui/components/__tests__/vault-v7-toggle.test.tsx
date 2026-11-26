// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';

const isVaultV7EnabledMock = vi.fn<() => Promise<boolean>>(async () => false);
const setVaultV7EnabledMock = vi.fn<(enabled: boolean) => Promise<void>>(async () => undefined);

vi.mock('../../../shared/vault-settings', () => ({
    isVaultV7Enabled: () => isVaultV7EnabledMock(),
    setVaultV7Enabled: (enabled: boolean) => setVaultV7EnabledMock(enabled),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    error: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
    catchDebug: vi.fn((_t: string, _m: string, fallback?: (e: unknown) => void) => (e: unknown) => {
        fallback?.(e);
    }),
}));

import { VaultV7Toggle } from '../VaultV7Toggle';

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

describe('VaultV7Toggle', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isVaultV7EnabledMock.mockResolvedValue(false);
    });

    it('renders toggle with correct label', async () => {
        render(<VaultV7Toggle />);
        await waitFor(() => {
            expect(screen.getByText('I HAVE POLKADOT VAULT \u2265 v7.0')).toBeDefined();
        });
    });

    it('toggle is off by default', async () => {
        render(<VaultV7Toggle />);
        await waitFor(() => {
            const toggle = screen.getByRole('switch');
            expect(toggle.getAttribute('aria-checked')).toBe('false');
        });
    });

    it('toggle reflects stored true value', async () => {
        isVaultV7EnabledMock.mockResolvedValue(true);
        render(<VaultV7Toggle />);
        await waitFor(() => {
            const toggle = screen.getByRole('switch');
            expect(toggle.getAttribute('aria-checked')).toBe('true');
        });
    });

    it('calls setVaultV7Enabled(true) on click', async () => {
        render(<VaultV7Toggle />);
        await waitFor(() => {
            expect(screen.getByRole('switch')).toBeDefined();
        });
        fireEvent.click(screen.getByRole('switch'));
        expect(setVaultV7EnabledMock).toHaveBeenCalledWith(true);
    });

    it('calls setVaultV7Enabled(false) when toggling off', async () => {
        isVaultV7EnabledMock.mockResolvedValue(true);
        render(<VaultV7Toggle />);
        await waitFor(() => {
            const toggle = screen.getByRole('switch');
            expect(toggle.getAttribute('aria-checked')).toBe('true');
        });
        fireEvent.click(screen.getByRole('switch'));
        expect(setVaultV7EnabledMock).toHaveBeenCalledWith(false);
    });

    it('calls onChange callback after successful save', async () => {
        const onChange = vi.fn();
        render(<VaultV7Toggle onChange={onChange} />);
        await waitFor(() => {
            expect(screen.getByRole('switch')).toBeDefined();
        });
        fireEvent.click(screen.getByRole('switch'));
        await waitFor(() => {
            expect(onChange).toHaveBeenCalledWith(true);
        });
    });

    it('reverts toggle on save failure and does not call onChange', async () => {
        setVaultV7EnabledMock.mockRejectedValueOnce(new Error('save failed'));
        const onChange = vi.fn();
        render(<VaultV7Toggle onChange={onChange} />);
        await waitFor(() => {
            expect(screen.getByRole('switch')).toBeDefined();
        });
        fireEvent.click(screen.getByRole('switch'));
        await waitFor(() => {
            const toggle = screen.getByRole('switch');
            expect(toggle.getAttribute('aria-checked')).toBe('false');
        });
        expect(onChange).not.toHaveBeenCalled();
    });
});
