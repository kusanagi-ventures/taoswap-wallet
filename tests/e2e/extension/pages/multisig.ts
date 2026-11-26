import { expect, type Page } from '@playwright/test';
import type { ChainHarness } from '../fixtures/chain';
import type { ExtensionHarness } from '../fixtures/extension';
import { E2E_PASSWORD, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import { getPopupState } from './popup';

export interface MultisigOperationEvidence {
    actualFeeRao: bigint;
    blockHash: string;
    events: Awaited<ReturnType<ChainHarness['extrinsicEvents']>>;
    extrinsicIndex: number;
    txHash: string;
}

async function copyResultHash(page: Page, ariaLabel: string): Promise<string> {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const sentinel = `not-a-hash-${Date.now()}`;
    await page.evaluate((value) => navigator.clipboard.writeText(value), sentinel);
    await page.getByRole('button', { name: ariaLabel, exact: true }).click();
    const value = await page.evaluate(() => navigator.clipboard.readText());
    expect(value).not.toBe(sentinel);
    expect(value).toMatch(/^0x[0-9a-f]{64}$/i);
    return value;
}

export class WalletMultisigPage {
    constructor(
        private readonly extension: ExtensionHarness,
        readonly page: Page,
    ) {}

    static async open(extension: ExtensionHarness, screen: string): Promise<WalletMultisigPage> {
        return new WalletMultisigPage(extension, await extension.openPopup(screen));
    }

    async createMultisig(signatories: readonly string[], label: string): Promise<string> {
        await expect(this.page.getByRole('heading', { name: 'Create Multisig' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        if (signatories.length < 2) throw new Error('A multisig requires at least two signatories.');

        while ((await this.page.locator('.msig-signatory-row').count()) < signatories.length) {
            await this.page.getByRole('button', { name: 'Add signatory', exact: true }).click();
        }
        for (let index = 0; index < signatories.length; index += 1) {
            await this.page.locator('.msig-signatory-row').nth(index).getByRole('combobox').fill(signatories[index]);
        }

        await this.page.getByRole('button', { name: 'Preview', exact: true }).click();
        await expect(this.page.getByRole('heading', { name: 'Multisig Preview' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await this.page.getByLabel('Multisig label (optional)').fill(label);
        await this.page.getByRole('button', { name: 'Create Multisig', exact: true }).click();
        await expect(this.page.getByRole('heading', { name: 'Multisig account' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });

        const account = (await getPopupState(this.page)).accounts.find((candidate) => candidate.label === label);
        if (!account) throw new Error(`Created multisig was not found: ${label}`);
        return account.address;
    }

    async exportSetup(passphrase: string): Promise<string> {
        await expect(this.page.getByRole('heading', { name: 'Export Multisig Setup' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await this.page.getByPlaceholder('Min. 8 characters').fill(passphrase);
        await this.page.getByPlaceholder('Re-enter passphrase').fill(passphrase);
        await this.page.getByPlaceholder('Enter wallet password').fill(E2E_PASSWORD);
        await this.page.getByRole('button', { name: 'Generate', exact: true }).click();
        const output = this.page.locator('textarea');
        await expect(output).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        return output.inputValue();
    }

    async importSetup(encryptedSetup: string, passphrase: string, expectedAddress: string): Promise<void> {
        await expect(this.page.getByRole('heading', { name: 'Import Multisig Setup' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await this.page.locator('textarea').fill(encryptedSetup);
        await this.page.getByPlaceholder('Enter the passphrase used during export').fill(passphrase);
        await this.page.getByRole('button', { name: 'Import', exact: true }).click();
        await expect
            .poll(
                async () =>
                    (await getPopupState(this.page)).accounts.some((account) => account.address === expectedAddress),
                { timeout: E2E_UI_SETTLE_TIMEOUT_MS },
            )
            .toBe(true);
    }

    async prepareTransfer(recipient: string, amountTao: string, signatoryLabel: string): Promise<void> {
        await expect(this.page.getByRole('heading', { name: 'Initiate Multisig Operation' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await this.page.getByRole('combobox').first().fill(recipient);
        await this.page.getByLabel('Amount (TAO)').fill(amountTao);
        await this.page.getByRole('button', { name: `Select ${signatoryLabel}`, exact: true }).click();
        await this.page.getByRole('button', { name: 'Continue', exact: true }).click();
        await expect(this.page.getByRole('heading', { name: 'Confirm Multisig Operation' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
    }

    async submitPreparedTransfer(): Promise<void> {
        await this.page.getByPlaceholder('Enter wallet password').fill(E2E_PASSWORD);
        await this.page.getByRole('button', { name: 'Confirm & Sign', exact: true }).click();
        await expect(this.page.getByText('Operation submitted', { exact: true }).first()).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
    }

    async initiateTransfer(recipient: string, amountTao: string, signatoryLabel: string): Promise<void> {
        await this.prepareTransfer(recipient, amountTao, signatoryLabel);
        await this.submitPreparedTransfer();
    }

    async readOperation(chain: ChainHarness, resultTitle: string): Promise<MultisigOperationEvidence> {
        await expect(this.page.getByText(resultTitle, { exact: true }).first()).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        const txHash = await copyResultHash(this.page, 'Copy transaction hash');
        const blockHash = await copyResultHash(this.page, 'Copy block hash');
        const extrinsicIndex = await chain.extrinsicIndexByHash(blockHash, txHash);
        const events = await chain.extrinsicEvents(blockHash, extrinsicIndex);
        expect(
            events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
        ).toHaveLength(1);
        expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed')).toHaveLength(
            0,
        );
        const feeEvents = events.filter(
            (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
        );
        expect(feeEvents).toHaveLength(1);
        const actualFeeRao = BigInt(String((feeEvents[0].data as Record<string, unknown>).actual_fee));
        expect(actualFeeRao).toBeGreaterThan(0n);
        return { actualFeeRao, blockHash, events, extrinsicIndex, txHash };
    }

    async viewPendingOperations(): Promise<void> {
        await this.page.getByRole('button', { name: 'View pending operations', exact: true }).click();
        await this.expectPendingOperations(1);
    }

    async expectPendingOperations(count: number): Promise<void> {
        await expect(this.page.getByRole('heading', { name: 'Multisig account' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(this.page.locator('.pending-card')).toHaveCount(count, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    }

    async executePending(signatoryLabel: string): Promise<void> {
        await this.page.getByRole('button', { name: 'Execute', exact: true }).click();
        await expect(this.page.getByText('Execute operation', { exact: true })).toBeVisible();
        await this.page.getByRole('button', { name: `Select ${signatoryLabel}`, exact: true }).click();
        await this.page.getByPlaceholder('Enter wallet password').fill(E2E_PASSWORD);
        await this.page.getByRole('button', { name: 'Execute & Sign', exact: true }).click();
    }

    async cancelPending(): Promise<void> {
        await this.page.getByRole('button', { name: 'Cancel', exact: true }).click();
        await this.page.getByRole('button', { name: 'Yes, cancel it', exact: true }).click();
        await expect(this.page.getByText('Cancel operation', { exact: true }).first()).toBeVisible();
        await this.page.getByPlaceholder('Enter wallet password').fill(E2E_PASSWORD);
        await this.page.getByRole('button', { name: 'Cancel operation', exact: true }).click();
    }

    async rejectMismatchedCallData(callDataHex: string): Promise<void> {
        await this.page.getByRole('button', { name: /More$/ }).click();
        await this.page.getByRole('button', { name: 'Add Call Data', exact: true }).click();
        await this.page.getByPlaceholder('0x...').fill(callDataHex);
        await this.page.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(this.page.getByText('Call data does not match the operation hash.', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
    }

    async close(expectedOpenExtensionPages = 0): Promise<void> {
        await this.page.close();
        expect(this.extension.getExtensionPageCount()).toBe(expectedOpenExtensionPages);
    }
}
