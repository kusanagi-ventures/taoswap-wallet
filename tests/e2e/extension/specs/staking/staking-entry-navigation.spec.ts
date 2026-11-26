import { test, expect } from '../../fixtures/test';
import { E2E_ALICE_ADDRESS, E2E_UI_SETTLE_TIMEOUT_MS } from '../../fixtures/config';
import { sendPopupAction, UI_TEXT } from '../../pages/popup';
import {
    expectStakingToken,
    openStakingForm,
    prepareLocalnetStakingWallet,
    STAKING_UI_TEXT,
} from '../../pages/staking';

async function expectRootSwap(page: Parameters<typeof openStakingForm>[0]): Promise<void> {
    await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.swap })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    const navigation = page.getByRole('navigation');
    await expect(navigation).toBeVisible();
    await expect(navigation.getByRole('button', { name: STAKING_UI_TEXT.swap, exact: true })).toHaveAttribute(
        'aria-current',
        'page',
    );
}

async function returnToWalletThroughNavigation(page: Parameters<typeof openStakingForm>[0]): Promise<void> {
    await page.getByRole('navigation').getByRole('button', { name: UI_TEXT.wallet, exact: true }).click();
    await expect(page.getByRole('button', { name: UI_TEXT.settings, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
}

/**
 * Scenario: Opening Swap from the navbar starts a root flow without back history.
 *
 * Steps:
 * - Prepare the localnet wallet and click Swap in the navbar.
 * - Verify that Swap is the active root tab and no back action is available.
 * - Return to Wallet through the navbar and verify that Wallet is visible.
 */
test('opens Swap from the navbar without back history', async ({ extension, localnet }) => {
    const page = await extension.openPopup();
    await prepareLocalnetStakingWallet(page, localnet.wsEndpoint);

    const navigation = page.getByRole('navigation');
    await navigation.getByRole('button', { name: STAKING_UI_TEXT.swap, exact: true }).click();
    await expectRootSwap(page);
    await expect(page.getByRole('button', { name: STAKING_UI_TEXT.goBack, exact: true })).toHaveCount(0);

    await returnToWalletThroughNavigation(page);
});

/**
 * Scenario: Opening Swap from screen actions preserves back history and staking position context.
 *
 * Steps:
 * - Create a localnet subnet with Alice's real owner stake and prepare the wallet.
 * - Open Swap from the Wallet action, verify the back action, and return to Wallet.
 * - Open Staked positions, select the created subnet, and open Swap from its action sheet.
 * - Verify the selected subnet and populated amount, then return to Staked positions through the back action.
 */
test('opens Swap from screen actions with back history', async ({ extension, chain }) => {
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

    await openStakingForm(page, STAKING_UI_TEXT.swap);
    await expectRootSwap(page);
    const goBack = page.getByRole('button', { name: STAKING_UI_TEXT.goBack, exact: true });
    await expect(goBack).toBeVisible();
    await goBack.click();
    await expect(page.getByRole('button', { name: UI_TEXT.stakedPositions, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });

    await page.getByRole('button', { name: UI_TEXT.stakedPositions, exact: true }).click();
    await expect(page.getByRole('heading', { name: UI_TEXT.stakedPositions })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });

    const position = page.getByRole('button', { name: new RegExp(`SN${netuid}$`) });
    await expect(position).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    const positionLabel = await position.getAttribute('aria-label');
    if (!positionLabel) throw new Error(`Missing accessible label for staking position SN${netuid}.`);
    // The position's accessible name is the stable bridge between the selected list row and the Swap token chip.
    const subnetName = positionLabel.slice(0, -` SN${netuid}`.length);
    await position.click();
    const positionActions = page.getByRole('dialog');
    await expect(positionActions).toBeVisible();
    await positionActions.getByRole('button', { name: STAKING_UI_TEXT.swap, exact: true }).click();

    await expectRootSwap(page);
    await expectStakingToken(page, STAKING_UI_TEXT.sourceAmount, subnetName);
    const sourceAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount });
    await expect(sourceAmount).toBeEnabled();
    await expect(sourceAmount).not.toHaveValue('');
    await expect(sourceAmount).not.toHaveValue('0');
    await expect(goBack).toBeVisible();
    await goBack.click();
    await expect(page.getByRole('heading', { name: UI_TEXT.stakedPositions })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await expect(position).toBeVisible();
});
