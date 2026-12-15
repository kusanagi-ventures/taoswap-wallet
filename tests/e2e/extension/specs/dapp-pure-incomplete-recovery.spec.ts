import { E2E_CHARLIE_ADDRESS, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { readProxyOperation, WalletProxyPage } from '../pages/proxy';
import { test, expect } from '../testbed/test';

const APP_NAME = 'Taoswap E2E dApp';
const CONTROLLER_LABEL = 'Alice';
const NEW_CONTROLLER_LABEL = 'Dave';
const PURE_PROXY_LABEL = 'Rotated Pure';
const PURE_FUNDING_RAO = 1_000_000_000_000n;
const TRANSFER_AMOUNT_RAO = 50_000_000n;
const PROXY_DELAY_NONE = 0;
const PROXY_TYPE_ANY = 'Any';
const CONTROLLER_MISSING_MESSAGE = 'This Pure Proxy needs its controller account in this wallet.';

test.describe('dApp signing recovers after the pure proxy controller rotates', () => {
    test.describe.configure({ mode: 'serial', retries: 0 });

    /**
     * Description:
     * Recovers an open approval window after the Pure Proxy controller is rotated on chain.
     *
     * Steps:
     * 1. Set up Alice, create an Alice-controlled pure proxy, and fund both it and the new controller.
     * 2. Rotate the controller on chain to Dave, who is not in the wallet.
     * 3. Connect the dApp to the pure proxy and approve a transfer against the stale plan.
     * 4. Verify the window survives, showing the blocked screen with the on-chain delegate.
     * 5. Import Dave while that window stays open, verify it comes back to life, and sign there.
     */
    test('keeps the window usable until the missing controller is imported', async ({
        extension,
        chain,
        wallet,
        dapp,
        approval,
    }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: CONTROLLER_LABEL, pair: chain.devPair('alice') },
        ]);
        const proxyPage = await WalletProxyPage.open(extension, 'pure-proxy-create');
        await proxyPage.createPureProxy(CONTROLLER_LABEL, PURE_PROXY_LABEL);
        const created = await readProxyOperation(proxyPage.page, chain);
        const pureAddress = String(
            (
                created.events.find((event) => event.section === 'proxy' && event.method === 'PureCreated')
                    ?.data as Record<string, unknown>
            ).pure,
        );
        await proxyPage.close();

        const newController = chain.devPair('dave');
        await chain.transferFromAlice(pureAddress, PURE_FUNDING_RAO);
        await chain.transferFromAlice(newController.address, PURE_FUNDING_RAO);

        await chain.rotatePureProxyDelegate(pureAddress, chain.devPair('alice'), newController);
        expect(await chain.proxyRelationships(pureAddress)).toEqual([
            { delegate: newController.address, proxyType: PROXY_TYPE_ANY, delay: PROXY_DELAY_NONE },
        ]);

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect([PURE_PROXY_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const payload = await chain.buildSignPayload(
            pureAddress,
            CHAIN_PALLETS.balances,
            CHAIN_CALLS.transferKeepAlive,
            [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
            true,
        );
        await dapp.startSignPayloadFromUi(payload, 'true');
        const approvalPage = await approval.waitForApproval();
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(approvalPage.getByText(CONTROLLER_LABEL, { exact: true }).first()).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirmExpectingRecoverableFailure(approvalPage, CONTROLLER_MISSING_MESSAGE);

        await expect(approvalPage.getByText(newController.address.slice(0, 12), { exact: false })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(approvalPage.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);

        await wallet.importSoftwareAccount(newController, NEW_CONTROLLER_LABEL);

        await expect(
            approvalPage.getByText(NEW_CONTROLLER_LABEL, { exact: true }).filter({ visible: true }).first(),
        ).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await expect(approvalPage.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled();

        const before = {
            pure: await chain.freeBalance(pureAddress),
            recipient: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
            controllerNonce: await chain.accountNonce(newController.address),
        };
        await approval.confirm(approvalPage);

        const walletResponse = await dapp.finishUiRequest();
        expect(walletResponse.signature).toMatch(/^0x[0-9a-f]+$/i);
        const submission = await dapp.submitFromUi();
        const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
        expect(
            events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
        ).toHaveLength(1);
        const proxyExecuted = events.filter((event) => event.section === 'proxy' && event.method === 'ProxyExecuted');
        expect(proxyExecuted).toHaveLength(1);
        expect((proxyExecuted[0].data as { result: { success: boolean } }).result.success).toBe(true);
        const transfers = events.filter((event) => event.section === 'balances' && event.method === 'Transfer');
        expect(transfers).toHaveLength(1);
        expect(transfers[0].data).toEqual({
            amount: TRANSFER_AMOUNT_RAO,
            from: pureAddress,
            to: E2E_CHARLIE_ADDRESS,
        });
        const feeEvent = events.find(
            (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
        );
        expect((feeEvent?.data as Record<string, unknown>).who).toBe(newController.address);
        expect(await chain.freeBalance(E2E_CHARLIE_ADDRESS)).toBe(before.recipient + TRANSFER_AMOUNT_RAO);
        expect(before.pure - (await chain.freeBalance(pureAddress))).toBe(TRANSFER_AMOUNT_RAO);
        expect(await chain.accountNonce(newController.address)).toBe(before.controllerNonce + 1);
        approval.assertNoApprovalWindow();
    });

    /**
     * Description:
     * Names the controller the chain holds now, not the cached one, while the wallet is locked.
     *
     * Steps:
     * 1. Set up Alice, create an Alice-controlled pure proxy, fund it, and connect the dApp.
     * 2. Rotate the controller to Dave and let a failed approval write Dave into the wallet cache.
     * 3. Rotate the controller again to Eve, so the cache and the chain disagree.
     * 4. Lock the wallet and request another transfer.
     * 5. Verify the blocked screen names Eve, never the cached Dave, and nothing reaches the chain.
     */
    test('names the current controller while the wallet is locked', async ({
        extension,
        chain,
        wallet,
        dapp,
        approval,
    }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: CONTROLLER_LABEL, pair: chain.devPair('alice') },
        ]);
        const proxyPage = await WalletProxyPage.open(extension, 'pure-proxy-create');
        await proxyPage.createPureProxy(CONTROLLER_LABEL, PURE_PROXY_LABEL);
        const created = await readProxyOperation(proxyPage.page, chain);
        const pureAddress = String(
            (
                created.events.find((event) => event.section === 'proxy' && event.method === 'PureCreated')
                    ?.data as Record<string, unknown>
            ).pure,
        );
        await proxyPage.close();

        const cachedController = chain.devPair('dave');
        const currentController = chain.devPair('eve');
        await chain.transferFromAlice(pureAddress, PURE_FUNDING_RAO);
        await chain.transferFromAlice(cachedController.address, PURE_FUNDING_RAO);
        await chain.rotatePureProxyDelegate(pureAddress, chain.devPair('alice'), cachedController);

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect([PURE_PROXY_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const buildTransfer = () =>
            chain.buildSignPayload(
                pureAddress,
                CHAIN_PALLETS.balances,
                CHAIN_CALLS.transferKeepAlive,
                [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
                true,
            );

        await dapp.startSignPayloadFromUi(await buildTransfer(), 'true');
        const staleApprovalPage = await approval.waitForApproval();
        await staleApprovalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await staleApprovalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirmExpectingRecoverableFailure(staleApprovalPage, CONTROLLER_MISSING_MESSAGE);
        await expect(staleApprovalPage.getByText(cachedController.address.slice(0, 12), { exact: false })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await approval.rejectOpenRequest(staleApprovalPage);
        await expect(dapp.finishUiRequest()).rejects.toThrow();

        await chain.rotatePureProxyDelegate(pureAddress, cachedController, currentController);
        await wallet.lockThroughUi();

        const before = await chain.freeBalance(pureAddress);
        await dapp.startSignPayloadFromUi(await buildTransfer(), 'true');
        const approvalPage = await approval.waitForApproval();

        await expect(approvalPage.getByText(currentController.address.slice(0, 12), { exact: false })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(approvalPage.getByText(cachedController.address.slice(0, 12), { exact: false })).toHaveCount(0);
        await expect(approvalPage.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);

        await approval.rejectOpenRequest(approvalPage);
        await expect(dapp.finishUiRequest()).rejects.toThrow();
        expect(await chain.freeBalance(pureAddress)).toBe(before);
        approval.assertNoApprovalWindow();
    });
});
