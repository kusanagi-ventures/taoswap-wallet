import { blake2AsHex } from '@polkadot/util-crypto';
import type { Page } from '@playwright/test';
import type { ChainHarness } from '../../fixtures/chain';
import {
    E2E_ALICE_ADDRESS,
    E2E_BOB_ADDRESS,
    E2E_CHARLIE_ADDRESS,
    E2E_FUNDED_AMOUNT_RAO,
    E2E_LOCALNET_ACCOUNT_LABEL,
    E2E_PASSWORD,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../../fixtures/config';
import { getPopupState, selectAccountByLabel, sendPopupAction } from '../../pages/popup';
import {
    applyAdvancedStakingSettings,
    getStakingPositionTotalRao,
    openAdvancedStakingSettings,
    openStakingForm,
    prepareLocalnetStakingWallet,
    selectAvailableTao,
    selectStakingSubnet,
    stakingAmountCard,
    stakingFooterButton,
    STAKING_UI_TEXT,
} from '../../pages/staking';
import { test, expect } from '../../testbed/test';

const ROUTE_AMOUNT = '0.1';
const EXCESSIVE_AMOUNT = '999999999';
const STAKE_SETUP_AMOUNT_RAO = 200_000_000n;
const EXTRINSIC_HASH_BITS = 256;
const FULL_HASH_PATTERN = /^0x[0-9a-f]{64}$/i;
const CHAIN_GET_BLOCK_HASH_RPC = 'chain_getBlockHash';
const FEE_PAID_EVENT = { section: 'transactionPayment', method: 'TransactionFeePaid' } as const;
const FEE_PAID_ACTUAL_FEE_FIELD = 'actual_fee';

type ScopedEvent = Awaited<ReturnType<ChainHarness['extrinsicEvents']>>[number];

function stringifyEvidence(value: unknown): string {
    return JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? item.toString() : item), 2);
}

interface FinalizedOperation {
    events: ScopedEvent[];
    blockHash: string;
}

interface FailedOperation extends FinalizedOperation {
    actualFeeRao: bigint;
    blockHash: string;
    extrinsicIndex: number;
}

async function copyResultHash(page: Page, ariaLabel: string): Promise<string> {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const sentinel = `not-a-hash-${ariaLabel}-${Date.now()}`;
    await page.evaluate((value) => navigator.clipboard.writeText(value), sentinel);

    const copyButton = page.getByRole('button', { name: ariaLabel, exact: true });
    await copyButton.click();
    await expect(copyButton).toHaveClass(/copy-btn--copied/);

    const value = await page.evaluate(() => navigator.clipboard.readText());
    expect(value).not.toBe(sentinel);
    expect(value).toMatch(FULL_HASH_PATTERN);
    return value;
}

async function readFinalizedOperation(page: Page, chain: ChainHarness): Promise<FinalizedOperation> {
    const txHash = await copyResultHash(page, STAKING_UI_TEXT.copyTransactionHash);
    const blockHash = await copyResultHash(page, STAKING_UI_TEXT.copyBlockHash);
    const extrinsics = await chain.blockExtrinsics(blockHash);
    const matchingIndexes = extrinsics.flatMap((extrinsic, index) =>
        blake2AsHex(extrinsic, EXTRINSIC_HASH_BITS).toLowerCase() === txHash.toLowerCase() ? [index] : [],
    );
    expect(matchingIndexes).toHaveLength(1);

    const events = await chain.extrinsicEvents(blockHash, matchingIndexes[0]);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed')).toHaveLength(0);

    const feeEvents = events.filter(
        (event) => event.section === FEE_PAID_EVENT.section && event.method === FEE_PAID_EVENT.method,
    );
    expect(feeEvents).toHaveLength(1);
    expect(BigInt(String((feeEvents[0].data as Record<string, unknown>)[FEE_PAID_ACTUAL_FEE_FIELD]))).toBeGreaterThan(
        0n,
    );

    return { blockHash, events };
}

async function stakeFor(
    chain: ChainHarness,
    coldkey: string,
    hotkey: string,
    netuid: number,
    blockHash: string,
): Promise<bigint> {
    const position = (await chain.stakePositions(coldkey, blockHash)).find(
        (candidate) => candidate.hotkey === hotkey && candidate.netuid === netuid,
    );
    return position?.stake ?? 0n;
}

async function findFailedOperation(
    chain: ChainHarness,
    firstBlock: number,
    lastBlock: number,
    feePayer: string,
): Promise<FailedOperation> {
    const client = await chain.connect();
    const matches: FailedOperation[] = [];

    for (let blockNumber = firstBlock; blockNumber <= lastBlock; blockNumber += 1) {
        const blockHash = (await client.request(CHAIN_GET_BLOCK_HASH_RPC, [blockNumber])) as string | null;
        if (!blockHash) continue;
        const extrinsics = await chain.blockExtrinsics(blockHash);

        for (let extrinsicIndex = 0; extrinsicIndex < extrinsics.length; extrinsicIndex += 1) {
            const scopedEvents = await chain.extrinsicEvents(blockHash, extrinsicIndex);
            const failedEvents = scopedEvents.filter(
                (event) => event.section === 'system' && event.method === 'ExtrinsicFailed',
            );
            const feeEvents = scopedEvents.filter(
                (event) =>
                    event.section === FEE_PAID_EVENT.section &&
                    event.method === FEE_PAID_EVENT.method &&
                    (event.data as Record<string, unknown>).who === feePayer,
            );
            if (failedEvents.length !== 1 || feeEvents.length !== 1) continue;

            matches.push({
                actualFeeRao: BigInt(String((feeEvents[0].data as Record<string, unknown>)[FEE_PAID_ACTUAL_FEE_FIELD])),
                blockHash,
                events: scopedEvents,
                extrinsicIndex,
            });
        }
    }

    expect(matches).toHaveLength(1);
    expect(matches[0].actualFeeRao).toBeGreaterThan(0n);
    return matches[0];
}

async function expectReviewRoute(page: Parameters<typeof stakingFooterButton>[0], operation: 'Buy' | 'Sell' | 'Swap') {
    await expect(stakingFooterButton(page)).toBeEnabled();
    await stakingFooterButton(page).click();
    await expect(
        page.getByRole('heading', {
            name: `${STAKING_UI_TEXT.confirm} ${operation}`,
            exact: true,
        }),
    ).toBeVisible();
    await page.getByRole('button', { name: STAKING_UI_TEXT.back, exact: true }).click();
    await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.swap })).toBeVisible();
}

/**
 * Description: Routes Buy, Sell, and Swap from the selected source and destination sides.
 *
 * Steps:
 * 1. Create two subnets, fund the wallet, and open the Buy route.
 * 2. Check invalid amounts, then review Buy, Sell, and Swap routes through the shared form.
 * 3. Submit a direct Buy and verify its result hashes and increased stake.
 */
test('routes Buy, Sell, and Swap and submits a direct Buy', async ({ extension, chain }) => {
    const sourceNetuid = await chain.createSubnet('alice', 'bob');
    const destinationNetuid = await chain.createSubnet('alice', 'charlie');
    const page = await extension.openPopup();
    await prepareLocalnetStakingWallet(page, chain.wsEndpoint);

    const importedAccount = (await getPopupState(page)).accounts.find(
        (account) => account.label === E2E_LOCALNET_ACCOUNT_LABEL,
    );
    if (!importedAccount) throw new Error(`Missing imported account ${E2E_LOCALNET_ACCOUNT_LABEL}.`);
    await chain.transferFromAlice(importedAccount.address, E2E_FUNDED_AMOUNT_RAO);
    await expect
        .poll(() => chain.freeBalance(importedAccount.address), { timeout: E2E_UI_SETTLE_TIMEOUT_MS })
        .toBeGreaterThan(0n);

    await openStakingForm(page, STAKING_UI_TEXT.buy);
    const sourceAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount });
    const flipSides = page.getByRole('button', { name: STAKING_UI_TEXT.flipSides });
    await expect(sourceAmount).toHaveValue('');
    await expect(stakingFooterButton(page)).toBeDisabled();
    await expect(flipSides).toBeEnabled();
    await sourceAmount.fill('0');
    await expect(stakingFooterButton(page)).toBeDisabled();

    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, sourceNetuid);
    await sourceAmount.fill(ROUTE_AMOUNT);
    await expect(stakingFooterButton(page)).toBeEnabled();
    await sourceAmount.fill(EXCESSIVE_AMOUNT);
    await expect(stakingFooterButton(page)).toBeDisabled();
    await sourceAmount.fill(ROUTE_AMOUNT);
    await expectReviewRoute(page, 'Buy');

    // Flipping the cards keeps the selected route values.
    await flipSides.click();
    await expectReviewRoute(page, 'Sell');

    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, destinationNetuid);
    await sourceAmount.fill(ROUTE_AMOUNT);
    await expectReviewRoute(page, 'Swap');

    await page.getByRole('button', { name: STAKING_UI_TEXT.goBack, exact: true }).click();
    await selectAccountByLabel(page, E2E_LOCALNET_ACCOUNT_LABEL);
    await openStakingForm(page, STAKING_UI_TEXT.buy);
    await selectAvailableTao(page, STAKING_UI_TEXT.sourceAmount);
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, sourceNetuid);
    await sourceAmount.fill(ROUTE_AMOUNT);

    const advanced = await openAdvancedStakingSettings(page);
    const mevShield = advanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield });
    await expect(mevShield).toHaveAttribute('aria-checked', 'true');
    await mevShield.click();
    await applyAdvancedStakingSettings(advanced);

    const stakeBefore = await getStakingPositionTotalRao(page, importedAccount.address, sourceNetuid);
    await stakingFooterButton(page).click();
    await expect(page.getByRole('heading', { name: `${STAKING_UI_TEXT.confirm} Buy`, exact: true })).toBeVisible();

    await page.getByPlaceholder(STAKING_UI_TEXT.walletPassword).fill(E2E_PASSWORD);
    const confirmSend = page.getByRole('button', { name: STAKING_UI_TEXT.confirmSend, exact: true });
    await expect(confirmSend).toBeEnabled();
    await confirmSend.click();

    await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.done, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await expect(page.getByRole('button', { name: STAKING_UI_TEXT.copyTransactionHash, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: STAKING_UI_TEXT.copyBlockHash, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: STAKING_UI_TEXT.done, exact: true })).toBeVisible();

    await expect
        .poll(
            async () => (await getStakingPositionTotalRao(page, importedAccount.address, sourceNetuid)) > stakeBefore,
            { timeout: E2E_UI_SETTLE_TIMEOUT_MS },
        )
        .toBe(true);
});

/**
 * Description: Sells stake directly and proves the finalized removal on-chain.
 *
 * Steps:
 * 1. Create and fund Alice's stake position with Bob.
 * 2. Submit a direct Sell from the wallet UI.
 * 3. Compare source stake at the parent and inclusion blocks, then verify StakeRemoved, fee payer, and nonce.
 */
test('sells stake and proves the finalized removal', async ({ extension, chain, wallet }, testInfo) => {
    const sourceNetuid = await chain.createSubnet('alice', 'bob');
    await chain.addStake('alice', 'bob', sourceNetuid, STAKE_SETUP_AMOUNT_RAO);
    await chain.disableSubnetPoolEmission(sourceNetuid);
    await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);

    const page = await extension.openPopup();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await expect
        .poll(
            async () =>
                (await sendPopupAction(page, 'get_stake_positions', { address: E2E_ALICE_ADDRESS })).positions.some(
                    (position) => position.netuid === sourceNetuid && position.hotkey === E2E_BOB_ADDRESS,
                ),
            { timeout: E2E_UI_SETTLE_TIMEOUT_MS },
        )
        .toBe(true);

    await openStakingForm(page, STAKING_UI_TEXT.sell);
    const advanced = await openAdvancedStakingSettings(page);
    const useAllPositions = advanced.getByRole('switch', { name: STAKING_UI_TEXT.useAllPositions });
    await expect(useAllPositions).toHaveAttribute('aria-checked', 'true');
    await useAllPositions.click();
    const mevShield = advanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield });
    if ((await mevShield.getAttribute('aria-checked')) === 'true') await mevShield.click();
    await applyAdvancedStakingSettings(advanced);

    await selectStakingSubnet(page, STAKING_UI_TEXT.sourceAmount, sourceNetuid);
    await selectAvailableTao(page, STAKING_UI_TEXT.destinationAmount);
    const sourceValidator = stakingAmountCard(page, STAKING_UI_TEXT.sourceAmount).locator('.validator-pill');
    await sourceValidator.click();
    const positionDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
    await positionDialog
        .getByRole('button')
        .filter({ hasText: E2E_BOB_ADDRESS.slice(0, 8) })
        .click();
    await expect(positionDialog).not.toBeVisible();
    const sourceAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount });
    await expect(stakingFooterButton(page)).toBeEnabled();
    await sourceAmount.fill(ROUTE_AMOUNT);
    await expect(sourceAmount).toHaveValue(ROUTE_AMOUNT);
    await expect(stakingFooterButton(page)).toBeEnabled();

    const nonceBefore = await chain.accountNonce(E2E_ALICE_ADDRESS);
    await stakingFooterButton(page).click();
    await expect(page.getByRole('heading', { name: `${STAKING_UI_TEXT.confirm} Sell`, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await page.getByPlaceholder(STAKING_UI_TEXT.walletPassword).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: STAKING_UI_TEXT.confirmSend, exact: true }).click();
    await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.done, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });

    const operation = await readFinalizedOperation(page, chain);
    const parentBlockHash = await chain.parentBlockHash(operation.blockHash);
    const sourceStakeBefore = await stakeFor(chain, E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, sourceNetuid, parentBlockHash);
    const sourceStakeAfter = await stakeFor(
        chain,
        E2E_ALICE_ADDRESS,
        E2E_BOB_ADDRESS,
        sourceNetuid,
        operation.blockHash,
    );
    expect(sourceStakeAfter).toBeLessThan(sourceStakeBefore);
    await testInfo.attach('sell-scoped-events.json', {
        body: Buffer.from(stringifyEvidence(operation.events)),
        contentType: 'application/json',
    });
    const stakeRemoved = operation.events.filter(
        (event) => event.section === 'subtensorModule' && event.method === 'StakeRemoved',
    );
    expect(stakeRemoved).toHaveLength(1);
    const stakeRemovedData = stakeRemoved[0].data as unknown[];
    expect(stakeRemovedData).toHaveLength(6);
    expect(stakeRemovedData[0]).toBe(E2E_ALICE_ADDRESS);
    expect(stakeRemovedData[1]).toBe(E2E_BOB_ADDRESS);
    expect(BigInt(String(stakeRemovedData[2]))).toBeGreaterThan(0n);
    const removedAlphaRao = BigInt(String(stakeRemovedData[3]));
    expect(removedAlphaRao).toBeGreaterThan(0n);
    expect(removedAlphaRao).toBeLessThan(sourceStakeBefore);
    expect(stakeRemovedData[4]).toBe(sourceNetuid);

    const feeData = operation.events.find(
        (event) => event.section === FEE_PAID_EVENT.section && event.method === FEE_PAID_EVENT.method,
    )?.data as Record<string, unknown>;
    expect(feeData.who).toBe(E2E_ALICE_ADDRESS);
    expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(nonceBefore + 1);
    expect(extension.getExtensionPageCount()).toBe(1);
    expect(pageErrors).toEqual([]);
    await page.close();
});

/**
 * Description: Swaps stake between subnets and proves both sides of the move.
 *
 * Steps:
 * 1. Create source and destination subnets and fund the source position.
 * 2. Submit a direct Swap from the wallet UI.
 * 3. Compare both positions at the parent and inclusion blocks, then verify scoped events, fee payer, and nonce.
 */
test('swaps stake and proves both position changes', async ({ extension, chain, wallet }, testInfo) => {
    const sourceNetuid = await chain.createSubnet('alice', 'bob');
    const destinationNetuid = await chain.createSubnet('alice', 'bob');
    await chain.addStake('alice', 'bob', sourceNetuid, STAKE_SETUP_AMOUNT_RAO);
    await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);

    const page = await extension.openPopup();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await expect
        .poll(
            async () =>
                (await sendPopupAction(page, 'get_stake_positions', { address: E2E_ALICE_ADDRESS })).positions.some(
                    (position) => position.netuid === sourceNetuid && position.hotkey === E2E_BOB_ADDRESS,
                ),
            { timeout: E2E_UI_SETTLE_TIMEOUT_MS },
        )
        .toBe(true);

    await openStakingForm(page, STAKING_UI_TEXT.swap);
    const advanced = await openAdvancedStakingSettings(page);
    const useAllPositions = advanced.getByRole('switch', { name: STAKING_UI_TEXT.useAllPositions });
    await expect(useAllPositions).toHaveAttribute('aria-checked', 'true');
    await useAllPositions.click();
    const mevShield = advanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield });
    if ((await mevShield.getAttribute('aria-checked')) === 'true') await mevShield.click();
    const recommendedValidator = advanced.getByRole('switch', { name: STAKING_UI_TEXT.recommendedValidator });
    await expect(recommendedValidator).toHaveAttribute('aria-checked', 'true');
    await recommendedValidator.click();
    await applyAdvancedStakingSettings(advanced);

    await selectStakingSubnet(page, STAKING_UI_TEXT.sourceAmount, sourceNetuid);
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, destinationNetuid);
    const sourceValidator = stakingAmountCard(page, STAKING_UI_TEXT.sourceAmount).locator('.validator-pill');
    await sourceValidator.click();
    const positionDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
    await positionDialog
        .getByRole('button')
        .filter({ hasText: E2E_BOB_ADDRESS.slice(0, 8) })
        .click();
    await expect(positionDialog).not.toBeVisible();
    const destinationValidator = stakingAmountCard(page, STAKING_UI_TEXT.destinationAmount).locator('.validator-pill');
    await destinationValidator.click();
    const destinationValidatorDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
    await destinationValidatorDialog
        .getByRole('textbox', { name: STAKING_UI_TEXT.searchOrPasteAddress })
        .fill(E2E_BOB_ADDRESS);
    await destinationValidatorDialog.getByRole('button').filter({ hasText: STAKING_UI_TEXT.useCustom }).click();
    await expect(destinationValidatorDialog).not.toBeVisible();
    const sourceAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount });
    await expect(stakingFooterButton(page)).toBeEnabled();
    await sourceAmount.fill(ROUTE_AMOUNT);
    await expect(sourceAmount).toHaveValue(ROUTE_AMOUNT);
    await expect(stakingFooterButton(page)).toBeEnabled();

    const nonceBefore = await chain.accountNonce(E2E_ALICE_ADDRESS);

    await stakingFooterButton(page).click();
    await expect(page.getByRole('heading', { name: `${STAKING_UI_TEXT.confirm} Swap`, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await page.getByPlaceholder(STAKING_UI_TEXT.walletPassword).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: STAKING_UI_TEXT.confirmSend, exact: true }).click();
    await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.done, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });

    const operation = await readFinalizedOperation(page, chain);
    const parentBlockHash = await chain.parentBlockHash(operation.blockHash);
    const [sourceStakeBefore, sourceStakeAfter, destinationStakeBefore, destinationStakeAfter] = await Promise.all([
        stakeFor(chain, E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, sourceNetuid, parentBlockHash),
        stakeFor(chain, E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, sourceNetuid, operation.blockHash),
        stakeFor(chain, E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, destinationNetuid, parentBlockHash),
        stakeFor(chain, E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, destinationNetuid, operation.blockHash),
    ]);
    expect(sourceStakeAfter).toBeLessThan(sourceStakeBefore);
    expect(destinationStakeAfter).toBeGreaterThan(destinationStakeBefore);
    await testInfo.attach('swap-scoped-events.json', {
        body: Buffer.from(stringifyEvidence(operation.events)),
        contentType: 'application/json',
    });
    const stakeSwapped = operation.events.filter(
        (event) => event.section === 'subtensorModule' && event.method === 'StakeSwapped',
    );
    expect(stakeSwapped).toHaveLength(1);
    const stakeSwappedData = stakeSwapped[0].data as unknown[];
    expect(stakeSwappedData).toHaveLength(5);
    expect(stakeSwappedData[0]).toBe(E2E_ALICE_ADDRESS);
    expect(stakeSwappedData[1]).toBe(E2E_BOB_ADDRESS);
    expect(stakeSwappedData[2]).toBe(sourceNetuid);
    expect(stakeSwappedData[3]).toBe(destinationNetuid);
    const swappedTaoRao = BigInt(String(stakeSwappedData[4]));
    expect(swappedTaoRao).toBeGreaterThan(0n);

    const stakeRemoved = operation.events.filter(
        (event) => event.section === 'subtensorModule' && event.method === 'StakeRemoved',
    );
    expect(stakeRemoved).toHaveLength(1);
    const stakeRemovedData = stakeRemoved[0].data as unknown[];
    expect(stakeRemovedData[0]).toBe(E2E_ALICE_ADDRESS);
    expect(stakeRemovedData[1]).toBe(E2E_BOB_ADDRESS);
    expect(BigInt(String(stakeRemovedData[2]))).toBe(swappedTaoRao);
    expect(BigInt(String(stakeRemovedData[3]))).toBeLessThan(sourceStakeBefore);
    expect(stakeRemovedData[4]).toBe(sourceNetuid);

    const stakeAdded = operation.events.filter(
        (event) => event.section === 'subtensorModule' && event.method === 'StakeAdded',
    );
    expect(stakeAdded).toHaveLength(1);
    const stakeAddedData = stakeAdded[0].data as unknown[];
    expect(stakeAddedData[0]).toBe(E2E_ALICE_ADDRESS);
    expect(stakeAddedData[1]).toBe(E2E_BOB_ADDRESS);
    expect(BigInt(String(stakeAddedData[2]))).toBe(swappedTaoRao);
    expect(BigInt(String(stakeAddedData[3]))).toBeGreaterThan(0n);
    expect(stakeAddedData[4]).toBe(destinationNetuid);

    const feeData = operation.events.find(
        (event) => event.section === FEE_PAID_EVENT.section && event.method === FEE_PAID_EVENT.method,
    )?.data as Record<string, unknown>;
    expect(feeData.who).toBe(E2E_ALICE_ADDRESS);
    expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(nonceBefore + 1);
    expect(extension.getExtensionPageCount()).toBe(1);
    expect(pageErrors).toEqual([]);
    await page.close();
});

/**
 * Description: Shows a real on-chain staking failure without reporting success.
 *
 * Steps:
 * 1. Prepare a Buy to a valid but unregistered hotkey.
 * 2. Submit it through the wallet and wait for the dispatch failure.
 * 3. Verify the error, scoped events, unchanged stake, charged fee, and nonce.
 */
test('reports a failed staking dispatch without completion', async ({ extension, chain, wallet }, testInfo) => {
    const netuid = await chain.createSubnet('alice', 'bob');
    await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);

    const page = await extension.openPopup();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await openStakingForm(page, STAKING_UI_TEXT.buy);

    await selectAvailableTao(page, STAKING_UI_TEXT.sourceAmount);
    await selectStakingSubnet(page, STAKING_UI_TEXT.destinationAmount, netuid);

    const advanced = await openAdvancedStakingSettings(page);
    const mevShield = advanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield });
    if ((await mevShield.getAttribute('aria-checked')) === 'true') await mevShield.click();
    const recommendedValidator = advanced.getByRole('switch', { name: STAKING_UI_TEXT.recommendedValidator });
    await expect(recommendedValidator).toHaveAttribute('aria-checked', 'true');
    await recommendedValidator.click();
    await applyAdvancedStakingSettings(advanced);

    const destinationValidator = stakingAmountCard(page, STAKING_UI_TEXT.destinationAmount).locator('.validator-pill');
    await destinationValidator.click();
    const validatorDialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
    await validatorDialog
        .getByRole('textbox', { name: STAKING_UI_TEXT.searchOrPasteAddress })
        .fill(E2E_CHARLIE_ADDRESS);
    await validatorDialog.getByRole('button').filter({ hasText: STAKING_UI_TEXT.useCustom }).click();
    await expect(validatorDialog).not.toBeVisible();
    const sourceAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount });
    await sourceAmount.fill(ROUTE_AMOUNT);
    await expect(sourceAmount).toHaveValue(ROUTE_AMOUNT);
    await expect(stakingFooterButton(page)).toBeEnabled();

    const finalAdvanced = await openAdvancedStakingSettings(page);
    await expect(finalAdvanced.getByRole('switch', { name: STAKING_UI_TEXT.mevShield })).toHaveAttribute(
        'aria-checked',
        'false',
    );
    await expect(finalAdvanced.getByRole('switch', { name: STAKING_UI_TEXT.recommendedValidator })).toHaveAttribute(
        'aria-checked',
        'false',
    );
    await applyAdvancedStakingSettings(finalAdvanced);

    const balanceBefore = await chain.freeBalance(E2E_ALICE_ADDRESS);
    const nonceBefore = await chain.accountNonce(E2E_ALICE_ADDRESS);
    const firstBlock = await chain.blockNumber();

    await stakingFooterButton(page).click();
    await expect(page.getByRole('heading', { name: `${STAKING_UI_TEXT.confirm} Buy`, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await expect(page.getByText('MEV shield fee', { exact: true })).not.toBeVisible();
    await page.getByPlaceholder(STAKING_UI_TEXT.walletPassword).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: STAKING_UI_TEXT.confirmSend, exact: true }).click();

    const failureDialog = page.getByRole('dialog', { name: 'Staking failed', exact: true });
    await expect(failureDialog).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await expect(
        failureDialog.getByText('Transaction failed on-chain: SubtensorModule.HotKeyAccountNotExists', {
            exact: true,
        }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.done, exact: true })).not.toBeVisible();
    await expect(
        page.getByRole('button', { name: STAKING_UI_TEXT.copyTransactionHash, exact: true }),
    ).not.toBeVisible();
    await expect(page.getByRole('button', { name: STAKING_UI_TEXT.copyBlockHash, exact: true })).not.toBeVisible();

    await expect
        .poll(() => chain.accountNonce(E2E_ALICE_ADDRESS), { timeout: E2E_UI_SETTLE_TIMEOUT_MS })
        .toBe(nonceBefore + 1);
    const lastBlock = await chain.blockNumber();
    const failedOperation = await findFailedOperation(chain, firstBlock, lastBlock, E2E_ALICE_ADDRESS);
    const parentBlockHash = await chain.parentBlockHash(failedOperation.blockHash);
    const [targetStakeBefore, targetStakeAfter] = await Promise.all([
        stakeFor(chain, E2E_ALICE_ADDRESS, E2E_CHARLIE_ADDRESS, netuid, parentBlockHash),
        stakeFor(chain, E2E_ALICE_ADDRESS, E2E_CHARLIE_ADDRESS, netuid, failedOperation.blockHash),
    ]);
    await testInfo.attach('failed-staking-scoped-events.json', {
        body: Buffer.from(stringifyEvidence(failedOperation.events)),
        contentType: 'application/json',
    });

    expect(
        failedOperation.events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed'),
    ).toHaveLength(1);
    expect(
        failedOperation.events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
    ).toHaveLength(0);
    expect(
        failedOperation.events.filter(
            (event) => event.section === 'subtensorModule' && event.method.startsWith('Stake'),
        ),
    ).toHaveLength(0);
    const failureData = failedOperation.events.find(
        (event) => event.section === 'system' && event.method === 'ExtrinsicFailed',
    )?.data;
    expect(stringifyEvidence(failureData)).toContain('HotKeyAccountNotExists');
    expect(balanceBefore - (await chain.freeBalance(E2E_ALICE_ADDRESS))).toBe(failedOperation.actualFeeRao);

    expect(targetStakeAfter).toBe(targetStakeBefore);
    expect(extension.getExtensionPageCount()).toBe(1);
    expect(pageErrors).toEqual([]);
    await page.close();
});
