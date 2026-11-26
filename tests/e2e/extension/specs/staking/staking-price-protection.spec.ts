import { test, expect } from '../../fixtures/test';
import { E2E_ROOT_NETUID } from '../../fixtures/config';
import {
    applyAdvancedStakingSettings,
    expectStakingToken,
    openAdvancedStakingSettings,
    openStakingForm,
    prepareLocalnetStakingWallet,
    restorePopupActionMessaging,
    selectAvailableTao,
    selectStakingSubnet,
    setPopupActionFault,
    stakingFooterButton,
    STAKING_UI_TEXT,
} from '../../pages/staking';

const INITIAL_AMOUNT = '0.1';
const FINAL_AMOUNT = '0.2';
const CUSTOM_SLIPPAGE = '1.25';
const QUOTE_RESPONSE_DELAY_MS = 1_500;
const ROOT_POSITION_STAKE_RAO = 100_000_000n;

/**
 * Scenario: Price protection follows chain-call capabilities instead of merely showing whenever a subnet is selected.
 *
 * Steps:
 * - Create a dynamic subnet, activate Root, and add real Root stake to Alice's owner hotkey.
 * - Buy dynamic alpha and verify Price impact, percent presets, custom slippage, price mode, and Allow partial.
 * - Change the amount repeatedly and verify that Review confirms the latest settled quote only.
 * - Select Root subnet as the Buy destination and verify that Price impact and limit controls disappear.
 * - Select Root as the source and Available TAO as the destination and verify the same no-price-impact rule.
 * - Select the same dynamic subnet on both sides and verify validator-to-validator review without a false Root destination.
 */
test('shows price protection only for limit-price routes and reviews the latest quote', async ({
    extension,
    chain,
}) => {
    const netuid = await chain.createSubnet('alice', 'bob');
    await chain.addRootStake('alice', netuid, ROOT_POSITION_STAKE_RAO);
    const page = await extension.openPopup();
    await prepareLocalnetStakingWallet(page, chain.wsEndpoint);
    await openStakingForm(page, STAKING_UI_TEXT.buy);

    await expectStakingToken(page, STAKING_UI_TEXT.sourceAmount, STAKING_UI_TEXT.availableTao);
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, netuid);
    const amount = page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount });
    await amount.fill(INITIAL_AMOUNT);
    await expect(page.getByText(STAKING_UI_TEXT.priceImpact, { exact: true })).toBeVisible();

    let advanced = await openAdvancedStakingSettings(page);
    const slippageMode = advanced.getByRole('group', { name: STAKING_UI_TEXT.slippageMode });
    const presets = advanced.getByRole('group', { name: STAKING_UI_TEXT.slippagePresets });
    const customSlippage = advanced.getByRole('textbox', { name: STAKING_UI_TEXT.customSlippage });
    await expect(slippageMode.getByRole('button')).toHaveCount(2);
    await expect(presets.getByRole('button')).toHaveCount(4);
    await presets.getByRole('button', { name: '0.5%', exact: true }).click();
    await customSlippage.fill(CUSTOM_SLIPPAGE);
    await expect(customSlippage).toHaveValue(CUSTOM_SLIPPAGE);
    const allowPartial = advanced.getByRole('switch', { name: STAKING_UI_TEXT.allowPartial });
    await expect(allowPartial).toHaveAttribute('aria-checked', 'false');
    await allowPartial.click();
    await expect(allowPartial).toHaveAttribute('aria-checked', 'true');

    const priceMode = slippageMode.getByRole('button').nth(1);
    await priceMode.click();
    await expect(priceMode).toHaveAttribute('aria-pressed', 'true');
    await expect(customSlippage).not.toHaveValue('');
    await applyAdvancedStakingSettings(advanced);

    const destinationAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.destinationAmount });
    await amount.fill(INITIAL_AMOUNT);
    await expect(stakingFooterButton(page)).toBeEnabled();
    const initialOutput = await destinationAmount.inputValue();
    expect(initialOutput).not.toBe('');

    await setPopupActionFault(page, 'simulate_swap', { kind: 'delay', delayMs: QUOTE_RESPONSE_DELAY_MS });
    await amount.fill(FINAL_AMOUNT);
    await expect(stakingFooterButton(page)).toBeDisabled();
    await expect(stakingFooterButton(page)).toBeEnabled();
    await expect(destinationAmount).not.toHaveValue(initialOutput);
    const finalOutput = await destinationAmount.inputValue();
    expect(finalOutput).not.toBe('');
    await restorePopupActionMessaging(page);
    await stakingFooterButton(page).click();
    await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.confirm })).toBeVisible();
    await expect(page.getByText(`${FINAL_AMOUNT} τ`, { exact: true })).toBeVisible();
    await expect(page.locator('.stake-review-card')).toContainText(finalOutput);
    await page.getByRole('button', { name: STAKING_UI_TEXT.back, exact: true }).click();

    advanced = await openAdvancedStakingSettings(page);
    await expect(advanced.getByRole('switch', { name: STAKING_UI_TEXT.allowPartial })).toHaveAttribute(
        'aria-checked',
        'true',
    );
    await applyAdvancedStakingSettings(advanced);

    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, E2E_ROOT_NETUID);
    await amount.fill(FINAL_AMOUNT);
    await expect(page.getByText(STAKING_UI_TEXT.priceImpact, { exact: true })).toHaveCount(0);
    advanced = await openAdvancedStakingSettings(page);
    await expect(advanced.getByRole('group', { name: STAKING_UI_TEXT.slippageMode })).toHaveCount(0);
    await expect(advanced.getByRole('switch', { name: STAKING_UI_TEXT.allowPartial })).toHaveCount(0);
    await applyAdvancedStakingSettings(advanced);

    await selectStakingSubnet(page, STAKING_UI_TEXT.sourceAmount, E2E_ROOT_NETUID);
    await selectAvailableTao(page, STAKING_UI_TEXT.destinationAmount);
    await amount.fill(FINAL_AMOUNT);
    await expect(page.getByText(STAKING_UI_TEXT.priceImpact, { exact: true })).toHaveCount(0);

    await selectStakingSubnet(page, STAKING_UI_TEXT.sourceAmount, netuid);
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, netuid);
    await amount.fill(FINAL_AMOUNT);
    await expect(page.getByText(STAKING_UI_TEXT.priceImpact, { exact: true })).toHaveCount(0);
    await expect(stakingFooterButton(page)).toBeEnabled();
    await stakingFooterButton(page).click();
    const review = page.locator('.stake-review-card');
    await expect(review).not.toContainText('Root subnet');
    await expect(review.getByText(`SN${netuid}`, { exact: true })).toHaveCount(2);
});
