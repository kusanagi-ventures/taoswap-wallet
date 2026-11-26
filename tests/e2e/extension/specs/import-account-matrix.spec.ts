import { test, expect } from '../fixtures/test';
import {
    E2E_DUPLICATE_SOURCE_LABEL,
    E2E_FIRST_RUN_LABEL_PREFIX,
    E2E_IMPORT_DERIVE_TIMEOUT_MS,
    E2E_PASSWORD,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../fixtures/config';
import { buildImportCases, deriveAddressForImportSecret, NEGATIVE_IMPORT_CASES } from '../fixtures/import-fixtures';
import { createWalletFromImport, fillImportFormWithoutSubmitting, getPopupState, UI_TEXT } from '../pages/popup';

test.describe('Import Account matrix', () => {
    test.describe.configure({ mode: 'parallel' });

    for (const caseName of [
        'sr25519 mnemonic 12 words',
        'sr25519 mnemonic 15 words',
        'sr25519 mnemonic 18 words',
        'sr25519 mnemonic 21 words',
        'sr25519 mnemonic 24 words',
        'ed25519 mnemonic 12 words',
        'ed25519 mnemonic 15 words',
        'ed25519 mnemonic 18 words',
        'ed25519 mnemonic 21 words',
        'ed25519 mnemonic 24 words',
        'sr25519 32-byte hex seed',
        'ed25519 32-byte hex seed',
        'sr25519 64-byte expanded secret',
    ] as const) {
        /**
         * Scenario: First-run wallet import accepts each supported user-visible secret type.
         *
         * Steps:
         * - Pick one import case from the supported matrix
         * - Derive the expected address independently
         * - Create the first wallet through the import UI
         * - Verify the imported account label and address in wallet state
         */
        test(`covers first-run import for ${caseName}`, async ({ extension }) => {
            const item = (await buildImportCases()).find((entry) => entry.name === caseName)!;
            const expectedAddress = await deriveAddressForImportSecret(item.secret, item.cryptoType);
            const label = `${E2E_FIRST_RUN_LABEL_PREFIX} ${caseName}`;
            const page = await extension.openPopup();
            await createWalletFromImport(page, item.secret, label, item.cryptoType);
            await expect(page.getByText(label)).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
            const state = await getPopupState(page);
            expect(state.accounts.some((account: { address: string }) => account.address === expectedAddress)).toBe(
                true,
            );
        });
    }

    /**
     * Scenario: First-run import blocks invalid secrets before a wallet is created.
     *
     * Steps:
     * - Open the first-run import flow
     * - Set a valid wallet password
     * - Fill each invalid import secret
     * - Verify the import button stays disabled
     */
    test('rejects first-run import invalid inputs before wallet creation', async ({ extension }) => {
        const page = await extension.openPopup();
        await page.getByRole('button', { name: UI_TEXT.importExisting }).click();
        await expect(page.getByRole('heading', { name: UI_TEXT.passwordTitle })).toBeVisible();
        const passwordInputs = page.locator('input[type="password"]');
        await passwordInputs.nth(0).fill(E2E_PASSWORD);
        await expect(passwordInputs.nth(0)).toHaveValue(E2E_PASSWORD, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await passwordInputs.nth(1).fill(E2E_PASSWORD);
        await expect(passwordInputs.nth(1)).toHaveValue(E2E_PASSWORD, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        const continueButton = page.getByRole('button', { name: UI_TEXT.continue });
        await expect(continueButton).toBeEnabled({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await continueButton.click({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });

        for (const item of NEGATIVE_IMPORT_CASES) {
            await fillImportFormWithoutSubmitting(page, item.secret, item.name, item.cryptoType);
            await expect(page.getByRole('button', { name: UI_TEXT.importWalletButton })).toBeDisabled();
        }
    });

    /**
     * Scenario: Existing wallets reject invalid imports and duplicate accounts.
     *
     * Steps:
     * - Create a wallet from a known import case
     * - Verify invalid import secrets keep the import button disabled
     * - Fill the same secret again
     * - Verify the duplicate account warning is shown
     */
    test('rejects invalid inputs and duplicate account import', async ({ extension }) => {
        const cases = await buildImportCases();
        const first = cases[0];
        const firstAddress = await deriveAddressForImportSecret(first.secret, first.cryptoType);
        const page = await extension.openPopup();
        await createWalletFromImport(page, first.secret, E2E_DUPLICATE_SOURCE_LABEL, first.cryptoType);

        for (const item of NEGATIVE_IMPORT_CASES) {
            const invalidPage = await extension.openPopup('account-import');
            await fillImportFormWithoutSubmitting(invalidPage, item.secret, item.name, item.cryptoType);
            await expect(invalidPage.getByRole('button', { name: UI_TEXT.importButton })).toBeDisabled();
            await invalidPage.close();
        }

        const duplicatePage = await extension.openPopup('account-import');
        await duplicatePage.locator('textarea').fill(first.secret);
        await expect(duplicatePage.getByText(UI_TEXT.accountAlreadyExists)).toBeVisible({
            timeout: E2E_IMPORT_DERIVE_TIMEOUT_MS,
        });
        await expect(duplicatePage.getByText(firstAddress.slice(0, 12), { exact: false })).toBeHidden();
        await expect(duplicatePage.getByRole('button', { name: UI_TEXT.importButton })).toBeDisabled();
    });
});
