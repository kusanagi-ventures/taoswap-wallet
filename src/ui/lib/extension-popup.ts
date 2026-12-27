/**
 * Helpers for returning from extension auth pages back to routed popup screens.
 */
import type { ReturnToPopupScreenName } from '../../shared/messages';
import type { PendingReturnRoute } from '../../shared/messages';
import { SESSION_KEYS, STORAGE_KEYS, TAB_UI_PATH } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { webext } from '../../platform/browser';
import { removeSessionStorageValue, setSessionStorageValue } from '../../platform/storage';
import { sendMessage } from './api';

function canUseSidePanelApi(): boolean {
    return typeof chrome !== 'undefined' && typeof chrome.sidePanel !== 'undefined';
}

async function openSidePanelFromAuthPage(screen: ReturnToPopupScreenName): Promise<boolean> {
    const stored = await webext.storage.local.get(STORAGE_KEYS.uiMode);
    if (stored[STORAGE_KEYS.uiMode] !== 'sidepanel' || !canUseSidePanelApi()) return false;

    const currentWindow = await chrome.windows.getCurrent();
    const windowId = currentWindow.id;
    if (windowId == null) return false;

    const route: PendingReturnRoute = {
        screen,
        windowId,
        createdAtMs: Date.now(),
    };
    await setSessionStorageValue(SESSION_KEYS.pendingReturnRoute, route);

    // The panel is already enabled and owned by the background, which applied side panel mode when
    // it was stored and re-applies it on every wake-up. Opening is all this page may do, because
    // only this page holds the click that Chrome requires for it.
    try {
        await chrome.sidePanel.open({ windowId });
    } catch (err) {
        await removeSessionStorageValue(SESSION_KEYS.pendingReturnRoute);
        throw err;
    }
    return true;
}

/** A page opened from the wallet's own tab leads back to it: the screen that asked still waits there. */
async function returnToWalletTab(): Promise<boolean> {
    const tab = await webext.tabs.getCurrent();
    if (tab?.openerTabId == null) return false;
    const opener = await webext.tabs.get(tab.openerTabId);
    if (!opener.url?.startsWith(webext.runtime.getURL(TAB_UI_PATH))) return false;
    await webext.tabs.update(opener.id, { active: true });
    await webext.tabs.remove(tab.id);
    return true;
}

export async function returnToExtensionPopupScreen(screen: ReturnToPopupScreenName): Promise<boolean> {
    try {
        if (await returnToWalletTab()) return true;
    } catch (err) {
        debug('[extension-popup]', 'return to the wallet tab failed', errDetail(err));
    }

    let sidePanelOpened = false;
    try {
        sidePanelOpened = await openSidePanelFromAuthPage(screen);
    } catch (err) {
        debug('[extension-popup]', 'open side panel from auth page failed', errDetail(err));
    }

    try {
        await sendMessage('return_to_popup_screen', { screen, sidePanelOpened });
        return true;
    } catch (err) {
        debug('[extension-popup]', 'return to popup screen failed', errDetail(err));
        return false;
    }
}
