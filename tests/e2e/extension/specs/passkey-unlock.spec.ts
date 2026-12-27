import type { Page } from '@playwright/test';
import { E2E_PASSWORD } from '../fixtures/config';
import { test, expect } from '../fixtures/test';
import type { ExtensionHarness } from '../fixtures/extension';
import { createWalletFromImport, UI_TEXT } from '../pages/popup';

const METHOD = /^(?:Unlock with) (?:Touch ID|Windows Hello|passkey)$/;

/** Gives the window a sensor that recognises its owner, and counts what is asked of it. */
async function withFingerprint(extension: ExtensionHarness, popup: Page): Promise<{ created: number; used: number }> {
    const session = await extension.context.newCDPSession(popup);
    const touches = { created: 0, used: 0 };
    session.on('WebAuthn.credentialAdded', () => touches.created++);
    session.on('WebAuthn.credentialAsserted', () => touches.used++);
    await session.send('WebAuthn.enable');
    await session.send('WebAuthn.addVirtualAuthenticator', {
        options: {
            protocol: 'ctap2',
            ctap2Version: 'ctap2_1',
            transport: 'internal',
            hasResidentKey: true,
            hasUserVerification: true,
            hasPrf: true,
            automaticPresenceSimulation: true,
            isUserVerified: true,
        },
    });
    return touches;
}

async function unlockWithPassword(popup: Page): Promise<void> {
    await popup.locator('input[type="password"]').fill(E2E_PASSWORD);
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click();
}

const home = (popup: Page) => popup.locator('.home-action-grid');

async function lock(popup: Page): Promise<void> {
    await popup.getByRole('button', { name: UI_TEXT.quickControls }).click();
    await popup.getByRole('button', { name: 'Lock wallet' }).click();
    await expect(popup.locator('.unlock-screen')).toBeVisible();
}

test.beforeEach(async ({ extension }) => {
    const popup = await extension.openPopup();
    await createWalletFromImport(popup, `0x${'11'.repeat(32)}`, 'Main', 'sr25519');
});

/**
 * Scenario: A fingerprint opens the wallet.
 *
 * Steps:
 * - Unlock with the password, and accept the offer to do without it: one touch
 * - Lock the wallet, and see that its window waits for a press
 * - Open the wallet again, and see that it asks by itself
 */
test('a fingerprint opens the wallet, by itself when its window opens', async ({ extension }) => {
    const popup = extension.context.pages().find((page) => page.url().includes('/ui/popup/'))!;
    const touches = await withFingerprint(extension, popup);

    await lock(popup);
    await unlockWithPassword(popup);
    const offer = popup.getByRole('dialog');
    await expect(offer).toContainText(/Unlock with .+\?/);
    await offer.getByRole('button', { name: 'Enable' }).click();
    await expect(home(popup)).toBeVisible();
    expect(touches).toEqual({ created: 1, used: 0 });

    await lock(popup);
    const button = popup.getByRole('button', { name: METHOD });
    await expect(button).toBeEnabled();
    await popup.waitForTimeout(500);
    expect(touches.used).toBe(0);
    await button.click();
    await expect(home(popup)).toBeVisible();
    expect(touches.used).toBe(1);

    await lock(popup);
    await expect(button).toBeVisible();
    await popup.reload();
    await expect(home(popup)).toBeVisible();
    expect(touches).toEqual({ created: 1, used: 2 });
});

/**
 * Scenario: The offer takes no for an answer.
 *
 * Steps:
 * - Unlock with the password, and put the offer off
 * - Lock, unlock with the password again, and see no offer
 */
test('the offer to do without the password is made once', async ({ extension }) => {
    const popup = extension.context.pages().find((page) => page.url().includes('/ui/popup/'))!;
    const touches = await withFingerprint(extension, popup);

    await lock(popup);
    await unlockWithPassword(popup);
    await popup.getByRole('dialog').getByRole('button', { name: 'Later' }).click();
    await expect(home(popup)).toBeVisible();

    await lock(popup);
    await unlockWithPassword(popup);
    await expect(home(popup)).toBeVisible();
    await expect(popup.getByRole('dialog')).toHaveCount(0);
    expect(touches).toEqual({ created: 0, used: 0 });
});
