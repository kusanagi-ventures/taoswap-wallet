import fs from 'node:fs';
import { chromium, type BrowserContext, type Worker } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { startDappServer, type DappServer } from '../fixtures/dapp';
import { deriveAddressForImportSecret } from '../fixtures/import-fixtures';
import { createWalletFromImport } from '../pages/popup';
import {
    E2E_EXTENSION_VIEWPORT,
    E2E_TOUR_SEEN_LOCAL_STORAGE,
    E2E_UI_SETTLE_TIMEOUT_MS,
    EXTENSION_DIST_DIR,
    isEnabledEnv,
} from '../fixtures/config';

const IMPORT_SEED = `0x${'11'.repeat(32)}`;

/**
 * Reproduces the live-dashboard defect of 2026-08-18: two installed copies of
 * the wallet (store build + unpacked dev build) share the page's postMessage
 * channel. Before instance scoping, both content scripts answered every
 * request and the page kept whichever response landed first — the copy with
 * no vault could "win" with "Wallet vault is not initialized." even though
 * the onboarded wallet was healthy.
 */
test.describe('dApp bridge with two installed copies', () => {
    let dapp: DappServer;
    let context: BrowserContext;
    let secondCopyDir: string;

    test.beforeEach(async ({}, testInfo) => {
        dapp = await startDappServer();
        // Chrome derives the unpacked-extension id from its path, so a copy at
        // a second path is a distinct extension instance running the same code.
        secondCopyDir = testInfo.outputPath(`extension-copy-${Date.now()}`);
        fs.cpSync(EXTENSION_DIST_DIR, secondCopyDir, { recursive: true });

        const userDataDir = testInfo.outputPath(`profile-two-copies-${Date.now()}`);
        const load = `${EXTENSION_DIST_DIR},${secondCopyDir}`;
        context = await chromium.launchPersistentContext(userDataDir, {
            channel: 'chromium',
            headless: !isEnabledEnv(process.env.E2E_SHOW_BROWSER),
            viewport: E2E_EXTENSION_VIEWPORT,
            args: [
                `--disable-extensions-except=${load}`,
                `--load-extension=${load}`,
                '--no-first-run',
                '--no-default-browser-check',
            ],
        });
        await context.addInitScript((seenTours) => {
            for (const [key, value] of Object.entries(seenTours as Record<string, string>)) {
                window.localStorage.setItem(key, value);
                window.localStorage.removeItem(`${key}_pending`);
            }
        }, E2E_TOUR_SEEN_LOCAL_STORAGE);
    });

    test.afterEach(async () => {
        await context.close().catch(() => undefined);
        await dapp.close();
        fs.rmSync(secondCopyDir, { recursive: true, force: true });
    });

    async function waitForWorkers(count: number): Promise<Worker[]> {
        const deadline = Date.now() + E2E_UI_SETTLE_TIMEOUT_MS;
        while (context.serviceWorkers().length < count) {
            if (Date.now() > deadline) throw new Error(`Expected ${count} service workers.`);
            await context.waitForEvent('serviceworker', { timeout: 5_000 }).catch(() => undefined);
        }
        return context.serviceWorkers();
    }

    test('the onboarded copy answers even when a vaultless copy is installed', async () => {
        const expectedAddress = await deriveAddressForImportSecret(IMPORT_SEED, 'sr25519');
        const workers = await waitForWorkers(2);
        const ids = workers.map((w) => new URL(w.url()).host);
        expect(new Set(ids).size).toBe(2);

        // Onboard exactly one copy; the other keeps no vault.
        const onboardedId = ids[0];
        const popup = await context.newPage();
        await popup.goto(`chrome-extension://${onboardedId}/ui/popup/index.html`);
        await popup.waitForLoadState('domcontentloaded');
        await createWalletFromImport(popup, IMPORT_SEED, 'Two Copies E2E', 'sr25519');

        const page = await context.newPage();
        await page.goto(dapp.url);
        expect(await page.evaluate(() => (window as any).bridge.waitInjected())).toBe(true);

        // Both copies must be reachable: one under the canonical key, the
        // other under an instance-scoped key — not silently swallowed.
        const providerKeys = (await page.evaluate(() => (window as any).bridge.listProviders())) as string[];
        expect(providerKeys).toHaveLength(2);
        expect(providerKeys).toContain('taoswap-wallet');

        // Dashboard-style walk over every injector, approving the connect
        // request that the onboarded copy raises.
        const pendingCollect = page.evaluate(() => (window as any).bridge.collectAll('two-copies-e2e'));
        const approval = await context.waitForEvent('page', {
            predicate: (p) => p.url().includes('ui/approval'),
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        const selectAll = approval.getByRole('button', { name: 'Select all', exact: true });
        await expect(selectAll).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await selectAll.click();
        const connectButton = approval.getByRole('button', { name: 'Connect', exact: true });
        await expect(connectButton).toBeEnabled({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await connectButton.click();

        const collected = (await pendingCollect) as {
            accounts: { address: string; _key: string }[];
            errors: Record<string, string>;
        };

        // The healthy copy delivered its accounts; the vaultless copy failed
        // on ITS OWN key without clobbering the healthy one.
        expect(collected.accounts.some((a) => a.address === expectedAddress)).toBe(true);
        const errorKeys = Object.keys(collected.errors);
        expect(errorKeys).toHaveLength(1);
        expect(collected.errors[errorKeys[0]]).toContain('Wallet vault is not initialized.');
        const healthyKeys = new Set(collected.accounts.map((a) => a._key));
        expect(healthyKeys.has(errorKeys[0])).toBe(false);
    });
});
