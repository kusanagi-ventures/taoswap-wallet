import { blake2AsHex } from '@polkadot/util-crypto';
import type { BrowserContext, Page } from '@playwright/test';
import type { ApprovalHarness } from '../testbed/approval-harness';
import type { DappHarness } from '../testbed/dapp-harness';
import type { WalletHarness } from '../testbed/wallet-harness';
import type { ExtensionHarness } from '../fixtures/extension';
import type { ChainHarness } from '../fixtures/chain';
import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS } from '../fixtures/config';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { WalletPendingPage, readPendingOperation } from '../pages/pending';
import { WalletProxyPage } from '../pages/proxy';
import { test, expect } from '../testbed/test';

const APP_NAME = 'Taoswap E2E delayed proxy reject';
const CALL_HASH_BITS = 256;
const PROXY_DELAY_BLOCKS = 5;
const STANDARD_RUNTIME_TEST_TIMEOUT_MS = 600_000;
const TRANSFER_AMOUNT_RAO = 500_000_000n;

type ScopedEvent = Awaited<ReturnType<ChainHarness['extrinsicEvents']>>[number];

function captureNewPageErrors(context: BrowserContext) {
    const errorsByPage = new Map<Page, string[]>();
    const observe = (page: Page) => {
        const errors: string[] = [];
        errorsByPage.set(page, errors);
        page.on('pageerror', (error) => errors.push(error.message));
    };
    context.on('page', observe);
    return {
        assertNone(page: Page, label: string): void {
            const errors = errorsByPage.get(page);
            expect(errors, `${label} was not observed before navigation.`).toBeDefined();
            expect(errors, `${label} page errors`).toEqual([]);
        },
        dispose(): void {
            context.off('page', observe);
        },
    };
}

function feeEvidence(events: ScopedEvent[], expectedPayer: string): bigint {
    const feeEvents = events.filter(
        (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
    );
    expect(feeEvents).toHaveLength(1);
    const data = feeEvents[0].data as Record<string, unknown>;
    expect(data.who).toBe(expectedPayer);
    const fee = BigInt(String(data.actual_fee));
    expect(fee).toBeGreaterThan(0n);
    return fee;
}

async function announceDelayedTransfer(args: {
    approval: ApprovalHarness;
    chain: ChainHarness;
    dapp: DappHarness;
    extension: ExtensionHarness;
    wallet: WalletHarness;
}) {
    const { approval, chain, dapp, extension, wallet } = args;
    await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
        { label: 'Alice', pair: chain.devPair('alice') },
        { label: 'Bob', pair: chain.devPair('bob') },
    ]);
    const setupPage = await WalletProxyPage.open(extension);
    await setupPage.createProxy('Alice', E2E_BOB_ADDRESS, PROXY_DELAY_BLOCKS);
    expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([
        { delegate: E2E_BOB_ADDRESS, proxyType: 'Any', delay: PROXY_DELAY_BLOCKS },
    ]);
    await setupPage.page.close();

    await dapp.setRpcEndpoint(chain.wsEndpoint);
    await dapp.startConnectFromUi(APP_NAME);
    await approval.approveConnect(['Alice']);
    await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

    const announcementDepositRao = await chain.announcementDepositForOne();
    const before = {
        delegateBalance: await chain.accountBalance(E2E_BOB_ADDRESS),
        delegateNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
        realFree: await chain.freeBalance(E2E_ALICE_ADDRESS),
        realNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        recipientFree: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
    };
    const payload = await chain.buildSignPayload(
        E2E_ALICE_ADDRESS,
        CHAIN_PALLETS.balances,
        CHAIN_CALLS.transferKeepAlive,
        [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
        true,
    );
    const expectedCallHash = blake2AsHex(payload.method, CALL_HASH_BITS);
    await dapp.startSignPayloadFromUi(payload, 'true');
    await approval.approveViaDelayedDelegate(E2E_CHARLIE_ADDRESS, 'Bob', PROXY_DELAY_BLOCKS, announcementDepositRao);
    const walletResponse = await dapp.finishUiRequest();
    expect(walletResponse.signedTransaction).toMatch(/^0x[0-9a-f]+$/i);

    const submission = await dapp.submitFromUi();
    expect(submission.signedTransaction).toBe(walletResponse.signedTransaction);
    const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'proxy' && event.method === 'Announced')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'balances' && event.method === 'Transfer')).toHaveLength(0);
    const announceFeeRao = feeEvidence(events, E2E_BOB_ADDRESS);

    const finalizedAnnounceBlockHash = await chain.waitForFinalizedBlockHash(submission.blockHash);
    const expectedAnnouncementState = {
        entries: [
            {
                callHash: expectedCallHash,
                height: await chain.blockNumberAt(finalizedAnnounceBlockHash),
                realAddress: E2E_ALICE_ADDRESS,
            },
        ],
        deposit: announcementDepositRao,
    };
    expect(await chain.proxyAnnouncements(E2E_BOB_ADDRESS, finalizedAnnounceBlockHash)).toEqual(
        expectedAnnouncementState,
    );
    const afterAnnounceDelegate = await chain.accountBalance(E2E_BOB_ADDRESS);
    const afterAnnounceDelegateNonce = await chain.accountNonce(E2E_BOB_ADDRESS);
    expect(afterAnnounceDelegate.reserved - before.delegateBalance.reserved).toBe(announcementDepositRao);
    expect(before.delegateBalance.free - afterAnnounceDelegate.free).toBe(announcementDepositRao + announceFeeRao);
    expect(afterAnnounceDelegateNonce).toBe(before.delegateNonce + 1);
    expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(before.realNonce);
    expect(await chain.freeBalance(E2E_CHARLIE_ADDRESS)).toBe(before.recipientFree);

    return {
        afterAnnounceDelegate,
        afterAnnounceDelegateNonce,
        announcementDepositRao,
        announceFeeRao,
        before,
        expectedAnnouncementState,
    };
}

test.describe('Wallet pending proxy rejection', () => {
    test.describe.configure({ retries: 0, timeout: STANDARD_RUNTIME_TEST_TIMEOUT_MS });

    /**
     * Description:
     * Rejects an exact delayed proxy announcement through the real account owner without executing its inner call.
     *
     * Steps:
     * 1. Create a delayed Alice-to-Bob proxy and announce a transfer through the real extension approval UI.
     * 2. Prove the exact announcement and delegate-owned deposit exist before cancellation.
     * 3. Open Pending, choose Reject as account owner, and sign the rejection as Alice.
     * 4. Finalize the rejection and prove Alice paid the fee while Bob received the announcement deposit refund.
     * 5. Prove the exact announcement is absent and the announced transfer never executed.
     * 6. Close the result, reopen Pending in the same profile, and prove the persisted UI remains empty.
     */
    test('rejects a delayed announcement as the direct real account', async ({
        approval,
        chain,
        dapp,
        extension,
        wallet,
    }) => {
        const setup = await announceDelayedTransfer({ approval, chain, dapp, extension, wallet });
        const popupErrors = captureNewPageErrors(extension.context);
        const pending = await WalletPendingPage.open(extension);
        expect(await chain.proxyAnnouncements(E2E_BOB_ADDRESS)).toEqual(setup.expectedAnnouncementState);
        await pending.rejectAsAccountOwner('Alice');

        const rejected = await readPendingOperation(pending.page, chain);
        expect(feeEvidence(rejected.events, E2E_ALICE_ADDRESS)).toBe(rejected.actualFeeRao);

        const emptyAnnouncementState = {
            entries: [],
            deposit: 0n,
        };
        expect(await chain.proxyAnnouncements(E2E_BOB_ADDRESS, rejected.blockHash)).toEqual(emptyAnnouncementState);
        expect(await chain.proxyAnnouncements(E2E_BOB_ADDRESS)).toEqual(emptyAnnouncementState);
        const after = {
            delegateBalance: await chain.accountBalance(E2E_BOB_ADDRESS),
            delegateNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            realFree: await chain.freeBalance(E2E_ALICE_ADDRESS),
            realNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipientFree: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };
        expect(after.delegateBalance.reserved).toBe(setup.before.delegateBalance.reserved);
        expect(after.delegateBalance.free - setup.afterAnnounceDelegate.free).toBe(setup.announcementDepositRao);
        expect(setup.before.delegateBalance.free - after.delegateBalance.free).toBe(setup.announceFeeRao);
        expect(after.delegateNonce).toBe(setup.afterAnnounceDelegateNonce);
        expect(setup.before.realFree - after.realFree).toBe(rejected.actualFeeRao);
        expect(after.realNonce).toBe(setup.before.realNonce + 1);
        expect(after.recipientFree).toBe(setup.before.recipientFree);
        expect(rejected.events.filter((event) => event.section === 'balances' && event.method === 'Transfer')).toEqual(
            [],
        );
        approval.assertNoApprovalWindow();
        await pending.dismissResult();
        await pending.page.close();

        const reopenedPending = await WalletPendingPage.open(extension);
        await reopenedPending.expectEmpty();
        popupErrors.assertNone(pending.page, 'Reject popup');
        popupErrors.assertNone(reopenedPending.page, 'Reopened Pending popup');
        popupErrors.dispose();
        await reopenedPending.page.close();
    });
});
