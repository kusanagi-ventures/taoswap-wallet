import { test, expect } from '../../fixtures/test';
import {
    applyAdvancedStakingSettings,
    openAdvancedStakingSettings,
    openStakingForm,
    prepareLocalnetStakingWallet,
    restorePopupActionMessaging,
    selectStakingSubnet,
    setPopupActionFault,
    stakingFooterButton,
    STAKING_UI_TEXT,
} from '../../pages/staking';

const VALIDATOR_ACTION = 'get_validators_for_subnet';
const VALIDATOR_RESPONSE_DELAY_MS = 1_500;
const INJECTED_VALIDATOR_ERROR = 'Injected validator RPC failure';

/**
 * Scenario: Recommended-validator recovery is deterministic, non-blocking, and accessible.
 *
 * Steps:
 * - Delay validator discovery after subnet selection and verify the compact page-level loading state and disabled Review.
 * - Verify that the full OrbitSpinner remains reserved for an explicitly opened validator picker.
 * - Inject a validator-loading failure and verify Retry and Choose validator manually recovery actions.
 * - Retry inside manual selection, allow the real PAPI v2-backed response through, and verify that validators appear.
 * - Inject an empty validator response and verify the distinct empty state and disabled Review action.
 * - Choose manual selection and verify that Recommended Validator is explicitly disabled.
 * - Verify independent amount labels and the accessible Recommended Validator switch throughout the flow.
 */
test('recovers from validator loading states without losing accessible form semantics', async ({
    extension,
    chain,
}) => {
    const loadingNetuid = await chain.createSubnet('alice', 'bob');
    const failureNetuid = await chain.createSubnet('alice', 'charlie');
    const emptyNetuid = await chain.createSubnet('alice', 'bob');
    const page = await extension.openPopup();
    await prepareLocalnetStakingWallet(page, chain.wsEndpoint);
    await openStakingForm(page, STAKING_UI_TEXT.buy);

    const sourceAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount });
    const destinationAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.destinationAmount });
    await expect(sourceAmount).toBeVisible();
    await expect(destinationAmount).toBeVisible();

    await setPopupActionFault(page, VALIDATOR_ACTION, {
        kind: 'delay',
        delayMs: VALIDATOR_RESPONSE_DELAY_MS,
    });
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, loadingNetuid);
    const pageLoadingState = page.getByRole('status').filter({ hasText: STAKING_UI_TEXT.loadingValidators });
    await expect(pageLoadingState).toBeVisible();
    await expect(pageLoadingState.getByText('τ', { exact: true })).toHaveCount(0);
    await expect(stakingFooterButton(page)).toBeDisabled();
    await expect(pageLoadingState).not.toBeVisible();

    await setPopupActionFault(page, VALIDATOR_ACTION, {
        kind: 'error',
        message: INJECTED_VALIDATOR_ERROR,
    });
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, failureNetuid);
    await expect(page.getByRole('alert').filter({ hasText: STAKING_UI_TEXT.loadValidatorsFailed })).toBeVisible();
    await expect(page.getByRole('button', { name: STAKING_UI_TEXT.retry, exact: true })).toBeVisible();
    const chooseManually = page.getByRole('button', {
        name: STAKING_UI_TEXT.chooseValidatorManually,
        exact: true,
    });
    await expect(chooseManually).toBeVisible();
    await expect(stakingFooterButton(page)).toBeDisabled();
    await chooseManually.click();

    const validatorDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
    await expect(validatorDialog).toBeVisible();
    await setPopupActionFault(page, VALIDATOR_ACTION, {
        kind: 'delay',
        delayMs: VALIDATOR_RESPONSE_DELAY_MS,
    });
    await validatorDialog.getByRole('button', { name: STAKING_UI_TEXT.retry, exact: true }).click();
    // The picker intentionally uses the richer OrbitSpinner; the page-level automatic load does not.
    await expect(validatorDialog.getByRole('status').filter({ hasText: 'τ' })).toBeVisible();
    await expect(validatorDialog.locator('.token-row-group').getByRole('button').first()).toBeVisible();
    await validatorDialog.getByRole('button', { name: STAKING_UI_TEXT.cancel, exact: true }).click();

    let advanced = await openAdvancedStakingSettings(page);
    const recommendedAfterManualChoice = advanced.getByRole('switch', {
        name: STAKING_UI_TEXT.recommendedValidator,
    });
    await expect(recommendedAfterManualChoice).toHaveAttribute('aria-checked', 'false');
    await recommendedAfterManualChoice.click();
    await applyAdvancedStakingSettings(advanced);

    await setPopupActionFault(page, VALIDATOR_ACTION, { kind: 'emptyValidators' });
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, emptyNetuid);
    await expect(page.getByRole('alert').filter({ hasText: STAKING_UI_TEXT.noValidators })).toBeVisible();
    await expect(page.getByRole('button', { name: STAKING_UI_TEXT.chooseValidatorManually })).toBeVisible();
    await expect(stakingFooterButton(page)).toBeDisabled();
    await page.getByRole('button', { name: STAKING_UI_TEXT.chooseValidatorManually }).click();
    const emptyValidatorDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
    await expect(emptyValidatorDialog).toContainText(STAKING_UI_TEXT.noValidators);
    await emptyValidatorDialog.getByRole('button', { name: STAKING_UI_TEXT.cancel, exact: true }).click();

    advanced = await openAdvancedStakingSettings(page);
    await expect(advanced.getByRole('switch', { name: STAKING_UI_TEXT.recommendedValidator })).toHaveAttribute(
        'aria-checked',
        'false',
    );
    await restorePopupActionMessaging(page);
});
