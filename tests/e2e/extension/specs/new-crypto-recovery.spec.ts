import fs from 'node:fs/promises';
import { test, expect } from '../testbed/test';
import { E2E_DEV_MNEMONIC, E2E_PASSWORD } from '../fixtures/config';
import { launchExtension } from '../fixtures/extension';
import {
    createWalletFromImport,
    enableDeveloperMode,
    getPopupState,
    openSettings,
    restoreBackupWithBackupPassword,
    switchToCustomEndpoint,
    UI_TEXT,
} from '../pages/popup';
import { removeAccountThroughUi } from '../pages/account-lifecycle';
import { DappHarness } from '../testbed/dapp-harness';

// Public BIP39 test vector. Never use these credentials for funds.
const PHRASE = `${'abandon '.repeat(23)}art`;
const PASSPHRASE = '  public acceptance passphrase é  ';
const PROFILE = 'mldsa65-fixed';
const LABEL = 'PQ recovery';
test.use({ actionTimeout: 20_000 });

test('generates a 24-word PQ account through the existing verification flow', async ({ extension, chain }) => {
    await chain.enableHashedAccounts();
    const page = await extension.openPopup();
    await createWalletFromImport(page, E2E_DEV_MNEMONIC, 'Legacy', 'sr25519');
    await enableDeveloperMode(page);
    await switchToCustomEndpoint(page, chain.wsEndpoint);
    await page.goto(new URL('?screen=account-generate', page.url()).toString());
    await page.getByRole('button', { name: 'Key type sr25519', exact: true }).click();
    await page.getByRole('button', { name: 'Falcon-512 · Rotating', exact: true }).click();
    await page.getByLabel('Account Name').fill('Generated PQ');
    const words = page.locator('.screen-content .mono');
    await expect(words).toHaveCount(24);
    const phrase = await words.allTextContents();
    await page.getByRole('button', { name: 'Confirm & Add Account', exact: true }).click();
    const inputs = page.locator('input[id^="mnemonic-word-"]');
    await expect(inputs).toHaveCount(3);
    for (let index = 0; index < 3; index++) {
        const input = inputs.nth(index);
        const wordIndex = Number((await input.getAttribute('id'))!.replace('mnemonic-word-', ''));
        await input.fill(phrase[wordIndex]);
    }
    await page.getByRole('button', { name: 'Verify & Add Account', exact: true }).click();
    await expect
        .poll(
            async () =>
                (await getPopupState(page)).accounts.find((account) => account.label === 'Generated PQ')?.cryptoType,
        )
        .toBe('falcon512-rotating');
});

test('copies typed recovery into a fresh import and restores mixed backup with permissions', async ({
    extension,
    chain,
    dapp,
    approval,
}, testInfo) => {
    await chain.enableHashedAccounts();
    const page = await extension.openPopup();
    await createWalletFromImport(page, E2E_DEV_MNEMONIC, 'Legacy', 'sr25519');
    await enableDeveloperMode(page);
    await switchToCustomEndpoint(page, chain.wsEndpoint);
    await page.goto(new URL('?screen=account-import', page.url()).toString());
    await page.getByRole('button', { name: 'Key type sr25519', exact: true }).click();
    await page.getByRole('button', { name: 'ML-DSA-65 · Fixed', exact: true }).click();
    await page.getByLabel('Recovery passphrase (optional)').fill(PASSPHRASE);
    await page.locator('textarea').fill(PHRASE);
    await page.getByPlaceholder(/e.g. Main/).fill(LABEL);
    await expect(page.getByRole('button', { name: 'Import Account', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Import Account', exact: true }).click();
    await expect.poll(async () => (await getPopupState(page)).accounts.length).toBe(2);
    const original = (await getPopupState(page)).accounts.find((account) => account.label === LABEL)!;
    expect(original.signer).toEqual({ kind: 'software' });
    expect(original.cryptoType).toBe(PROFILE);

    await page.goto(new URL('?screen=accounts', page.url()).toString());
    await page
        .getByRole('button', { name: `Select ${LABEL}`, exact: true })
        .locator('..')
        .getByRole('button', { name: 'More actions' })
        .click();
    await page.getByRole('menuitem', { name: 'Export seed', exact: true }).click();
    await page.locator('input[type="password"]').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Reveal', exact: true }).click();
    await expect(page.getByText('Export recovery data', { exact: true })).toBeVisible();
    await extension.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy seed', exact: true }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(JSON.parse(copied)).toEqual({
        cryptoType: PROFILE,
        recovery: { kind: 'mnemonic', phrase: PHRASE, passphrase: PASSPHRASE },
    });

    // Remove the original before importing the actual clipboard bytes: duplicate detection
    // must not hide a wrong identity or an accidentally trimmed passphrase.
    await page.goto(new URL('?screen=accounts', page.url()).toString());
    await removeAccountThroughUi(page, LABEL);
    await page.goto(new URL('?screen=account-import', page.url()).toString());
    await page.getByRole('button', { name: 'Key type sr25519', exact: true }).click();
    await page.getByRole('button', { name: 'ML-DSA-65 · Fixed', exact: true }).click();
    await page.locator('textarea').fill(copied);
    await page.getByPlaceholder(/e.g. Main/).fill(LABEL);
    await page.getByRole('button', { name: 'Import Account', exact: true }).click();
    await expect
        .poll(async () => (await getPopupState(page)).accounts.find((account) => account.label === LABEL)?.address)
        .toBe(original.address);

    await dapp.startConnectFromUi('Typed recovery acceptance');
    await approval.approveConnect([LABEL]);
    await dapp.finishUiRequest();
    expect((await dapp.accounts()).map((account) => account.address)).toEqual([original.address]);

    await openSettings(page);
    await page.getByRole('button', { name: UI_TEXT.backupRestore }).click();
    await page.getByRole('button', { name: UI_TEXT.backupWallet }).click();
    await page.locator('input').nth(0).fill(E2E_PASSWORD);
    await page.locator('input').last().fill('mixed-crypto');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: UI_TEXT.createBackup }).click();
    const backupPath = testInfo.outputPath('mixed-crypto.tawb');
    await (await downloadPromise).saveAs(backupPath);
    const backup = JSON.parse(await fs.readFile(backupPath, 'utf8'));
    expect(backup.version).toBe(2);
    const restored = await launchExtension(testInfo.outputPath('restored-mixed-profile'));
    try {
        const restoredPage = await restored.openPopup();
        await restoreBackupWithBackupPassword(restoredPage, backupPath, E2E_PASSWORD);
        await expect.poll(async () => (await getPopupState(restoredPage)).accounts.length).toBe(2);
        const restoredAccount = (await getPopupState(restoredPage)).accounts.find(
            (account) => account.label === LABEL,
        )!;
        expect(restoredAccount.address).toBe(original.address);
        expect(restoredAccount.signer).toEqual(original.signer);
        expect(restoredAccount.cryptoType).toBe(PROFILE);
        const restoredDapp = new DappHarness(await restored.context.newPage());
        await restoredDapp.open(dapp.page.url());
        await restoredDapp.connectFromUi('Restored permission acceptance');
        expect((await restoredDapp.accounts()).map((account) => account.address)).toEqual([original.address]);
        restoredDapp.assertClean();
    } finally {
        await restored.close();
    }
    await page.goto(new URL('?screen=accounts', page.url()).toString());
    await removeAccountThroughUi(page, LABEL);
    await expect(dapp.accounts()).rejects.toThrow(/not authorized|enable/i);
});
