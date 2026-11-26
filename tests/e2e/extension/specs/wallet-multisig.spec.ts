import type { ExtensionHarness } from '../fixtures/extension';
import { launchExtension } from '../fixtures/extension';
import type { ChainHarness } from '../fixtures/chain';
import { blake2AsHex } from '@polkadot/util-crypto';
import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS, E2E_PASSWORD } from '../fixtures/config';
import { getPopupState } from '../pages/popup';
import { WalletMultisigPage, type MultisigOperationEvidence } from '../pages/multisig';
import { WalletHarness } from '../testbed/wallet-harness';
import { test, expect } from '../testbed/test';

const MULTISIG_LABEL = 'Stage 5 Multisig';
const MULTISIG_THRESHOLD = 2;
const TRANSFER_AMOUNT_RAO = 1_000_000_000n;
const MULTISIG_FUNDING_RAO = 5_000_000_000n;
const SHARE_PASSPHRASE = 'stage-five-multisig';
const INSUFFICIENT_SIGNATORY_LABEL = 'Issue 100 Poor';

const SIGNATORIES = [E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS] as const;

function eventData(evidence: MultisigOperationEvidence, section: string, method: string): Record<string, unknown> {
    const matches = evidence.events.filter((event) => event.section === section && event.method === method);
    expect(matches).toHaveLength(1);
    return matches[0].data as Record<string, unknown>;
}

function expectFeePayer(evidence: MultisigOperationEvidence, expectedAddress: string): void {
    expect(eventData(evidence, 'transactionPayment', 'TransactionFeePaid').who).toBe(expectedAddress);
}

async function createParticipantMultisig(
    extension: ExtensionHarness,
    signatories: readonly string[] = SIGNATORIES,
): Promise<{ address: string; page: WalletMultisigPage }> {
    const page = await WalletMultisigPage.open(extension, 'multisig-create');
    const address = await page.createMultisig(signatories, MULTISIG_LABEL);
    return { address, page };
}

async function setupOperationalMultisig(
    extension: ExtensionHarness,
    chain: ChainHarness,
    wallet: WalletHarness,
): Promise<{ address: string; recipient: string }> {
    await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
        { label: 'Alice', pair: chain.devPair('alice') },
        { label: 'Bob', pair: chain.devPair('bob') },
        { label: 'Charlie', pair: chain.devPair('charlie') },
    ]);
    const created = await createParticipantMultisig(extension);
    await created.page.close();
    await chain.transferFromAlice(created.address, MULTISIG_FUNDING_RAO);
    return { address: created.address, recipient: chain.devPair('dave').address };
}

async function initiateTransfer(
    extension: ExtensionHarness,
    chain: ChainHarness,
    recipient: string,
): Promise<{ evidence: MultisigOperationEvidence; page: WalletMultisigPage; callHash: string }> {
    const page = await WalletMultisigPage.open(extension, 'multisig-initiate');
    await page.initiateTransfer(recipient, '1', 'Alice');
    const evidence = await page.readOperation(chain, 'Operation submitted');
    const callHash = String(eventData(evidence, 'multisig', 'NewMultisig').call_hash);
    expect(callHash).toMatch(/^0x[0-9a-f]{64}$/i);
    return { evidence, page, callHash };
}

test.describe('Wallet multisig primitives', () => {
    test.describe.configure({ mode: 'serial', retries: 0 });

    /**
     * Description:
     * Shares one 2-of-3 multisig setup and proves that every participant imports the same derived account.
     *
     * Steps:
     * 1. Create the multisig from Alice's fresh wallet profile.
     * 2. Export its encrypted setup through the wallet UI.
     * 3. Import the setup into fresh Bob and Charlie profiles.
     * 4. Verify that all three wallets contain the same multisig address and threshold.
     * 5. Close every participant profile without browser or service-worker errors.
     */
    test('shares one 2-of-3 multisig address', async ({ extension, chain, wallet }, testInfo) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
        const alice = await createParticipantMultisig(extension);
        const exportPage = await WalletMultisigPage.open(extension, 'multisig-export-setup');
        const encryptedSetup = await exportPage.exportSetup(SHARE_PASSPHRASE);
        await exportPage.close(1);
        await alice.page.close();

        const participantAddresses = [alice.address];
        for (const participant of ['bob', 'charlie'] as const) {
            const participantExtension = await launchExtension(testInfo.outputPath(`${participant}-profile`));
            const participantWallet = new WalletHarness(participantExtension);
            try {
                const label = participant.charAt(0).toUpperCase() + participant.slice(1);
                await participantWallet.setupSoftwareAccounts(chain.wsEndpoint, [
                    { label, pair: chain.devPair(participant) },
                ]);
                const importPage = await WalletMultisigPage.open(participantExtension, 'multisig-import-setup');
                await importPage.importSetup(encryptedSetup, SHARE_PASSPHRASE, alice.address);
                const imported = (await getPopupState(importPage.page)).accounts.find(
                    (account) => account.address === alice.address,
                );
                expect(imported?.signer).toMatchObject({ threshold: MULTISIG_THRESHOLD });
                participantAddresses.push(imported!.address);
                await importPage.close();
            } finally {
                await participantExtension.close();
                participantWallet.assertClean();
            }
        }

        expect(participantAddresses).toEqual([alice.address, alice.address, alice.address]);
        expect(extension.getExtensionPageCount()).toBe(0);
    });

    /**
     * Description:
     * Submits the first transfer approval and proves its exact pending operation on-chain.
     *
     * Steps:
     * 1. Create and fund a 2-of-3 multisig in a fresh wallet profile.
     * 2. Submit a 1 TAO transfer approval as Alice through the wallet UI.
     * 3. Match the result hashes to the finalized first-approval extrinsic.
     * 4. Verify the call hash, timepoint, depositor, approval, deposit, nonce, and fee payer.
     * 5. Confirm that the inner transfer has not executed yet.
     */
    test('records the first approval on-chain', async ({ extension, chain, wallet }) => {
        const { address, recipient } = await setupOperationalMultisig(extension, chain, wallet);
        const before = {
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipient: await chain.freeBalance(recipient),
        };

        const first = await initiateTransfer(extension, chain, recipient);
        expectFeePayer(first.evidence, E2E_ALICE_ADDRESS);
        expect(
            first.evidence.events.filter((event) => event.section === 'balances' && event.method === 'Transfer'),
        ).toEqual([]);

        const pending = await chain.multisigOperation(address, first.callHash);
        expect(pending).not.toBeNull();
        expect(pending).toMatchObject({ depositor: E2E_ALICE_ADDRESS, approvals: [E2E_ALICE_ADDRESS] });
        expect(pending!.when).toEqual({
            height: await chain.blockNumberAt(first.evidence.blockHash),
            index: first.evidence.extrinsicIndex,
        });

        const after = {
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipient: await chain.freeBalance(recipient),
        };
        expect(after.nonce).toBe(before.nonce + 1);
        expect(after.alice.reserved - before.alice.reserved).toBe(pending!.deposit);
        expect(before.alice.free - after.alice.free).toBe(pending!.deposit + first.evidence.actualFeeRao);
        expect(after.recipient).toBe(before.recipient);
        await first.page.close();
    });

    /**
     * Description:
     * Allows a funded signatory to record the first approval while the derived multisig has no operational funds.
     *
     * Steps:
     * 1. Create an unfunded 2-of-3 multisig through the wallet UI and prove its zero chain balance.
     * 2. Prepare a transfer as funded Alice and verify the future-funding warning without a signing block.
     * 3. Submit the first approval through the wallet UI and match it to the finalized extrinsic.
     * 4. Verify the pending storage, depositor, approval, deposit, nonce, and fee payer.
     * 5. Confirm that the inner transfer has not executed.
     */
    test('allows the first approval while the multisig balance is zero', async ({ extension, chain, wallet }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
            { label: 'Charlie', pair: chain.devPair('charlie') },
        ]);
        const created = await createParticipantMultisig(extension);
        await created.page.close();
        expect(await chain.accountBalance(created.address)).toEqual({ free: 0n, reserved: 0n });

        const recipient = chain.devPair('issue100recipient').address;
        const before = {
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipient: await chain.freeBalance(recipient),
        };
        const page = await WalletMultisigPage.open(extension, 'multisig-initiate');
        await page.prepareTransfer(recipient, '1', 'Alice');
        await expect(page.page.getByText(/You can still create the multisig approval\./)).toBeVisible();
        await page.page.getByPlaceholder('Enter wallet password').fill(E2E_PASSWORD);
        await expect(page.page.getByRole('button', { name: 'Confirm & Sign', exact: true })).toBeEnabled();
        await page.submitPreparedTransfer();

        const evidence = await page.readOperation(chain, 'Operation submitted');
        expectFeePayer(evidence, E2E_ALICE_ADDRESS);
        expect(evidence.events.filter((event) => event.section === 'balances' && event.method === 'Transfer')).toEqual(
            [],
        );
        const callHash = String(eventData(evidence, 'multisig', 'NewMultisig').call_hash);
        const pending = await chain.multisigOperation(created.address, callHash);
        expect(pending).toMatchObject({ depositor: E2E_ALICE_ADDRESS, approvals: [E2E_ALICE_ADDRESS] });
        expect(pending!.when).toEqual({
            height: await chain.blockNumberAt(evidence.blockHash),
            index: evidence.extrinsicIndex,
        });

        const after = {
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipient: await chain.freeBalance(recipient),
        };
        expect(after.nonce).toBe(before.nonce + 1);
        expect(after.alice.reserved - before.alice.reserved).toBe(pending!.deposit);
        expect(before.alice.free - after.alice.free).toBe(pending!.deposit + evidence.actualFeeRao);
        expect(after.recipient).toBe(before.recipient);
        expect(await chain.accountBalance(created.address)).toEqual({ free: 0n, reserved: 0n });
        await page.close();
    });

    /**
     * Description:
     * Blocks every software signing entry when the selected signatory cannot fund the current approval.
     *
     * Steps:
     * 1. Import a deterministic zero-balance signatory and prove its chain preconditions.
     * 2. Create an unfunded 2-of-3 multisig containing that signatory through the wallet UI.
     * 3. Prepare a transfer with the zero-balance signatory and verify that confirmation is disabled.
     * 4. Attempt password Enter submission and advance by finalized block height without fixed waits.
     * 5. Verify unchanged nonce, balances, recipient, and exact multisig storage.
     */
    test('blocks signing when the selected signatory balance is insufficient', async ({ extension, chain, wallet }) => {
        const insufficient = chain.devPair('issue100poor');
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: INSUFFICIENT_SIGNATORY_LABEL, pair: insufficient },
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        expect(await chain.accountBalance(insufficient.address)).toEqual({ free: 0n, reserved: 0n });

        const created = await createParticipantMultisig(extension, [
            insufficient.address,
            E2E_ALICE_ADDRESS,
            E2E_BOB_ADDRESS,
        ]);
        await created.page.close();
        expect(await chain.accountBalance(created.address)).toEqual({ free: 0n, reserved: 0n });

        const recipient = chain.devPair('issue100blockedrecipient').address;
        const callHash = blake2AsHex(chain.transferCallData(recipient, TRANSFER_AMOUNT_RAO));
        const before = {
            multisig: await chain.accountBalance(created.address),
            operation: await chain.multisigOperation(created.address, callHash),
            recipient: await chain.freeBalance(recipient),
            signatory: await chain.accountBalance(insufficient.address),
            signatoryNonce: await chain.accountNonce(insufficient.address),
        };
        expect(before.operation).toBeNull();

        const page = await WalletMultisigPage.open(extension, 'multisig-initiate');
        await page.prepareTransfer(recipient, '1', INSUFFICIENT_SIGNATORY_LABEL);
        const password = page.page.getByPlaceholder('Enter wallet password');
        await password.fill(E2E_PASSWORD);
        await expect(page.page.getByRole('button', { name: 'Confirm & Sign', exact: true })).toBeDisabled();
        await password.press('Enter');
        await chain.waitForBlocks(1);

        expect(await chain.accountBalance(insufficient.address)).toEqual(before.signatory);
        expect(await chain.accountNonce(insufficient.address)).toBe(before.signatoryNonce);
        expect(await chain.accountBalance(created.address)).toEqual(before.multisig);
        expect(await chain.multisigOperation(created.address, callHash)).toBeNull();
        expect(await chain.freeBalance(recipient)).toBe(before.recipient);
        await expect(page.page.getByText('Operation submitted', { exact: true })).toBeHidden();
        await page.close();
    });

    /**
     * Description:
     * Executes the pending transfer with the final approval and proves complete multisig cleanup.
     *
     * Steps:
     * 1. Create, fund, and snapshot a fresh 2-of-3 multisig wallet.
     * 2. Submit the first approval as Alice and open its pending card.
     * 3. Execute the final approval as Bob through the wallet UI.
     * 4. Verify the scoped execution and transfer events, signer nonces, and fee payers.
     * 5. Verify storage cleanup, deposit release, and exact account balance deltas.
     */
    test('executes the transfer on final approval', async ({ extension, chain, wallet }) => {
        const { address, recipient } = await setupOperationalMultisig(extension, chain, wallet);
        const before = {
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            aliceNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            bob: await chain.accountBalance(E2E_BOB_ADDRESS),
            bobNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            multisig: await chain.freeBalance(address),
            recipient: await chain.freeBalance(recipient),
        };

        const first = await initiateTransfer(extension, chain, recipient);
        expectFeePayer(first.evidence, E2E_ALICE_ADDRESS);
        await first.page.viewPendingOperations();
        await first.page.executePending('Bob');
        const final = await first.page.readOperation(chain, 'Operation executed');
        expectFeePayer(final, E2E_BOB_ADDRESS);

        const executed = eventData(final, 'multisig', 'MultisigExecuted');
        expect(executed.multisig).toBe(address);
        expect(executed.call_hash).toBe(first.callHash);
        expect(eventData(final, 'balances', 'Transfer')).toEqual({
            amount: TRANSFER_AMOUNT_RAO,
            from: address,
            to: recipient,
        });
        expect(await chain.multisigOperation(address, first.callHash)).toBeNull();

        const after = {
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            aliceNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            bob: await chain.accountBalance(E2E_BOB_ADDRESS),
            bobNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            multisig: await chain.freeBalance(address),
            recipient: await chain.freeBalance(recipient),
        };
        expect(after.aliceNonce).toBe(before.aliceNonce + 1);
        expect(after.bobNonce).toBe(before.bobNonce + 1);
        expect(after.alice.reserved).toBe(before.alice.reserved);
        expect(after.bob.reserved).toBe(before.bob.reserved);
        expect(before.alice.free - after.alice.free).toBe(first.evidence.actualFeeRao);
        expect(before.bob.free - after.bob.free).toBe(final.actualFeeRao);
        expect(before.multisig - after.multisig).toBe(TRANSFER_AMOUNT_RAO);
        expect(after.recipient - before.recipient).toBe(TRANSFER_AMOUNT_RAO);
        await first.page.close();
    });

    /**
     * Description:
     * Cancels a pending transfer and proves that no wallet page can execute it afterward.
     *
     * Steps:
     * 1. Create the pending transfer and open it in two wallet pages.
     * 2. Cancel it as the Alice depositor through the first page.
     * 3. Verify the cancellation event, storage cleanup, deposit release, nonce, and fee payer.
     * 4. Verify that the stale second page removes the executable pending card.
     * 5. Confirm that Bob never signs and no transfer or multisig operation reappears.
     */
    test('cancels and blocks later execution', async ({ extension, chain, wallet }) => {
        const { address, recipient } = await setupOperationalMultisig(extension, chain, wallet);
        const before = {
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            aliceNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            bobNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            recipient: await chain.freeBalance(recipient),
        };
        const first = await initiateTransfer(extension, chain, recipient);
        await first.page.viewPendingOperations();
        const stalePage = await WalletMultisigPage.open(extension, 'multisig-details');
        await stalePage.expectPendingOperations(1);

        await first.page.cancelPending();
        const cancelled = await first.page.readOperation(chain, 'Operation cancelled');
        expectFeePayer(cancelled, E2E_ALICE_ADDRESS);
        const cancelledEvent = eventData(cancelled, 'multisig', 'MultisigCancelled');
        expect(cancelledEvent.multisig).toBe(address);
        expect(cancelledEvent.call_hash).toBe(first.callHash);
        expect(await chain.multisigOperation(address, first.callHash)).toBeNull();

        const afterCancel = {
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            aliceNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            multisig: await chain.freeBalance(address),
            recipient: await chain.freeBalance(recipient),
        };
        expect(afterCancel.aliceNonce).toBe(before.aliceNonce + 2);
        expect(afterCancel.alice.reserved).toBe(before.alice.reserved);
        expect(before.alice.free - afterCancel.alice.free).toBe(first.evidence.actualFeeRao + cancelled.actualFeeRao);

        await stalePage.expectPendingOperations(0);
        await expect(stalePage.page.getByRole('button', { name: 'Execute', exact: true })).toBeHidden();
        expect(await chain.accountNonce(E2E_BOB_ADDRESS)).toBe(before.bobNonce);
        expect(await chain.multisigOperation(address, first.callHash)).toBeNull();
        expect(await chain.freeBalance(address)).toBe(afterCancel.multisig);
        expect(await chain.freeBalance(recipient)).toBe(before.recipient);
        await stalePage.close(1);
        await first.page.close();
    });

    /**
     * Description:
     * Rejects call data whose hash does not match the pending multisig operation without signing or chain changes.
     *
     * Steps:
     * 1. Create the same 2-of-3 multisig in separate Alice and Bob profiles.
     * 2. Open a pending transfer from Alice by its hash alone, so no block holds its call.
     * 3. Refresh Bob's wallet, which can find no call data for the operation.
     * 4. Try to save different transfer call data through the pending-operation UI.
     * 5. Verify the hash error and unchanged storage, balances, and participant nonces.
     */
    test('rejects mismatched call data', async ({ extension, chain, wallet }, testInfo) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
        const alice = await createParticipantMultisig(extension);
        await alice.page.close();
        await chain.transferFromAlice(alice.address, MULTISIG_FUNDING_RAO);

        const bobExtension = await launchExtension(testInfo.outputPath('bob-mismatch-profile'));
        const bobWallet = new WalletHarness(bobExtension);
        try {
            await bobWallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Bob', pair: chain.devPair('bob') }]);
            const bob = await createParticipantMultisig(bobExtension);
            expect(bob.address).toBe(alice.address);
            await bob.page.close();

            const recipient = chain.devPair('dave').address;
            // Opened by its hash alone: an opening that carries its call is read from its block,
            // and Bob's wallet would hold the call data then.
            const callHash = await chain.openMultisigByHash(
                'alice',
                SIGNATORIES,
                MULTISIG_THRESHOLD,
                chain.transferCallData(recipient, TRANSFER_AMOUNT_RAO),
            );
            const bobPending = await WalletMultisigPage.open(bobExtension, 'multisig-details');
            await bobPending.expectPendingOperations(1);
            const before = {
                alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
                aliceNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
                bob: await chain.accountBalance(E2E_BOB_ADDRESS),
                bobNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
                multisig: await chain.accountBalance(alice.address),
                operation: await chain.multisigOperation(alice.address, callHash),
                recipient: await chain.freeBalance(recipient),
            };

            const mismatchedCallData = chain.transferCallData(E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO * 2n);
            await bobPending.rejectMismatchedCallData(mismatchedCallData);
            await chain.waitForBlocks(1);

            expect(await chain.accountBalance(E2E_ALICE_ADDRESS)).toEqual(before.alice);
            expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(before.aliceNonce);
            expect(await chain.accountBalance(E2E_BOB_ADDRESS)).toEqual(before.bob);
            expect(await chain.accountNonce(E2E_BOB_ADDRESS)).toBe(before.bobNonce);
            expect(await chain.accountBalance(alice.address)).toEqual(before.multisig);
            expect(await chain.multisigOperation(alice.address, callHash)).toEqual(before.operation);
            expect(await chain.freeBalance(recipient)).toBe(before.recipient);
            await bobPending.close();
        } finally {
            await bobExtension.close();
            bobWallet.assertClean();
        }
    });
});
