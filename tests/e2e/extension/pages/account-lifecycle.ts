import { expect, type Page } from '@playwright/test';
import { E2E_PASSWORD, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import { dismissPasskeyPromptIfShown, getPopupState, importIntoCurrentImportScreen, UI_TEXT } from './popup';

export const ACCOUNT_UI_TEXT = {
    accountName: 'Account Name',
    addWatchOnly: 'Add Watch Only',
    confirmAdd: 'Confirm & Add Account',
    generatedWalletLabel: 'Create New Account',
    moreActions: 'More actions',
    removeFromWallet: 'Remove from wallet',
    remove: 'Remove',
    savedSeed: 'I have saved my seed phrase securely',
    verifyGeneratedAccount: 'Verify & Add Account',
    verifySeed: 'Verify Seed Phrase',
} as const;

async function readGeneratedWords(page: Page): Promise<string[]> {
    const words = page.locator('.screen-content .mono');
    await expect(words).toHaveCount(12, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    return words.allTextContents();
}

async function completeMnemonicChallenge(page: Page, words: readonly string[], submitLabel: string): Promise<void> {
    const inputs = page.locator('input[id^="mnemonic-word-"]');
    await expect(inputs).toHaveCount(3, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });

    for (let index = 0; index < 3; index += 1) {
        const input = inputs.nth(index);
        const id = await input.getAttribute('id');
        const wordIndex = Number(id?.replace('mnemonic-word-', ''));
        const word = words[wordIndex];
        if (!Number.isInteger(wordIndex) || !word) throw new Error(`Invalid mnemonic challenge input: ${id}`);
        await input.fill(word);
    }

    await page.getByRole('button', { name: submitLabel, exact: true }).click();
}

async function accountAddressByLabel(page: Page, label: string): Promise<string> {
    const state = await getPopupState(page);
    const account = state.accounts.find((candidate) => candidate.label === label);
    if (!account) throw new Error(`Account was not found after UI flow: ${label}`);
    return account.address;
}

export async function createGeneratedWallet(page: Page, label: string): Promise<string> {
    await page.getByRole('button', { name: ACCOUNT_UI_TEXT.generatedWalletLabel, exact: true }).click();
    const passwordInputs = page.locator('input[type="password"]');
    await passwordInputs.nth(0).fill(E2E_PASSWORD);
    await passwordInputs.nth(1).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: UI_TEXT.continue, exact: true }).click();

    await expect(page.getByRole('heading', { name: 'Recovery phrase' })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await page.getByLabel(ACCOUNT_UI_TEXT.accountName).fill(label);
    const words = await readGeneratedWords(page);
    await page.getByLabel(ACCOUNT_UI_TEXT.savedSeed).click();
    await page.getByRole('button', { name: ACCOUNT_UI_TEXT.verifySeed, exact: true }).click();
    await completeMnemonicChallenge(page, words, 'Verify & Continue');
    await dismissPasskeyPromptIfShown(page);
    await expect(page.getByRole('button', { name: UI_TEXT.settings, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    return accountAddressByLabel(page, label);
}

export async function addGeneratedSoftwareAccount(page: Page, label: string): Promise<string> {
    await expect(page.getByRole('heading', { name: 'New Account' })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await page.getByLabel(ACCOUNT_UI_TEXT.accountName).fill(label);
    const words = await readGeneratedWords(page);
    await page.getByRole('button', { name: ACCOUNT_UI_TEXT.confirmAdd, exact: true }).click();
    await completeMnemonicChallenge(page, words, ACCOUNT_UI_TEXT.verifyGeneratedAccount);
    await expect(page.getByRole('button', { name: UI_TEXT.settings, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    return accountAddressByLabel(page, label);
}

export async function importSoftwareAccount(
    page: Page,
    secret: string,
    label: string,
    expectedAddress: string,
): Promise<void> {
    await importIntoCurrentImportScreen(page, secret, label, 'sr25519', UI_TEXT.importButton, expectedAddress);
    await expect
        .poll(async () => (await getPopupState(page)).accounts.some((account) => account.address === expectedAddress), {
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        })
        .toBe(true);
}

export async function addWatchOnlyAccount(page: Page, address: string, label: string): Promise<void> {
    await expect(page.getByRole('heading', { name: 'Watch Only' })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await page.getByRole('combobox').fill(address);
    await page.getByLabel(ACCOUNT_UI_TEXT.accountName).fill(label);
    await page.getByRole('button', { name: ACCOUNT_UI_TEXT.addWatchOnly, exact: true }).click();
    await expect
        .poll(async () => (await getPopupState(page)).accounts.some((account) => account.address === address), {
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        })
        .toBe(true);
}

export async function expectAccountsVisible(page: Page, labels: readonly string[]): Promise<void> {
    await expect(page.getByRole('heading', { name: 'Manage accounts' })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    for (const label of labels) {
        await expect(page.getByRole('button', { name: `Select ${label}`, exact: true })).toBeVisible();
    }
}

export async function removeAccountThroughUi(page: Page, label: string): Promise<void> {
    const accountRow = page.getByRole('button', { name: `Select ${label}`, exact: true });
    await expect(accountRow).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await accountRow.locator('..').getByRole('button', { name: ACCOUNT_UI_TEXT.moreActions, exact: true }).click();
    await page.getByRole('menuitem', { name: ACCOUNT_UI_TEXT.removeFromWallet, exact: true }).click();
    await page.getByRole('button', { name: ACCOUNT_UI_TEXT.remove, exact: true }).click();
    await expect(accountRow).toBeHidden({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
}
