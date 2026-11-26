import { test, expect } from '../fixtures/test';
import {
    E2E_ALICE_ADDRESS,
    E2E_DEV_ACCOUNT_ALICE_LABEL,
    E2E_DEV_MNEMONIC,
    E2E_LOCALNET_SETTLE_BLOCKS,
    E2E_LOCALNET_ACCOUNT_LABEL,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../fixtures/config';
import {
    createWalletFromImport,
    enableDeveloperMode,
    expectPositiveTaoBalance,
    getPopupState,
    openSettings,
    returnToWallet,
    selectAccountByLabel,
    switchToCustomEndpoint,
    UI_TEXT,
} from '../pages/popup';

/**
 * Scenario: Alice can be added from Dev Accounts and has funds on localnet.
 *
 * Steps:
 * - Create a wallet and switch it to the localnet custom endpoint
 * - Open Settings, Developer Mode, Dev Accounts
 * - Enable Alice from the UI
 * - Verify Alice is present in wallet state
 * - Verify Alice has a positive on-chain balance
 * - Select Alice in the wallet UI and save a screenshot with a positive TAO balance
 */
test('enables Alice dev account through UI and reads localnet balance', async ({ extension, chain }, testInfo) => {
    const page = await extension.openPopup();
    await createWalletFromImport(page, E2E_DEV_MNEMONIC, E2E_LOCALNET_ACCOUNT_LABEL, 'sr25519');
    await enableDeveloperMode(page);
    await chain.waitForBlocks(E2E_LOCALNET_SETTLE_BLOCKS);
    await switchToCustomEndpoint(page, chain.wsEndpoint);
    await openSettings(page);
    await page.getByRole('button', { name: UI_TEXT.developer }).click();
    await page.getByRole('button', { name: UI_TEXT.devAccounts }).click();
    await page.getByRole('button', { name: new RegExp(`^${E2E_DEV_ACCOUNT_ALICE_LABEL}\\s+`) }).click();

    await expect
        .poll(
            async () => {
                const state = await getPopupState(page);
                return state.accounts.some((account: { address: string }) => account.address === E2E_ALICE_ADDRESS);
            },
            { timeout: E2E_UI_SETTLE_TIMEOUT_MS },
        )
        .toBe(true);
    await expect
        .poll(() => chain.freeBalance(E2E_ALICE_ADDRESS), { timeout: E2E_UI_SETTLE_TIMEOUT_MS })
        .toBeGreaterThan(0n);

    await returnToWallet(page);
    await selectAccountByLabel(page, E2E_DEV_ACCOUNT_ALICE_LABEL);
    await expectPositiveTaoBalance(page);
    await page.screenshot({ path: testInfo.outputPath('alice-localnet-positive-balance.png'), fullPage: true });
});
