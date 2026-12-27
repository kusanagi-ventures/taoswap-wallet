import { expect, type Page } from '@playwright/test';
import type { PopupAction, PopupActionResultMap } from '../../../../src/shared/messages';
import {
    E2E_BACK_NAV_ATTEMPTS,
    E2E_ENDPOINT_SAVE_ATTEMPTS,
    E2E_ENDPOINT_SAVE_ATTEMPT_TIMEOUT_MS,
    E2E_ENDPOINT_SAVE_POLL_MS,
    E2E_IMPORT_DERIVE_TIMEOUT_MS,
    E2E_PASSWORD,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../fixtures/config';
import type { E2eAccountType } from '../fixtures/import-fixtures';

export const UI_TEXT = {
    welcomeTitle: 'Taoswap Wallet',
    createWallet: 'Create New Account',
    importExisting: 'Import Existing Account',
    restoreBackup: 'Restore from Backup',
    passwordTitle: 'Set password',
    continue: 'Continue',
    importButton: 'Import Account',
    importWalletButton: 'Import Wallet',
    walletAddress: 'Wallet Address',
    settings: 'Settings',
    developer: 'Developer',
    network: 'Network',
    custom: 'Custom',
    save: 'Save',
    saveNetwork: 'Save network',
    ok: 'OK',
    devAccounts: 'Dev Accounts',
    wallet: 'Wallet',
    stakedPositions: 'Staked positions',
    viewPopup: 'Popup',
    viewSidePanel: 'Side Panel',
    quickControls: 'Quick Controls',
    openFullView: 'Open full screen',
    switchToPopup: 'Switch to Popup',
    switchToSidePanel: 'Switch to Side Panel',
    switchAccount: 'Switch account',
    selectAccount: (label: string) => `Select ${label}`,
    backupRestore: 'Backup & Restore',
    backupWallet: 'Backup Wallet',
    createBackup: 'Create & Download Backup',
    enable: 'Enable',
    enabled: 'Enabled',
    disabled: 'Disabled',
    later: 'Later',
    useBackupPassword: 'Use backup password',
    accountAlreadyExists: 'This account already exists in the wallet',
    goBack: 'Go back',
} as const;

export async function fillPasswordPair(page: Page, password = E2E_PASSWORD): Promise<void> {
    const inputs = page.locator('input[type="password"]');
    // The screen gives the first box the focus once it is drawn: the second password typed at that moment lands there.
    await expect(inputs.nth(0)).toBeFocused();
    for (const input of [inputs.nth(0), inputs.nth(1)]) {
        await input.fill(password);
        await expect(input).toHaveValue(password, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    }
}

export async function sendPopupAction<A extends PopupAction>(
    page: Page,
    action: A,
    payload?: unknown,
): Promise<PopupActionResultMap[A]> {
    return page.evaluate(
        ({ action: requestedAction, payload: requestedPayload }) =>
            new Promise((resolve, reject) => {
                (chrome.runtime as any).sendMessage(
                    {
                        channel: 'tao-wallet',
                        scope: 'popup',
                        action: requestedAction,
                        payload: requestedPayload,
                    },
                    (response: any) => {
                        const err = (chrome.runtime as any).lastError;
                        if (err) {
                            reject(new Error(err.message));
                            return;
                        }
                        if (!response?.ok) {
                            reject(new Error(response?.error ?? `${requestedAction} failed`));
                            return;
                        }
                        resolve(response.data);
                    },
                );
            }),
        { action, payload },
    );
}

export async function getPopupState(page: Page): Promise<PopupActionResultMap['get_state']> {
    return sendPopupAction(page, 'get_state');
}

export async function expectWelcomeI18n(page: Page): Promise<void> {
    await expect(page.getByRole('heading', { name: UI_TEXT.welcomeTitle })).toBeVisible();
    await expect(page.getByRole('button', { name: UI_TEXT.createWallet })).toBeVisible();
    await expect(page.getByRole('button', { name: UI_TEXT.importExisting })).toBeVisible();
    await expect(page.getByRole('button', { name: UI_TEXT.restoreBackup })).toBeVisible();
}

export async function dismissPasskeyPromptIfShown(page: Page): Promise<void> {
    const later = page.getByRole('button', { name: UI_TEXT.later });
    if (await later.isVisible().catch(() => false)) await later.click();
}

export async function createWalletFromImport(
    page: Page,
    secret: string,
    label: string,
    cryptoType: E2eAccountType,
): Promise<void> {
    await page.getByRole('button', { name: UI_TEXT.importExisting }).click();
    await expect(page.getByRole('heading', { name: UI_TEXT.passwordTitle })).toBeVisible();
    await fillPasswordPair(page);
    const continueButton = page.getByRole('button', { name: UI_TEXT.continue });
    await expect(continueButton).toBeEnabled({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await continueButton.click();
    await importIntoCurrentImportScreen(page, secret, label, cryptoType, UI_TEXT.importWalletButton);
    await dismissPasskeyPromptIfShown(page);
    await expect(page.getByRole('button', { name: UI_TEXT.settings, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
}

export async function expectDerivedAddress(page: Page, expectedAddress: string): Promise<void> {
    await expect(page.getByText(UI_TEXT.walletAddress)).toBeVisible({ timeout: E2E_IMPORT_DERIVE_TIMEOUT_MS });
    await expect(page.getByText(expectedAddress.slice(0, 12), { exact: false })).toBeVisible();
    await expect(page.getByText(expectedAddress.slice(-10), { exact: false })).toBeVisible();
}

export async function importIntoCurrentImportScreen(
    page: Page,
    secret: string,
    label: string,
    cryptoType: E2eAccountType,
    buttonName: string = UI_TEXT.importButton,
    expectedAddress?: string,
): Promise<void> {
    if (cryptoType === 'ed25519') {
        await page.getByRole('button', { name: /^Key type / }).click();
        await page
            .getByRole('dialog', { name: 'Key type', exact: true })
            .getByRole('button', { name: 'ed25519', exact: true })
            .click();
    }
    await page.locator('textarea').fill(secret);
    await page.getByPlaceholder(/e.g. Main/).fill(label);
    if (expectedAddress) {
        await expectDerivedAddress(page, expectedAddress);
    } else {
        await expect(page.getByText(UI_TEXT.walletAddress)).toBeVisible({ timeout: E2E_IMPORT_DERIVE_TIMEOUT_MS });
    }
    await page.getByRole('button', { name: buttonName }).click();
}

export async function fillImportFormWithoutSubmitting(
    page: Page,
    secret: string,
    label: string,
    cryptoType: E2eAccountType,
): Promise<void> {
    if (cryptoType === 'ed25519') {
        await page.getByRole('button', { name: /^Key type / }).click();
        await page
            .getByRole('dialog', { name: 'Key type', exact: true })
            .getByRole('button', { name: 'ed25519', exact: true })
            .click();
    }
    await page.locator('textarea').fill(secret);
    await page.getByPlaceholder(/e.g. Main/).fill(label);
}

export async function openSettings(page: Page): Promise<void> {
    if (
        await page
            .getByRole('heading', { name: UI_TEXT.settings })
            .isVisible()
            .catch(() => false)
    )
        return;

    const settingsButton = page.getByRole('button', { name: UI_TEXT.settings, exact: true });
    if (await settingsButton.isVisible().catch(() => false)) {
        await settingsButton.click();
        await expect(page.getByRole('heading', { name: UI_TEXT.settings })).toBeVisible();
        return;
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
        const backButton = page.getByRole('button', { name: UI_TEXT.goBack });
        if (!(await backButton.isVisible().catch(() => false))) break;
        await backButton.click({ timeout: E2E_UI_SETTLE_TIMEOUT_MS }).catch(() => undefined);
        if (
            await page
                .getByRole('heading', { name: UI_TEXT.settings })
                .isVisible()
                .catch(() => false)
        )
            return;
        if (await settingsButton.isVisible().catch(() => false)) {
            await settingsButton.click();
            await expect(page.getByRole('heading', { name: UI_TEXT.settings })).toBeVisible();
            return;
        }
    }

    await settingsButton.click();
    await expect(page.getByRole('heading', { name: UI_TEXT.settings })).toBeVisible();
}

export async function enableDeveloperMode(page: Page): Promise<void> {
    await openSettings(page);
    await page.getByRole('button', { name: UI_TEXT.developer }).click();
    await page.getByText(UI_TEXT.disabled).click();
    await page.getByRole('button', { name: UI_TEXT.enable, exact: true }).click();
    await expect(page.getByText(UI_TEXT.enabled)).toBeVisible();
}

export async function switchToCustomEndpoint(page: Page, endpoint: string): Promise<void> {
    for (let attempt = 0; attempt < E2E_ENDPOINT_SAVE_ATTEMPTS; attempt += 1) {
        await openSettings(page);
        await page.getByRole('button', { name: UI_TEXT.network }).click();
        await page.getByRole('radio', { name: UI_TEXT.custom }).click();
        const endpointInput = page.locator('input');
        await endpointInput.fill(endpoint);
        await expect(endpointInput).toHaveValue(endpoint, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });

        const saveButton = page.getByRole('button', { name: UI_TEXT.saveNetwork, exact: true });
        await saveButton.scrollIntoViewIfNeeded();
        await expect(saveButton).toBeEnabled({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await saveButton.click();
        const deadline = Date.now() + E2E_ENDPOINT_SAVE_ATTEMPT_TIMEOUT_MS;
        let verificationFailed = false;
        while (Date.now() < deadline) {
            if ((await getPopupState(page)).network.rpcEndpoint === endpoint) return;

            const okButton = page.getByRole('button', { name: UI_TEXT.ok });
            if (await okButton.isVisible().catch(() => false)) {
                await okButton.click();
                await expect(okButton).not.toBeVisible();
                verificationFailed = true;
                break;
            }

            await page.waitForTimeout(E2E_ENDPOINT_SAVE_POLL_MS);
        }

        if (verificationFailed) continue;

        await endpointInput.press('Enter').catch(() => undefined);
        await page.waitForTimeout(E2E_ENDPOINT_SAVE_POLL_MS);
        if ((await getPopupState(page)).network.rpcEndpoint === endpoint) return;
    }

    await expect
        .poll(async () => (await getPopupState(page)).network.rpcEndpoint, { timeout: E2E_UI_SETTLE_TIMEOUT_MS })
        .toBe(endpoint);
}

export async function returnToWallet(page: Page): Promise<void> {
    const walletButton = page.getByRole('button', { name: UI_TEXT.wallet, exact: true });
    for (let attempt = 0; attempt < E2E_BACK_NAV_ATTEMPTS; attempt += 1) {
        if (await walletButton.isVisible().catch(() => false)) {
            await walletButton.click();
            return;
        }

        const backButton = page.getByRole('button', { name: UI_TEXT.goBack });
        if (!(await backButton.isVisible().catch(() => false))) break;
        await backButton.click();
    }

    await expect(walletButton).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await walletButton.click();
}

export async function selectAccountByLabel(page: Page, label: string): Promise<void> {
    await page.getByRole('button', { name: UI_TEXT.switchAccount }).click();
    await page.getByRole('button', { name: UI_TEXT.selectAccount(label), exact: true }).click();
    const switchAccount = page.getByRole('button', { name: UI_TEXT.switchAccount });
    await expect(switchAccount.locator('..')).toContainText(label);
}

export async function expectPositiveTaoBalance(page: Page): Promise<void> {
    await expect
        .poll(
            async () => {
                const text = await page.locator('.balance-hero-value').innerText();
                const match = text.replace(/,/g, '').match(/([0-9]+(?:\.[0-9]+)?)/);
                return match ? Number(match[1]) : 0;
            },
            { timeout: E2E_UI_SETTLE_TIMEOUT_MS },
        )
        .toBeGreaterThan(0);
}

export async function restoreBackupWithBackupPassword(page: Page, backupPath: string, password: string): Promise<void> {
    await page.getByRole('button', { name: UI_TEXT.restoreBackup }).click();
    await page.locator('input[type="file"]').setInputFiles(backupPath);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: UI_TEXT.continue }).click();
    await page.getByRole('button', { name: UI_TEXT.useBackupPassword }).click();
    await dismissPasskeyPromptIfShown(page);
}
