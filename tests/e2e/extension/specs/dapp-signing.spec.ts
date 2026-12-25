import { signatureVerify } from '@polkadot/util-crypto';
import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS, E2E_DEV_MNEMONIC } from '../fixtures/config';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { deriveAddressForImportSecret } from '../fixtures/import-fixtures';
import { createWalletFromImport } from '../pages/popup';
import { test, expect } from '../testbed/test';
import type { WalletHarness } from '../testbed/wallet-harness';

const TRANSFER_AMOUNT_RAO = 1_000_000_000n;
const APP_NAME = 'Taoswap E2E dApp';

async function setupImportedAlice(wallet: WalletHarness): Promise<string> {
    const address = await deriveAddressForImportSecret(E2E_DEV_MNEMONIC, 'sr25519');
    const page = await wallet.extension.openPopup();
    await createWalletFromImport(page, E2E_DEV_MNEMONIC, 'Alice', 'sr25519');
    await page.close();
    return address;
}

test.describe('dApp signing testbed', () => {
    test.describe.configure({ mode: 'serial', retries: 0 });

    /**
     * Description: Signs and submits exact wallet bytes for a finalized dApp transfer.
     *
     * Steps:
     * 1. Connect Alice and approve a raw signature.
     * 2. Approve a transfer payload and submit the returned transaction bytes.
     * 3. Verify finalization, balances, nonce, duplicate rejection, and disconnect.
     */
    test('signs and submits exact wallet bytes', async ({ chain, wallet, dapp, approval }, testInfo) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
        await dapp.setRpcEndpoint(chain.wsEndpoint);
        const endpointStatus = await dapp.checkEndpointFromUi();
        expect(endpointStatus.endpoint).toBe(chain.wsEndpoint);
        expect(endpointStatus.finalizedHead).toMatch(/^0x[0-9a-f]+$/i);

        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await dapp.finishUiRequest();
        expect((await dapp.accountsFromUi()).map((account) => account.address)).toEqual([E2E_ALICE_ADDRESS]);

        await dapp.startSignRawFromUi(E2E_ALICE_ADDRESS, '0x68656c6c6f');
        await approval.approveRaw();
        const rawSignature = await dapp.finishUiRequest<{ signature: string }>();
        expect(rawSignature.signature).toMatch(/^0x[0-9a-f]+$/i);

        const before = {
            sender: {
                free: await chain.freeBalance(E2E_ALICE_ADDRESS),
                nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            },
            recipient: { free: await chain.freeBalance(E2E_CHARLIE_ADDRESS) },
        };
        const payload = await chain.buildSignPayload(
            E2E_ALICE_ADDRESS,
            CHAIN_PALLETS.balances,
            CHAIN_CALLS.transferKeepAlive,
            [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
            true,
        );

        await dapp.startSignPayloadFromUi(payload, 'true');
        await approval.approveDirect(E2E_CHARLIE_ADDRESS);
        const walletResponse = await dapp.finishUiRequest();
        expect(walletResponse.signature).toMatch(/^0x[0-9a-f]+$/i);
        expect(walletResponse.signedTransaction).toMatch(/^0x[0-9a-f]+$/i);

        const submission = await dapp.submitFromUi();
        expect(submission.signedTransaction).toBe(walletResponse.signedTransaction);
        await chain.assertFinalizedTransfer({
            submission,
            from: E2E_ALICE_ADDRESS,
            to: E2E_CHARLIE_ADDRESS,
            amount: TRANSFER_AMOUNT_RAO,
        });

        const after = {
            sender: {
                free: await chain.freeBalance(E2E_ALICE_ADDRESS),
                nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            },
            recipient: { free: await chain.freeBalance(E2E_CHARLIE_ADDRESS) },
        };
        expect(after.recipient.free - before.recipient.free).toBe(TRANSFER_AMOUNT_RAO);
        expect(after.sender.nonce).toBe(before.sender.nonce + 1);
        expect(before.sender.free - after.sender.free).toBeGreaterThan(TRANSFER_AMOUNT_RAO);

        await expect(dapp.submitFromUi()).rejects.toThrow(/^Transaction (?:submission failed|invalid)\b/);

        await expect(
            dapp.notifyFromUi({
                txHash: `0x${'11'.repeat(32)}`,
                phase: 'finalized',
                address: E2E_ALICE_ADDRESS,
                kind: 'transfer',
            }),
        ).resolves.toEqual({ notified: true });
        await expect(dapp.disconnectFromUi()).resolves.toEqual({ disconnected: true });

        await testInfo.attach('dapp-chain-evidence.json', {
            body: Buffer.from(
                JSON.stringify(
                    {
                        submission,
                        before: {
                            sender: { ...before.sender, free: before.sender.free.toString() },
                            recipient: { ...before.recipient, free: before.recipient.free.toString() },
                        },
                        after: {
                            sender: { ...after.sender, free: after.sender.free.toString() },
                            recipient: { ...after.recipient, free: after.recipient.free.toString() },
                        },
                    },
                    null,
                    2,
                ),
            ),
            contentType: 'application/json',
        });
    });

    /**
     * Description: Returns no signature when the user rejects signRaw.
     *
     * Steps:
     * 1. Connect the dApp with Alice.
     * 2. Start a raw signing request and reject it.
     * 3. Verify the error and empty signing state.
     */
    test('rejects signRaw without a signature', async ({ wallet, dapp, approval }) => {
        const importedAliceAddress = await setupImportedAlice(wallet);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        await dapp.startSignRawFromUi(importedAliceAddress, '0x68656c6c6f');
        await approval.rejectRaw();
        await expect(dapp.finishUiRequest()).rejects.toThrow('User rejected request.');

        approval.assertNoApprovalWindow();
        const snapshot = await dapp.snapshot();
        expect(snapshot.rawResponse).toBeNull();
        expect(snapshot.lastSubmission).toBeNull();
        expect(snapshot.signedTransaction).toBe('');
        expect((await dapp.accountsFromUi()).map((account) => account.address)).toEqual([importedAliceAddress]);
    });

    /**
     * Description: Signs a message that can place a limit order once the user says it is one.
     *
     * Steps:
     * 1. Connect the dApp with Alice and request a signature of 32 bytes.
     * 2. Enter the password, then tick the box that enables Approve.
     * 3. Verify the signature.
     */
    test('signs a message that can place a limit order once confirmed', async ({ wallet, dapp, approval }) => {
        const importedAliceAddress = await setupImportedAlice(wallet);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const orderId = `0x${'ab'.repeat(32)}`;
        await dapp.startSignRawFromUi(importedAliceAddress, orderId);
        await approval.approveLimitOrderMessage();
        const { signature } = await dapp.finishUiRequest<{ signature: string }>();
        expect(signatureVerify(orderId, signature, importedAliceAddress).isValid).toBe(true);
    });

    /**
     * Description: Returns no signed transaction when the user rejects signPayload.
     *
     * Steps:
     * 1. Connect the dApp with Alice and prepare a transfer payload.
     * 2. Reject the payload approval.
     * 3. Verify empty signing state and an unchanged nonce.
     */
    test('rejects signPayload without a transaction', async ({ chain, wallet, dapp, approval }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const nonceBefore = await chain.accountNonce(E2E_ALICE_ADDRESS);
        const payload = await chain.buildSignPayload(
            E2E_ALICE_ADDRESS,
            CHAIN_PALLETS.balances,
            CHAIN_CALLS.transferKeepAlive,
            [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
            true,
        );
        await dapp.startSignPayloadFromUi(payload, 'true');
        await approval.rejectPayload(E2E_CHARLIE_ADDRESS);
        await expect(dapp.finishUiRequest()).rejects.toThrow('User rejected request.');

        approval.assertNoApprovalWindow();
        const snapshot = await dapp.snapshot();
        expect(snapshot.rawResponse).toBeNull();
        expect(snapshot.lastSubmission).toBeNull();
        expect(snapshot.signedTransaction).toBe('');
        expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(nonceBefore);
        expect((await dapp.accountsFromUi()).map((account) => account.address)).toEqual([E2E_ALICE_ADDRESS]);
    });

    /**
     * Description: Keeps an unavailable wallet account from signing or submitting.
     *
     * Steps:
     * 1. Connect the dApp with Alice only.
     * 2. Request a payload signature for Bob.
     * 3. Verify fail-closed rejection, empty signing state, and unchanged nonce.
     */
    test('blocks signing for an unavailable account', async ({ chain, wallet, dapp, approval }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const unavailableNonceBefore = await chain.accountNonce(E2E_BOB_ADDRESS);
        const payload = await chain.buildSignPayload(
            E2E_BOB_ADDRESS,
            CHAIN_PALLETS.balances,
            CHAIN_CALLS.transferKeepAlive,
            [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
            true,
        );
        await expect(dapp.signPayloadFromUi(payload, 'true')).rejects.toThrow(
            'Account is not authorized for this origin.',
        );

        approval.assertNoApprovalWindow();
        const snapshot = await dapp.snapshot();
        expect(snapshot.rawResponse).toBeNull();
        expect(snapshot.lastSubmission).toBeNull();
        expect(snapshot.signedTransaction).toBe('');
        expect(await chain.accountNonce(E2E_BOB_ADDRESS)).toBe(unavailableNonceBefore);
        expect((await dapp.accountsFromUi()).map((account) => account.address)).toEqual([E2E_ALICE_ADDRESS]);
    });
});
