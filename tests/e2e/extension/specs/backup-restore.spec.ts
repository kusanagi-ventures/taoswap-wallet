import path from 'node:path';
import { test, expect } from '../fixtures/test';
import {
    E2E_BACKUP_ACCOUNT_LABEL,
    E2E_BACKUP_FILE_NAME,
    E2E_DEV_MNEMONIC,
    E2E_PASSWORD,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../fixtures/config';
import { deriveAddressForImportSecret } from '../fixtures/import-fixtures';
import { launchExtension } from '../fixtures/extension';
import {
    createWalletFromImport,
    getPopupState,
    openSettings,
    restoreBackupWithBackupPassword,
    UI_TEXT,
} from '../pages/popup';

/**
 * Scenario: Encrypted backup can restore the same wallet in a fresh extension profile.
 *
 * Steps:
 * - Create a wallet from a known mnemonic
 * - Export an encrypted backup through Settings
 * - Open a fresh extension profile
 * - Restore the backup with the backup password
 * - Verify the restored account address and signer type
 */
test('exports and restores an encrypted backup through real UI and a fresh profile', async ({
    extension,
}, testInfo) => {
    const page = await extension.openPopup();
    await createWalletFromImport(page, E2E_DEV_MNEMONIC, E2E_BACKUP_ACCOUNT_LABEL, 'sr25519');
    await openSettings(page);
    await page.getByRole('button', { name: UI_TEXT.backupRestore }).click();
    await page.getByRole('button', { name: UI_TEXT.backupWallet }).click();
    const inputs = page.locator('input');
    await inputs.nth(0).fill(E2E_PASSWORD);
    await inputs.last().fill(E2E_BACKUP_FILE_NAME);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: UI_TEXT.createBackup }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${E2E_BACKUP_FILE_NAME}.tawb`);
    const backupPath = path.join(testInfo.outputDir, download.suggestedFilename());
    await download.saveAs(backupPath);

    // Use a fresh browser profile so restore cannot reuse the original wallet state.
    const restoredExtension = await launchExtension(testInfo.outputPath(`restore-profile-${Date.now()}`));
    try {
        const restorePage = await restoredExtension.openPopup();
        await restoreBackupWithBackupPassword(restorePage, backupPath, E2E_PASSWORD);
        await expect(restorePage.getByText(E2E_BACKUP_ACCOUNT_LABEL)).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        const restoredState = await getPopupState(restorePage);
        const expectedAddress = await deriveAddressForImportSecret(E2E_DEV_MNEMONIC, 'sr25519');
        expect(restoredState.accounts.some((account: { address: string }) => account.address === expectedAddress)).toBe(
            true,
        );
        expect(
            restoredState.accounts.some((account: { signer?: { kind?: string } }) => account.signer?.kind === 'dev'),
        ).toBe(false);
    } finally {
        await restoredExtension.close();
    }
});
