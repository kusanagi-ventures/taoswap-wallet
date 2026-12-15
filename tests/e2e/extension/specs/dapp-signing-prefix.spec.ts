import { E2E_ALICE_ADDRESS, E2E_CHARLIE_ADDRESS, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import { POLKADOT_SS58_PREFIX, reencodeSs58 } from '../fixtures/address';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { readProxyOperation, WalletProxyPage } from '../pages/proxy';
import { test, expect } from '../testbed/test';

const APP_NAME = 'Taoswap E2E dApp';
const CONTROLLER_LABEL = 'Alice';
const PURE_PROXY_LABEL = 'Prefix Pure';
const PURE_FUNDING_RAO = 1_000_000_000_000n;
const TRANSFER_AMOUNT_RAO = 50_000_000n;

test.describe('dApp signing across ss58 prefixes', () => {
    test.describe.configure({ mode: 'serial', retries: 0 });

    /**
     * Description:
     * Signs a dApp transfer for a pure proxy whose address arrives in a foreign SS58 prefix.
     *
     * Steps:
     * 1. Set up Alice in a fresh wallet profile and create an Alice-controlled pure proxy.
     * 2. Fund the pure proxy and connect the dApp to it.
     * 3. Request a transfer whose payload address is the same AccountId in prefix 0.
     * 4. Verify the wallet still routes through the pure proxy and approve as Alice.
     * 5. Submit the exact wallet bytes and verify events, balances, nonces, and fee payer.
     */
    test('routes a foreign-prefix pure proxy address through its controller', async ({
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
        expect(await chain.proxyRelationships(pureAddress)).toEqual([
            { delegate: E2E_ALICE_ADDRESS, proxyType: 'Any', delay: 0 },
        ]);
        await proxyPage.close();

        await chain.transferFromAlice(pureAddress, PURE_FUNDING_RAO);

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect([PURE_PROXY_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const before = {
            pure: { free: await chain.freeBalance(pureAddress), nonce: await chain.accountNonce(pureAddress) },
            controller: {
                free: await chain.freeBalance(E2E_ALICE_ADDRESS),
                nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            },
            recipientFree: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };

        const payload = await chain.buildSignPayload(
            pureAddress,
            CHAIN_PALLETS.balances,
            CHAIN_CALLS.transferKeepAlive,
            [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
            true,
        );
        const foreignPrefixAddress = reencodeSs58(pureAddress, POLKADOT_SS58_PREFIX);
        expect(foreignPrefixAddress).not.toBe(pureAddress);
        payload.address = foreignPrefixAddress;

        await dapp.startSignPayloadFromUi(payload, 'true');
        const approvalPage = await approval.waitForApproval();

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
            from: pureAddress,
            to: E2E_CHARLIE_ADDRESS,
        });
        const feeEvent = events.find(
            (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
        );
        expect(feeEvent).toBeDefined();
        const feeData = feeEvent!.data as Record<string, unknown>;
        const actualFeeRao = BigInt(String(feeData.actual_fee));
        expect(feeData.who).toBe(E2E_ALICE_ADDRESS);
        expect(actualFeeRao).toBeGreaterThan(0n);

        const after = {
            pure: { free: await chain.freeBalance(pureAddress), nonce: await chain.accountNonce(pureAddress) },
            controller: {
                free: await chain.freeBalance(E2E_ALICE_ADDRESS),
                nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            },
            recipientFree: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };
        expect(after.recipientFree - before.recipientFree).toBe(TRANSFER_AMOUNT_RAO);
        expect(before.pure.free - after.pure.free).toBe(TRANSFER_AMOUNT_RAO);
        expect(after.pure.nonce).toBe(before.pure.nonce);
        expect(before.controller.free - after.controller.free).toBe(actualFeeRao);
        expect(after.controller.nonce).toBe(before.controller.nonce + 1);
        approval.assertNoApprovalWindow();
    });
});
