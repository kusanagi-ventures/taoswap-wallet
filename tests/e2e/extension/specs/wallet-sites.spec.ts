import { E2E_DEV_MNEMONIC } from '../fixtures/config';
import { deriveAddressForImportSecret } from '../fixtures/import-fixtures';
import { importSoftwareAccount, removeAccountThroughUi } from '../pages/account-lifecycle';
import { createWalletFromImport } from '../pages/popup';
import { expectConnectedSiteAccountCount, revokeSiteAccount, revokeSiteOrigin } from '../pages/sites';
import { test, expect } from '../testbed/test';

const FIRST_LABEL = 'Site Primary';
const SECOND_LABEL = 'Site Secondary';
const SECOND_SECRET = `0x${'11'.repeat(32)}`;

/**
 * Description: Keeps dApp permissions fail-closed across every supported revocation path.
 *
 * Steps:
 * 1. Connect an origin with two software accounts.
 * 2. Revoke one account, then revoke the full origin and reconnect the remaining account.
 * 3. Remove that wallet account and verify that accounts and signing become unavailable.
 */
test('fails closed across site and account revocation', async ({ extension, wallet, dapp, approval }) => {
    const firstAddress = await deriveAddressForImportSecret(E2E_DEV_MNEMONIC, 'sr25519');
    const secondAddress = await deriveAddressForImportSecret(SECOND_SECRET, 'sr25519');
    const walletPage = await extension.openPopup();
    await createWalletFromImport(walletPage, E2E_DEV_MNEMONIC, FIRST_LABEL, 'sr25519');
    await walletPage.close();

    const importPage = await extension.openPopup('account-import');
    await importSoftwareAccount(importPage, SECOND_SECRET, SECOND_LABEL, secondAddress);
    await importPage.close();

    await dapp.startConnectFromUi('Stage 3 site lifecycle');
    await approval.approveConnect([FIRST_LABEL, SECOND_LABEL]);
    await dapp.finishUiRequest();
    expect((await dapp.accounts()).map((account) => account.address).sort()).toEqual(
        [firstAddress, secondAddress].sort(),
    );

    const origin = new URL(dapp.page.url()).origin;
    const partialRevokePage = await extension.openPopup('sites');
    await expectConnectedSiteAccountCount(partialRevokePage, origin, 2);
    await revokeSiteAccount(partialRevokePage, origin, FIRST_LABEL);
    await expectConnectedSiteAccountCount(partialRevokePage, origin, 1);
    await partialRevokePage.close();
    expect((await dapp.accounts()).map((account) => account.address)).toEqual([secondAddress]);

    await wallet.lockThroughUi();
    expect((await dapp.accounts()).map((account) => account.address)).toEqual([secondAddress]);
    await expect(
        dapp.signRaw({ address: firstAddress, data: '0x6661696c2d636c6f736564', type: 'bytes' }),
    ).rejects.toThrow(/not authorized|not available/i);
    approval.assertNoApprovalWindow();
    await wallet.unlockThroughUi();

    const originRevokePage = await extension.openPopup('sites');
    await revokeSiteOrigin(originRevokePage, origin);
    await originRevokePage.close();
    await expect(dapp.accounts()).rejects.toThrow(/not authorized|enable/i);
    await expect(
        dapp.signRaw({ address: secondAddress, data: '0x6f726967696e2d7265766f6b6564', type: 'bytes' }),
    ).rejects.toThrow(/not authorized|enable/i);
    approval.assertNoApprovalWindow();

    await dapp.startConnect();
    await approval.approveConnect([SECOND_LABEL]);
    await dapp.finishConnect();
    expect((await dapp.accounts()).map((account) => account.address)).toEqual([secondAddress]);

    const removeAuthorizedAccountPage = await extension.openPopup('accounts');
    await removeAccountThroughUi(removeAuthorizedAccountPage, SECOND_LABEL);
    await removeAuthorizedAccountPage.close();
    await expect(dapp.accounts()).rejects.toThrow(/not authorized|enable/i);
    await expect(
        dapp.signRaw({ address: secondAddress, data: '0x6163636f756e742d72656d6f766564', type: 'bytes' }),
    ).rejects.toThrow(/not authorized|enable|not available/i);
    approval.assertNoApprovalWindow();
});
