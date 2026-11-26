import type { Page } from '@playwright/test';
import type { ChainHarness } from '../../fixtures/chain';
import {
    E2E_ALICE_ADDRESS,
    E2E_BOB_ADDRESS,
    E2E_CHARLIE_ADDRESS,
    E2E_DEV_ACCOUNT_BOB_LABEL,
    E2E_PASSWORD,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../../fixtures/config';
import { withTimeout } from '../../fixtures/timeout';
import { selectAccountByLabel } from '../../pages/popup';
import { WalletPendingPage } from '../../pages/pending';
import { copyResultHash, readProxyOperation } from '../../pages/proxy';
import {
    addVerifiedStakingProxyRelationships,
    applyAdvancedStakingSettings,
    openAdvancedStakingSettings,
    openStakingForm,
    restorePopupActionMessaging,
    selectAvailableTao,
    selectStakingSubnet,
    setPopupActionFault,
    stakingAmountCard,
    stakingFooterButton,
    STAKING_UI_TEXT,
} from '../../pages/staking';
import { test, expect } from '../../testbed/test';

const STAKE_AMOUNT_TAO = '0.1';
const DELAY_BLOCKS = 5;
const DELAYED_STAKE_SLIPPAGE_PERCENT = '10';
const RESULT_TIMEOUT_MS = 240_000;
const STANDARD_RUNTIME_TEST_TIMEOUT_MS = 600_000;
const INJECTED_STAKING_ERROR = 'Injected terminal staking failure';

type ScopedEvent = Awaited<ReturnType<ChainHarness['extrinsicEvents']>>[number];

function feeEvidence(events: ScopedEvent[], expectedPayer: string): bigint {
    const fees = events.filter(
        (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
    );
    expect(fees).toHaveLength(1);
    const data = fees[0].data as Record<string, unknown>;
    expect(data.who).toBe(expectedPayer);
    const actualFee = BigInt(String(data.actual_fee));
    expect(actualFee).toBeGreaterThan(0n);
    return actualFee;
}

function expectSuccessfulStake(events: ScopedEvent[]): void {
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed')).toHaveLength(0);
    expect(events.filter((event) => event.section === 'subtensorModule' && event.method === 'StakeAdded')).toHaveLength(
        1,
    );
}

async function prepareBuy(page: Page, netuid: number): Promise<void> {
    await selectAccountByLabel(page, 'Alice');
    await openStakingForm(page, STAKING_UI_TEXT.buy);
    await selectAvailableTao(page, STAKING_UI_TEXT.sourceAmount);
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, netuid);
    const sourceAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount });
    await sourceAmount.fill(STAKE_AMOUNT_TAO);
    await expect(sourceAmount).toHaveValue(STAKE_AMOUNT_TAO);
    const noValidators = page.getByRole('alert').getByText(STAKING_UI_TEXT.noValidators, { exact: true });
    await expect
        .poll(async () => {
            if (await stakingFooterButton(page).isEnabled()) return 'ready';
            if (await noValidators.isVisible()) return 'empty';
            return 'loading';
        })
        .not.toBe('loading');
    if (await noValidators.isVisible()) {
        await page.getByRole('button', { name: STAKING_UI_TEXT.chooseValidatorManually }).click();
        const validatorDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
        await validatorDialog
            .getByRole('textbox', { name: STAKING_UI_TEXT.searchOrPasteAddress })
            .fill(E2E_CHARLIE_ADDRESS);
        await validatorDialog.getByRole('button').filter({ hasText: STAKING_UI_TEXT.useCustom }).click();
        await expect(validatorDialog).not.toBeVisible();
        await expect(
            stakingAmountCard(page, STAKING_UI_TEXT.destinationAmount).locator('.validator-pill'),
        ).toBeVisible();
    }
    await expect(sourceAmount).toHaveValue(STAKE_AMOUNT_TAO);
    await expect(stakingFooterButton(page)).toBeEnabled();
}

async function selectProxyExecution(page: Page): Promise<void> {
    const modes = page.getByRole('group', { name: STAKING_UI_TEXT.executionMode });
    await modes.getByRole('button', { name: STAKING_UI_TEXT.executionProxy, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectDelegate });
    await dialog.getByRole('button').filter({ hasText: E2E_DEV_ACCOUNT_BOB_LABEL }).click();
    await expect(page.getByText(STAKING_UI_TEXT.signingAs, { exact: true })).toBeVisible();
    await expect(page.locator('.stake-form-account-picker').last()).toContainText(E2E_DEV_ACCOUNT_BOB_LABEL);
}

async function disableMev(page: Page): Promise<void> {
    const advanced = await openAdvancedStakingSettings(page);
    const mev = advanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield });
    if ((await mev.getAttribute('aria-checked')) === 'true') await mev.click();
    await expect(mev).toHaveAttribute('aria-checked', 'false');
    await applyAdvancedStakingSettings(advanced);
}

async function configureDelayedProxyStaking(page: Page): Promise<void> {
    const advanced = await openAdvancedStakingSettings(page);
    const mev = advanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield });
    if ((await mev.getAttribute('aria-checked')) === 'true') await mev.click();
    await expect(mev).toHaveAttribute('aria-checked', 'false');
    await advanced.getByRole('textbox', { name: STAKING_UI_TEXT.customSlippage }).fill(DELAYED_STAKE_SLIPPAGE_PERCENT);
    const allowPartial = advanced.getByRole('switch', { name: STAKING_UI_TEXT.allowPartial });
    if ((await allowPartial.getAttribute('aria-checked')) !== 'true') await allowPartial.click();
    await expect(allowPartial).toHaveAttribute('aria-checked', 'true');
    await applyAdvancedStakingSettings(advanced);
}

async function selectPersonalRelay(page: Page): Promise<void> {
    const advanced = await openAdvancedStakingSettings(page);
    const mev = advanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield });
    if ((await mev.getAttribute('aria-checked')) !== 'true') await mev.click();
    const relay = advanced.getByRole('switch', { name: STAKING_UI_TEXT.relayService });
    if ((await relay.getAttribute('aria-checked')) !== 'true') await relay.click();
    const modes = advanced.getByRole('radiogroup', { name: STAKING_UI_TEXT.relayService });
    await modes.getByRole('radio', { name: STAKING_UI_TEXT.personalRelay }).click();
    await advanced.getByRole('button', { name: STAKING_UI_TEXT.selectRelayAccount }).click();
    const accountDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectRelayAccountTitle });
    await accountDialog.getByRole('button').filter({ hasText: E2E_DEV_ACCOUNT_BOB_LABEL }).click();
    const compensate = advanced.getByRole('switch', { name: STAKING_UI_TEXT.compensateRelayFee });
    if ((await compensate.getAttribute('aria-checked')) === 'true') await compensate.click();
    await expect(compensate).toHaveAttribute('aria-checked', 'false');
    await applyAdvancedStakingSettings(advanced);
}

async function submitBuy(page: Page): Promise<void> {
    await stakingFooterButton(page).click();
    await expect(page.getByRole('heading', { name: `${STAKING_UI_TEXT.confirm} Buy`, exact: true })).toBeVisible();
    await page.getByPlaceholder(STAKING_UI_TEXT.walletPassword).fill(E2E_PASSWORD);
    const submit = page.getByRole('button', { name: STAKING_UI_TEXT.confirmSend, exact: true });
    await expect(submit).toBeEnabled();
    await submit.click();
    const done = page.getByRole('heading', { name: STAKING_UI_TEXT.done, exact: true });
    const failure = page.getByRole('dialog', { name: 'Staking failed', exact: true });
    await expect(done.or(failure).first()).toBeVisible({
        timeout: RESULT_TIMEOUT_MS,
    });
    if (await failure.isVisible()) throw new Error(`Buy failed: ${await failure.innerText()}`);
    expect(await done.isVisible()).toBe(true);
}

test.describe('Staking proxy and MEV execution', () => {
    test.describe.configure({ retries: 0, timeout: STANDARD_RUNTIME_TEST_TIMEOUT_MS });

    /**
     * Rejects promptly on a terminal staking error without submitting a transaction or reporting success.
     */
    test('fails promptly when Buy returns a terminal staking error', async ({ extension, chain, wallet }) => {
        const netuid = await chain.createSubnet('alice', 'charlie');
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
        const page = await extension.openPopup();
        await prepareBuy(page, netuid);
        await disableMev(page);
        const before = {
            balance: await chain.freeBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            stake: await chain.stakeTotal(E2E_ALICE_ADDRESS, netuid),
        };
        await setPopupActionFault(page, 'start_stake', { kind: 'error', message: INJECTED_STAKING_ERROR });
        try {
            await expect(
                withTimeout(submitBuy(page), E2E_UI_SETTLE_TIMEOUT_MS, 'Terminal staking error'),
            ).rejects.toThrow(INJECTED_STAKING_ERROR);
            await expect(page.getByRole('dialog', { name: 'Staking failed', exact: true })).toBeVisible();
            await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.done, exact: true })).not.toBeVisible();
            expect(await chain.freeBalance(E2E_ALICE_ADDRESS)).toBe(before.balance);
            expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(before.nonce);
            expect(await chain.stakeTotal(E2E_ALICE_ADDRESS, netuid)).toBe(before.stake);
        } finally {
            await restorePopupActionMessaging(page);
            await page.close();
        }
    });

    /**
     * Description:
     * Stakes through a zero-delay Staking proxy and proves the real account, signer, fee payer, and stake delta.
     *
     * Steps:
     * 1. Create a subnet and import Alice and Bob into a fresh wallet.
     * 2. Add and verify a zero-delay Alice-to-Bob Staking proxy relationship.
     * 3. Select Bob in Proxy, disable MEV Shield, and submit a Buy.
     * 4. Verify the wallet result, scoped ProxyExecuted and StakeAdded events, balances, and nonces.
     */
    test('stakes through a zero-delay proxy', async ({ extension, chain, wallet }) => {
        const netuid = await chain.createSubnet('alice', 'charlie');
        await chain.disableSubnetPoolEmission(netuid);
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        const page = await extension.openPopup();
        await addVerifiedStakingProxyRelationships(page, chain, [
            {
                realAccountName: 'alice',
                realAddress: E2E_ALICE_ADDRESS,
                delegateAccountName: 'bob',
                delegateAddress: E2E_BOB_ADDRESS,
            },
        ]);
        await page.reload();
        await prepareBuy(page, netuid);
        await selectProxyExecution(page);
        await disableMev(page);

        const before = {
            realFree: await chain.freeBalance(E2E_ALICE_ADDRESS),
            realNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            signerFree: await chain.freeBalance(E2E_BOB_ADDRESS),
            signerNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            stake: await chain.stakeTotal(E2E_ALICE_ADDRESS, netuid),
        };
        await submitBuy(page);
        const operation = await readProxyOperation(page, chain);
        expect(
            operation.events.filter((event) => event.section === 'proxy' && event.method === 'ProxyExecuted'),
        ).toHaveLength(1);
        expectSuccessfulStake(operation.events);
        expect(feeEvidence(operation.events, E2E_BOB_ADDRESS)).toBe(operation.actualFeeRao);

        const after = {
            realFree: await chain.freeBalance(E2E_ALICE_ADDRESS),
            realNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            signerFree: await chain.freeBalance(E2E_BOB_ADDRESS),
            signerNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            stake: await chain.stakeTotal(E2E_ALICE_ADDRESS, netuid),
        };
        expect(after.stake).toBeGreaterThan(before.stake);
        expect(after.realFree).toBeLessThan(before.realFree);
        expect(after.realNonce).toBe(before.realNonce);
        expect(before.signerFree - after.signerFree).toBe(operation.actualFeeRao);
        expect(after.signerNonce).toBe(before.signerNonce + 1);
        await page.close();
        expect(extension.getExtensionPageCount()).toBe(0);
    });

    /**
     * Description:
     * Announces delayed proxy staking and executes it from Pending only after the configured block height.
     *
     * Steps:
     * 1. Create a subnet, import Alice and Bob, and add a five-block Staking proxy.
     * 2. Submit a proxy Buy with MEV Shield off and verify only the announcement and exact deposit.
     * 3. Wait until the announcement is ready and execute it through Pending.
     * 4. Verify ProxyExecuted, StakeAdded, stake delta, fee payer, nonces, and deposit cleanup.
     */
    test('announces and executes delayed proxy staking', async ({ extension, chain, wallet }) => {
        const netuid = await chain.createSubnet('alice', 'charlie');
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        const page = await extension.openPopup();
        await addVerifiedStakingProxyRelationships(page, chain, [
            {
                realAccountName: 'alice',
                realAddress: E2E_ALICE_ADDRESS,
                delegateAccountName: 'bob',
                delegateAddress: E2E_BOB_ADDRESS,
                delay: DELAY_BLOCKS,
            },
        ]);
        await page.reload();
        await prepareBuy(page, netuid);
        await selectProxyExecution(page);
        await configureDelayedProxyStaking(page);

        const deposit = await chain.announcementDepositForOne();
        const before = {
            realFree: await chain.freeBalance(E2E_ALICE_ADDRESS),
            realNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            signerBalance: await chain.accountBalance(E2E_BOB_ADDRESS),
            signerNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            stake: await chain.stakeTotal(E2E_ALICE_ADDRESS, netuid),
        };
        await submitBuy(page);
        await expect(page.getByText('Staking announced', { exact: true })).toBeVisible();
        const announced = await readProxyOperation(page, chain);
        expect(
            announced.events.filter((event) => event.section === 'proxy' && event.method === 'Announced'),
        ).toHaveLength(1);
        expect(
            announced.events.filter((event) => event.section === 'subtensorModule' && event.method === 'StakeAdded'),
        ).toHaveLength(0);
        expect(feeEvidence(announced.events, E2E_BOB_ADDRESS)).toBe(announced.actualFeeRao);
        const storage = await chain.proxyAnnouncements(E2E_BOB_ADDRESS);
        expect(storage.entries).toHaveLength(1);
        expect(storage.deposit).toBe(deposit);
        await page.close();

        const pending = await WalletPendingPage.open(extension);
        await pending.expectSingleAnnouncement('Pending');
        await chain.waitForFinalizedBlock(storage.entries[0].height + DELAY_BLOCKS + 1);
        await pending.expectSingleAnnouncement('Ready');
        await pending.execute('Bob');
        const executed = await readProxyOperation(pending.page, chain);
        expect(
            executed.events.filter((event) => event.section === 'proxy' && event.method === 'ProxyExecuted'),
        ).toHaveLength(1);
        expectSuccessfulStake(executed.events);
        expect(feeEvidence(executed.events, E2E_BOB_ADDRESS)).toBe(executed.actualFeeRao);

        const after = {
            realFree: await chain.freeBalance(E2E_ALICE_ADDRESS),
            realNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            signerBalance: await chain.accountBalance(E2E_BOB_ADDRESS),
            signerNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            stake: await chain.stakeTotal(E2E_ALICE_ADDRESS, netuid),
        };
        expect(after.stake).toBeGreaterThan(before.stake);
        expect(after.realFree).toBeLessThan(before.realFree);
        expect(after.realNonce).toBe(before.realNonce);
        expect(after.signerBalance.reserved).toBe(before.signerBalance.reserved);
        expect(before.signerBalance.free - after.signerBalance.free).toBe(
            announced.actualFeeRao + executed.actualFeeRao,
        );
        expect(after.signerNonce).toBe(before.signerNonce + 2);
        expect(await chain.proxyAnnouncements(E2E_BOB_ADDRESS)).toEqual({ entries: [], deposit: 0n });
        await pending.dismissResult();
        await pending.expectEmpty();
        await pending.close();
    });

    test.describe('MEV execution', () => {
        test.use({ localnetRunArgs: ['False'] });

        /**
         * Description:
         * Completes same-signer MEV-protected staking and proves both wrapper and inner finalized transactions.
         *
         * Steps:
         * 1. Fail setup if the live runtime lacks submit_encrypted or an initialized NextKey.
         * 2. Create a subnet, import Alice, and submit a direct Buy with MEV Shield enabled.
         * 3. Verify the nested wallet result and the scoped encrypted-wrapper event.
         * 4. Match the inner transaction, StakeAdded event, stake delta, two nonces, and Alice as both fee payers.
         */
        test('stakes with same-signer MEV protection', async ({ extension, chain, wallet }) => {
            const netuid = await chain.createSubnet('alice', 'charlie');
            await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
            const runtime = await chain.runtimeVersion();
            const mevReady = await chain.assertMevShieldRuntime();
            console.info('[MEV-EVIDENCE]', JSON.stringify({ flow: 'same-signer', runtime, mevReady }));
            const page = await extension.openPopup();
            await prepareBuy(page, netuid);
            const advanced = await openAdvancedStakingSettings(page);
            const mev = advanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield });
            await expect(mev).toHaveAttribute('aria-checked', 'true');
            const relay = advanced.getByRole('switch', { name: STAKING_UI_TEXT.relayService });
            await expect(relay).toHaveAttribute('aria-checked', 'false');
            await applyAdvancedStakingSettings(advanced);

            const before = {
                balance: await chain.freeBalance(E2E_ALICE_ADDRESS),
                nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
                stake: await chain.stakeTotal(E2E_ALICE_ADDRESS, netuid),
            };
            const firstBlock = await chain.blockNumber();
            await submitBuy(page);
            await expect(page.getByText('Wrapper submitted', { exact: true })).toBeVisible();
            await expect(page.getByText('Inner transaction verified', { exact: true })).toBeVisible();
            const wrapper = await readProxyOperation(page, chain);
            expect(
                wrapper.events.filter(
                    (event) => event.section === 'mevShield' && event.method === 'EncryptedSubmitted',
                ),
            ).toHaveLength(1);
            const wrapperFee = feeEvidence(wrapper.events, E2E_ALICE_ADDRESS);
            expect(wrapperFee).toBe(wrapper.actualFeeRao);
            const wrapperBlock = await chain.blockNumberAt(wrapper.blockHash);

            const innerTxHash = await copyResultHash(page, STAKING_UI_TEXT.copyTransactionHash, 1);
            const inner = await chain.findExtrinsicByHash(innerTxHash, firstBlock, await chain.blockNumber());
            expectSuccessfulStake(inner.events);
            const innerFee = feeEvidence(inner.events, E2E_ALICE_ADDRESS);
            const after = {
                balance: await chain.freeBalance(E2E_ALICE_ADDRESS),
                nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
                stake: await chain.stakeTotal(E2E_ALICE_ADDRESS, netuid),
            };
            expect(after.stake).toBeGreaterThan(before.stake);
            expect(before.balance - after.balance).toBeGreaterThan(wrapper.actualFeeRao + innerFee);
            expect(after.nonce).toBe(before.nonce + 2);
            console.info(
                '[MEV-EVIDENCE]',
                JSON.stringify({
                    flow: 'same-signer',
                    wrapper: {
                        txHash: wrapper.txHash,
                        blockHash: wrapper.blockHash,
                        blockNumber: wrapperBlock,
                        feePayer: E2E_ALICE_ADDRESS,
                        feeRao: wrapperFee.toString(),
                    },
                    inner: {
                        txHash: innerTxHash,
                        blockHash: inner.blockHash,
                        blockNumber: inner.blockNumber,
                        feePayer: E2E_ALICE_ADDRESS,
                        feeRao: innerFee.toString(),
                    },
                    nonce: { before: before.nonce, after: after.nonce },
                    stake: { before: before.stake.toString(), after: after.stake.toString() },
                }),
            );
            await page.close();
        });

        /**
         * Description:
         * Uses Bob as a personal relay and proves separate nonce and fee ownership for the inner and wrapper signers.
         *
         * Steps:
         * 1. Fail setup if the live MEV runtime capability is missing.
         * 2. Create a subnet, import Alice and Bob, and select Bob as personal relay without compensation.
         * 3. Submit Alice's direct Buy and verify the nested wrapper and inner wallet result.
         * 4. Prove Bob paid the wrapper fee, Alice paid the inner fee, both nonces advanced once, and Alice's stake increased.
         */
        test('stakes through a personal MEV relay', async ({ extension, chain, wallet }) => {
            const netuid = await chain.createSubnet('alice', 'charlie');
            await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
                { label: 'Alice', pair: chain.devPair('alice') },
                { label: 'Bob', pair: chain.devPair('bob') },
            ]);
            const runtime = await chain.runtimeVersion();
            const mevReady = await chain.assertMevShieldRuntime();
            console.info('[MEV-EVIDENCE]', JSON.stringify({ flow: 'personal-relay', runtime, mevReady }));
            const page = await extension.openPopup();
            await prepareBuy(page, netuid);
            await selectPersonalRelay(page);

            const before = {
                mainBalance: await chain.freeBalance(E2E_ALICE_ADDRESS),
                mainNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
                relayBalance: await chain.freeBalance(E2E_BOB_ADDRESS),
                relayNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
                stake: await chain.stakeTotal(E2E_ALICE_ADDRESS, netuid),
            };
            const firstBlock = await chain.blockNumber();
            await submitBuy(page);
            await expect(page.getByText('Wrapper submitted', { exact: true })).toBeVisible();
            await expect(page.getByText('Inner transaction verified', { exact: true })).toBeVisible();
            const wrapper = await readProxyOperation(page, chain);
            expect(
                wrapper.events.filter(
                    (event) => event.section === 'mevShield' && event.method === 'EncryptedSubmitted',
                ),
            ).toHaveLength(1);
            const wrapperFee = feeEvidence(wrapper.events, E2E_BOB_ADDRESS);
            expect(wrapperFee).toBe(wrapper.actualFeeRao);
            const wrapperBlock = await chain.blockNumberAt(wrapper.blockHash);

            const innerTxHash = await copyResultHash(page, STAKING_UI_TEXT.copyTransactionHash, 1);
            const inner = await chain.findExtrinsicByHash(innerTxHash, firstBlock, await chain.blockNumber());
            expectSuccessfulStake(inner.events);
            const innerFee = feeEvidence(inner.events, E2E_ALICE_ADDRESS);
            const after = {
                mainBalance: await chain.freeBalance(E2E_ALICE_ADDRESS),
                mainNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
                relayBalance: await chain.freeBalance(E2E_BOB_ADDRESS),
                relayNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
                stake: await chain.stakeTotal(E2E_ALICE_ADDRESS, netuid),
            };
            expect(after.stake).toBeGreaterThan(before.stake);
            expect(before.mainBalance - after.mainBalance).toBeGreaterThan(innerFee);
            expect(before.relayBalance - after.relayBalance).toBe(wrapper.actualFeeRao);
            expect(after.mainNonce).toBe(before.mainNonce + 1);
            expect(after.relayNonce).toBe(before.relayNonce + 1);
            console.info(
                '[MEV-EVIDENCE]',
                JSON.stringify({
                    flow: 'personal-relay',
                    wrapper: {
                        txHash: wrapper.txHash,
                        blockHash: wrapper.blockHash,
                        blockNumber: wrapperBlock,
                        feePayer: E2E_BOB_ADDRESS,
                        feeRao: wrapperFee.toString(),
                    },
                    inner: {
                        txHash: innerTxHash,
                        blockHash: inner.blockHash,
                        blockNumber: inner.blockNumber,
                        feePayer: E2E_ALICE_ADDRESS,
                        feeRao: innerFee.toString(),
                    },
                    nonce: {
                        mainBefore: before.mainNonce,
                        mainAfter: after.mainNonce,
                        relayBefore: before.relayNonce,
                        relayAfter: after.relayNonce,
                    },
                    stake: { before: before.stake.toString(), after: after.stake.toString() },
                }),
            );
            await page.close();
        });
    });
});
