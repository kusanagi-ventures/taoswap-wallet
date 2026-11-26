import {
    E2E_ALICE_ADDRESS,
    E2E_CHARLIE_ADDRESS,
    E2E_DEV_ACCOUNT_ALICE_LABEL,
    E2E_DEV_ACCOUNT_BOB_LABEL,
    E2E_DEV_ACCOUNT_CHARLIE_LABEL,
    E2E_ROOT_NETUID,
} from '../../fixtures/config';
import { test, expect } from '../../fixtures/test';
import { returnToWallet, sendPopupAction, selectAccountByLabel } from '../../pages/popup';
import {
    addVerifiedStakingProxyRelationships,
    applyAdvancedStakingSettings,
    applyFinneyPolicyToLocalnetWallet,
    expectStakingToken,
    openAdvancedStakingSettings,
    openStakingForm,
    prepareLocalnetStakingWallet,
    selectStakingSubnet,
    STAKING_UI_TEXT,
} from '../../pages/staking';

/**
 * Scenario: MEV Shield and relay controls obey route, network, signer, and execution-mode policy.
 *
 * Steps:
 * - Open a direct dynamic-subnet Buy and verify that MEV Shield is enabled by default.
 * - Enable Relay Service on non-Finney, verify external relay is blocked, and select Personal relay with Bob.
 * - Toggle fee compensation and verify the personal relay settings persist after Apply.
 * - Proxy through Charlie and verify that Relay Service remains focusable but policy-disabled.
 * - Return to Direct, apply Finney policy, and verify that External tao.app relay becomes selectable.
 * - Select Root subnet and verify that MEV Shield is policy-disabled for a route that cannot move price.
 */
test('enforces MEV and relay policy across direct, proxy, Finney, and Root routes', async ({ extension, chain }) => {
    const netuid = await chain.createSubnet('alice', 'bob');
    const page = await extension.openPopup();
    const finneyNetwork = await prepareLocalnetStakingWallet(page, chain.wsEndpoint);
    for (const name of ['bob', 'charlie']) {
        await sendPopupAction(page, 'toggle_dev_account', { name, enabled: true });
    }
    await addVerifiedStakingProxyRelationships(page, chain, [
        {
            realAccountName: 'alice',
            realAddress: E2E_ALICE_ADDRESS,
            delegateAccountName: 'charlie',
            delegateAddress: E2E_CHARLIE_ADDRESS,
        },
    ]);
    await page.reload();
    await returnToWallet(page);
    await selectAccountByLabel(page, E2E_DEV_ACCOUNT_ALICE_LABEL);
    await openStakingForm(page, STAKING_UI_TEXT.buy);
    await expectStakingToken(page, STAKING_UI_TEXT.sourceAmount, STAKING_UI_TEXT.availableTao);
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, netuid);

    let advanced = await openAdvancedStakingSettings(page);
    const mevShield = advanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield });
    const relayService = advanced.getByRole('switch', { name: STAKING_UI_TEXT.relayService });
    await expect(mevShield).toHaveAttribute('aria-checked', 'true');
    await expect(mevShield).not.toHaveAttribute('aria-disabled', 'true');
    await expect(relayService).toHaveAttribute('aria-checked', 'false');
    await mevShield.click();
    await expect(mevShield).toHaveAttribute('aria-checked', 'false');
    await expect(advanced.getByRole('switch', { name: STAKING_UI_TEXT.relayService })).toHaveCount(0);
    await mevShield.click();
    await expect(mevShield).toHaveAttribute('aria-checked', 'true');
    await relayService.click();

    const relayModes = advanced.getByRole('radiogroup', { name: STAKING_UI_TEXT.relayService });
    const external = relayModes.getByRole('radio', { name: STAKING_UI_TEXT.externalRelay });
    const personal = relayModes.getByRole('radio', { name: STAKING_UI_TEXT.personalRelay });
    await expect(external).toHaveAttribute('aria-disabled', 'true');
    await expect(personal).not.toHaveAttribute('aria-disabled', 'true');
    await personal.click();
    await advanced.getByRole('button', { name: STAKING_UI_TEXT.selectRelayAccount }).click();

    const relayAccountDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectRelayAccountTitle });
    const selectedSigner = relayAccountDialog
        .getByRole('button')
        .filter({ has: relayAccountDialog.getByText(E2E_DEV_ACCOUNT_ALICE_LABEL, { exact: true }) });
    await expect(selectedSigner).toHaveCount(0);
    await relayAccountDialog.getByRole('button').filter({ hasText: E2E_DEV_ACCOUNT_BOB_LABEL }).click();
    await expect(relayAccountDialog).not.toBeVisible();
    const compensate = advanced.getByRole('switch', { name: STAKING_UI_TEXT.compensateRelayFee });
    await expect(compensate).toHaveAttribute('aria-checked', 'true');
    await compensate.click();
    await applyAdvancedStakingSettings(advanced);

    advanced = await openAdvancedStakingSettings(page);
    await expect(advanced.getByRole('switch', { name: STAKING_UI_TEXT.relayService })).toHaveAttribute(
        'aria-checked',
        'true',
    );
    await expect(advanced.getByRole('switch', { name: STAKING_UI_TEXT.compensateRelayFee })).toHaveAttribute(
        'aria-checked',
        'false',
    );
    await applyAdvancedStakingSettings(advanced);

    const executionModes = page.getByRole('group', { name: STAKING_UI_TEXT.executionMode });
    await executionModes.getByRole('button', { name: STAKING_UI_TEXT.executionProxy }).click();
    const delegateDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectDelegate });
    await delegateDialog.getByRole('button').filter({ hasText: E2E_DEV_ACCOUNT_CHARLIE_LABEL }).click();
    advanced = await openAdvancedStakingSettings(page);
    const proxyRelay = advanced.getByRole('switch', { name: STAKING_UI_TEXT.relayService });
    await expect(proxyRelay).toHaveAttribute('aria-disabled', 'true');
    await expect(proxyRelay).toHaveAttribute('aria-describedby');
    await applyAdvancedStakingSettings(advanced);

    await executionModes.getByRole('button', { name: STAKING_UI_TEXT.direct }).click();
    await page.getByRole('button', { name: STAKING_UI_TEXT.goBack }).click();
    await applyFinneyPolicyToLocalnetWallet(page, finneyNetwork, chain.wsEndpoint);
    await openStakingForm(page, STAKING_UI_TEXT.buy);
    await expectStakingToken(page, STAKING_UI_TEXT.sourceAmount, STAKING_UI_TEXT.availableTao);
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, netuid);
    advanced = await openAdvancedStakingSettings(page);
    const finneyRelay = advanced.getByRole('switch', { name: STAKING_UI_TEXT.relayService });
    if ((await finneyRelay.getAttribute('aria-checked')) !== 'true') await finneyRelay.click();
    const finneyExternal = advanced.getByRole('radio', { name: STAKING_UI_TEXT.externalRelay });
    await expect(finneyExternal).not.toHaveAttribute('aria-disabled', 'true');
    await finneyExternal.click();
    await expect(finneyExternal).toHaveAttribute('aria-checked', 'true');
    await applyAdvancedStakingSettings(advanced);

    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, E2E_ROOT_NETUID);
    advanced = await openAdvancedStakingSettings(page);
    const rootMev = advanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield });
    await expect(rootMev).toHaveAttribute('aria-disabled', 'true');
    await expect(rootMev).toHaveAttribute('aria-describedby');
});
