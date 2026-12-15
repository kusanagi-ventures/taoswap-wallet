import { u8aToHex } from '@polkadot/util';
import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_PASSWORD } from '../fixtures/config';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { WalletProxyPage } from '../pages/proxy';
import { test, expect } from '../testbed/test';

const APP_NAME = 'Taoswap E2E dApp';
const MEV_ROUTE_ERROR =
    'This MEV-protected request must be signed directly. Proxy, multisig, and announcement routes are not supported.';
// Opaque call data for signing only. Never broadcast: decryption is outside this route-guard test.
const OPAQUE_CIPHERTEXT = new Uint8Array([1, 2, 3, 4]);

for (const locked of [false, true]) {
    /**
     * Signs a top-level carrier unchanged, then refuses wallet-added proxy wrapping.
     * Exercises the injected provider, real approval UI, metadata, and signing backend.
     * The failed request must return no signature or transaction and offer only Close.
     */
    test(`preserves direct MEV signing and rejects proxy wrapping with the wallet ${locked ? 'locked' : 'unlocked'}`, async ({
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
        const setup = await WalletProxyPage.open(extension, 'proxy-create');
        await setup.createProxy('Alice', E2E_BOB_ADDRESS);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([
            { delegate: E2E_BOB_ADDRESS, proxyType: 'Any', delay: 0 },
        ]);
        await setup.close();
        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });
        if (locked) await wallet.lockThroughUi();

        const before = {
            aliceNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            bobNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            aliceFree: await chain.freeBalance(E2E_ALICE_ADDRESS),
            bobFree: await chain.freeBalance(E2E_BOB_ADDRESS),
        };
        const payload = await chain.buildSignPayload(
            E2E_ALICE_ADDRESS,
            CHAIN_PALLETS.mevShield,
            CHAIN_CALLS.submitEncrypted,
            [OPAQUE_CIPHERTEXT],
            true,
        );
        await dapp.startSignPayloadFromUi(payload, 'true');
        const direct = await approval.waitForApproval();
        await expect(direct.getByRole('heading', { name: 'Review transaction', exact: true })).toBeVisible();
        await expect(direct.getByText('MeV Shield', { exact: true }).first()).toBeVisible();
        await direct.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(direct.getByRole('checkbox', { name: 'Execute as proxy', exact: true })).not.toBeChecked();
        await direct.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirm(direct);
        const signed = await dapp.finishUiRequest();
        expect(signed.signature).toMatch(/^0x[0-9a-f]+$/i);
        expect(signed.signedTransaction).toMatch(/^0x[0-9a-f]+$/i);
        const decoded = chain.decodeExtrinsic(signed.signedTransaction!);
        expect(u8aToHex(decoded.callData)).toBe(payload.method);

        // The manual testbed retains its submission field between requests.
        await dapp.page.getByRole('textbox', { name: 'Signed transaction hex', exact: true }).fill('');

        await dapp.startSignPayloadFromUi(payload, 'true');
        const routed = await approval.waitForApproval();
        await expect(routed.getByRole('heading', { name: 'Review transaction', exact: true })).toBeVisible();
        await expect(routed.getByText('MeV Shield', { exact: true }).first()).toBeVisible();
        await routed.getByRole('button', { name: 'Next', exact: true }).click();
        await routed.getByRole('checkbox', { name: 'Execute as proxy', exact: true }).check();
        await expect(routed.getByText('Bob', { exact: true }).first()).toBeVisible();
        await routed.getByRole('button', { name: 'Next', exact: true }).click();
        await routed.locator('input[type="password"]').fill(E2E_PASSWORD);
        await routed.getByRole('button', { name: 'Approve', exact: true }).click();
        await expect(dapp.finishUiRequest()).rejects.toThrow();
        await expect(routed.getByText(MEV_ROUTE_ERROR, { exact: true })).toBeVisible();
        await expect(routed.getByRole('button', { name: /try again|retry/i })).toHaveCount(0);
        const closed = routed.waitForEvent('close');
        await routed.getByRole('button', { name: 'Close', exact: true }).click();
        await closed;

        const snapshot = await dapp.snapshot();
        expect(snapshot.rawResponse).toBeNull();
        expect(snapshot.lastError).not.toBeNull();
        expect(snapshot.signedTransaction).toBe('');
        expect(snapshot.lastSubmission).toBeNull();
        expect({
            aliceNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            bobNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            aliceFree: await chain.freeBalance(E2E_ALICE_ADDRESS),
            bobFree: await chain.freeBalance(E2E_BOB_ADDRESS),
        }).toEqual(before);
        approval.assertNoApprovalWindow();
    });
}
