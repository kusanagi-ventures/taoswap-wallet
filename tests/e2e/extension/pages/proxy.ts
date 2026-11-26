import { blake2AsHex } from '@polkadot/util-crypto';
import { expect, type Page } from '@playwright/test';
import type { ChainHarness } from '../fixtures/chain';
import type { ExtensionHarness } from '../fixtures/extension';
import { E2E_PASSWORD, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import { selectAccountByLabel } from './popup';

const EXTRINSIC_HASH_BITS = 256;

export interface ProxyOperationEvidence {
    actualFeeRao: bigint;
    blockHash: string;
    events: Awaited<ReturnType<ChainHarness['extrinsicEvents']>>;
    extrinsicIndex: number;
    txHash: string;
}

export async function copyResultHash(page: Page, ariaLabel: string, index = 0): Promise<string> {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: ariaLabel, exact: true }).nth(index).click();
    const value = await page.evaluate(() => navigator.clipboard.readText());
    expect(value).toMatch(/^0x[0-9a-f]{64}$/i);
    return value;
}

export async function readProxyOperation(page: Page, chain: ChainHarness): Promise<ProxyOperationEvidence> {
    const txHash = await copyResultHash(page, 'Copy transaction hash');
    const blockHash = await copyResultHash(page, 'Copy block hash');
    const extrinsics = await chain.blockExtrinsics(blockHash);
    const matches = extrinsics.flatMap((extrinsic, index) =>
        blake2AsHex(extrinsic, EXTRINSIC_HASH_BITS).toLowerCase() === txHash.toLowerCase() ? [index] : [],
    );
    expect(matches).toHaveLength(1);
    const extrinsicIndex = matches[0];
    const events = await chain.extrinsicEvents(blockHash, extrinsicIndex);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed')).toHaveLength(0);
    const feeEvents = events.filter(
        (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
    );
    expect(feeEvents).toHaveLength(1);
    const actualFeeRao = BigInt(String((feeEvents[0].data as Record<string, unknown>).actual_fee));
    expect(actualFeeRao).toBeGreaterThan(0n);
    return { actualFeeRao, blockHash, events, extrinsicIndex, txHash };
}

const PROXY_TYPE_ANY = 'Any';

export class WalletProxyPage {
    constructor(
        private readonly extension: ExtensionHarness,
        readonly page: Page,
    ) {}

    static async open(extension: ExtensionHarness, screen: 'proxy-create' | 'pure-proxy-create' = 'proxy-create') {
        const page = await extension.openPopup(screen);
        return new WalletProxyPage(extension, page);
    }

    /**
     * Opens an account's proxy list the way a user does: through the PROXY badge on the home screen.
     * The badge renders its label and its count as separate nodes, so only the label is clickable text.
     */
    static async openDetailsFromHome(extension: ExtensionHarness, accountLabel: string): Promise<WalletProxyPage> {
        const page = await extension.openPopup();
        // The popup opens on whichever account was last active, and only the real account of a proxy
        // relationship carries the badge.
        await selectAccountByLabel(page, accountLabel);
        await page.getByText('PROXY', { exact: true }).first().click();
        await expect(page.getByRole('heading', { name: 'Proxy account' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        return new WalletProxyPage(extension, page);
    }

    async expectDelegates(delegateLabels: readonly string[]): Promise<void> {
        for (const label of delegateLabels) {
            await expect(
                this.page.getByRole('button', { name: `Select ${label} proxy relationship`, exact: true }),
            ).toHaveCount(1);
        }
    }

    async createProxy(realLabel: string, delegateAddress: string, delay = 0, proxyType?: string): Promise<void> {
        await expect(this.page.getByRole('heading', { name: 'Create Proxy' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await this.page.getByText('Select from accounts...', { exact: true }).click();
        await this.page.getByText(realLabel, { exact: true }).last().click();
        await this.page.locator('input[placeholder="5..."]').fill(delegateAddress);
        if (proxyType) await this.selectProxyType(proxyType);
        await this.page.getByRole('textbox', { name: 'Delay (blocks)', exact: true }).fill(String(delay));
        // The screen renders the password field only while a fee estimate is in hand and drops it on
        // every re-estimate, so a value typed just before one lands is discarded with the old input.
        // Retry until it sticks; a plain fill is a coin flip here.
        await expect(this.page.getByText('Total estimated cost', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        const passwordField = this.page.getByPlaceholder('Enter wallet password');
        await expect(async () => {
            await passwordField.fill(E2E_PASSWORD);
            await expect(passwordField).toHaveValue(E2E_PASSWORD);
        }).toPass({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await this.page.getByRole('button', { name: 'Sign & Create', exact: true }).click();
        await expect(this.page.getByText('Proxy created', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
    }

    /**
     * Opens the proxy type picker and takes one type; the screen starts on `Any`.
     *
     * The trigger is matched by what it is — a button that opens a dialog — and by the value it
     * currently shows. A styling class would tie this helper to one markup revision.
     */
    private async selectProxyType(proxyType: string): Promise<void> {
        const picker = this.page.locator('button[aria-haspopup="dialog"]');
        await picker.filter({ hasText: PROXY_TYPE_ANY }).first().click();
        await this.page.getByRole('dialog').getByText(proxyType, { exact: true }).first().click();
        await expect(picker.filter({ hasText: proxyType })).toHaveCount(1);
    }

    async openCreatedProxyDetails(): Promise<void> {
        await this.page.getByRole('button', { name: 'Done', exact: true }).click();
        await expect(this.page.getByRole('heading', { name: 'Proxy account' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
    }

    async revokeProxy(delegateLabel: string): Promise<void> {
        await this.page
            .getByRole('button', { name: `Select ${delegateLabel} proxy relationship`, exact: true })
            .click();
        await this.page.getByRole('button', { name: 'Revoke (1)', exact: true }).click();
        await expect(this.page.getByText('Revoke Proxy On-Chain', { exact: true })).toBeVisible();
        await this.page.getByPlaceholder('Enter wallet password').fill(E2E_PASSWORD);
        await this.page.getByRole('button', { name: 'Revoke', exact: true }).click();
        await expect(this.page.getByText('1 Proxy(ies) Revoked', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
    }

    async createPureProxy(controllerLabel: string, label: string): Promise<void> {
        await expect(this.page.getByRole('heading', { name: 'Create Pure Proxy' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await this.page.getByText('Select delegate account...', { exact: true }).click();
        await this.page.getByText(controllerLabel, { exact: true }).last().click();
        await this.page.getByPlaceholder('Pure Proxy').fill(label);
        await this.page.getByPlaceholder('Enter wallet password').fill(E2E_PASSWORD);
        await this.page.getByRole('button', { name: 'Sign & Create', exact: true }).click();
        await expect(this.page.getByText('Pure Proxy Created', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
    }

    async openCreatedPureProxyDetails(): Promise<void> {
        await this.page.getByRole('button', { name: 'Done', exact: true }).click();
        await expect(this.page.getByRole('heading', { name: 'Pure Proxy account' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
    }

    async destroyPureProxy(): Promise<void> {
        await this.page.getByRole('button', { name: 'Destroy', exact: true }).click();
        await expect(this.page.getByText('Destroy Pure Proxy', { exact: true }).first()).toBeVisible();
        await this.page.getByPlaceholder('Enter wallet password').fill(E2E_PASSWORD);
        await this.page.getByRole('button', { name: 'Destroy Pure Proxy', exact: true }).click();
        await expect(this.page.getByText('Pure Proxy destroyed', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
    }

    async close(): Promise<void> {
        await this.page.close();
        expect(this.extension.getExtensionPageCount()).toBe(0);
    }
}
