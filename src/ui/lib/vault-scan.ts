import { openOrFocusTab } from './tabs';
import { walletTabId } from './ui-mode';

/**
 * Popup/sidepanel helper: opens the vault camera authorization tab.
 * Camera permission granted in the tab applies to the entire extension origin,
 * enabling inline QrScanner in popup/sidepanel afterwards.
 */

async function openVaultCameraAuthTab(): Promise<void> {
    const { webext } = await import('../../platform/browser');
    const url = webext.runtime.getURL('ui/vault-scan/index.html');
    // Re-navigate on reuse to re-trigger the camera prompt if it is still pending.
    await openOrFocusTab({
        url,
        navigateOnReuse: true,
        openerTabId: await walletTabId(),
        logTag: '[vault-scan]',
    });
}

/** Opens a browser tab to authorize camera access for the extension. */
export function openCameraAuth(): Promise<void> {
    return openVaultCameraAuthTab();
}
