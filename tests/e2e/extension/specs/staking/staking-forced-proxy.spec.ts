import { test, expect } from '../../fixtures/test';
import {
    E2E_ALICE_ADDRESS,
    E2E_BOB_ADDRESS,
    E2E_CHARLIE_ADDRESS,
    E2E_DEV_MNEMONIC,
    E2E_LOCALNET_ACCOUNT_LABEL,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../../fixtures/config';
import {
    createWalletFromImport,
    enableDeveloperMode,
    returnToWallet,
    sendPopupAction,
    switchToCustomEndpoint,
} from '../../pages/popup';
import { addVerifiedStakingProxyRelationships, openStakingForm, STAKING_UI_TEXT } from '../../pages/staking';

/**
 * Scenario: Forced-proxy staking keeps Recommended Validator enabled and requires a delegate route.
 *
 * Steps:
 * - Import the local development wallet and connect the extension to the local chain.
 * - Create two verified Staking proxy delegates for Bob.
 * - Open Buy, select Bob, and verify that direct execution is unavailable until a delegate is selected.
 * - Select Alice and verify that the single forced-proxy mode collapses to the Signing as summary.
 * - Reopen the delegate picker from that summary and switch to Charlie.
 * - Open Advanced settings and verify that Recommended Validator remains enabled.
 */
test('keeps Recommended available and requires a route for forced proxy staking', async ({ extension, chain }) => {
    const page = await extension.openPopup();
    await createWalletFromImport(page, E2E_DEV_MNEMONIC, E2E_LOCALNET_ACCOUNT_LABEL, 'sr25519');
    await enableDeveloperMode(page);
    await switchToCustomEndpoint(page, chain.wsEndpoint);

    for (const name of ['alice', 'charlie']) {
        await sendPopupAction(page, 'toggle_dev_account', { name, enabled: true });
    }
    await sendPopupAction(page, 'add_watch_only_account', { address: E2E_BOB_ADDRESS, label: 'Bob' });
    await addVerifiedStakingProxyRelationships(page, chain, [
        {
            realAccountName: 'bob',
            realAddress: E2E_BOB_ADDRESS,
            delegateAccountName: 'alice',
            delegateAddress: E2E_ALICE_ADDRESS,
        },
        {
            realAccountName: 'bob',
            realAddress: E2E_BOB_ADDRESS,
            delegateAccountName: 'charlie',
            delegateAddress: E2E_CHARLIE_ADDRESS,
        },
    ]);

    await page.reload();
    await returnToWallet(page);
    await openStakingForm(page, STAKING_UI_TEXT.buy);

    await page.getByRole('button', { name: E2E_LOCALNET_ACCOUNT_LABEL }).click();
    await page.getByRole('button', { name: 'Select Bob' }).click();

    const executionModes = page.getByRole('group', { name: STAKING_UI_TEXT.executionMode });
    const forcedProxyButton = executionModes.getByRole('button', { name: STAKING_UI_TEXT.executionProxy });
    await expect(forcedProxyButton).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await expect(forcedProxyButton).toHaveAttribute('aria-pressed', 'true');
    const routeRequired = page.getByText('Select a delegate', { exact: true });
    await expect(routeRequired).toBeVisible();
    await expect(page.locator('.screen-footer').getByRole('button')).toBeDisabled();
    await forcedProxyButton.click();

    const delegateSheet = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectDelegate });
    await expect(delegateSheet).toBeVisible();
    await expect(delegateSheet.getByRole('button')).toHaveCount(2);
    await delegateSheet.getByRole('button').filter({ hasText: 'Alice' }).click();
    await expect(delegateSheet).not.toBeVisible();
    await expect(routeRequired).not.toBeVisible();
    await expect(executionModes).toHaveCount(0);

    const signingAs = page.locator('.stake-form-account-picker').last();
    await expect(signingAs).toContainText('Alice');
    await signingAs.click();
    await expect(delegateSheet).toBeVisible();
    await delegateSheet.getByRole('button').filter({ hasText: 'Charlie' }).click();
    await expect(delegateSheet).not.toBeVisible();
    await expect(signingAs).toContainText('Charlie');

    await page.getByRole('button', { name: STAKING_UI_TEXT.advancedSettings }).click();
    const advancedSheet = page.getByRole('dialog', { name: STAKING_UI_TEXT.advancedSettings });
    const recommended = advancedSheet.getByRole('switch', { name: STAKING_UI_TEXT.recommendedValidator });
    await expect(recommended).toBeVisible();
    await expect(recommended).toHaveAttribute('aria-checked', 'true');
});
