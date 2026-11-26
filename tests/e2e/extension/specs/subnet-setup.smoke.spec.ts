import { test, expect } from '../fixtures/test';
import {
    E2E_DEV_MNEMONIC,
    E2E_LOCALNET_ACCOUNT_LABEL,
    E2E_LOCALNET_SETTLE_BLOCKS,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../fixtures/config';
import { createWalletFromImport, enableDeveloperMode, switchToCustomEndpoint } from '../pages/popup';

/**
 * Scenario: Discover subnets shows subnets created on the local chain.
 *
 * Steps:
 * - Create a wallet and switch it to the localnet custom endpoint
 * - Create two subnets on the local chain
 * - Open Discover subnets in the built extension
 * - Wait for the page to load and verify both subnet numbers are visible
 */
test('shows localnet subnets on the Discover subnets page', async ({ extension, chain }, testInfo) => {
    await expect.poll(() => chain.blockNumber(), { timeout: E2E_UI_SETTLE_TIMEOUT_MS }).toBeGreaterThanOrEqual(0);

    const page = await extension.openPopup();
    await createWalletFromImport(page, E2E_DEV_MNEMONIC, E2E_LOCALNET_ACCOUNT_LABEL, 'sr25519');
    await enableDeveloperMode(page);
    await chain.waitForBlocks(E2E_LOCALNET_SETTLE_BLOCKS);
    await switchToCustomEndpoint(page, chain.wsEndpoint);

    const firstNetuid = await chain.createSubnet('alice', 'bob');
    const secondNetuid = await chain.createSubnet('alice', 'charlie');
    expect(firstNetuid).toBeGreaterThanOrEqual(1);
    expect(secondNetuid).toBeGreaterThan(firstNetuid);

    await page.getByRole('button', { name: 'Discover' }).click();
    await expect(page.getByText('Discover subnets')).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await expect(page.getByText(/Loading subnet data from the blockchain/)).toBeHidden();
    await expect(page.getByText(`SN ${firstNetuid}`)).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await expect(page.getByText(`SN ${secondNetuid}`)).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });

    // Keep a real UI artifact for reviewing which subnets were rendered.
    await page.screenshot({ path: testInfo.outputPath('discover-subnets.png'), fullPage: true });
});
