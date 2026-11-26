import {
    E2E_ALICE_ADDRESS,
    E2E_BOB_ADDRESS,
    E2E_DEV_ACCOUNT_ALICE_LABEL,
    E2E_DEV_ACCOUNT_BOB_LABEL,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../../fixtures/config';
import { test, expect } from '../../fixtures/test';
import { returnToWallet, sendPopupAction, selectAccountByLabel } from '../../pages/popup';
import {
    addVerifiedStakingProxyRelationships,
    openStakingForm,
    prepareLocalnetStakingWallet,
    setPopupActionFault,
    STAKING_UI_TEXT,
} from '../../pages/staking';

async function enableBob(page: Parameters<typeof sendPopupAction>[0]): Promise<void> {
    await sendPopupAction(page, 'toggle_dev_account', { name: 'bob', enabled: true });
}

/**
 * Scenario: The execution SegmentedControl exposes Direct, Proxy, and On behalf without stale routes.
 *
 * Steps:
 * - Enable Alice and Bob and create verified reciprocal zero-delay Staking proxy relationships.
 * - Open Buy as Alice and verify that Direct is selected by default.
 * - Select Proxy, choose Bob as delegate, and verify the Signing as summary.
 * - Return to Direct and verify that the proxy summary is removed.
 * - Select On behalf, choose Bob as the proxied account, and verify the On behalf of summary.
 * - Change the account and wait for the execution model to resolve before checking the new controls.
 */
test('switches between all execution modes and refreshes routes after account changes', async ({
    extension,
    chain,
}) => {
    const page = await extension.openPopup();
    await prepareLocalnetStakingWallet(page, chain.wsEndpoint);
    await enableBob(page);
    await addVerifiedStakingProxyRelationships(page, chain, [
        {
            realAccountName: 'alice',
            realAddress: E2E_ALICE_ADDRESS,
            delegateAccountName: 'bob',
            delegateAddress: E2E_BOB_ADDRESS,
        },
        {
            realAccountName: 'bob',
            realAddress: E2E_BOB_ADDRESS,
            delegateAccountName: 'alice',
            delegateAddress: E2E_ALICE_ADDRESS,
        },
    ]);
    await page.reload();
    await returnToWallet(page);
    await selectAccountByLabel(page, E2E_DEV_ACCOUNT_ALICE_LABEL);
    await openStakingForm(page, STAKING_UI_TEXT.buy);

    const modes = page.getByRole('group', { name: STAKING_UI_TEXT.executionMode });
    const direct = modes.getByRole('button', { name: STAKING_UI_TEXT.direct, exact: true });
    const executionProxy = modes.getByRole('button', { name: STAKING_UI_TEXT.executionProxy, exact: true });
    const executionOnBehalf = modes.getByRole('button', { name: STAKING_UI_TEXT.executionOnBehalf, exact: true });
    await expect(direct).toHaveAttribute('aria-pressed', 'true');
    await expect(executionProxy).toBeVisible();
    await expect(executionOnBehalf).toBeVisible();

    await executionProxy.click();
    let routeDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectDelegate });
    await routeDialog.getByRole('button').filter({ hasText: E2E_DEV_ACCOUNT_BOB_LABEL }).click();
    await expect(page.getByText(STAKING_UI_TEXT.signingAs, { exact: true })).toBeVisible();
    await expect(page.locator('.stake-form-account-picker').last()).toContainText(E2E_DEV_ACCOUNT_BOB_LABEL);

    await direct.click();
    await expect(direct).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(STAKING_UI_TEXT.signingAs, { exact: true })).toHaveCount(0);

    await executionOnBehalf.click();
    routeDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectProxiedAccount });
    await routeDialog.getByRole('button').filter({ hasText: E2E_DEV_ACCOUNT_BOB_LABEL }).click();
    await expect(page.getByText(STAKING_UI_TEXT.onBehalfOf, { exact: true })).toBeVisible();
    await expect(page.locator('.stake-form-account-picker').last()).toContainText(E2E_DEV_ACCOUNT_BOB_LABEL);

    const accountPicker = page
        .locator('.stake-form-content > div')
        .first()
        .locator('.stake-form-account-picker')
        .first();
    await accountPicker.click();
    const accountDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectAccount });
    await accountDialog.getByRole('button').filter({ hasText: E2E_DEV_ACCOUNT_BOB_LABEL }).click();

    // The control is intentionally asserted only after the account-specific model has replaced the previous routes.
    await expect(modes).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await expect(modes.getByRole('button', { name: STAKING_UI_TEXT.direct, exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
    );
    await expect(page.getByText(STAKING_UI_TEXT.onBehalfOf, { exact: true })).toHaveCount(0);
});

/**
 * Scenario: Execution-model loading failure uses the global AlertSheet recovery contract.
 *
 * Steps:
 * - Enable Alice and Bob on a healthy localnet and open Buy as Alice.
 * - Inject a deterministic account-specific execution-model request failure.
 * - Select Bob so the form must load a different account-specific execution model.
 * - Verify the error AlertSheet, Retry action, and disabled Review action.
 * - Choose Back and verify that navigation leaves the broken Swap form.
 */
test('recovers from execution-model loading failure through Retry or Back', async ({ extension, chain }) => {
    expect(await chain.blockNumber()).toBeGreaterThan(0);
    const page = await extension.openPopup();
    await prepareLocalnetStakingWallet(page, chain.wsEndpoint);
    await enableBob(page);
    await page.reload();
    await returnToWallet(page);
    await selectAccountByLabel(page, E2E_DEV_ACCOUNT_ALICE_LABEL);
    await openStakingForm(page, STAKING_UI_TEXT.buy);

    const accountPicker = page
        .locator('.stake-form-content > div')
        .first()
        .locator('.stake-form-account-picker')
        .first();
    await setPopupActionFault(page, 'get_staking_execution_model', {
        kind: 'error',
        message: STAKING_UI_TEXT.executionOptionsLoadFailed,
    });
    await accountPicker.click();
    const accountDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectAccount });
    await accountDialog.getByRole('button').filter({ hasText: E2E_DEV_ACCOUNT_BOB_LABEL }).click();

    const errorSheet = page.getByRole('dialog', { name: STAKING_UI_TEXT.executionOptionsUnavailable });
    await expect(errorSheet).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await expect(errorSheet).toContainText(STAKING_UI_TEXT.executionOptionsLoadFailed);
    await expect(errorSheet.getByRole('button', { name: STAKING_UI_TEXT.retry, exact: true })).toBeVisible();
    await expect(page.locator('.screen-footer').getByRole('button')).toBeDisabled();

    await errorSheet.getByRole('button', { name: STAKING_UI_TEXT.retry, exact: true }).click();
    await expect(errorSheet).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await errorSheet.getByRole('button', { name: STAKING_UI_TEXT.back, exact: true }).click();
    await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.swap })).not.toBeVisible();
});
