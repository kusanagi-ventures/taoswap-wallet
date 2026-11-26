import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS } from '../fixtures/config';
import { getPopupState } from '../pages/popup';
import { WalletPendingPage } from '../pages/pending';
import { readProxyOperation } from '../pages/proxy';
import { test, expect } from '../testbed/test';
import {
    announceDelayedTransfer,
    feeEvidence,
    PROXY_DELAY_BLOCKS,
    TRANSFER_AMOUNT_RAO,
} from '../testbed/delayed-announcement';

const STANDARD_RUNTIME_TEST_TIMEOUT_MS = 600_000;

test.describe('Wallet pending operations', () => {
    test.describe.configure({ retries: 0, timeout: STANDARD_RUNTIME_TEST_TIMEOUT_MS });

    /**
     * Description:
     * Announces a delayed transfer through wallet approval, gates execution by block height, and executes it once.
     *
     * Steps:
     * 1. Create a five-block Alice-to-Bob proxy through the wallet UI and connect Alice to the dApp.
     * 2. Approve a delayed transfer through Bob and verify the exact announcement deposit and scoped event.
     * 3. Open Pending before maturity and verify the single operation cannot execute.
     * 4. Wait for the executable block, execute through Pending, and verify the transfer, fee payer, nonce, and cleanup.
     * 5. Wait another block and prove that no second execution or state change occurs.
     */
    test('executes a delayed transfer exactly once after its block delay', async ({
        approval,
        chain,
        dapp,
        extension,
        wallet,
    }) => {
        const setup = await announceDelayedTransfer({ approval, chain, dapp, extension, wallet });
        const pending = await WalletPendingPage.open(extension);
        await pending.expectSingleAnnouncement('Pending');
        await expect(pending.page.getByRole('button', { name: 'Execute', exact: true })).toBeDisabled();

        await chain.waitForFinalizedBlock(setup.announcementHeight + PROXY_DELAY_BLOCKS + 1);
        await pending.expectSingleAnnouncement('Ready');
        await expect(pending.page.getByRole('button', { name: 'Execute', exact: true })).toBeEnabled();
        await pending.execute('Bob');

        const executed = await readProxyOperation(pending.page, chain);
        expect(
            executed.events.filter((event) => event.section === 'proxy' && event.method === 'ProxyExecuted'),
        ).toHaveLength(1);
        const transfers = executed.events.filter(
            (event) => event.section === 'balances' && event.method === 'Transfer',
        );
        expect(transfers).toHaveLength(1);
        expect(transfers[0].data).toEqual({
            amount: TRANSFER_AMOUNT_RAO,
            from: E2E_ALICE_ADDRESS,
            to: E2E_CHARLIE_ADDRESS,
        });
        expect(feeEvidence(executed.events, E2E_BOB_ADDRESS)).toBe(executed.actualFeeRao);

        const afterExecution = {
            delegateBalance: await chain.accountBalance(E2E_BOB_ADDRESS),
            delegateNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            realFree: await chain.freeBalance(E2E_ALICE_ADDRESS),
            realNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipientFree: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };
        expect(await chain.proxyAnnouncements(E2E_BOB_ADDRESS)).toEqual({ entries: [], deposit: 0n });
        expect(afterExecution.delegateBalance.reserved).toBe(setup.before.delegateBalance.reserved);
        expect(setup.before.delegateBalance.free - afterExecution.delegateBalance.free).toBe(
            setup.announceFeeRao + executed.actualFeeRao,
        );
        expect(afterExecution.delegateNonce).toBe(setup.before.delegateNonce + 2);
        expect(afterExecution.realNonce).toBe(setup.before.realNonce);
        expect(setup.before.realFree - afterExecution.realFree).toBe(TRANSFER_AMOUNT_RAO);
        expect(afterExecution.recipientFree - setup.before.recipientFree).toBe(TRANSFER_AMOUNT_RAO);

        await pending.dismissResult();
        await pending.expectEmpty();
        const settled = { ...afterExecution };
        await chain.waitForBlocks(1);
        expect(await chain.accountNonce(E2E_BOB_ADDRESS)).toBe(settled.delegateNonce);
        expect(await chain.freeBalance(E2E_ALICE_ADDRESS)).toBe(settled.realFree);
        expect(await chain.freeBalance(E2E_CHARLIE_ADDRESS)).toBe(settled.recipientFree);
        approval.assertNoApprovalWindow();
        await pending.close();
    });

    /**
     * Description:
     * Reopens the extension with one persisted delayed operation and keeps exactly one recovered Pending entry.
     *
     * Steps:
     * 1. Announce a delayed transfer through the wallet approval flow.
     * 2. Open Pending, verify one entry, and close every extension page.
     * 3. Reopen Pending and verify the same call hash is restored exactly once.
     */
    test('restores one pending operation after reopening the extension', async ({
        approval,
        chain,
        dapp,
        extension,
        wallet,
    }) => {
        await announceDelayedTransfer({ approval, chain, dapp, extension, wallet });
        let pending = await WalletPendingPage.open(extension);
        await pending.expectSingleAnnouncement('Pending');
        const firstState = await getPopupState(pending.page);
        expect(firstState.pendingAnnouncements).toHaveLength(1);
        const callHash = firstState.pendingAnnouncements[0].callHash;
        await pending.close();

        pending = await WalletPendingPage.open(extension);
        await pending.expectSingleAnnouncement('Pending');
        const reopenedState = await getPopupState(pending.page);
        expect(reopenedState.pendingAnnouncements.map((announcement) => announcement.callHash)).toEqual([callHash]);
        approval.assertNoApprovalWindow();
        await pending.close();
    });
});
