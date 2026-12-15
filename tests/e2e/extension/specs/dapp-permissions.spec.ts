import { STORAGE_KEYS } from '@/shared/storage-keys';
import { E2E_DEV_MNEMONIC } from '../fixtures/config';
import { deriveAddressForImportSecret } from '../fixtures/import-fixtures';
import { createWalletFromImport, importIntoCurrentImportScreen } from '../pages/popup';
import { test, expect } from '../testbed/test';
import type { WalletHarness } from '../testbed/wallet-harness';

const SECOND_ACCOUNT_SEED = `0x${'11'.repeat(32)}`;
const APP_NAME = 'Taoswap E2E permissions';

async function setupWallet(
    wallet: WalletHarness,
    includeSecondAccount = false,
): Promise<{ primaryAddress: string; secondAddress: string | null }> {
    const primaryAddress = await deriveAddressForImportSecret(E2E_DEV_MNEMONIC, 'sr25519');
    const setupPage = await wallet.extension.openPopup();
    await createWalletFromImport(setupPage, E2E_DEV_MNEMONIC, 'Alice', 'sr25519');
    await setupPage.close();

    if (!includeSecondAccount) return { primaryAddress, secondAddress: null };

    const secondAddress = await deriveAddressForImportSecret(SECOND_ACCOUNT_SEED, 'sr25519');
    const importPage = await wallet.extension.openPopup('account-import');
    await importIntoCurrentImportScreen(
        importPage,
        SECOND_ACCOUNT_SEED,
        'Second account',
        'sr25519',
        undefined,
        secondAddress,
    );
    await importPage.close();
    return { primaryAddress, secondAddress };
}

async function permissionForOrigin(wallet: WalletHarness, origin: string): Promise<unknown> {
    return wallet.extension.serviceWorker.evaluate(
        async ({ key, requestedOrigin }) => {
            const stored = await chrome.storage.local.get(key);
            const envelope = stored[key] as { sites?: Record<string, unknown> } | undefined;
            return envelope?.sites?.[requestedOrigin] ?? null;
        },
        { key: STORAGE_KEYS.permissionState, requestedOrigin: origin },
    );
}

test.describe('dApp permissions', () => {
    test.describe.configure({ mode: 'serial', retries: 0 });

    /**
     * Description: Exposes only the wallet account selected during connection.
     *
     * Steps:
     * 1. Create a wallet with two software accounts.
     * 2. Connect the dApp and approve only Alice.
     * 3. Verify that accounts.get() returns Alice alone.
     */
    test('exposes only the selected account', async ({ wallet, dapp, approval }) => {
        const { primaryAddress, secondAddress } = await setupWallet(wallet, true);
        expect(secondAddress).not.toBeNull();

        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const accounts = await dapp.accountsFromUi();
        expect(accounts.map((account) => account.address)).toEqual([primaryAddress]);
        expect(accounts.map((account) => account.address)).not.toContain(secondAddress);
        approval.assertNoApprovalWindow();
    });

    /**
     * Description: Reuses an existing origin permission without another approval window.
     *
     * Steps:
     * 1. Connect the dApp and approve Alice.
     * 2. Connect the same origin again.
     * 3. Verify that Alice remains visible and no approval opens.
     */
    test('reconnects without another approval', async ({ wallet, dapp, approval }) => {
        const { primaryAddress } = await setupWallet(wallet);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        await expect(dapp.connectFromUi(APP_NAME)).resolves.toMatchObject({ connected: true });
        approval.assertNoApprovalWindow();
        expect((await dapp.accountsFromUi()).map((account) => account.address)).toEqual([primaryAddress]);
    });

    /**
     * Description: Rejects a connection without leaving permission behind.
     *
     * Steps:
     * 1. Start a dApp connection and reject it.
     * 2. Verify the dApp error, closed approval, and empty permission state.
     * 3. Repeat the request to prove that no permission was cached.
     */
    test('rejects connect without saving permission', async ({ wallet, dappServer, dapp, approval }) => {
        await setupWallet(wallet);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.rejectConnect();
        await expect(dapp.finishUiRequest()).rejects.toThrow('User rejected request.');

        approval.assertNoApprovalWindow();
        expect(await permissionForOrigin(wallet, dappServer.origin)).toBeNull();

        await dapp.startConnectFromUi(APP_NAME);
        await approval.rejectConnect();
        await expect(dapp.finishUiRequest()).rejects.toThrow('User rejected request.');
        approval.assertNoApprovalWindow();
        expect(await permissionForOrigin(wallet, dappServer.origin)).toBeNull();
    });

    /**
     * Description: Removes account visibility and signing access after disconnect.
     *
     * Steps:
     * 1. Connect the dApp with Alice.
     * 2. Disconnect through the dApp UI.
     * 3. Verify that accounts, signing, and stored permission are unavailable.
     */
    test('disconnect removes accounts and signing access', async ({ wallet, dappServer, dapp, approval }) => {
        const { primaryAddress } = await setupWallet(wallet);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect(['Alice']);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        await expect(dapp.disconnectFromUi()).resolves.toEqual({ disconnected: true });
        await expect(dapp.accountsAfterDisconnect()).rejects.toThrow('Origin is not authorized. Call enable() first.');
        await expect(
            dapp.signRawAfterDisconnect({ address: primaryAddress, data: '0x68656c6c6f', type: 'bytes' }),
        ).rejects.toThrow('Origin is not authorized. Call enable() first.');

        approval.assertNoApprovalWindow();
        expect(await permissionForOrigin(wallet, dappServer.origin)).toBeNull();
        const snapshot = await dapp.snapshot();
        expect(snapshot.rawResponse).toBeNull();
        expect(snapshot.lastSubmission).toBeNull();
    });
});
