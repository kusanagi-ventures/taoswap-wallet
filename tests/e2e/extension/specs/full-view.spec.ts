import { test, expect } from '../fixtures/test';
import { E2E_BOB_ADDRESS, E2E_DEV_MNEMONIC, E2E_POPUP_VIEWPORT } from '../fixtures/config';
import { createWalletFromImport, UI_TEXT } from '../pages/popup';

const ALICE_LABEL = 'Alice';
const BOB_LABEL = 'Bob';
const WIDE_VIEWPORT = { width: 1280, height: 800 } as const;
const NARROW_VIEWPORT = { width: 800, height: 800 } as const;
/** Narrower, its words are cut: the margins of a wide screen are not those of a menu. */
const MENU_MIN_WIDTH_PX = 150;

/**
 * Scenario: The wallet in a tab of its own.
 *
 * Steps:
 * - Open the full view from the popup, which gives way to it
 * - Open a form from the home, which stays beside, then choose another account there
 * - Open the menu of an account, as wide as its words
 * - Make the window too narrow for two columns, then lock the wallet
 * - Ask for the full view from the side panel, and come back to the same tab, loaded again
 */
test('opens the wallet in a tab, the home beside the screen in use', async ({ extension }) => {
    const popup = await extension.openPopup();
    await popup.setViewportSize(E2E_POPUP_VIEWPORT);
    await createWalletFromImport(popup, E2E_DEV_MNEMONIC, ALICE_LABEL, 'sr25519');
    await popup.evaluate(
        ([address, label]) =>
            chrome.runtime.sendMessage({
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'add_watch_only_account',
                payload: { address, label },
            }),
        [E2E_BOB_ADDRESS, BOB_LABEL],
    );

    const opening = extension.context.waitForEvent('page');
    const closing = popup.waitForEvent('close');
    await popup.getByRole('button', { name: UI_TEXT.openFullView }).click();
    const tab = await opening;
    await closing;
    await tab.setViewportSize(WIDE_VIEWPORT);
    await expect(tab.locator('html')).toHaveAttribute('data-ui-mode', 'tab');

    const home = tab.getByRole('complementary', { name: UI_TEXT.wallet });
    const positions = tab.getByRole('heading', { name: UI_TEXT.stakedPositions });
    await expect(home.getByText(ALICE_LABEL, { exact: true })).toBeVisible();
    await expect(positions).toBeVisible();

    await home.getByRole('button', { name: 'Send' }).click();
    await expect(tab.getByRole('heading', { name: 'Send TAO' })).toBeVisible();
    await home.getByRole('button', { name: UI_TEXT.switchAccount }).click();
    await tab.getByRole('button', { name: UI_TEXT.selectAccount(BOB_LABEL) }).click();
    await expect(home.getByText(BOB_LABEL, { exact: true })).toBeVisible();
    await expect(positions).toBeVisible();

    await tab.getByRole('navigation').getByRole('button', { name: UI_TEXT.settings }).click();
    await tab.getByRole('button', { name: /^Manage accounts/ }).click();
    await tab.locator('.screen-area .account-list-item').first().getByRole('button').last().click();
    const menu = await tab.getByRole('menu').boundingBox();
    expect(menu?.width).toBeGreaterThan(MENU_MIN_WIDTH_PX);
    await tab.keyboard.press('Escape');
    await tab.getByRole('navigation').getByRole('button', { name: UI_TEXT.wallet }).click();
    await expect(positions).toBeVisible();

    await tab.setViewportSize(NARROW_VIEWPORT);
    await expect(home).toHaveCount(0);
    await expect(tab.getByText(BOB_LABEL, { exact: true })).toBeVisible();
    await tab.setViewportSize(WIDE_VIEWPORT);
    await home.getByRole('button', { name: UI_TEXT.quickControls }).click();
    await tab.getByRole('button', { name: 'Lock wallet' }).click();
    await expect(tab.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(home).toHaveCount(0);

    const sidePanel = await extension.openSidePanel();
    const leaving = sidePanel.waitForEvent('close');
    const loading = tab.waitForEvent('load');
    await sidePanel.getByRole('button', { name: UI_TEXT.openFullView }).click();
    await Promise.all([leaving, loading]);
    expect(extension.getExtensionPageCount()).toBe(1);
    await expect.poll(() => tab.evaluate(() => document.visibilityState)).toBe('visible');
});
