/**
 * Popup/sidepanel helper: open a URL in a browser tab, reusing an already-open
 * tab when one matches instead of spawning duplicates. Single source of truth
 * for tab open-or-focus behavior across the wallet UI.
 */
import { debug, errDetail } from '../../shared/logger';

export interface OpenOrFocusTabOptions {
    /** URL to navigate to when creating, and when re-navigating a reused tab. */
    url: string;
    /**
     * Match pattern(s) used to find an existing tab. Defaults to `url`. Pass a
     * broader pattern (e.g. path + `?*`) to reuse a tab across query strings.
     */
    matchUrl?: string | readonly string[];
    /** Focus the reused tab's window. Defaults to true. */
    focusWindow?: boolean;
    /** Re-navigate a reused tab to `url`. Defaults to false (focus only). */
    navigateOnReuse?: boolean;
    /** Verbose-log tag for diagnostics, matching the caller's context. Defaults to `[tabs]`. */
    logTag?: string;
}

/**
 * Focuses an existing tab matching `matchUrl` (or `url`) if present, otherwise
 * creates a new one. Never rejects: query/create failures are logged via
 * verbose logging so opening a tab cannot break the calling flow.
 */
export async function openOrFocusTab(options: OpenOrFocusTabOptions): Promise<boolean> {
    const { url, matchUrl, focusWindow = true, navigateOnReuse = false, logTag = '[tabs]' } = options;
    const { webext } = await import('../../platform/browser');

    try {
        const tabs = await webext.tabs.query({ url: matchUrl ?? url });
        const existing = tabs[0];
        if (existing?.id != null) {
            await webext.tabs.update(existing.id, { active: true, ...(navigateOnReuse ? { url } : {}) });
            if (focusWindow && existing.windowId != null) {
                await webext.windows.update(existing.windowId, { focused: true });
            }
            return true;
        }
    } catch (err) {
        debug(logTag, 'query or focus existing tab failed', errDetail(err));
        // query may fail in restricted contexts; fall through to create
    }

    try {
        await webext.tabs.create({ url, active: true });
        return true;
    } catch (err) {
        debug(logTag, 'create tab failed', errDetail(err));
        return false;
    }
}
