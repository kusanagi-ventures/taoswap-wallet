import { signatureVerify } from '@polkadot/util-crypto';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { startDappServer, type DappServer } from '../fixtures/dapp';
import { deriveAddressForImportSecret } from '../fixtures/import-fixtures';
import { createWalletFromImport } from '../pages/popup';
import { E2E_PASSWORD, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';

const IMPORT_SEED = `0x${'11'.repeat(32)}`;
const ACCOUNT_LABEL = 'Bridge E2E';

/** Waits for the approval window and clicks the given primary action button. */
async function approveInWindow(
    contextPages: () => Page[],
    waitForPage: () => Promise<Page>,
    buttonName: string,
): Promise<void> {
    const existing = contextPages().find((p) => !p.isClosed() && p.url().includes('ui/approval'));
    const approval = existing ?? (await waitForPage());
    if (buttonName === 'Connect') {
        // The connect screen starts with nothing shared — pick every account first.
        const selectAll = approval.getByRole('button', { name: 'Select all', exact: true });
        await expect(selectAll).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await selectAll.click();
    }
    if (buttonName === 'Approve') {
        // Raw signing asks for the wallet password before enabling Approve.
        const password = approval.getByRole('textbox', { name: 'Password' });
        await expect(password).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await password.fill(E2E_PASSWORD);
    }
    const button = approval.getByRole('button', { name: buttonName, exact: true });
    await expect(button).toBeEnabled({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await button.click();
    await approval.waitForEvent('close', { timeout: E2E_UI_SETTLE_TIMEOUT_MS }).catch(() => undefined);
}

test.describe('dApp bridge (raw injectedWeb3, dashboard-style)', () => {
    let dapp: DappServer;

    test.beforeEach(async () => {
        dapp = await startDappServer();
    });

    test.afterEach(async () => {
        await dapp.close();
    });

    /**
     * Scenario: The full dashboard flow against a healthy wallet — first enable
     * (connect approval), repeated fresh enable() handshakes, a service-worker
     * restart mid-session, and a raw signature at the end.
     *
     * Guards the live-dashboard defect where a repeated enable() broke the
     * bridge and signing failed with "Wallet vault is not initialized".
     */
    test('repeated enable survives service worker restart and still signs', async ({ extension }) => {
        const expectedAddress = await deriveAddressForImportSecret(IMPORT_SEED, 'sr25519');

        const popup = await extension.openPopup();
        await createWalletFromImport(popup, IMPORT_SEED, ACCOUNT_LABEL, 'sr25519');

        const page = await extension.context.newPage();
        await page.goto(dapp.url);
        expect(await page.evaluate(() => (window as any).bridge.waitInjected())).toBe(true);

        const waitApproval = () =>
            extension.context.waitForEvent('page', {
                predicate: (p) => p.url().includes('ui/approval'),
                timeout: E2E_UI_SETTLE_TIMEOUT_MS,
            });

        // First enable: goes through the connect approval window.
        const firstEnable = page.evaluate(() => (window as any).bridge.enableAndList('bridge-e2e'));
        await approveInWindow(() => extension.context.pages(), waitApproval, 'Connect');
        const accounts = (await firstEnable) as { address: string }[];
        expect(accounts.some((a) => a.address === expectedAddress)).toBe(true);

        // Pre-fix dashboard behavior: a fresh enable() handshake per action.
        const storm = (await page.evaluate(() => (window as any).bridge.enableStorm(10))) as number[];
        expect(storm).toHaveLength(10);
        for (const count of storm) expect(count).toBeGreaterThan(0);

        // Kill the extension service worker: the dashboard sits open for hours,
        // so every real click lands on a cold-started worker.
        const cdp = await extension.context.newCDPSession(page);
        await cdp.send('ServiceWorker.enable');
        await cdp.send('ServiceWorker.stopAllWorkers');
        await cdp.detach();

        // Cold-start enable must still see the vault, not report it missing.
        const afterRestart = (await page.evaluate(() =>
            (window as any).bridge.enableAndList('bridge-e2e-after-restart'),
        )) as { address: string }[];
        expect(afterRestart.some((a) => a.address === expectedAddress)).toBe(true);

        // Raw signature through the bridge, verified against the account key.
        const message = '0x74616f2d6272696467652d653265'; // "tao-bridge-e2e"
        const pendingSign = page.evaluate(({ address, data }) => (window as any).bridge.signRaw(address, data), {
            address: expectedAddress,
            data: message,
        });
        await approveInWindow(() => extension.context.pages(), waitApproval, 'Approve');
        const signed = (await pendingSign) as { signature: string };
        expect(signed.signature).toMatch(/^0x[0-9a-f]+$/i);
        const verdict = signatureVerify(message, signed.signature, expectedAddress);
        expect(verdict.isValid).toBe(true);
    });

    /**
     * Scenario: A page reload (dashboard refresh) keeps the origin authorized —
     * enable() after reload resolves silently without a new approval window.
     */
    test('enable after page reload resolves without a new approval', async ({ extension }) => {
        const expectedAddress = await deriveAddressForImportSecret(IMPORT_SEED, 'sr25519');

        const popup = await extension.openPopup();
        await createWalletFromImport(popup, IMPORT_SEED, ACCOUNT_LABEL, 'sr25519');

        const page = await extension.context.newPage();
        await page.goto(dapp.url);
        expect(await page.evaluate(() => (window as any).bridge.waitInjected())).toBe(true);

        const waitApproval = () =>
            extension.context.waitForEvent('page', {
                predicate: (p) => p.url().includes('ui/approval'),
                timeout: E2E_UI_SETTLE_TIMEOUT_MS,
            });

        const firstEnable = page.evaluate(() => (window as any).bridge.enableAndList('bridge-e2e'));
        await approveInWindow(() => extension.context.pages(), waitApproval, 'Connect');
        await firstEnable;

        await page.reload();
        expect(await page.evaluate(() => (window as any).bridge.waitInjected())).toBe(true);

        const openedApprovals: string[] = [];
        extension.context.on('page', (p) => {
            if (p.url().includes('ui/approval')) openedApprovals.push(p.url());
        });

        const accounts = (await page.evaluate(() => (window as any).bridge.enableAndList('bridge-e2e-reload'))) as {
            address: string;
        }[];
        expect(accounts.some((a) => a.address === expectedAddress)).toBe(true);
        expect(openedApprovals).toHaveLength(0);
    });
});
