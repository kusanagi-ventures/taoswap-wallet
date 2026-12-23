// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setupI18nForTests } from '../../../../i18n/test-setup';
import { makePopupState } from '../../../../test-helpers/popup-state';
import { walletState } from '../../../lib/store';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    i18n: { getUILanguage: () => 'en' },
});

const { decryptVaultMock } = vi.hoisted(() => ({ decryptVaultMock: vi.fn(async () => ({})) }));
vi.mock('../../../../domain/crypto', async (original) => ({
    ...(await original<typeof import('../../../../domain/crypto')>()),
    decryptVault: decryptVaultMock,
}));
vi.mock('../../../../shared/guards', async (original) => ({
    ...(await original<typeof import('../../../../shared/guards')>()),
    validateEncryptedVault: (vault: unknown) => vault,
}));
vi.mock('../../../lib/backup', () => ({
    parseWalletBackupFile: async () => ({ createdAt: '2026-01-01T00:00:00.000Z', accountCount: 1, vault: {} }),
}));
vi.mock('../../../lib/api', () => ({ sendMessage: vi.fn() }));

import { RestoreBackup } from '../RestoreBackup';

describe('RestoreBackup', () => {
    beforeAll(async () => {
        await setupI18nForTests();
    });
    afterEach(cleanup);

    it('opens a backup with the password it was made with, spaces around it left out as when it was made', async () => {
        walletState.value = makePopupState({ hasVault: false, isLocked: true });
        const { container } = render(<RestoreBackup />);
        const picker = container.querySelector('input[type="file"]')!;
        Object.defineProperty(picker, 'files', { value: [new File(['{}'], 'wallet.tawb')] });
        picker.dispatchEvent(new Event('change', { bubbles: true }));
        await waitFor(() => expect(container.querySelector('input[type="password"]')).not.toBeNull());
        fireEvent.input(container.querySelector('input[type="password"]')!, { target: { value: 'Abcdef1! ' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

        await waitFor(() => expect(decryptVaultMock).toHaveBeenCalledWith({}, 'Abcdef1!'));
    });
});
