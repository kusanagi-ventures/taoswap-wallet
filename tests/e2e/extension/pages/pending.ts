import { blake2AsHex } from '@polkadot/util-crypto';
import { expect, type Page } from '@playwright/test';
import type { ChainHarness } from '../fixtures/chain';
import type { ExtensionHarness } from '../fixtures/extension';
import { E2E_PASSWORD, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';

const PENDING_MATURITY_TIMEOUT_MS = 120_000;
const PENDING_RESULT_TIMEOUT_MS = 180_000;
const PENDING_FEE_TIMEOUT_MS = 35_000;
const EXTRINSIC_HASH_BITS = 256;

export interface PendingOperationEvidence {
    actualFeeRao: bigint;
    blockHash: string;
    events: Awaited<ReturnType<ChainHarness['extrinsicEvents']>>;
    extrinsicIndex: number;
    txHash: string;
}

async function copyResultHash(page: Page, ariaLabel: string): Promise<string> {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: ariaLabel, exact: true }).click();
    const value = await page.evaluate(() => navigator.clipboard.readText());
    expect(value).toMatch(/^0x[0-9a-f]{64}$/i);
    return value;
}

export async function readPendingOperation(page: Page, chain: ChainHarness): Promise<PendingOperationEvidence> {
    const txHash = await copyResultHash(page, 'Copy transaction hash');
    const blockHash = await copyResultHash(page, 'Copy block hash');
    const finalizedBlockHash = await chain.waitForFinalizedBlockHash(blockHash);
    expect(finalizedBlockHash.toLowerCase()).toBe(blockHash.toLowerCase());
    const extrinsics = await chain.blockExtrinsics(finalizedBlockHash);
    const matches = extrinsics.flatMap((extrinsic, index) =>
        blake2AsHex(extrinsic, EXTRINSIC_HASH_BITS).toLowerCase() === txHash.toLowerCase() ? [index] : [],
    );
    expect(matches).toHaveLength(1);
    const extrinsicIndex = matches[0];
    const events = await chain.extrinsicEvents(finalizedBlockHash, extrinsicIndex);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed')).toHaveLength(0);
    const feeEvents = events.filter(
        (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
    );
    expect(feeEvents).toHaveLength(1);
    const actualFeeRao = BigInt(String((feeEvents[0].data as Record<string, unknown>).actual_fee));
    expect(actualFeeRao).toBeGreaterThan(0n);
    return { actualFeeRao, blockHash: finalizedBlockHash, events, extrinsicIndex, txHash };
}

export class WalletPendingPage {
    constructor(
        private readonly extension: ExtensionHarness,
        readonly page: Page,
    ) {}

    static async open(extension: ExtensionHarness): Promise<WalletPendingPage> {
        const page = await extension.openPopup('announcements');
        await expect(page.getByRole('heading', { name: 'Pending', exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        return new WalletPendingPage(extension, page);
    }

    async expectSingleAnnouncement(status: 'Pending' | 'Ready'): Promise<void> {
        await expect(this.page.locator('.pending-card')).toHaveCount(1, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await expect(this.page.locator('.pending-card')).toContainText(/announcement/i);
        await expect(this.page.locator('.pending-card')).toContainText(status, {
            timeout: status === 'Ready' ? PENDING_MATURITY_TIMEOUT_MS : E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(this.page.getByRole('button', { name: 'Execute', exact: true })).toHaveCount(1);
        await expect(this.page.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(1);
    }

    async execute(executorLabel: string): Promise<void> {
        await this.page.getByRole('button', { name: 'Execute', exact: true }).click();
        const dialog = this.page.getByRole('dialog', { name: 'Execute Announcement', exact: true });
        await expect(dialog).toBeVisible();
        const executor = dialog.getByRole('button', { name: `Select ${executorLabel}`, exact: true });
        await executor.click();
        await expect(executor).toHaveAttribute('aria-pressed', 'true');
        await expect(dialog.getByText('Transaction fee', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await dialog.getByPlaceholder('Enter wallet password').fill(E2E_PASSWORD);
        const submit = dialog.getByRole('button', { name: 'Execute & Sign', exact: true });
        const retry = this.page.getByRole('button', { name: 'Try Again', exact: true });
        await expect
            .poll(async () => (await submit.isEnabled()) || (await retry.isVisible()), {
                timeout: PENDING_FEE_TIMEOUT_MS,
            })
            .toBe(true);
        if (await retry.isVisible()) {
            await retry.click();
            await expect(submit).toBeEnabled({ timeout: PENDING_FEE_TIMEOUT_MS });
        }
        await submit.click();
        await expect(this.page.getByText('Transaction executed', { exact: true })).toBeVisible({
            timeout: PENDING_RESULT_TIMEOUT_MS,
        });
    }

    async rejectAsAccountOwner(realLabel: string): Promise<void> {
        await expect(this.page.locator('.pending-card')).toHaveCount(1, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await this.page.getByRole('button', { name: 'Cancel', exact: true }).click();
        const dialog = this.page.getByRole('dialog', { name: 'Cancel Announcement', exact: true });
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'Reject as account owner', exact: true }).click();
        const signerSummary = dialog.locator('.account-list-item').filter({ hasText: realLabel });
        await expect(signerSummary).toBeVisible();
        await expect(dialog.getByRole('button', { name: `Select ${realLabel}`, exact: true })).toHaveCount(0);
        await expect(dialog.getByText('Fee payer', { exact: true })).toBeVisible();
        await dialog.getByPlaceholder('Enter wallet password').fill(E2E_PASSWORD);
        const submit = dialog.getByRole('button', { name: 'Reject announcement', exact: true });
        await expect(submit).toBeEnabled({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await submit.click();
        await expect(this.page.getByText('Announcement rejected', { exact: true })).toBeVisible({
            timeout: PENDING_RESULT_TIMEOUT_MS,
        });
    }

    async dismissResult(): Promise<void> {
        const done = this.page.getByRole('button', { name: 'Done', exact: true });
        await expect(done).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await done.click();
        await expect(this.page.getByRole('heading', { name: 'Pending', exact: true })).toBeVisible();
    }

    async expectEmpty(): Promise<void> {
        await expect(this.page.getByText('No pending items', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(this.page.locator('.pending-card')).toHaveCount(0, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    }

    async close(): Promise<void> {
        await this.page.close();
        expect(this.extension.getExtensionPageCount()).toBe(0);
    }
}
