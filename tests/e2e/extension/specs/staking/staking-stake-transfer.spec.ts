import { test, expect } from '../../testbed/test';
import {
    E2E_ALICE_ADDRESS,
    E2E_BOB_ADDRESS,
    E2E_CHARLIE_ADDRESS,
    E2E_PASSWORD,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../../fixtures/config';
import { copyResultHash } from '../../pages/proxy';
import { sendPopupAction } from '../../pages/popup';
import {
    openStakeTransferFromPosition,
    selectStakingSourceValidator,
    stakingFooterButton,
    STAKING_UI_TEXT,
} from '../../pages/staking';

const STAKE_SETUP_AMOUNT_RAO = 1_000_000_000n;

function alphaInput(amountRao: bigint): string {
    const whole = amountRao / 1_000_000_000n;
    const fraction = (amountRao % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '');
    return fraction ? `${whole}.${fraction}` : whole.toString();
}

function eventData(event: { data: unknown }): unknown[] {
    expect(Array.isArray(event.data)).toBe(true);
    return event.data as unknown[];
}

/**
 * Transfers a locked same-subnet position through the real wallet UI and proves the finalized runtime effects.
 */
test('transfers alpha stake ownership and preserves locked alpha on the retained hotkey', async ({
    extension,
    chain,
    wallet,
}, testInfo) => {
    const runtimeEvidence = await chain.assertStakeTransferRuntime();
    const netuid = await chain.createSubnet('bob', 'charlie');
    await chain.addStake('alice', 'charlie', netuid, STAKE_SETUP_AMOUNT_RAO);
    const initialStake = (await chain.stakePositions(E2E_ALICE_ADDRESS)).find(
        (position) => position.netuid === netuid && position.hotkey === E2E_CHARLIE_ADDRESS,
    )?.stake;
    if (!initialStake || initialStake <= 0n) {
        throw new Error(`Expected an Alice/Charlie stake on subnet ${netuid}.`);
    }
    await chain.lockStake('alice', 'charlie', netuid, initialStake);
    await chain.setPerpetualLock('alice', netuid, true);
    await chain.setRejectLockedAlpha('bob', false);
    await chain.disableSubnetEpochs(netuid);
    expect(await chain.accountRejectsLockedAlpha(E2E_BOB_ADDRESS)).toBe(false);

    await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
    const page = await extension.openPopup();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await expect
        .poll(
            async () =>
                (await sendPopupAction(page, 'get_stake_positions', { address: E2E_ALICE_ADDRESS })).positions.some(
                    (position) => position.netuid === netuid && position.hotkey === E2E_CHARLIE_ADDRESS,
                ),
            { timeout: E2E_UI_SETTLE_TIMEOUT_MS },
        )
        .toBe(true);

    const sourceStake = (await chain.stakePositions(E2E_ALICE_ADDRESS)).find(
        (position) => position.netuid === netuid && position.hotkey === E2E_CHARLIE_ADDRESS,
    )?.stake;
    if (!sourceStake || sourceStake <= 0n) {
        throw new Error(`Expected a current Alice/Charlie stake on subnet ${netuid}.`);
    }

    await openStakeTransferFromPosition(page, netuid);
    await page.getByPlaceholder(STAKING_UI_TEXT.destinationAccountPlaceholder, { exact: true }).fill(E2E_BOB_ADDRESS);
    await selectStakingSourceValidator(page, E2E_CHARLIE_ADDRESS);
    const sourceAmount = page.getByRole('textbox', { name: STAKING_UI_TEXT.sourceAmount, exact: true });
    await sourceAmount.fill(alphaInput(sourceStake));
    await expect(stakingFooterButton(page)).toBeEnabled();

    const nonceBefore = await chain.accountNonce(E2E_ALICE_ADDRESS);
    const destinationNonceBefore = await chain.accountNonce(E2E_BOB_ADDRESS);
    await stakingFooterButton(page).click();
    await expect(page.getByRole('heading', { name: `${STAKING_UI_TEXT.confirm} Transfer`, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await expect(page.getByText(E2E_BOB_ADDRESS.slice(0, 8), { exact: false }).first()).toBeVisible();
    await page.getByPlaceholder(STAKING_UI_TEXT.walletPassword).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: STAKING_UI_TEXT.confirmSend, exact: true }).click();
    await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.done, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });

    const txHash = await copyResultHash(page, STAKING_UI_TEXT.copyTransactionHash);
    const blockHash = await copyResultHash(page, STAKING_UI_TEXT.copyBlockHash);
    const extrinsicIndex = await chain.extrinsicIndexByHash(blockHash, txHash);
    const events = await chain.extrinsicEvents(blockHash, extrinsicIndex);
    const parentBlockHash = await chain.parentBlockHash(blockHash);

    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed')).toHaveLength(0);
    const feePaid = events.filter(
        (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
    );
    expect(feePaid).toHaveLength(1);
    const feeData = feePaid[0].data as Record<string, unknown>;
    expect(feeData.who).toBe(E2E_ALICE_ADDRESS);
    const actualFeeRao = BigInt(String(feeData.actual_fee));
    expect(actualFeeRao).toBeGreaterThan(0n);

    const removed = events.filter((event) => event.section === 'subtensorModule' && event.method === 'StakeRemoved');
    const added = events.filter((event) => event.section === 'subtensorModule' && event.method === 'StakeAdded');
    const transferred = events.filter(
        (event) => event.section === 'subtensorModule' && event.method === 'StakeTransferred',
    );
    expect(removed).toHaveLength(1);
    expect(added).toHaveLength(1);
    expect(transferred).toHaveLength(1);

    const removedData = eventData(removed[0]);
    const addedData = eventData(added[0]);
    const transferredData = eventData(transferred[0]);
    expect(BigInt(String(removedData[2]))).toBeGreaterThan(0n);
    expect(removedData).toEqual([E2E_ALICE_ADDRESS, E2E_CHARLIE_ADDRESS, removedData[2], sourceStake, netuid, 0n]);
    expect(addedData).toEqual([E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS, removedData[2], sourceStake, netuid, 0n]);
    expect(transferredData).toEqual([
        E2E_ALICE_ADDRESS,
        E2E_BOB_ADDRESS,
        E2E_CHARLIE_ADDRESS,
        netuid,
        netuid,
        removedData[2],
    ]);

    const sourceBefore =
        (await chain.stakePositions(E2E_ALICE_ADDRESS, parentBlockHash)).find(
            (position) => position.netuid === netuid && position.hotkey === E2E_CHARLIE_ADDRESS,
        )?.stake ?? 0n;
    const sourceAfter =
        (await chain.stakePositions(E2E_ALICE_ADDRESS, blockHash)).find(
            (position) => position.netuid === netuid && position.hotkey === E2E_CHARLIE_ADDRESS,
        )?.stake ?? 0n;
    const destinationBefore =
        (await chain.stakePositions(E2E_BOB_ADDRESS, parentBlockHash)).find(
            (position) => position.netuid === netuid && position.hotkey === E2E_CHARLIE_ADDRESS,
        )?.stake ?? 0n;
    const destinationAfter =
        (await chain.stakePositions(E2E_BOB_ADDRESS, blockHash)).find(
            (position) => position.netuid === netuid && position.hotkey === E2E_CHARLIE_ADDRESS,
        )?.stake ?? 0n;
    const sourceDelta = sourceBefore - sourceAfter;
    const destinationDelta = destinationAfter - destinationBefore;
    const stakeInfoRoundingDust = sourceDelta - destinationDelta;
    expect(sourceDelta).toBe(sourceStake);
    expect(stakeInfoRoundingDust).toBeGreaterThanOrEqual(0n);
    expect(stakeInfoRoundingDust).toBeLessThanOrEqual(1n);
    expect(await chain.totalHotkeyAlpha(E2E_CHARLIE_ADDRESS, netuid, blockHash)).toBe(
        await chain.totalHotkeyAlpha(E2E_CHARLIE_ADDRESS, netuid, parentBlockHash),
    );

    expect(
        (await chain.freeBalance(E2E_ALICE_ADDRESS, parentBlockHash)) -
            (await chain.freeBalance(E2E_ALICE_ADDRESS, blockHash)),
    ).toBe(actualFeeRao);
    expect(await chain.freeBalance(E2E_BOB_ADDRESS, blockHash)).toBe(
        await chain.freeBalance(E2E_BOB_ADDRESS, parentBlockHash),
    );
    expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(nonceBefore + 1);
    expect(await chain.accountNonce(E2E_BOB_ADDRESS)).toBe(destinationNonceBefore);

    const sourceLockBefore = await chain.stakeLock(E2E_ALICE_ADDRESS, netuid, E2E_CHARLIE_ADDRESS, parentBlockHash);
    const sourceLockAfter = await chain.stakeLock(E2E_ALICE_ADDRESS, netuid, E2E_CHARLIE_ADDRESS, blockHash);
    const destinationLockBefore = await chain.stakeLock(E2E_BOB_ADDRESS, netuid, E2E_CHARLIE_ADDRESS, parentBlockHash);
    const destinationLockAfter = await chain.stakeLock(E2E_BOB_ADDRESS, netuid, E2E_CHARLIE_ADDRESS, blockHash);
    const sourceAvailabilityBefore = await chain.stakeAvailability(E2E_ALICE_ADDRESS, netuid, parentBlockHash);
    const expectedLockedTransfer =
        sourceStake > sourceAvailabilityBefore.available ? sourceStake - sourceAvailabilityBefore.available : 0n;
    expect(sourceLockBefore?.lockedMass ?? 0n).toBeGreaterThan(0n);
    expect(destinationLockBefore).toBeNull();
    expect(expectedLockedTransfer).toBeGreaterThan(0n);
    expect(destinationLockAfter?.lockedMass ?? 0n).toBe(expectedLockedTransfer);
    expect(sourceLockAfter?.lockedMass ?? 0n).toBe((sourceLockBefore?.lockedMass ?? 0n) - expectedLockedTransfer);

    await testInfo.attach('stake-transfer-runtime.json', {
        body: Buffer.from(JSON.stringify(runtimeEvidence, null, 2)),
        contentType: 'application/json',
    });
    await testInfo.attach('stake-transfer-events.json', {
        body: Buffer.from(
            JSON.stringify(events, (_key, value) => (typeof value === 'bigint' ? value.toString() : value), 2),
        ),
        contentType: 'application/json',
    });
    await testInfo.attach('stake-transfer-state-deltas.json', {
        body: Buffer.from(
            JSON.stringify(
                {
                    actualFeeRao,
                    destinationAfter,
                    destinationBefore,
                    destinationDelta,
                    sourceAfter,
                    sourceBefore,
                    sourceDelta,
                    sourceAvailabilityBefore,
                    stakeInfoRoundingDust,
                },
                (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
                2,
            ),
        ),
        contentType: 'application/json',
    });
    expect(extension.getExtensionPageCount()).toBe(1);
    expect(pageErrors).toEqual([]);
    await page.close();
    expect(extension.getExtensionPageCount()).toBe(0);
});
