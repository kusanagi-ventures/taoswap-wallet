/**
 * One-shot auth-tab return routing for side panel surfaces.
 */
import type { PendingReturnRoute, ReturnToPopupScreenName } from '../../../shared/messages';
import { PENDING_RETURN_ROUTE_TTL_MS, SESSION_KEYS } from '../../../shared/constants';
import { getSessionStorageValue, removeSessionStorageValue } from '../../../platform/storage';
import { debug, errDetail } from '../../../shared/logger';

function isSidePanelSurface(): boolean {
    return typeof document !== 'undefined' && document.documentElement.dataset.uiMode === 'sidepanel';
}

function isReturnScreen(value: unknown): value is ReturnToPopupScreenName {
    return value === 'account-ledger' || value === 'account-vault';
}

function isPendingReturnRoute(value: unknown): value is PendingReturnRoute {
    const route = value as PendingReturnRoute | null;
    return (
        !!route &&
        isReturnScreen(route.screen) &&
        typeof route.windowId === 'number' &&
        typeof route.createdAtMs === 'number'
    );
}

async function getCurrentWindowId(): Promise<number | null> {
    try {
        const currentWindow = await chrome.windows.getCurrent();
        return currentWindow.id ?? null;
    } catch (err) {
        debug('[pending-return-route]', 'get current window failed', errDetail(err));
        return null;
    }
}

export async function consumePendingReturnRoute(nowMs = Date.now()): Promise<ReturnToPopupScreenName | null> {
    if (!isSidePanelSurface()) return null;

    const route = await getSessionStorageValue<PendingReturnRoute>(SESSION_KEYS.pendingReturnRoute);
    if (!isPendingReturnRoute(route)) return null;

    const currentWindowId = await getCurrentWindowId();
    const isStale = nowMs - route.createdAtMs > PENDING_RETURN_ROUTE_TTL_MS;
    if (isStale || currentWindowId === route.windowId) {
        await removeSessionStorageValue(SESSION_KEYS.pendingReturnRoute);
    }

    if (isStale || currentWindowId !== route.windowId) return null;
    return route.screen;
}

export function subscribeToPendingReturnRoute(onRoute: (screen: ReturnToPopupScreenName) => void): () => void {
    if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return () => undefined;

    const listener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string): void => {
        if (areaName !== 'session' || !changes[SESSION_KEYS.pendingReturnRoute]) return;
        void consumePendingReturnRoute()
            .then((screen) => {
                if (screen) onRoute(screen);
            })
            .catch((err) => {
                debug('[pending-return-route]', 'consume pending route failed', errDetail(err));
            });
    };

    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
}
