import { blake2AsHex } from '@polkadot/util-crypto';
import type { Page } from '@playwright/test';
import { raoToTaoString } from '@/shared/utils';
import type { ChainHarness } from '../fixtures/chain';
import { E2E_ALICE_ADDRESS, E2E_CHARLIE_ADDRESS, E2E_PASSWORD, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import { test, expect } from '../testbed/test';

const SEND_AMOUNT_RAO = 1_000_000_000n;
const EXTRINSIC_HASH_BITS = 256;
const FULL_HASH_PATTERN = /^0x[0-9a-f]{64}$/i;
const FEE_PAID_EVENT = { section: 'transactionPayment', method: 'TransactionFeePaid' } as const;
const FEE_PAID_ACTUAL_FEE_FIELD = 'actual_fee';

type ScopedEvent = Awaited<ReturnType<ChainHarness['extrinsicEvents']>>[number];

interface FinalizedOperation {
    actualFeeRao: bigint;
    events: ScopedEvent[];
}

async function copyResultHash(page: Page, ariaLabel: string): Promise<string> {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const sentinel = `not-a-hash-${ariaLabel}-${Date.now()}`;
    await page.evaluate((value) => navigator.clipboard.writeText(value), sentinel);

    const copyButton = page.getByRole('button', { name: ariaLabel, exact: true });
    await copyButton.click();
    await expect(copyButton).toHaveClass(/copy-btn--copied/);

    const value = await page.evaluate(() => navigator.clipboard.readText());
    expect(value).not.toBe(sentinel);
    expect(value).toMatch(FULL_HASH_PATTERN);
    return value;
}

async function readFinalizedOperation(page: Page, chain: ChainHarness): Promise<FinalizedOperation> {
    const txHash = await copyResultHash(page, 'Copy transaction hash');
    const blockHash = await copyResultHash(page, 'Copy block hash');
    const extrinsics = await chain.blockExtrinsics(blockHash);
    const matchingIndexes = extrinsics.flatMap((extrinsic, index) =>
        blake2AsHex(extrinsic, EXTRINSIC_HASH_BITS).toLowerCase() === txHash.toLowerCase() ? [index] : [],
    );
    expect(matchingIndexes).toHaveLength(1);

    const events = await chain.extrinsicEvents(blockHash, matchingIndexes[0]);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed')).toHaveLength(0);

    const feeEvents = events.filter(
        (event) => event.section === FEE_PAID_EVENT.section && event.method === FEE_PAID_EVENT.method,
    );
    expect(feeEvents).toHaveLength(1);
    const actualFeeRao = BigInt(String((feeEvents[0].data as Record<string, unknown>)[FEE_PAID_ACTUAL_FEE_FIELD]));
    expect(actualFeeRao).toBeGreaterThan(0n);

    return { actualFeeRao, events };
}

test.describe('Wallet Send', () => {
    test.describe.configure({ mode: 'serial', retries: 0 });

    /**
     * Description: Sends TAO from an unlocked wallet and proves the finalized result on-chain.
     *
     * Steps:
     * 1. Verify that a locked wallet cannot open the Send screen.
     * 2. Unlock the wallet and send 1 TAO from Alice to Charlie.
     * 3. Match the result hashes to the finalized transfer, fee, balances, and nonce.
     */
    test('sends TAO after unlock and proves finalization', async ({ extension, chain, wallet }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
        await wallet.lockThroughUi();

        const guardedPage = await extension.openPopup('send');
        await expect(guardedPage.locator('input[type="password"]')).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(guardedPage.getByRole('heading', { name: 'Send TAO' })).not.toBeVisible();
        await expect(guardedPage.getByRole('button', { name: 'Confirm & Send', exact: true })).not.toBeVisible();
        await guardedPage.close();

        await wallet.unlockThroughUi();

        const page = await extension.openPopup('send');
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await expect(page.getByRole('heading', { name: 'Send TAO' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });

        const before = {
            senderBalance: await chain.freeBalance(E2E_ALICE_ADDRESS),
            senderNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipientBalance: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };

        await page.getByRole('combobox').fill(E2E_CHARLIE_ADDRESS);
        await page.getByRole('textbox', { name: 'Amount', exact: true }).fill('1');
        await page.getByRole('button', { name: 'Review transfer', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Confirm Send', exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await page.getByPlaceholder('Enter your wallet password').fill(E2E_PASSWORD);
        await page.getByRole('button', { name: 'Confirm & Send', exact: true }).click();
        await expect(page.getByText('Send complete', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });

        const operation = await readFinalizedOperation(page, chain);
        const transfers = operation.events.filter(
            (event) => event.section === 'balances' && event.method === 'Transfer',
        );
        expect(transfers).toHaveLength(1);
        expect(transfers[0].data).toEqual({
            amount: SEND_AMOUNT_RAO,
            from: E2E_ALICE_ADDRESS,
            to: E2E_CHARLIE_ADDRESS,
        });

        const feeData = operation.events.find(
            (event) => event.section === FEE_PAID_EVENT.section && event.method === FEE_PAID_EVENT.method,
        )?.data as Record<string, unknown>;
        expect(feeData.who).toBe(E2E_ALICE_ADDRESS);

        const after = {
            senderBalance: await chain.freeBalance(E2E_ALICE_ADDRESS),
            senderNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipientBalance: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };
        expect(after.recipientBalance - before.recipientBalance).toBe(SEND_AMOUNT_RAO);
        expect(before.senderBalance - after.senderBalance).toBe(SEND_AMOUNT_RAO + operation.actualFeeRao);
        expect(after.senderNonce).toBe(before.senderNonce + 1);
        expect(extension.getExtensionPageCount()).toBe(1);
        expect(pageErrors).toEqual([]);
        await page.close();
    });

    /**
     * Description: Rejects a manually entered full balance when the sender cannot also cover the fee.
     *
     * Steps:
     * 1. Enter Alice's exact free balance manually without using Max.
     * 2. Verify that fee estimation reports insufficient balance before confirmation or signing.
     * 3. Confirm that balances and the sender nonce remain unchanged.
     */
    test('rejects a manual full-balance send before signing or submission', async ({ extension, chain, wallet }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
        const page = await extension.openPopup('send');
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await expect(page.getByRole('heading', { name: 'Send TAO' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });

        const before = {
            senderBalance: await chain.freeBalance(E2E_ALICE_ADDRESS),
            senderNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipientBalance: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };
        const fullBalanceTao = raoToTaoString(before.senderBalance);
        await expect(page.getByText(`${fullBalanceTao} TAO`, { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });

        await page.getByRole('combobox').fill(E2E_CHARLIE_ADDRESS);
        const amountInput = page.getByRole('textbox', { name: 'Amount', exact: true });
        await amountInput.fill(fullBalanceTao);
        await page.getByRole('button', { name: 'Review transfer', exact: true }).click();

        await expect(page.getByText('Insufficient balance to cover network fee.', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(amountInput).toHaveValue(fullBalanceTao);
        await expect(page.getByRole('heading', { name: 'Confirm Send', exact: true })).not.toBeVisible();
        await expect(page.getByPlaceholder('Enter your wallet password')).not.toBeVisible();
        await expect(page.getByRole('button', { name: 'Confirm & Send', exact: true })).not.toBeVisible();
        await expect(page.getByText('Send complete', { exact: true })).not.toBeVisible();

        await chain.waitForBlocks(1);
        const after = {
            senderBalance: await chain.freeBalance(E2E_ALICE_ADDRESS),
            senderNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipientBalance: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };
        expect(after).toEqual(before);
        expect(extension.getExtensionPageCount()).toBe(1);
        expect(pageErrors).toEqual([]);
        await page.close();
    });

    /**
     * Description: Keeps invalid send inputs from reaching confirmation or the chain.
     *
     * Steps:
     * 1. Enter an invalid recipient and verify that review stays disabled.
     * 2. Enter a valid recipient with a zero amount and verify the validation message.
     * 3. Confirm that balances and the sender nonce remain unchanged.
     */
    test('blocks invalid send inputs without chain changes', async ({ extension, chain, wallet }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
        const page = await extension.openPopup('send');
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await expect(page.getByRole('heading', { name: 'Send TAO' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });

        const before = {
            senderBalance: await chain.freeBalance(E2E_ALICE_ADDRESS),
            senderNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipientBalance: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };
        const review = page.getByRole('button', { name: 'Review transfer', exact: true });

        await page.getByRole('combobox').fill('not-an-address');
        await expect(page.getByText('Invalid SS58 address.', { exact: true })).toBeVisible();
        await expect(review).toBeDisabled();
        await expect(page.getByRole('heading', { name: 'Confirm Send', exact: true })).not.toBeVisible();

        await page.getByRole('combobox').fill(E2E_CHARLIE_ADDRESS);
        await page.getByRole('textbox', { name: 'Amount', exact: true }).fill('0');
        if (await review.isEnabled()) await review.click();
        await expect(page.getByText('Amount must be greater than zero.', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(page.getByRole('heading', { name: 'Confirm Send', exact: true })).not.toBeVisible();
        await expect(page.getByText('Send complete', { exact: true })).not.toBeVisible();

        await chain.waitForBlocks(1);
        const after = {
            senderBalance: await chain.freeBalance(E2E_ALICE_ADDRESS),
            senderNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipientBalance: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        };
        expect(after).toEqual(before);
        expect(extension.getExtensionPageCount()).toBe(1);
        expect(pageErrors).toEqual([]);
        await page.close();
    });
});
