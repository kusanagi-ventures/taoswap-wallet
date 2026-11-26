import type { Page } from '@playwright/test';
import { TOUR_TARGETS } from '@/ui/tour/tourTargets';
import { test, expect } from '../../testbed/test';
import { E2E_DEV_MNEMONIC, LOCALNET_FIXTURE_TIMEOUT_MS } from '../../fixtures/config';
import { createWalletFromImport, openSettings } from '../../pages/popup';
import { WalletPendingPage } from '../../pages/pending';
import { announceDelayedTransfer } from '../../testbed/delayed-announcement';

const ACCOUNT_LABEL = 'Alice';

interface TourStepExpectation {
    title: string;
    targetId: string;
}

const HOME_STEPS: readonly TourStepExpectation[] = [
    { title: 'Your wallet controls', targetId: TOUR_TARGETS.homeFirstAccount.accountControls },
    { title: 'Your balance', targetId: TOUR_TARGETS.homeFirstAccount.balance },
    { title: 'Core actions', targetId: TOUR_TARGETS.homeFirstAccount.primaryActions },
    { title: 'Account overview', targetId: TOUR_TARGETS.homeFirstAccount.accountOverview },
    { title: 'Move around the wallet', targetId: TOUR_TARGETS.homeFirstAccount.navigation },
    { title: 'Ask Savant AI', targetId: TOUR_TARGETS.homeFirstAccount.savant },
] as const;

async function openGuidedTours(page: Page, pendingAvailable = false): Promise<void> {
    await openSettings(page);
    await page.getByRole('button', { name: /Guided tours/ }).click();
    const reference = page.getByRole('dialog', { name: 'Guided tours', exact: true });
    await expect(reference).toBeVisible();
    await expect(reference.getByRole('button', { name: /Wallet/ })).toBeVisible();
    await expect(reference.getByRole('button', { name: /Discover/ })).toBeVisible();
    await expect(reference.getByRole('button', { name: /Settings/ })).toBeVisible();
    await expect(reference.getByRole('button', { name: /Pending/ })).toHaveCount(pendingAvailable ? 1 : 0);
}

async function replayTour(page: Page, label: 'Wallet' | 'Discover' | 'Pending' | 'Settings'): Promise<void> {
    await openGuidedTours(page, label === 'Pending');
    await page
        .getByRole('dialog', { name: 'Guided tours', exact: true })
        .getByRole('button', { name: new RegExp(label) })
        .click();
}

async function expectTourStep(
    page: Page,
    expected: TourStepExpectation,
    currentStep: number,
    totalSteps: number,
): Promise<void> {
    const dialog = page.getByRole('dialog', { name: expected.title, exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.getByText(expected.title, { exact: true })).toBeVisible();
    await expect(dialog.getByText(`${currentStep} / ${totalSteps}`, { exact: true })).toBeVisible();
    await expect(page.locator(`[data-tour-id="${expected.targetId}"]`)).toBeVisible();
}

async function completeHomeTour(page: Page): Promise<void> {
    await replayTour(page, 'Wallet');
    await expectTourStep(page, HOME_STEPS[0], 1, HOME_STEPS.length);

    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expectTourStep(page, HOME_STEPS[1], 2, HOME_STEPS.length);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectTourStep(page, HOME_STEPS[0], 1, HOME_STEPS.length);

    for (let index = 1; index < HOME_STEPS.length; index += 1) {
        await page.getByRole('button', { name: 'Next', exact: true }).click();
        await expectTourStep(page, HOME_STEPS[index], index + 1, HOME_STEPS.length);
    }

    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.getByRole('dialog', { name: HOME_STEPS.at(-1)!.title, exact: true })).toBeHidden();
}

/**
 * Description:
 * Replays every always-available wallet tour through Settings in a real popup profile.
 *
 * Steps:
 * 1. Import a software account and open the Guided tours reference sheet.
 * 2. Verify that Wallet, Discover, and Settings are available while Pending is hidden without pending activity.
 * 3. Replay every Wallet step, including Back navigation, and finish the tour.
 * 4. Replay the one-step Discover tour and the two-step Settings tour.
 */
test('replays the available guided tours in the popup', async ({ extension }) => {
    const page = await extension.openPopup();
    await createWalletFromImport(page, E2E_DEV_MNEMONIC, ACCOUNT_LABEL, 'sr25519');

    await completeHomeTour(page);

    await replayTour(page, 'Discover');
    await expectTourStep(page, { title: 'Discover subnets', targetId: TOUR_TARGETS.discover.overview }, 1, 1);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Discover subnets', exact: true })).toBeHidden();

    await replayTour(page, 'Settings');
    await expectTourStep(page, { title: 'Wallet settings', targetId: TOUR_TARGETS.settings.overview }, 1, 2);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expectTourStep(page, { title: 'Guided tours', targetId: TOUR_TARGETS.settings.reference }, 2, 2);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectTourStep(page, { title: 'Wallet settings', targetId: TOUR_TARGETS.settings.overview }, 1, 2);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Guided tours', exact: true })).toBeHidden();
});

/**
 * Description:
 * Replays a root wallet tour on the side-panel surface.
 *
 * Steps:
 * 1. Import a software account in the popup and reopen the same profile as a side panel.
 * 2. Open Guided tours and replay Settings.
 * 3. Verify both tour targets and finish without leaving the side-panel surface.
 */
test('replays a guided tour in the side panel', async ({ extension }) => {
    const setupPage = await extension.openPopup();
    await createWalletFromImport(setupPage, E2E_DEV_MNEMONIC, ACCOUNT_LABEL, 'sr25519');
    await setupPage.close();

    const page = await extension.openSidePanel();
    await expect(page.locator('html')).toHaveAttribute('data-ui-mode', 'sidepanel');
    await replayTour(page, 'Settings');
    await expectTourStep(page, { title: 'Wallet settings', targetId: TOUR_TARGETS.settings.overview }, 1, 2);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expectTourStep(page, { title: 'Guided tours', targetId: TOUR_TARGETS.settings.reference }, 2, 2);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Guided tours', exact: true })).toBeHidden();
    await expect(page.locator('html')).toHaveAttribute('data-ui-mode', 'sidepanel');
});

test.describe('Pending guided tour', () => {
    test.describe.configure({ retries: 0, timeout: LOCALNET_FIXTURE_TIMEOUT_MS });

    /**
     * Description:
     * Replays the Pending tour only after a chain-verified delayed announcement makes Pending available.
     *
     * Steps:
     * 1. Create a delayed proxy announcement through the existing wallet, dApp, approval, and chain harnesses.
     * 2. Open Guided tours and verify that Pending is now offered as reference help.
     * 3. Replay the Pending tour on its real root screen and finish the single step.
     */
    test('replays Pending after a delayed announcement is verified', async ({
        approval,
        chain,
        dapp,
        extension,
        wallet,
    }) => {
        await announceDelayedTransfer({ approval, chain, dapp, extension, wallet });

        const pending = await WalletPendingPage.open(extension);
        await pending.expectSingleAnnouncement('Pending');
        const page = pending.page;
        await replayTour(page, 'Pending');
        await expectTourStep(page, { title: 'Review pending activity', targetId: TOUR_TARGETS.pending.overview }, 1, 1);

        await page.getByRole('button', { name: 'Done', exact: true }).click();
        await expect(page.getByRole('dialog', { name: 'Review pending activity', exact: true })).toBeHidden();
        approval.assertNoApprovalWindow();
        await page.close();
    });
});
