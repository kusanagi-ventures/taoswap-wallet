/**
 * Unit tests for openOrFocusTab (src/ui/lib/__tests__/tabs.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { webextMock, debugMock } = vi.hoisted(() => ({
    webextMock: {
        tabs: { query: vi.fn(), update: vi.fn(), create: vi.fn() },
        windows: { update: vi.fn() },
    },
    debugMock: vi.fn(),
}));

vi.mock('../../../platform/browser', () => ({ webext: webextMock }));
vi.mock('../../../shared/logger', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../shared/logger')>();
    return { ...actual, debug: debugMock };
});

import { openOrFocusTab } from '../tabs';

beforeEach(() => {
    vi.clearAllMocks();
    webextMock.tabs.query.mockResolvedValue([]);
    webextMock.tabs.update.mockResolvedValue({});
    webextMock.tabs.create.mockResolvedValue({ id: 1 });
    webextMock.windows.update.mockResolvedValue({});
});

describe('openOrFocusTab', () => {
    it('focuses an existing tab without navigating when navigateOnReuse is false', async () => {
        const url = 'chrome-extension://x/ui/ledger-auth/index.html';
        webextMock.tabs.query.mockResolvedValue([{ id: 7, windowId: 3, url }]);

        await openOrFocusTab({ url });

        expect(webextMock.tabs.query).toHaveBeenCalledWith({ url });
        expect(webextMock.tabs.update).toHaveBeenCalledWith(7, { active: true });
        expect(webextMock.windows.update).toHaveBeenCalledWith(3, { focused: true });
        expect(webextMock.tabs.create).not.toHaveBeenCalled();
    });

    it('re-navigates an existing tab to the new url when navigateOnReuse is true', async () => {
        const matchUrl = ['https://taoswap.org/subnets', 'https://taoswap.org/subnets?*'];
        webextMock.tabs.query.mockResolvedValue([{ id: 7, windowId: 3, url: 'https://taoswap.org/subnets?q=old' }]);

        await openOrFocusTab({ url: 'https://taoswap.org/subnets?q=new', matchUrl, navigateOnReuse: true });

        expect(webextMock.tabs.query).toHaveBeenCalledWith({ url: matchUrl });
        expect(webextMock.tabs.update).toHaveBeenCalledWith(7, {
            active: true,
            url: 'https://taoswap.org/subnets?q=new',
        });
        expect(webextMock.windows.update).toHaveBeenCalledWith(3, { focused: true });
        expect(webextMock.tabs.create).not.toHaveBeenCalled();
    });

    it('creates a new tab when no existing tab matches', async () => {
        webextMock.tabs.query.mockResolvedValue([]);

        await expect(openOrFocusTab({ url: 'https://taoswap.org/subnets?q=x' })).resolves.toBe(true);

        expect(webextMock.tabs.create).toHaveBeenCalledWith({ url: 'https://taoswap.org/subnets?q=x', active: true });
        expect(webextMock.tabs.update).not.toHaveBeenCalled();
        expect(webextMock.windows.update).not.toHaveBeenCalled();
    });

    it('defaults the match query to url when matchUrl is not provided', async () => {
        await openOrFocusTab({ url: 'https://example.com/page' });
        expect(webextMock.tabs.query).toHaveBeenCalledWith({ url: 'https://example.com/page' });
    });

    it('does not focus the window when focusWindow is false', async () => {
        webextMock.tabs.query.mockResolvedValue([{ id: 5, windowId: 9, url: 'https://example.com/x' }]);

        await openOrFocusTab({ url: 'https://example.com/x', focusWindow: false });

        expect(webextMock.tabs.update).toHaveBeenCalledWith(5, { active: true });
        expect(webextMock.windows.update).not.toHaveBeenCalled();
    });

    it('creates a new tab when the matched tab has no id', async () => {
        webextMock.tabs.query.mockResolvedValue([{ url: 'https://example.com/x' }]);

        await openOrFocusTab({ url: 'https://example.com/x' });

        expect(webextMock.tabs.update).not.toHaveBeenCalled();
        expect(webextMock.tabs.create).toHaveBeenCalledWith({ url: 'https://example.com/x', active: true });
    });

    it('focuses a reused tab without a windowId and does not create', async () => {
        webextMock.tabs.query.mockResolvedValue([{ id: 2 }]);

        await openOrFocusTab({ url: 'https://example.com/x' });

        expect(webextMock.tabs.update).toHaveBeenCalledWith(2, { active: true });
        expect(webextMock.windows.update).not.toHaveBeenCalled();
        expect(webextMock.tabs.create).not.toHaveBeenCalled();
    });

    it('logs and falls back to create when the query fails', async () => {
        webextMock.tabs.query.mockRejectedValue(new Error('restricted'));

        await openOrFocusTab({ url: 'https://example.com/x' });

        expect(debugMock).toHaveBeenCalledWith('[tabs]', 'query or focus existing tab failed', 'restricted');
        expect(webextMock.tabs.create).toHaveBeenCalledWith({ url: 'https://example.com/x', active: true });
    });

    it('logs and falls back to create when focusing a reused tab fails', async () => {
        webextMock.tabs.query.mockResolvedValue([{ id: 7, windowId: 3, url: 'https://example.com/x' }]);
        webextMock.tabs.update.mockRejectedValue(new Error('update failed'));

        await openOrFocusTab({ url: 'https://example.com/x' });

        expect(debugMock).toHaveBeenCalledWith('[tabs]', 'query or focus existing tab failed', 'update failed');
        expect(webextMock.tabs.create).toHaveBeenCalledWith({ url: 'https://example.com/x', active: true });
    });

    it('logs and does not reject when tab creation fails', async () => {
        webextMock.tabs.query.mockResolvedValue([]);
        webextMock.tabs.create.mockRejectedValue(new Error('boom'));

        await expect(openOrFocusTab({ url: 'https://example.com/x' })).resolves.toBe(false);

        expect(debugMock).toHaveBeenCalledWith('[tabs]', 'create tab failed', 'boom');
    });

    describe('for a page that leads back once done', () => {
        const url = 'chrome-extension://x/ui/ledger-auth/index.html';

        it('names the tab it leads to, and none for a popup', async () => {
            await openOrFocusTab({ url, openerTabId: 4 });
            expect(webextMock.tabs.create).toHaveBeenLastCalledWith({ url, active: true, openerTabId: 4 });
            await openOrFocusTab({ url, openerTabId: null });
            expect(webextMock.tabs.create).toHaveBeenLastCalledWith({ url, active: true });
        });

        it.each([
            ['the popup, opened by it', undefined, null, true],
            ['the same tab', 4, 4, true],
            ['the popup, opened by the wallet tab', 4, null, false],
            ['the wallet tab, opened by the popup', undefined, 4, false],
        ])('asked again by %s', async (_from, opener, openerTabId, isReused) => {
            webextMock.tabs.query.mockResolvedValue([{ id: 7, windowId: 3, url, openerTabId: opener }]);
            await expect(openOrFocusTab({ url, openerTabId })).resolves.toBe(true);
            expect(webextMock.tabs.update).toHaveBeenCalledTimes(isReused ? 1 : 0);
            expect(webextMock.tabs.create).toHaveBeenCalledTimes(isReused ? 0 : 1);
        });
    });

    it('reuses any other page whatever opened it', async () => {
        webextMock.tabs.query.mockResolvedValue([{ id: 7, windowId: 3, url: 'https://taoswap.org/', openerTabId: 2 }]);
        await openOrFocusTab({ url: 'https://taoswap.org/' });
        expect(webextMock.tabs.update).toHaveBeenCalledWith(7, { active: true });
    });

    it('logs failures under the caller-provided logTag', async () => {
        webextMock.tabs.query.mockRejectedValue(new Error('restricted'));

        await openOrFocusTab({ url: 'https://example.com/x', logTag: '[ledger]' });

        expect(debugMock).toHaveBeenCalledWith('[ledger]', 'query or focus existing tab failed', 'restricted');
    });
});
