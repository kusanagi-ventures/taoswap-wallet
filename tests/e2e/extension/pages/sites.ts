import { expect, type Page } from '@playwright/test';
import { E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';

function hostname(origin: string): string {
    return new URL(origin).hostname;
}

function siteCard(page: Page, origin: string) {
    return page
        .locator('.token-row')
        .filter({ hasText: hostname(origin) })
        .first();
}

export async function expectConnectedSiteAccountCount(page: Page, origin: string, count: number): Promise<void> {
    await expect(page.getByRole('heading', { name: 'Connected Sites' })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    await expect(siteCard(page, origin)).toContainText(`${count} account${count === 1 ? '' : 's'}`);
}

export async function revokeSiteAccount(page: Page, origin: string, label: string): Promise<void> {
    const card = siteCard(page, origin);
    await expect(card).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await card.getByRole('button', { name: new RegExp(`^${hostname(origin)},`) }).click();
    await page.getByRole('button', { name: `Disconnect ${label}`, exact: true }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: `Manage ${hostname(origin)}` })).toBeHidden({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
}

export async function revokeSiteOrigin(page: Page, origin: string): Promise<void> {
    await page.getByRole('button', { name: `Revoke ${hostname(origin)}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Disconnect Site' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(siteCard(page, origin)).toBeHidden({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
}
