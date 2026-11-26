import { test, expect } from '../../fixtures/test';
import { E2E_ALICE_ADDRESS, E2E_UI_SETTLE_TIMEOUT_MS } from '../../fixtures/config';
import { sendPopupAction } from '../../pages/popup';
import {
    applyAdvancedStakingSettings,
    openAdvancedStakingSettings,
    openStakingForm,
    prepareLocalnetStakingWallet,
    stakingAmountCard,
    stakingFooterButton,
    STAKING_UI_TEXT,
} from '../../pages/staking';

const SECOND_POSITION_STAKE_RAO = 1_000_000_000n;

/**
 * Scenario: Swap keeps a single stake position editable and enables session-scoped batch mode for multiple positions.
 *
 * Steps:
 * - Create one localnet subnet and use Alice's owner stake as the only position.
 * - Open Sell and verify that the prefilled single-position amount remains editable.
 * - Add Charlie as a second position on the same subnet and reopen Sell.
 * - Verify that Use all positions is enabled by default and disables manual amount editing.
 * - Disable Use all positions, enter a manual amount, choose one source position, and verify Review becomes available.
 * - Leave and reopen Swap.
 * - Verify that Use all positions returns to its enabled default for the new page session.
 */
test('manages single and multiple positions without persisting session-only batch mode', async ({
    extension,
    chain,
}) => {
    const netuid = await chain.createSubnet('alice', 'bob');

    const page = await extension.openPopup();
    await prepareLocalnetStakingWallet(page, chain.wsEndpoint);
    await expect
        .poll(
            async () =>
                (await sendPopupAction(page, 'get_stake_positions', { address: E2E_ALICE_ADDRESS })).positions.filter(
                    (position) => position.netuid === netuid,
                ).length,
            { timeout: E2E_UI_SETTLE_TIMEOUT_MS },
        )
        .toBe(1);

    await openStakingForm(page, STAKING_UI_TEXT.sell);
    const sourceAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount });
    await expect(sourceAmount).toBeEnabled({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    const singlePositionAdvanced = await openAdvancedStakingSettings(page);
    await expect(singlePositionAdvanced.getByRole('switch', { name: STAKING_UI_TEXT.useAllPositions })).toHaveCount(0);
    await applyAdvancedStakingSettings(singlePositionAdvanced);
    await expect(sourceAmount).not.toHaveValue('0');
    await sourceAmount.fill('0.5');
    await expect(sourceAmount).toHaveValue('0.5');

    await page.getByRole('button', { name: STAKING_UI_TEXT.goBack }).click();
    await chain.addStake('alice', 'bob', netuid, SECOND_POSITION_STAKE_RAO);
    await expect
        .poll(
            async () =>
                (await sendPopupAction(page, 'get_stake_positions', { address: E2E_ALICE_ADDRESS })).positions.filter(
                    (position) => position.netuid === netuid,
                ).length,
            { timeout: E2E_UI_SETTLE_TIMEOUT_MS },
        )
        .toBe(2);

    await openStakingForm(page, STAKING_UI_TEXT.sell);
    const advanced = await openAdvancedStakingSettings(page);
    const useAllPositions = advanced.getByRole('switch', { name: STAKING_UI_TEXT.useAllPositions });
    await expect(useAllPositions).toHaveAttribute('aria-checked', 'true');
    await expect(sourceAmount).toBeDisabled();

    await useAllPositions.click();
    await expect(useAllPositions).toHaveAttribute('aria-checked', 'false');
    await applyAdvancedStakingSettings(advanced);
    await expect(sourceAmount).toBeEnabled();
    await sourceAmount.fill('0.25');
    await expect(sourceAmount).toHaveValue('0.25');
    await expect(stakingFooterButton(page)).toBeDisabled();

    const sourceValidator = stakingAmountCard(page, STAKING_UI_TEXT.sourceAmount).locator('.validator-pill');
    await sourceValidator.click();
    const positionDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
    await positionDialog.locator('.token-row-group').getByRole('button').first().click();
    await expect(positionDialog).not.toBeVisible();
    await expect(stakingFooterButton(page)).toBeEnabled();

    await page.getByRole('button', { name: STAKING_UI_TEXT.goBack }).click();
    await openStakingForm(page, STAKING_UI_TEXT.sell);
    const reopenedAdvanced = await openAdvancedStakingSettings(page);
    await expect(reopenedAdvanced.getByRole('switch', { name: STAKING_UI_TEXT.useAllPositions })).toHaveAttribute(
        'aria-checked',
        'true',
    );
});
