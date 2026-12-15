import { E2E_CHARLIE_ADDRESS, E2E_UI_SETTLE_TIMEOUT_MS } from '../../fixtures/config';
import { test, expect } from '../../fixtures/test';
import {
    applyAdvancedStakingSettings,
    applyFinneyPolicyToLocalnetWallet,
    expectStakingToken,
    openAdvancedStakingSettings,
    openStakingForm,
    prepareLocalnetStakingWallet,
    selectStakingSubnet,
    stakingAmountCard,
    stakingFooterButton,
    STAKING_UI_TEXT,
} from '../../pages/staking';

const BUY_AMOUNT = '0.1';

/**
 * Scenario: Destination validator selection follows one network-aware default and remains user-overridable.
 *
 * Steps:
 * - On non-Finney localnet, select a subnet and verify that the first available validator is selected automatically.
 * - Disable Recommended Validator and verify that the current selection is preserved.
 * - Verify that an invalid pasted address cannot be selected, then replace the validator with a valid custom address.
 * - Reopen the wallet with Finney policy backed by the same deterministic local chain.
 * - Select a subnet, disable Recommended Validator, and verify that Kusanagi remains selected.
 * - Open manual selection and verify that Kusanagi is pinned to the first row without forcing a later user choice.
 */
test('uses network-aware validator defaults and preserves explicit manual selection', async ({ extension, chain }) => {
    const netuid = await chain.createSubnet('alice', 'bob');
    const page = await extension.openPopup();
    const finneyNetwork = await prepareLocalnetStakingWallet(page, chain.wsEndpoint);

    await openStakingForm(page, STAKING_UI_TEXT.buy);
    await expectStakingToken(page, STAKING_UI_TEXT.sourceAmount, STAKING_UI_TEXT.availableTao);
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, netuid);
    await page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount }).fill(BUY_AMOUNT);
    await expect(stakingFooterButton(page)).toBeEnabled({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });

    let advanced = await openAdvancedStakingSettings(page);
    const recommended = advanced.getByRole('switch', { name: 'Recommended Validator' });
    await expect(recommended).toHaveAttribute('aria-checked', 'true');
    await recommended.click();
    await applyAdvancedStakingSettings(advanced);

    const destinationCard = stakingAmountCard(page, STAKING_UI_TEXT.destinationAmount);
    const validatorPill = destinationCard.locator('.validator-pill');
    await expect(validatorPill).toBeVisible();
    await expect(validatorPill).not.toContainText('Select validator');
    await expect(validatorPill).not.toContainText(STAKING_UI_TEXT.featuredValidator);
    const localnetDefault = (await validatorPill.textContent())?.trim();
    expect(localnetDefault).toBeTruthy();

    await validatorPill.click();
    let validatorDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
    const search = validatorDialog.getByRole('textbox', { name: STAKING_UI_TEXT.searchOrPasteAddress });
    await search.fill('invalid-validator');
    await expect(validatorDialog.getByRole('button').filter({ hasText: STAKING_UI_TEXT.useCustom })).toHaveCount(0);
    await search.fill(E2E_CHARLIE_ADDRESS);
    await validatorDialog.getByRole('button').filter({ hasText: STAKING_UI_TEXT.useCustom }).click();
    await expect(validatorDialog).not.toBeVisible();
    await expect(validatorPill).not.toHaveText(localnetDefault!);
    await expect(stakingFooterButton(page)).toBeEnabled();

    await page.getByRole('button', { name: STAKING_UI_TEXT.goBack }).click();
    await applyFinneyPolicyToLocalnetWallet(page, finneyNetwork, chain.wsEndpoint);
    await openStakingForm(page, STAKING_UI_TEXT.buy);
    await expectStakingToken(page, STAKING_UI_TEXT.sourceAmount, STAKING_UI_TEXT.availableTao);
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, netuid);
    await page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount }).fill(BUY_AMOUNT);

    advanced = await openAdvancedStakingSettings(page);
    const finneyRecommended = advanced.getByRole('switch', { name: 'Recommended Validator' });
    await expect(finneyRecommended).toHaveAttribute('aria-checked', 'true');
    await finneyRecommended.click();
    await applyAdvancedStakingSettings(advanced);

    const finneyValidatorPill = stakingAmountCard(page, STAKING_UI_TEXT.destinationAmount).locator('.validator-pill');
    await expect(finneyValidatorPill).toContainText(STAKING_UI_TEXT.featuredValidator);
    await finneyValidatorPill.click();
    validatorDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
    const validatorRows = validatorDialog.locator('.token-row-group').getByRole('button');
    await expect(validatorRows.first()).toContainText(STAKING_UI_TEXT.featuredValidator);
    await validatorDialog.getByRole('button', { name: STAKING_UI_TEXT.cancel, exact: true }).click();
    await expect(stakingFooterButton(page)).toBeEnabled();
});
