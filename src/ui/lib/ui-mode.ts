/**
 * Popup/sidepanel view-mode handoff helpers.
 */
import { sendMessage } from './api';
import { webext } from '../../platform/browser';
import type { UiMode } from '../../shared/messages';
import { SIDEPANEL_HANDOFF_CLOSE_MS, STORAGE_KEYS } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';

export interface UiModeSwitchResult {
    mode: UiMode;
    immediateOpen: boolean;
}

export function canUseSidePanelApi(): boolean {
    return typeof chrome !== 'undefined' && typeof chrome.sidePanel !== 'undefined';
}

export function isPopupSurface(): boolean {
    return typeof window !== 'undefined' && window.location.pathname.includes('/ui/popup/');
}

export function isSidePanelSurface(): boolean {
    return typeof window !== 'undefined' && window.location.pathname.includes('/ui/sidepanel/');
}

export async function readUiMode(): Promise<UiMode> {
    try {
        const stored = await webext.storage.local.get(STORAGE_KEYS.uiMode);
        return stored[STORAGE_KEYS.uiMode] === 'sidepanel' ? 'sidepanel' : 'popup';
    } catch (err) {
        debug('[ui-mode]', 'read ui mode failed', errDetail(err));
        return 'popup';
    }
}

async function openSidePanelNow(): Promise<boolean> {
    if (!canUseSidePanelApi()) return false;
    try {
        await chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT });
        return true;
    } catch (err) {
        debug('[ui-mode]', 'open side panel failed', errDetail(err));
        return false;
    }
}

function closeCurrentSurfaceAfterHandoff(): void {
    window.setTimeout(() => window.close(), SIDEPANEL_HANDOFF_CLOSE_MS);
}

/**
 * Move the wallet to `nextMode` and bring up the surface that mode names.
 *
 * The background does all of it except opening the side panel, which Chrome ties to the click.
 */
export async function switchUiMode(nextMode: UiMode): Promise<UiModeSwitchResult> {
    // The background closes the panel and opens the popup; this page may die before the reply.
    const handoffToPopup = nextMode === 'popup' && isSidePanelSurface();

    const result = await sendMessage('set_ui_mode', {
        mode: nextMode,
        ...(handoffToPopup ? { handoffToPopup: true } : {}),
    });

    if (nextMode !== 'sidepanel') {
        return { mode: result.mode, immediateOpen: handoffToPopup };
    }

    const immediateOpen = await openSidePanelNow();
    if (isPopupSurface()) {
        closeCurrentSurfaceAfterHandoff();
    }
    return { mode: result.mode, immediateOpen };
}
