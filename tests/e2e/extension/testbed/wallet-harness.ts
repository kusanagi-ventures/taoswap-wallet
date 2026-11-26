import { expect, type Worker } from '@playwright/test';
import { u8aToHex } from '@polkadot/util';
import type { DevPair } from '../fixtures/chain';
import type { ExtensionHarness } from '../fixtures/extension';
import { E2E_PASSWORD, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import {
    createWalletFromImport,
    enableDeveloperMode,
    getPopupState,
    importIntoCurrentImportScreen,
    switchToCustomEndpoint,
} from '../pages/popup';

interface SoftwareAccountImport {
    label: string;
    pair: DevPair;
}

export class WalletHarness {
    readonly pageErrors: string[] = [];
    readonly serviceWorkerErrors: string[] = [];
    private observedWorkers = new WeakSet<Worker>();

    constructor(readonly extension: ExtensionHarness) {
        this.observeWorker(extension.serviceWorker);
        extension.context.on('serviceworker', (worker) => this.observeWorker(worker));
        extension.context.on('page', (page) => {
            page.on('pageerror', (error) => this.pageErrors.push(error.message));
        });
    }

    async setupSoftwareAccounts(wsEndpoint: string, accounts: readonly SoftwareAccountImport[]): Promise<void> {
        const [firstAccount, ...additionalAccounts] = accounts;
        if (!firstAccount) throw new Error('At least one software account is required.');

        const firstPage = await this.extension.openPopup();
        await createWalletFromImport(firstPage, u8aToHex(firstAccount.pair.secretKey), firstAccount.label, 'sr25519');
        await firstPage.close();

        for (const account of additionalAccounts) {
            const importPage = await this.extension.openPopup('account-import');
            await importIntoCurrentImportScreen(
                importPage,
                u8aToHex(account.pair.secretKey),
                account.label,
                'sr25519',
                undefined,
                account.pair.address,
            );
            await importPage.close();
        }

        const settingsPage = await this.extension.openPopup();
        await enableDeveloperMode(settingsPage);
        await switchToCustomEndpoint(settingsPage, wsEndpoint);
        const state = await getPopupState(settingsPage);
        expect(state.network.rpcEndpoint).toBe(wsEndpoint);
        expect(state.accounts.map((account) => account.address)).toEqual(
            expect.arrayContaining(accounts.map((account) => account.pair.address)),
        );
        await settingsPage.close();
    }

    /**
     * Imports one more software account into an already-initialised wallet, the same way
     * `setupSoftwareAccounts` imports the second and later accounts. Opens and closes its own popup,
     * so it can run while another extension window stays open.
     */
    async importSoftwareAccount(pair: SoftwareAccountImport['pair'], label: string): Promise<void> {
        const importPage = await this.extension.openPopup('account-import');
        await importIntoCurrentImportScreen(
            importPage,
            u8aToHex(pair.secretKey),
            label,
            'sr25519',
            undefined,
            pair.address,
        );
        await importPage.close();
    }

    /**
     * Adds a watch-only account through the popup, the way a user tracks an address they hold
     * elsewhere. Opens and closes its own popup, so it can run while another window stays open.
     */
    async addWatchOnlyAccount(address: string, label: string): Promise<void> {
        const page = await this.extension.openPopup('watch-add');
        await page.getByLabel('Address', { exact: true }).fill(address);
        await page.getByLabel('Account Name', { exact: true }).fill(label);
        await page.getByRole('button', { name: 'Add Watch Only', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Add Watch Only', exact: true })).toHaveCount(0);
        await page.close();
    }

    async lockThroughUi(): Promise<void> {
        const page = await this.extension.openPopup();
        await page.getByLabel('Quick Controls').click();
        await page.getByRole('button', { name: 'Lock wallet' }).click();
        await expect(page.locator('input[type="password"]')).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await page.close();
    }

    async unlockThroughUi(): Promise<void> {
        const page = await this.extension.openPopup();
        await page.locator('input[type="password"]').fill(E2E_PASSWORD);
        await page.getByRole('button', { name: 'Unlock', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await page.close();
    }

    assertClean(): void {
        if (this.pageErrors.length > 0) {
            throw new Error(`Extension page errors: ${this.pageErrors.join('; ')}`);
        }
        if (this.serviceWorkerErrors.length > 0) {
            throw new Error(`Extension service-worker errors: ${this.serviceWorkerErrors.join('; ')}`);
        }
    }

    private observeWorker(worker: Worker): void {
        if (this.observedWorkers.has(worker)) return;
        this.observedWorkers.add(worker);
        worker.on('console', (message) => {
            if (message.type() === 'error') this.serviceWorkerErrors.push(message.text());
        });
    }
}
