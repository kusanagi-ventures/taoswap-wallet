import { E2E_BOB_ADDRESS } from '../fixtures/config';
import { enableDeveloperMode } from '../pages/popup';
import {
    addGeneratedSoftwareAccount,
    addWatchOnlyAccount,
    createGeneratedWallet,
    expectAccountsVisible,
    removeAccountThroughUi,
} from '../pages/account-lifecycle';
import { test, expect } from '../testbed/test';

const PRIMARY_LABEL = 'Generated Primary';
const SECONDARY_LABEL = 'Generated Secondary';
const WATCH_LABEL = 'Watch Bob';

/**
 * Description: Covers generated, software, and watch-only accounts in one browser profile.
 *
 * Steps:
 * 1. Create a generated wallet, lock and unlock it, then add a second software account.
 * 2. Add a watch-only account and verify that it cannot sign.
 * 3. Remove the watch-only and software accounts and verify effective dApp access.
 */
test('handles software and watch-only account lifecycle', async ({ extension, wallet, dapp, approval }) => {
    const onboardingPage = await extension.openPopup();
    const primaryAddress = await createGeneratedWallet(onboardingPage, PRIMARY_LABEL);
    await onboardingPage.close();

    await wallet.lockThroughUi();
    await wallet.unlockThroughUi();

    const addAccountPage = await extension.openPopup('account-generate');
    const secondaryAddress = await addGeneratedSoftwareAccount(addAccountPage, SECONDARY_LABEL);
    await addAccountPage.close();

    const persistedAccountsPage = await extension.openPopup('accounts');
    await expectAccountsVisible(persistedAccountsPage, [PRIMARY_LABEL, SECONDARY_LABEL]);
    await persistedAccountsPage.close();

    const watchPage = await extension.openPopup('watch-add');
    await addWatchOnlyAccount(watchPage, E2E_BOB_ADDRESS, WATCH_LABEL);
    await watchPage.close();

    const developerPage = await extension.openPopup();
    await enableDeveloperMode(developerPage);
    await developerPage.close();

    await dapp.startConnectFromUi('Stage 3 account lifecycle');
    await approval.approveConnect([WATCH_LABEL]);
    await dapp.finishUiRequest();
    expect((await dapp.accounts()).map((account) => account.address)).toEqual([E2E_BOB_ADDRESS]);
    await expect(
        dapp.signRaw({ address: E2E_BOB_ADDRESS, data: '0x77617463682d6f6e6c79', type: 'bytes' }),
    ).rejects.toThrow(/watchOnlyCannotSign|cannot sign|not authorized|not available/i);
    approval.assertNoApprovalWindow();

    const removeWatchPage = await extension.openPopup('accounts');
    await removeAccountThroughUi(removeWatchPage, WATCH_LABEL);
    await removeWatchPage.close();
    await expect(dapp.accounts()).rejects.toThrow(/not authorized|enable/i);

    await dapp.startConnect();
    await approval.approveConnect([PRIMARY_LABEL, SECONDARY_LABEL]);
    await dapp.finishConnect();
    expect((await dapp.accounts()).map((account) => account.address).sort()).toEqual(
        [primaryAddress, secondaryAddress].sort(),
    );

    const removeSoftwarePage = await extension.openPopup('accounts');
    await removeAccountThroughUi(removeSoftwarePage, SECONDARY_LABEL);
    await removeSoftwarePage.close();
    expect((await dapp.accounts()).map((account) => account.address)).toEqual([primaryAddress]);
    await expect(dapp.signRaw({ address: secondaryAddress, data: '0x72656d6f766564', type: 'bytes' })).rejects.toThrow(
        /not authorized|not available/i,
    );
    approval.assertNoApprovalWindow();
});
