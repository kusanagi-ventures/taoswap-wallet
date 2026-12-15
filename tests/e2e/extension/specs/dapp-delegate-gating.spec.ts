import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { readProxyOperation, WalletProxyPage } from '../pages/proxy';
import { test, expect } from '../testbed/test';

const APP_NAME = 'Taoswap E2E dApp';
const REAL_LABEL = 'Alice';
const NARROW_DELEGATE_LABEL = 'Bob';
const FULL_DELEGATE_LABEL = 'Charlie';
const NARROW_PROXY_TYPE = 'NonTransfer';
const FULL_PROXY_TYPE = 'Any';
const PROXY_DELAY_NONE = 0;
const INCOMPATIBLE_REASON = `Proxy type "${NARROW_PROXY_TYPE}" is not compatible with this transaction.`;

test.describe('dApp delegate gating by proxy type', () => {
    test.describe.configure({ mode: 'serial', retries: 0 });

    /**
     * Description:
     * Offers only the delegates whose proxy type may run the call the dApp sent.
     *
     * Steps:
     * 1. Set up Alice, Bob and Charlie in a fresh wallet profile.
     * 2. Through the wallet, give Bob a NonTransfer proxy and Charlie an Any proxy over Alice.
     * 3. Connect the dApp to Alice and request an addProxy call that only an Any delegate may run.
     * 4. Verify the delegate picker disables Bob with a reason and leaves Charlie selectable.
     * 5. Sign directly as Alice instead, verify the new delegate on chain and the wallet's own list.
     */
    test('disables a delegate whose proxy type cannot run the call', async ({
        extension,
        chain,
        wallet,
        dapp,
        approval,
    }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: REAL_LABEL, pair: chain.devPair('alice') },
            { label: NARROW_DELEGATE_LABEL, pair: chain.devPair('bob') },
            { label: FULL_DELEGATE_LABEL, pair: chain.devPair('charlie') },
        ]);

        const narrowPage = await WalletProxyPage.open(extension, 'proxy-create');
        await narrowPage.createProxy(REAL_LABEL, E2E_BOB_ADDRESS, PROXY_DELAY_NONE, NARROW_PROXY_TYPE);
        const narrowCreated = await readProxyOperation(narrowPage.page, chain);
        expect(
            narrowCreated.events.filter((event) => event.section === 'proxy' && event.method === 'ProxyAdded'),
        ).toHaveLength(1);
        await narrowPage.page.close();

        const fullPage = await WalletProxyPage.open(extension, 'proxy-create');
        await fullPage.createProxy(REAL_LABEL, E2E_CHARLIE_ADDRESS, PROXY_DELAY_NONE, FULL_PROXY_TYPE);
        const fullCreated = await readProxyOperation(fullPage.page, chain);
        expect(
            fullCreated.events.filter((event) => event.section === 'proxy' && event.method === 'ProxyAdded'),
        ).toHaveLength(1);
        await fullPage.page.close();

        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual(
            expect.arrayContaining([
                { delegate: E2E_BOB_ADDRESS, proxyType: NARROW_PROXY_TYPE, delay: PROXY_DELAY_NONE },
                { delegate: E2E_CHARLIE_ADDRESS, proxyType: FULL_PROXY_TYPE, delay: PROXY_DELAY_NONE },
            ]),
        );

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect([REAL_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const newDelegate = chain.devPair('dave');
        const payload = await chain.buildSignPayload(
            E2E_ALICE_ADDRESS,
            CHAIN_PALLETS.proxy,
            CHAIN_CALLS.addProxy,
            [newDelegate.address, FULL_PROXY_TYPE, PROXY_DELAY_NONE],
            true,
        );
        const before = {
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            balance: await chain.accountBalance(E2E_ALICE_ADDRESS),
        };
        await dapp.startSignPayloadFromUi(payload, 'true');
        const approvalPage = await approval.waitForApproval();
        await approval.assertReview(approvalPage, 'proxy.addProxy');
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();

        const executeAsProxy = approvalPage.getByLabel('Execute as proxy', { exact: true });
        await expect(executeAsProxy).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await executeAsProxy.check();
        await approvalPage.getByRole('button', { name: 'Select delegate', exact: true }).click();
        const sheet = approvalPage.getByRole('dialog');
        await expect(sheet).toBeVisible();
        await expect(sheet.getByText(INCOMPATIBLE_REASON).first()).toBeVisible();
        // Assert the state a screen reader is given, not the class that paints it: the row marks an
        // unusable delegate with `aria-disabled`, and that survives styling changes.
        const narrowRow = sheet.getByRole('button').filter({ hasText: NARROW_DELEGATE_LABEL });
        const fullRow = sheet.getByRole('button').filter({ hasText: FULL_DELEGATE_LABEL });
        await expect(narrowRow).toHaveAttribute('aria-disabled', 'true');
        await expect(fullRow).not.toHaveAttribute('aria-disabled', 'true');

        await approvalPage.getByRole('button', { name: 'Close dialog', exact: true }).click();
        await expect(sheet).toHaveCount(0);
        await executeAsProxy.uncheck();
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirm(approvalPage);

        const walletResponse = await dapp.finishUiRequest();
        expect(walletResponse.signature).toMatch(/^0x[0-9a-f]+$/i);
        const submission = await dapp.submitFromUi();
        const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
        expect(
            events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
        ).toHaveLength(1);
        expect(events.filter((event) => event.section === 'proxy' && event.method === 'ProxyExecuted')).toHaveLength(0);
        const added = events.filter((event) => event.section === 'proxy' && event.method === 'ProxyAdded');
        expect(added).toHaveLength(1);
        expect(added[0].data).toMatchObject({ delegatee: newDelegate.address, delegator: E2E_ALICE_ADDRESS });
        const feeEvent = events.find(
            (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
        );
        expect((feeEvent?.data as Record<string, unknown>).who).toBe(E2E_ALICE_ADDRESS);
        expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(before.nonce + 1);
        expect((await chain.accountBalance(E2E_ALICE_ADDRESS)).reserved).toBeGreaterThan(before.balance.reserved);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual(
            expect.arrayContaining([
                { delegate: newDelegate.address, proxyType: FULL_PROXY_TYPE, delay: PROXY_DELAY_NONE },
            ]),
        );

        const detailsPage = await WalletProxyPage.openDetailsFromHome(extension, REAL_LABEL);
        await detailsPage.expectDelegates([NARROW_DELEGATE_LABEL, FULL_DELEGATE_LABEL]);
        await detailsPage.page.close();
        approval.assertNoApprovalWindow();
    });
});
