/**
 * Popup/sidepanel view-mode handoff helpers, and the full view in a tab.
 */
import { useEffect, useState } from 'preact/hooks';
import { sendMessage } from './api';
import { openOrFocusTab } from './tabs';
import { webext } from '../../platform/browser';
import type { UiMode } from '../../shared/messages';
import { SIDEPANEL_HANDOFF_CLOSE_MS, STORAGE_KEYS, TAB_UI_PATH } from '../../shared/constants';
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

export function isTabSurface(): boolean {
    return typeof window !== 'undefined' && window.location.pathname.includes('/ui/tab/');
}

/** The popup and the windows of a request are the narrow ones, with smaller rows. */
export function hasRoomyRows(): boolean {
    const mode = typeof document === 'undefined' ? undefined : document.documentElement.dataset.uiMode;
    return mode === 'sidepanel' || mode === 'tab';
}

/**
 * Opens the wallet in its tab, in place of this window. One already open is loaded again: the account chosen
 * and the amounts hidden here are read when a window opens.
 */
export async function openFullView(): Promise<void> {
    const url = webext.runtime.getURL(TAB_UI_PATH);
    const opened = await openOrFocusTab({ url, matchUrl: `${url}*`, navigateOnReuse: true, logTag: '[ui-mode]' });
    if (opened) window.close();
}

/** The wallet's own tab, for a page it opens to lead back to; none from a popup or a side panel. */
export async function walletTabId(): Promise<number | null> {
    return isTabSurface() ? ((await webext.tabs.getCurrent())?.id ?? null) : null;
}

/** Room for the wallet beside the screen in use. */
const SPLIT_VIEW_QUERY = '(min-width: 960px)';

export function useSplitView(): boolean {
    const [query] = useState(() => (isTabSurface() ? window.matchMedia(SPLIT_VIEW_QUERY) : null));
    const [split, setSplit] = useState(Boolean(query?.matches));
    useEffect(() => {
        const follow = () => setSplit(Boolean(query?.matches));
        query?.addEventListener('change', follow);
        return () => query?.removeEventListener('change', follow);
    }, [query]);
    return split;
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
