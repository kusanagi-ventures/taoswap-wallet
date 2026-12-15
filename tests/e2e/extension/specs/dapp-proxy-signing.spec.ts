import {
    E2E_ALICE_ADDRESS,
    E2E_BOB_ADDRESS,
    E2E_CHARLIE_ADDRESS,
    E2E_PASSWORD,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../fixtures/config';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { hexToU8a } from '@polkadot/util';
import { blake2AsHex } from '@polkadot/util-crypto';
import { readProxyOperation, WalletProxyPage } from '../pages/proxy';
import { WalletMultisigPage } from '../pages/multisig';
import { test, expect } from '../testbed/test';

const APP_NAME = 'Taoswap E2E dApp';
const TRANSFER_AMOUNT_RAO = 1_000_000_000n;
const PURE_FUNDING_RAO = 1_000_000_000_000n;
const CONTROLLER_LABEL = 'Alice';
const PURE_PROXY_LABEL = 'Routed Pure';
const DELEGATED_PROXY_TYPE = 'Staking';
const PROXY_DELAY_NONE = 0;
const MULTISIG_LABEL = 'Routed Multisig';
const MULTISIG_THRESHOLD_TEXT = '2 of 3 approvals required';
const ANNOUNCE_DELAY_BLOCKS = 5;
const ANNOUNCE_SETTLE_BLOCKS = ANNOUNCE_DELAY_BLOCKS + 2;
const WATCHED_CONTROLLER_LABEL = 'Dave watched';
const CONTROLLER_MISSING_MESSAGE = 'This Pure Proxy needs its controller account in this wallet.';

test.describe('dApp proxy signing', () => {
    test.describe.configure({ mode: 'serial', retries: 0 });

    /**
     * Description:
     * Signs and submits a dApp transfer through an Any proxy delegate.
     *
     * Steps:
     * 1. Set up Alice and Bob in a fresh wallet profile.
     * 2. Create and verify an Alice-to-Bob proxy with zero delay.
     * 3. Connect the dApp to Alice and request a transfer.
     * 4. Select Bob as delegate and approve the request.
     * 5. Submit the exact wallet bytes and verify events, balances, nonces, and fee payer.
     */
    test('signs and submits through a proxy delegate', async ({ extension, chain, wallet, dapp, approval }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        const setupPage = await WalletProxyPage.open(extension, 'proxy-create');
        await setupPage.createProxy('Alice', E2E_BOB_ADDRESS);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([
            { delegate: E2E_BOB_ADDRESS, proxyType: 'Any', delay: 0 },
        ]);
        await setupPage.page.close();

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const before = {
            real: {
                free: await chain.freeBalance(E2E_ALICE_ADDRESS),
                nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            },
            delegate: {
                free: await chain.freeBalance(E2E_BOB_ADDRESS),
                nonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            },
            recipientFree: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };
        const payload = await chain.buildSignPayload(
            E2E_ALICE_ADDRESS,
            CHAIN_PALLETS.balances,
            CHAIN_CALLS.transferKeepAlive,
            [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
            true,
        );
        await dapp.startSignPayloadFromUi(payload, 'true');
        await approval.approveViaDelegate(E2E_CHARLIE_ADDRESS, 'Bob');
        const walletResponse = await dapp.finishUiRequest();
        expect(walletResponse.signature).toMatch(/^0x[0-9a-f]+$/i);
        expect(walletResponse.signedTransaction).toMatch(/^0x[0-9a-f]+$/i);

        const submission = await dapp.submitFromUi();
        expect(submission.signedTransaction).toBe(walletResponse.signedTransaction);
        const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
        expect(
            events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
        ).toHaveLength(1);
        expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed')).toHaveLength(
            0,
        );
        const proxyExecuted = events.filter((event) => event.section === 'proxy' && event.method === 'ProxyExecuted');
        expect(proxyExecuted).toHaveLength(1);
        const transfers = events.filter((event) => event.section === 'balances' && event.method === 'Transfer');
        expect(transfers).toHaveLength(1);
        expect(transfers[0].data).toEqual({
            amount: TRANSFER_AMOUNT_RAO,
            from: E2E_ALICE_ADDRESS,
            to: E2E_CHARLIE_ADDRESS,
        });
        const feeEvent = events.find(
            (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
        );
        expect(feeEvent).toBeDefined();
        const feeData = feeEvent!.data as Record<string, unknown>;
        const actualFeeRao = BigInt(String(feeData.actual_fee));
        expect(feeData.who).toBe(E2E_BOB_ADDRESS);
        expect(actualFeeRao).toBeGreaterThan(0n);

        const after = {
            real: {
                free: await chain.freeBalance(E2E_ALICE_ADDRESS),
                nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            },
            delegate: {
                free: await chain.freeBalance(E2E_BOB_ADDRESS),
                nonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            },
            recipientFree: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };
        expect(after.recipientFree - before.recipientFree).toBe(TRANSFER_AMOUNT_RAO);
        expect(before.real.free - after.real.free).toBe(TRANSFER_AMOUNT_RAO);
        expect(after.real.nonce).toBe(before.real.nonce);
        expect(before.delegate.free - after.delegate.free).toBe(actualFeeRao);
        expect(after.delegate.nonce).toBe(before.delegate.nonce + 1);
        approval.assertNoApprovalWindow();
    });

    /**
     * Description:
     * Rejects a dApp proxy approval when the exact selected relationship is removed before confirmation.
     *
     * Steps:
     * 1. Set up Alice and Bob in a fresh wallet profile and create an Alice-to-Bob Any proxy.
     * 2. Connect the dApp to Alice, open a transfer approval, and select Bob as delegate.
     * 3. Remove the exact relationship on-chain and verify finalized proxy storage is empty.
     * 4. Confirm the already-open approval and verify the wallet fails closed without signing results.
     * 5. Verify proxy storage, balances, and nonces do not change after the removal baseline.
     */
    test('fails closed when the selected proxy relationship is removed before approval', async ({
        extension,
        chain,
        wallet,
        dapp,
        approval,
    }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        const setupPage = await WalletProxyPage.open(extension, 'proxy-create');
        await setupPage.createProxy('Alice', E2E_BOB_ADDRESS);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([
            { delegate: E2E_BOB_ADDRESS, proxyType: 'Any', delay: 0 },
        ]);
        await setupPage.page.close();

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const payload = await chain.buildSignPayload(
            E2E_ALICE_ADDRESS,
            CHAIN_PALLETS.balances,
            CHAIN_CALLS.transferKeepAlive,
            [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
            true,
        );
        await dapp.startSignPayloadFromUi(payload, 'true');
        const approvalPage = await approval.prepareViaDelegate(E2E_CHARLIE_ADDRESS, 'Bob');

        await chain.removeProxy('alice', 'bob', 'Any', 0);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([]);
        const afterRemoval = {
            real: {
                free: await chain.freeBalance(E2E_ALICE_ADDRESS),
                nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            },
            delegate: {
                free: await chain.freeBalance(E2E_BOB_ADDRESS),
                nonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            },
            recipient: {
                free: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
                nonce: await chain.accountNonce(E2E_CHARLIE_ADDRESS),
            },
        };

        await approvalPage.locator('input[type="password"]').fill(E2E_PASSWORD);
        await approvalPage.getByRole('button', { name: 'Approve', exact: true }).click();
        await expect(dapp.finishUiRequest()).rejects.toThrow('Request failed.');
        await expect(approvalPage.getByText('This request could not be completed.')).toBeVisible();
        const approvalClosed = approvalPage.waitForEvent('close');
        try {
            await approvalPage.getByRole('button', { name: 'Close', exact: true }).click();
        } catch (error) {
            if (!approvalPage.isClosed()) {
                void approvalClosed.catch(() => undefined);
                throw error;
            }
        }
        await approvalClosed;

        const snapshot = await dapp.snapshot();
        expect(snapshot.rawResponse).toBeNull();
        expect(snapshot.lastError).not.toBeNull();
        expect(snapshot.signedTransaction).toBe('');
        expect(snapshot.lastSubmission).toBeNull();
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([]);
        expect({
            real: {
                free: await chain.freeBalance(E2E_ALICE_ADDRESS),
                nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            },
            delegate: {
                free: await chain.freeBalance(E2E_BOB_ADDRESS),
                nonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            },
            recipient: {
                free: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
                nonce: await chain.accountNonce(E2E_CHARLIE_ADDRESS),
            },
        }).toEqual(afterRemoval);

        approval.assertNoApprovalWindow();
    });

    /**
     * Description:
     * Signs a dApp `proxy.addProxy` request addressed to a Pure Proxy — the issue #148 case.
     *
     * Steps:
     * 1. Set up Alice in a fresh wallet profile and create an Alice-controlled pure proxy.
     * 2. Fund the pure proxy so it can reserve the proxy deposit, then connect the dApp to it.
     * 3. Request `proxy.addProxy` from the pure proxy and verify the wizard offers the pure route.
     * 4. Approve as Alice and submit the exact wallet bytes.
     * 5. Verify the relationship, events, deposit, nonces, and fee payer.
     */
    test('signs a proxy pallet call addressed to a pure proxy', async ({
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
        const pureCreated = created.events.filter(
            (event) => event.section === 'proxy' && event.method === 'PureCreated',
        );
        expect(pureCreated).toHaveLength(1);
        const pureAddress = String((pureCreated[0].data as Record<string, unknown>).pure);
        await proxyPage.close();

        await chain.transferFromAlice(pureAddress, PURE_FUNDING_RAO);
        const delegateAddress = chain.devPair('dave').address;

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect([PURE_PROXY_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const before = {
            pure: await chain.accountBalance(pureAddress),
            pureNonce: await chain.accountNonce(pureAddress),
            controller: await chain.accountBalance(E2E_ALICE_ADDRESS),
            controllerNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        };

        const payload = await chain.buildSignPayload(
            pureAddress,
            CHAIN_PALLETS.proxy,
            CHAIN_CALLS.addProxy,
            [delegateAddress, DELEGATED_PROXY_TYPE, PROXY_DELAY_NONE],
            true,
        );
        await dapp.startSignPayloadFromUi(payload, 'true');
        const approvalPage = await approval.waitForApproval();

        await approval.assertReview(approvalPage, 'proxy.addProxy');
        await expect(approvalPage.getByRole('button', { name: 'Next', exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(approvalPage.getByText('Executes as Pure Proxy', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(approvalPage.getByText(CONTROLLER_LABEL, { exact: true }).first()).toBeVisible();
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirm(approvalPage);

        const walletResponse = await dapp.finishUiRequest();
        expect(walletResponse.signature).toMatch(/^0x[0-9a-f]+$/i);
        const submission = await dapp.submitFromUi();
        const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
        expect(
            events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
        ).toHaveLength(1);
        expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed')).toHaveLength(
            0,
        );
        const proxyExecuted = events.filter((event) => event.section === 'proxy' && event.method === 'ProxyExecuted');
        expect(proxyExecuted).toHaveLength(1);
        expect((proxyExecuted[0].data as { result: { success: boolean } }).result.success).toBe(true);

        const relationships = await chain.proxyRelationships(pureAddress);
        expect(relationships).toHaveLength(2);
        expect(relationships).toEqual(
            expect.arrayContaining([
                { delegate: E2E_ALICE_ADDRESS, proxyType: 'Any', delay: PROXY_DELAY_NONE },
                { delegate: delegateAddress, proxyType: DELEGATED_PROXY_TYPE, delay: PROXY_DELAY_NONE },
            ]),
        );
        const feeEvent = events.find(
            (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
        );
        expect((feeEvent?.data as Record<string, unknown>).who).toBe(E2E_ALICE_ADDRESS);

        const after = {
            pure: await chain.accountBalance(pureAddress),
            pureNonce: await chain.accountNonce(pureAddress),
            controllerNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        };
        expect(after.pure.reserved).toBeGreaterThan(before.pure.reserved);
        expect(after.pureNonce).toBe(before.pureNonce);
        expect(after.controllerNonce).toBe(before.controllerNonce + 1);
        approval.assertNoApprovalWindow();
    });

    /**
     * Description:
     * Signs a dApp `proxy.addProxy` request addressed to a multisig and executes it on the
     * final approval.
     *
     * Steps:
     * 1. Set up two of three signatories in a fresh wallet profile and create the 2-of-3 multisig.
     * 2. Fund the multisig and connect the dApp to it.
     * 3. Request `proxy.addProxy` from the multisig and verify the threshold route is offered.
     * 4. Approve as the first signatory and verify the pending operation, with no proxy added yet.
     * 5. Execute the final approval as the second signatory from the wallet and verify the proxy,
     *    the scoped events, the storage cleanup, and the released deposit.
     */
    test('signs a proxy pallet call addressed to a multisig and executes it', async ({
        extension,
        chain,
        wallet,
        dapp,
        approval,
    }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: CONTROLLER_LABEL, pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        const multisigPage = await WalletMultisigPage.open(extension, 'multisig-create');
        const multisigAddress = await multisigPage.createMultisig(
            [E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS],
            MULTISIG_LABEL,
        );
        await multisigPage.close();
        await chain.transferFromAlice(multisigAddress, PURE_FUNDING_RAO);
        const delegateAddress = chain.devPair('dave').address;

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect([MULTISIG_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const signatoryBefore = await chain.accountBalance(E2E_ALICE_ADDRESS);
        const payload = await chain.buildSignPayload(
            multisigAddress,
            CHAIN_PALLETS.proxy,
            CHAIN_CALLS.addProxy,
            [delegateAddress, DELEGATED_PROXY_TYPE, PROXY_DELAY_NONE],
            true,
        );
        await dapp.startSignPayloadFromUi(payload, 'true');
        const approvalPage = await approval.waitForApproval();

        await approval.assertReview(approvalPage, 'proxy.addProxy');
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(approvalPage.getByText(MULTISIG_THRESHOLD_TEXT, { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(approvalPage.locator('[aria-controls="sign-request-signatory-sheet"]')).toBeVisible();
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirmWithPostSignClose(approvalPage);

        const walletResponse = await dapp.finishUiRequest();
        expect(walletResponse.signature).toMatch(/^0x[0-9a-f]+$/i);
        const submission = await dapp.submitFromUi();
        const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
        expect(
            events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
        ).toHaveLength(1);
        const newApproval = events.filter((event) => event.section === 'multisig' && event.method === 'NewMultisig');
        expect(newApproval).toHaveLength(1);

        const callHash = String((newApproval[0].data as Record<string, unknown>).call_hash);
        expect(await chain.multisigOperation(multisigAddress, callHash)).not.toBeNull();
        expect(await chain.proxyRelationships(multisigAddress)).toEqual([]);
        const signatoryAfter = await chain.accountBalance(E2E_ALICE_ADDRESS);
        expect(signatoryAfter.reserved).toBeGreaterThan(signatoryBefore.reserved);
        approval.assertNoApprovalWindow();

        const bobNonceBefore = await chain.accountNonce(E2E_BOB_ADDRESS);
        const detailsPage = await WalletMultisigPage.open(extension, 'multisig-details');
        await detailsPage.expectPendingOperations(1);
        await detailsPage.executePending('Bob');
        const executed = await detailsPage.readOperation(chain, 'Operation executed');

        const executedEvents = executed.events.filter(
            (event) => event.section === 'multisig' && event.method === 'MultisigExecuted',
        );
        expect(executedEvents).toHaveLength(1);
        expect(executedEvents[0].data).toMatchObject({ multisig: multisigAddress, call_hash: callHash });
        const executedProxy = executed.events.filter(
            (event) => event.section === 'proxy' && event.method === 'ProxyAdded',
        );
        expect(executedProxy).toHaveLength(1);
        expect(await chain.proxyRelationships(multisigAddress)).toEqual([
            { delegate: delegateAddress, proxyType: DELEGATED_PROXY_TYPE, delay: PROXY_DELAY_NONE },
        ]);
        expect(await chain.multisigOperation(multisigAddress, callHash)).toBeNull();
        expect((await chain.accountBalance(E2E_ALICE_ADDRESS)).reserved).toBe(signatoryBefore.reserved);
        expect(await chain.accountNonce(E2E_BOB_ADDRESS)).toBe(bobNonceBefore + 1);
        await detailsPage.close();
    });

    /**
     * Description:
     * Signs a dApp request that is already a `proxy.proxy` wrapper, addressed to a Pure Proxy.
     *
     * Steps:
     * 1. Set up Alice, create an Alice-controlled pure proxy, and fund the outer signer.
     * 2. Make the pure proxy a delegate of a third account on chain.
     * 3. Ask the dApp to sign `proxy.proxy(third, …, transfer)` from the pure proxy.
     * 4. Verify the mandatory pure route is offered with the controller that will sign.
     * 5. Approve and verify both proxy hops executed on chain.
     */
    test('wraps a call the dApp already wrapped when the signer is a pure proxy', async ({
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

        const innerReal = chain.devPair('eve');
        await chain.transferFromAlice(innerReal.address, PURE_FUNDING_RAO);
        await chain.signAndWaitFinalized(innerReal, CHAIN_PALLETS.proxy, CHAIN_CALLS.addProxy, [
            pureAddress,
            'Any',
            PROXY_DELAY_NONE,
        ]);
        expect(await chain.proxyRelationships(innerReal.address)).toEqual([
            { delegate: pureAddress, proxyType: 'Any', delay: PROXY_DELAY_NONE },
        ]);

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect([PURE_PROXY_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const innerCall = await chain.buildSignPayload(
            innerReal.address,
            CHAIN_PALLETS.balances,
            CHAIN_CALLS.transferKeepAlive,
            [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
        );
        const before = {
            innerReal: await chain.freeBalance(innerReal.address),
            recipient: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
            controllerNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        };
        const payload = await chain.buildSignPayload(
            pureAddress,
            CHAIN_PALLETS.proxy,
            CHAIN_CALLS.proxy,
            [innerReal.address, null, hexToU8a(innerCall.method)],
            true,
        );
        await dapp.startSignPayloadFromUi(payload, 'true');
        const approvalPage = await approval.waitForApproval();

        await expect(approvalPage.getByRole('button', { name: /proxy\.proxy/ })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(approvalPage.getByText('Executes as Pure Proxy', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(approvalPage.getByText(CONTROLLER_LABEL, { exact: true }).first()).toBeVisible();
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirm(approvalPage);

        await dapp.finishUiRequest();
        const submission = await dapp.submitFromUi();
        const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
        expect(
            events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
        ).toHaveLength(1);
        const proxyExecuted = events.filter((event) => event.section === 'proxy' && event.method === 'ProxyExecuted');
        expect(proxyExecuted).toHaveLength(2);
        for (const event of proxyExecuted) {
            expect((event.data as { result: { success: boolean } }).result.success).toBe(true);
        }
        const transfers = events.filter((event) => event.section === 'balances' && event.method === 'Transfer');
        expect(transfers).toHaveLength(1);
        expect(transfers[0].data).toEqual({
            amount: TRANSFER_AMOUNT_RAO,
            from: innerReal.address,
            to: E2E_CHARLIE_ADDRESS,
        });
        const feeEvent = events.find(
            (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
        );
        expect((feeEvent?.data as Record<string, unknown>).who).toBe(E2E_ALICE_ADDRESS);
        expect(await chain.freeBalance(E2E_CHARLIE_ADDRESS)).toBe(before.recipient + TRANSFER_AMOUNT_RAO);
        expect(before.innerReal - (await chain.freeBalance(innerReal.address))).toBe(TRANSFER_AMOUNT_RAO);
        expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(before.controllerNonce + 1);
        approval.assertNoApprovalWindow();
    });

    /**
     * Description:
     * Signs a dApp `proxy.addProxy` request from a Pure Proxy while the wallet is locked.
     *
     * Steps:
     * 1. Set up Alice, create an Alice-controlled pure proxy, and fund it.
     * 2. Connect the dApp to the pure proxy, then lock the wallet through the UI.
     * 3. Request `proxy.addProxy` and verify the pure route is still offered.
     * 4. Unlock by approving with the password.
     * 5. Verify the relationship, events, and fee payer.
     */
    test('signs a proxy pallet call from a pure proxy while the wallet is locked', async ({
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
        await chain.transferFromAlice(pureAddress, PURE_FUNDING_RAO);
        const delegateAddress = chain.devPair('dave').address;

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect([PURE_PROXY_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        await wallet.lockThroughUi();
        const controllerNonceBefore = await chain.accountNonce(E2E_ALICE_ADDRESS);

        const payload = await chain.buildSignPayload(
            pureAddress,
            CHAIN_PALLETS.proxy,
            CHAIN_CALLS.addProxy,
            [delegateAddress, DELEGATED_PROXY_TYPE, PROXY_DELAY_NONE],
            true,
        );
        await dapp.startSignPayloadFromUi(payload, 'true');
        const approvalPage = await approval.waitForApproval();

        await approval.assertReview(approvalPage, 'proxy.addProxy');
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(approvalPage.getByText('Executes as Pure Proxy', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirm(approvalPage);

        await dapp.finishUiRequest();
        const submission = await dapp.submitFromUi();
        const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
        expect(
            events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
        ).toHaveLength(1);
        const proxyExecuted = events.filter((event) => event.section === 'proxy' && event.method === 'ProxyExecuted');
        expect(proxyExecuted).toHaveLength(1);
        expect((proxyExecuted[0].data as { result: { success: boolean } }).result.success).toBe(true);
        expect(await chain.proxyRelationships(pureAddress)).toEqual(
            expect.arrayContaining([
                { delegate: delegateAddress, proxyType: DELEGATED_PROXY_TYPE, delay: PROXY_DELAY_NONE },
            ]),
        );
        const feeEvent = events.find(
            (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
        );
        expect((feeEvent?.data as Record<string, unknown>).who).toBe(E2E_ALICE_ADDRESS);
        expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(controllerNonceBefore + 1);
        approval.assertNoApprovalWindow();
    });

    /**
     * Description:
     * Announces and then executes a delayed proxy call for a Pure Proxy through the dApp.
     *
     * Steps:
     * 1. Set up Alice, create an Alice-controlled pure proxy, and fund both it and Eve.
     * 2. Make the pure proxy a delayed delegate of Eve on chain.
     * 3. Ask the dApp to sign `proxy.announce` from the pure proxy and verify the announcement.
     * 4. Wait out the delay and ask the dApp to sign `proxy.proxyAnnounced`, the second wrapper,
     *    and verify it still routes through the controller.
     * 5. Verify both proxy hops executed, the transfer left Eve, and the announcement is gone.
     */
    test('announces and executes a delayed proxy call from a pure proxy', async ({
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
        await chain.transferFromAlice(pureAddress, PURE_FUNDING_RAO);

        const innerReal = chain.devPair('eve');
        await chain.transferFromAlice(innerReal.address, PURE_FUNDING_RAO);
        await chain.signAndWaitFinalized(innerReal, CHAIN_PALLETS.proxy, CHAIN_CALLS.addProxy, [
            pureAddress,
            'Any',
            ANNOUNCE_DELAY_BLOCKS,
        ]);
        expect(await chain.proxyRelationships(innerReal.address)).toEqual([
            { delegate: pureAddress, proxyType: 'Any', delay: ANNOUNCE_DELAY_BLOCKS },
        ]);

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect([PURE_PROXY_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const innerCall = await chain.buildSignPayload(
            innerReal.address,
            CHAIN_PALLETS.balances,
            CHAIN_CALLS.transferKeepAlive,
            [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
        );
        const innerCallHash = blake2AsHex(hexToU8a(innerCall.method), 256);

        const announcePayload = await chain.buildSignPayload(
            pureAddress,
            CHAIN_PALLETS.proxy,
            CHAIN_CALLS.announce,
            [innerReal.address, innerCallHash],
            true,
        );
        await dapp.startSignPayloadFromUi(announcePayload, 'true');
        const announcePage = await approval.waitForApproval();
        await approval.assertReview(announcePage, 'proxy.announce');
        await announcePage.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(announcePage.getByText('Executes as Pure Proxy', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await announcePage.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirm(announcePage);
        await dapp.finishUiRequest();
        const announceSubmission = await dapp.submitFromUi();
        const announceEvents = await chain.extrinsicEvents(
            announceSubmission.blockHash,
            announceSubmission.extrinsicIndex,
        );
        expect(
            announceEvents.filter((event) => event.section === 'proxy' && event.method === 'Announced'),
        ).toHaveLength(1);
        const announcements = await chain.proxyAnnouncements(pureAddress);
        expect(announcements.entries).toEqual([
            expect.objectContaining({ callHash: innerCallHash, realAddress: innerReal.address }),
        ]);
        expect(announcements.deposit).toBeGreaterThan(0n);

        await chain.waitForBlocks(ANNOUNCE_SETTLE_BLOCKS);

        const before = {
            innerReal: await chain.freeBalance(innerReal.address),
            recipient: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
            controllerNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        };
        const executePayload = await chain.buildSignPayload(
            pureAddress,
            CHAIN_PALLETS.proxy,
            CHAIN_CALLS.proxyAnnounced,
            [pureAddress, innerReal.address, null, hexToU8a(innerCall.method)],
            true,
        );
        await dapp.startSignPayloadFromUi(executePayload, 'true');
        const executePage = await approval.waitForApproval();
        await approval.assertReview(executePage, 'proxy.proxyAnnounced');
        await executePage.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(executePage.getByText('Executes as Pure Proxy', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(executePage.getByText(CONTROLLER_LABEL, { exact: true }).first()).toBeVisible();
        await executePage.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirm(executePage);

        await dapp.finishUiRequest();
        const submission = await dapp.submitFromUi();
        const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
        expect(
            events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
        ).toHaveLength(1);
        const proxyExecuted = events.filter((event) => event.section === 'proxy' && event.method === 'ProxyExecuted');
        expect(proxyExecuted).toHaveLength(2);
        for (const event of proxyExecuted) {
            expect((event.data as { result: { success: boolean } }).result.success).toBe(true);
        }
        const transfers = events.filter((event) => event.section === 'balances' && event.method === 'Transfer');
        expect(transfers).toHaveLength(1);
        expect(transfers[0].data).toEqual({
            amount: TRANSFER_AMOUNT_RAO,
            from: innerReal.address,
            to: E2E_CHARLIE_ADDRESS,
        });
        expect((await chain.proxyAnnouncements(pureAddress)).entries).toEqual([]);
        expect(await chain.freeBalance(E2E_CHARLIE_ADDRESS)).toBe(before.recipient + TRANSFER_AMOUNT_RAO);
        expect(before.innerReal - (await chain.freeBalance(innerReal.address))).toBe(TRANSFER_AMOUNT_RAO);
        expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(before.controllerNonce + 1);
        approval.assertNoApprovalWindow();
    });

    /**
     * Description:
     * Refuses to offer a signing route through a pure proxy controller the wallet cannot sign with.
     *
     * Steps:
     * 1. Set up Alice, create an Alice-controlled pure proxy, and fund it.
     * 2. Rotate the controller on chain to Dave and add Dave as a watch-only account.
     * 3. Connect the dApp to the pure proxy and approve a transfer against the stale plan.
     * 4. Verify the window survives and then blocks, naming Dave as the account to import.
     * 5. Reject the request and verify nothing reached the chain.
     */
    test('blocks a transfer whose pure proxy controller is watch only', async ({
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

        const watchedController = chain.devPair('dave');
        await chain.transferFromAlice(pureAddress, PURE_FUNDING_RAO);
        await chain.transferFromAlice(watchedController.address, PURE_FUNDING_RAO);
        await chain.rotatePureProxyDelegate(pureAddress, chain.devPair('alice'), watchedController);
        await wallet.addWatchOnlyAccount(watchedController.address, WATCHED_CONTROLLER_LABEL);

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
        const before = await chain.freeBalance(pureAddress);
        await dapp.startSignPayloadFromUi(payload, 'true');
        const approvalPage = await approval.waitForApproval();
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(approvalPage.getByText(CONTROLLER_LABEL, { exact: true }).first()).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirmExpectingRecoverableFailure(approvalPage, CONTROLLER_MISSING_MESSAGE);

        // The refreshed plan drops a controller the wallet holds only as an address, so the wizard
        // blocks and names it instead of offering a signature it cannot produce.
        await expect(approvalPage.getByText(watchedController.address.slice(0, 12), { exact: false })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(approvalPage.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);

        await approval.rejectOpenRequest(approvalPage);
        await expect(dapp.finishUiRequest()).rejects.toThrow();
        expect(await chain.freeBalance(pureAddress)).toBe(before);
        approval.assertNoApprovalWindow();
    });
});
