import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import type { ExtensionHarness } from '../fixtures/extension';
import { E2E_DEV_MNEMONIC } from '../fixtures/config';
import { createWalletFromImport, UI_TEXT } from '../pages/popup';

const ALICE_LABEL = 'Alice';

async function expectSurface(page: Page, mode: 'popup' | 'sidepanel'): Promise<void> {
    await expect(page.locator('html')).toHaveAttribute('data-ui-mode', mode);
}

async function expectSingleExtensionPage(extension: { getExtensionPageCount(): number }): Promise<void> {
    await expect.poll(() => extension.getExtensionPageCount()).toBe(1);
}

/**
 * A stored mode nobody applied is the bug this guards: the wallet reads as one mode while the
 * toolbar icon still opens the other. Assert both halves together, never the storage alone.
 *
 * Only the two settings that decide which surface the click opens are checked. Whether the panel
 * stays enabled is deferred when the panel itself starts the handoff — disabling it there would
 * destroy the page before it can open the popup — so it is not determinate at these points.
 */
async function expectIconOpens(extension: ExtensionHarness, mode: 'popup' | 'sidepanel'): Promise<void> {
    await expect.poll(() => extension.getUiMode()).toBe(mode);
    await expect
        .poll(async () => {
            const target = await extension.getToolbarIconTarget();
            return { opensPopup: target.popupPath !== '', openPanelOnActionClick: target.openPanelOnActionClick };
        })
        .toEqual(
            mode === 'sidepanel'
                ? { opensPopup: false, openPanelOnActionClick: true }
                : { opensPopup: true, openPanelOnActionClick: false },
        );
}

/**
 * Scenario: View mode switches on the first-run screen and inside an unlocked wallet.
 *
 * Steps:
 * - Open the first-run wallet screen as a side panel surface
 * - Switch from side panel mode to popup mode through the first-run screen
 * - Open the popup surface and verify the first-run screen is still shown
 * - Switch back to side panel mode through the first-run screen
 * - Import Alice and open the unlocked wallet as a side panel surface
 * - Use Quick Controls to switch from side panel mode to popup mode
 * - Open the popup surface and verify Alice is still selected
 * - Use Quick Controls to switch back to side panel mode
 * - Open the side panel surface and verify Alice is still selected
 */
test('switches view mode on first-run and unlocked wallet surfaces', async ({ extension }) => {
    const sidePanel = await extension.openSidePanel();
    await expectSingleExtensionPage(extension);
    await expectSurface(sidePanel, 'sidepanel');
    await expect(sidePanel.getByRole('heading', { name: UI_TEXT.welcomeTitle })).toBeVisible();

    await sidePanel.getByRole('button', { name: UI_TEXT.viewSidePanel }).click();
    await expectIconOpens(extension, 'popup');
    await extension.closeExtensionPages();

    const popup = await extension.openPopup();
    await expectSingleExtensionPage(extension);
    await expectSurface(popup, 'popup');
    await expect(popup.getByRole('heading', { name: UI_TEXT.welcomeTitle })).toBeVisible();

    await popup.getByRole('button', { name: UI_TEXT.viewPopup }).click();
    await expectIconOpens(extension, 'sidepanel');
    await extension.closeExtensionPages();

    const firstRunSidePanel = await extension.openSidePanel();
    await expectSingleExtensionPage(extension);
    await expectSurface(firstRunSidePanel, 'sidepanel');
    await expect(firstRunSidePanel.getByRole('heading', { name: UI_TEXT.welcomeTitle })).toBeVisible();
    await firstRunSidePanel.close();

    const setupPage = await extension.openPopup();
    await expectSingleExtensionPage(extension);
    await createWalletFromImport(setupPage, E2E_DEV_MNEMONIC, ALICE_LABEL, 'sr25519');
    await setupPage.close();

    const walletSidePanel = await extension.openSidePanel();
    await expectSingleExtensionPage(extension);
    await expectSurface(walletSidePanel, 'sidepanel');
    await expect(walletSidePanel.getByText(ALICE_LABEL, { exact: true })).toBeVisible();

    await walletSidePanel.getByRole('button', { name: UI_TEXT.quickControls }).click();
    await walletSidePanel.getByRole('button', { name: UI_TEXT.switchToPopup }).click();
    await expectIconOpens(extension, 'popup');
    await extension.closeExtensionPages();

    const walletPopup = await extension.openPopup();
    await expectSingleExtensionPage(extension);
    await expectSurface(walletPopup, 'popup');
    await expect(walletPopup.getByText(ALICE_LABEL, { exact: true })).toBeVisible();

    await walletPopup.getByRole('button', { name: UI_TEXT.quickControls }).click();
    await walletPopup.getByRole('button', { name: UI_TEXT.switchToSidePanel }).click();
    await expectIconOpens(extension, 'sidepanel');
    await extension.closeExtensionPages();

    const finalSidePanel = await extension.openSidePanel();
    await expectSingleExtensionPage(extension);
    await expectSurface(finalSidePanel, 'sidepanel');
    await expect(finalSidePanel.getByText(ALICE_LABEL, { exact: true })).toBeVisible();
    await finalSidePanel.close();
});
