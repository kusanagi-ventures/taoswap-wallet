import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { E2E_PASSWORD, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import { raoToTaoString } from '@/shared/utils';

const APPROVAL_PATH = '/ui/approval/index.html';

export class ApprovalHarness {
    private readonly handledPages = new WeakSet<Page>();
    readonly pageErrors: string[] = [];

    constructor(private readonly context: BrowserContext) {}

    async waitForApproval(): Promise<Page> {
        const isApproval = (page: Page) => {
            const url = new URL(page.url());
            return (
                url.protocol === 'chrome-extension:' &&
                url.pathname === APPROVAL_PATH &&
                url.searchParams.has('requestId')
            );
        };
        let page = this.context.pages().find((candidate) => isApproval(candidate) && !this.handledPages.has(candidate));
        if (!page) {
            page = await this.context.waitForEvent('page', {
                predicate: (candidate) => isApproval(candidate),
                timeout: E2E_UI_SETTLE_TIMEOUT_MS,
            });
        }
        this.handledPages.add(page);
        page.on('pageerror', (error) => this.pageErrors.push(error.message));
        await page.waitForLoadState('domcontentloaded');
        return page;
    }

    async approveConnect(labels: string[]): Promise<void> {
        const page = await this.waitForApproval();
        await expect(page.getByRole('heading', { name: 'Connect to this app' })).toBeVisible();
        for (const label of labels) {
            const select = page.getByLabel(`Select ${label}`);
            if (await select.isVisible()) await select.click();
            await expect(page.getByLabel(`Deselect ${label}`)).toBeVisible();
        }
        await this.clickAndWaitForClose(page, page.getByRole('button', { name: 'Connect', exact: true }));
    }

    async approveDirect(recipient: string): Promise<void> {
        const page = await this.waitForApproval();
        await this.assertTransfer(page, recipient);
        await expect(page.getByText('Execute as proxy', { exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0);
        await this.confirmWithPassword(page);
    }

    async approveViaDelegate(recipient: string, delegateLabel: string): Promise<void> {
        const page = await this.prepareViaDelegate(recipient, delegateLabel);
        await this.confirm(page);
    }

    async approveViaDelayedDelegate(
        recipient: string,
        delegateLabel: string,
        delay: number,
        announcementDepositRao: bigint,
    ): Promise<void> {
        const page = await this.prepareViaDelegate(recipient, delegateLabel, 'Announce transaction');
        await expect(page.locator('body')).toContainText(`Any · ${delay} blk`);
        await expect(page.getByText('Deposit (announcement)', { exact: true })).toBeVisible();
        await expect(page.locator('body')).toContainText(`${raoToTaoString(announcementDepositRao)} TAO`);
        await page.locator('input[type="password"]').fill(E2E_PASSWORD);
        await page.getByRole('button', { name: 'Announce transaction', exact: true }).click();
        await expect(page.getByText('Operation submitted', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await this.clickAndWaitForClose(page, page.getByRole('button', { name: 'Close', exact: true }));
    }

    async prepareViaDelegate(recipient: string, delegateLabel: string, submitLabel = 'Approve'): Promise<Page> {
        const page = await this.waitForApproval();
        await this.assertTransfer(page, recipient);
        await page.getByRole('button', { name: 'Next', exact: true }).click();
        const executeViaDelegate = page.getByRole('checkbox', { name: 'Execute as proxy', exact: true });
        await expect(executeViaDelegate).toBeVisible();
        await executeViaDelegate.click();
        await expect(page.getByText(delegateLabel, { exact: true }).first()).toBeVisible();
        await page.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(page.getByRole('button', { name: submitLabel, exact: true })).toBeVisible();
        return page;
    }

    async confirm(page: Page): Promise<void> {
        await this.confirmWithPassword(page);
    }

    /**
     * Asserts the review step of a payload that is not a transfer.
     * `assertTransfer` hard-requires a recipient address, so it cannot be reused here.
     * `callLabel` is the decoded call as the wizard prints it, e.g. `proxy.addProxy`.
     */
    async assertReview(page: Page, callLabel: string): Promise<void> {
        await expect(page.getByRole('heading', { name: 'Review transaction' })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await expect(page.locator('body')).toContainText(callLabel);
    }

    /**
     * Confirms a request whose signature creates a pending operation rather than a final one
     * (multisig below threshold, delayed announce). The wizard shows the post-sign screen instead
     * of closing, and the window closes when that screen is dismissed.
     */
    async confirmWithPostSignClose(page: Page): Promise<void> {
        await page.locator('input[type="password"]').fill(E2E_PASSWORD);
        await page.getByRole('button', { name: 'Approve', exact: true }).click();
        await expect(page.getByText('Operation submitted', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await this.clickAndWaitForClose(page, page.getByRole('button', { name: 'Close', exact: true }));
    }

    /**
     * Submits the password and Approve for a request expected to fail without becoming terminal:
     * the window stays open so the user can fix the cause and approve again in the same window.
     */
    async confirmExpectingRecoverableFailure(page: Page, expectedMessage: string): Promise<void> {
        await page.locator('input[type="password"]').fill(E2E_PASSWORD);
        await page.getByRole('button', { name: 'Approve', exact: true }).click();
        const sheet = page.getByRole('dialog');
        await expect(sheet).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await expect(sheet).toContainText(expectedMessage);
        await sheet.getByRole('button', { name: 'Try again', exact: true }).click();
        await expect(sheet).toHaveCount(0);
        expect(page.isClosed()).toBe(false);
    }

    async approveRaw(): Promise<void> {
        const page = await this.waitForApproval();
        await expect(page.getByRole('heading', { name: 'Sign message' })).toBeVisible();
        await this.confirmWithPassword(page);
    }

    /** Nothing signs a message that can place a limit order before the box that says it is one. */
    async approveLimitOrderMessage(): Promise<void> {
        const page = await this.waitForApproval();
        await expect(page.getByText(/^This message can place a limit order/)).toBeVisible();
        const password = page.locator('input[type="password"]');
        await password.fill(E2E_PASSWORD);
        await password.press('Enter');
        const approve = page.getByRole('button', { name: 'Approve', exact: true });
        await expect(approve).toBeDisabled();
        await page.getByRole('checkbox', { name: 'I am placing a limit order', exact: true }).click();
        await this.clickAndWaitForClose(page, approve);
    }

    async rejectConnect(): Promise<void> {
        const page = await this.waitForApproval();
        await expect(page.getByRole('heading', { name: 'Connect to this app' })).toBeVisible();
        await this.reject(page);
    }

    async rejectRaw(): Promise<void> {
        const page = await this.waitForApproval();
        await expect(page.getByRole('heading', { name: 'Sign message' })).toBeVisible();
        await this.reject(page);
    }

    async rejectPayload(recipient: string): Promise<void> {
        const page = await this.waitForApproval();
        await this.assertTransfer(page, recipient);
        await this.reject(page);
    }

    /** Rejects a request whose window the test already holds, e.g. after asserting a blocked state. */
    async rejectOpenRequest(page: Page): Promise<void> {
        await this.reject(page);
    }

    assertClean(): void {
        if (this.pageErrors.length > 0) throw new Error(`Approval page errors: ${this.pageErrors.join('; ')}`);
        const leaked = this.context.pages().filter((page) => !page.isClosed() && page.url().includes(APPROVAL_PATH));
        if (leaked.length > 0)
            throw new Error(`Leaked approval windows: ${leaked.map((page) => page.url()).join(', ')}`);
    }

    assertNoApprovalWindow(): void {
        const approvals = this.context.pages().filter((page) => !page.isClosed() && page.url().includes(APPROVAL_PATH));
        if (approvals.length !== 0) throw new Error(`Unexpected approval window: ${approvals[0].url()}`);
    }

    private async assertTransfer(page: Page, recipient: string): Promise<void> {
        await expect(page.getByRole('heading', { name: /transfer|review transaction/i })).toBeVisible();
        const body = page.locator('body');
        await expect(body).toContainText(recipient.slice(0, 8));
        await expect(body).toContainText(recipient.slice(-7));
    }

    private async confirmWithPassword(page: Page, submitLabel = 'Approve'): Promise<void> {
        await page.locator('input[type="password"]').fill(E2E_PASSWORD);
        await this.clickAndWaitForClose(page, page.getByRole('button', { name: submitLabel, exact: true }));
    }

    private async reject(page: Page): Promise<void> {
        const rejectButton = page.getByRole('button', { name: 'Reject', exact: true });
        await expect(rejectButton).toHaveCount(1);
        await this.clickAndWaitForClose(page, rejectButton);
    }

    private async clickAndWaitForClose(page: Page, button: Locator): Promise<void> {
        const closed = page.waitForEvent('close', { timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        try {
            await button.click();
        } catch (error) {
            if (!page.isClosed()) {
                void closed.catch(() => undefined);
                throw error;
            }
        }
        await closed;
    }
}
