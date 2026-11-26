import { test, expect } from '../fixtures/test';
import { E2E_FUNDED_AMOUNT_RAO, E2E_IMPORT_LABEL_PREFIX, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import { buildImportCases, deriveAddressForImportSecret } from '../fixtures/import-fixtures';
import { createWalletFromImport, importIntoCurrentImportScreen, UI_TEXT } from '../pages/popup';

test.describe('Import Account localnet balances', () => {
    /**
     * Scenario: Supported seed-based Import Account secrets can receive real localnet funds.
     *
     * Steps:
     * - Build the supported seed-based import matrix
     * - Fund each expected address from Alice on localnet
     * - Import each account through the real UI
     * - Verify the account label and positive on-chain balance
     */
    test('imports supported seed-based secrets through Import Account and verifies chain balances', async ({
        extension,
        chain,
    }) => {
        const cases = await buildImportCases();
        const first = cases[0];
        const firstAddress = await deriveAddressForImportSecret(first.secret, first.cryptoType);
        await chain.transferFromAlice(firstAddress, E2E_FUNDED_AMOUNT_RAO);

        const firstPage = await extension.openPopup();
        await createWalletFromImport(firstPage, first.secret, `${E2E_IMPORT_LABEL_PREFIX} 1`, first.cryptoType);
        await expect(firstPage.getByText(`${E2E_IMPORT_LABEL_PREFIX} 1`)).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect
            .poll(() => chain.freeBalance(firstAddress), { timeout: E2E_UI_SETTLE_TIMEOUT_MS })
            .toBeGreaterThan(0n);
        await firstPage.close();

        // The first account creates the wallet; the rest use the existing account import screen.
        for (const [index, item] of cases.slice(1).entries()) {
            const address = await deriveAddressForImportSecret(item.secret, item.cryptoType);
            await chain.transferFromAlice(address, E2E_FUNDED_AMOUNT_RAO);
            const page = await extension.openPopup('account-import');
            const label = `${E2E_IMPORT_LABEL_PREFIX} ${index + 2}`;
            await importIntoCurrentImportScreen(
                page,
                item.secret,
                label,
                item.cryptoType,
                UI_TEXT.importButton,
                address,
            );
            await expect(page.getByText(label)).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
            await expect(page.getByRole('button', { name: 'TAO', exact: true })).toBeVisible({
                timeout: E2E_UI_SETTLE_TIMEOUT_MS,
            });
            await expect
                .poll(() => chain.freeBalance(address), { timeout: E2E_UI_SETTLE_TIMEOUT_MS })
                .toBeGreaterThan(0n);
            await page.close();
        }
    });
});
