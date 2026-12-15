import { test, expect } from '../fixtures/test';
import {
    E2E_BACKUP_ACCOUNT_LABEL,
    E2E_DEV_MNEMONIC,
    E2E_PASSWORD,
    E2E_POPUP_VIEWPORT,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../fixtures/config';
import { deriveAddressForImportSecret } from '../fixtures/import-fixtures';
import { ACCOUNT_UI_TEXT } from '../pages/account-lifecycle';
import { createWalletFromImport, openSettings, UI_TEXT } from '../pages/popup';
import {
    openTransferVault,
    QR_TRANSFER_CONTRACT,
    QR_TRANSFER_UI_TEXT,
    readQrTransferMessage,
} from '../pages/qr-transfer';
import type { AccountTransferEnvelope, WalletBackupEnvelope } from '../../../../src/shared/types';
import { MOBILE_TRANSFER_ENABLED } from '../../../../src/shared/mobile-transfer';

/**
 * Scenario: The transfer to mobile can be read off the popup's pixels and opened.
 *
 * Unit tests draw the QR codes on a mocked canvas; only a real browser shows whether a camera
 * can read what is drawn and whether it fits the popup. Each case reads every frame from
 * screenshots of the 380×600 popup, reassembles the message and opens it as the phone would.
 */
test.describe('QR transfer to mobile', () => {
    test.skip(
        !MOBILE_TRANSFER_ENABLED,
        'No Taoswap mobile app reads these QR codes yet, so the transfer stays hidden.',
    );
    test('shows the whole wallet as QR codes the wallet password opens', async ({ extension }) => {
        const page = await extension.openPopup();
        await page.setViewportSize(E2E_POPUP_VIEWPORT);
        await createWalletFromImport(page, E2E_DEV_MNEMONIC, E2E_BACKUP_ACCOUNT_LABEL, 'sr25519');
        await openSettings(page);
        await page.getByRole('button', { name: UI_TEXT.backupRestore }).click();
        await page.getByRole('button', { name: QR_TRANSFER_UI_TEXT.transferToMobile }).click();
        await page.locator('input[type="password"]').first().fill(E2E_PASSWORD);
        await page.getByRole('button', { name: QR_TRANSFER_UI_TEXT.showQrCodes, exact: true }).click();

        // The codes and the way out both fit the popup without scrolling.
        await expect(page.getByRole('img', { name: QR_TRANSFER_UI_TEXT.qrImage })).toBeInViewport({
            ratio: 1,
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(page.getByRole('button', { name: QR_TRANSFER_UI_TEXT.done, exact: true })).toBeInViewport();

        const backup = JSON.parse(await readQrTransferMessage(page)) as WalletBackupEnvelope;
        expect(backup.format).toBe(QR_TRANSFER_CONTRACT.backupFormat);
        const vault = openTransferVault(backup.vault, E2E_PASSWORD);
        const expectedAddress = await deriveAddressForImportSecret(E2E_DEV_MNEMONIC, 'sr25519');
        expect(vault.accounts.map((account) => account.address)).toEqual([expectedAddress]);
    });

    test('shows one account as QR codes its confirmation code opens', async ({ extension }) => {
        const page = await extension.openPopup();
        await page.setViewportSize(E2E_POPUP_VIEWPORT);
        await createWalletFromImport(page, E2E_DEV_MNEMONIC, E2E_BACKUP_ACCOUNT_LABEL, 'sr25519');
        await page.goto(new URL('?screen=accounts', page.url()).toString());
        const accountRow = page.getByRole('button', {
            name: UI_TEXT.selectAccount(E2E_BACKUP_ACCOUNT_LABEL),
            exact: true,
        });
        await expect(accountRow).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await accountRow.locator('..').getByRole('button', { name: ACCOUNT_UI_TEXT.moreActions, exact: true }).click();
        await page.getByRole('menuitem', { name: QR_TRANSFER_UI_TEXT.transferToMobile, exact: true }).click();
        await page.locator('input[type="password"]').fill(E2E_PASSWORD);
        await page.getByRole('button', { name: QR_TRANSFER_UI_TEXT.reveal, exact: true }).click();

        // The codes and the next step both fit the popup without scrolling.
        const qr = page.getByRole('img', { name: QR_TRANSFER_UI_TEXT.qrImage });
        await expect(qr).toBeInViewport({ ratio: 1, timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        const showCode = page.getByRole('button', { name: QR_TRANSFER_UI_TEXT.showCode, exact: true });
        await expect(showCode).toBeInViewport();

        const envelope = JSON.parse(await readQrTransferMessage(page)) as AccountTransferEnvelope;
        expect(envelope.format).toBe(QR_TRANSFER_CONTRACT.accountFormat);

        // The code takes the codes' place: no single look at the screen holds both.
        await showCode.click();
        await expect(qr).toBeHidden();
        const code = (await page.getByTestId('account-transfer-code').textContent())?.replace(/\s/g, '') ?? '';
        expect(code).toMatch(new RegExp(`^\\d{${QR_TRANSFER_CONTRACT.codeDigits}}$`));

        const vault = openTransferVault(envelope.vault, code);
        const expectedAddress = await deriveAddressForImportSecret(E2E_DEV_MNEMONIC, 'sr25519');
        expect(vault.accounts.map((account) => account.address)).toEqual([expectedAddress]);
    });
});
