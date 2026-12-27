/**
 * Unit tests for returning from extension auth pages to popup screens.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { debugMock, sendMessageMock, webextMock } = vi.hoisted(() => ({
    debugMock: vi.fn(),
    sendMessageMock: vi.fn(),
    webextMock: {
        storage: {
            local: {
                get: vi.fn(),
            },
            session: {
                set: vi.fn(),
                remove: vi.fn(),
            },
        },
        runtime: { getURL: (path: string) => `chrome-extension://x/${path}` },
        tabs: { getCurrent: vi.fn(), get: vi.fn(), update: vi.fn(), remove: vi.fn() },
    },
}));

vi.mock('../api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../platform/browser', () => ({
    webext: webextMock,
}));

vi.mock('../../../shared/logger', () => ({
    debug: (...args: unknown[]) => debugMock(...args),
    errDetail: (error: unknown) => error,
}));

import { returnToExtensionPopupScreen } from '../extension-popup';

describe('extension-popup helpers', () => {
    beforeEach(() => {
        debugMock.mockReset();
        for (const call of Object.values(webextMock.tabs)) call.mockReset();
        sendMessageMock.mockReset();
        sendMessageMock.mockResolvedValue(undefined);
        webextMock.storage.local.get.mockReset();
        webextMock.storage.local.get.mockResolvedValue({ ui_mode: 'popup' });
        webextMock.storage.session.set.mockReset();
        webextMock.storage.session.set.mockResolvedValue(undefined);
        webextMock.storage.session.remove.mockReset();
        webextMock.storage.session.remove.mockResolvedValue(undefined);
        globalThis.chrome = {
            windows: { WINDOW_ID_CURRENT: -2, getCurrent: vi.fn(async () => ({ id: 7 })) },
            action: { setPopup: vi.fn(async () => undefined) },
            sidePanel: {
                setOptions: vi.fn(async () => undefined),
                setPanelBehavior: vi.fn(async () => undefined),
                open: vi.fn(async () => undefined),
            },
        } as unknown as typeof chrome;
    });

    it('goes back to the wallet tab that opened the page, and closes the page', async () => {
        webextMock.tabs.getCurrent.mockResolvedValue({ id: 5, openerTabId: 3 });
        webextMock.tabs.get.mockResolvedValue({
            id: 3,
            url: 'chrome-extension://x/ui/tab/index.html?screen=account-ledger',
        });

        await expect(returnToExtensionPopupScreen('account-ledger')).resolves.toBe(true);

        expect(webextMock.tabs.update).toHaveBeenCalledWith(3, { active: true });
        expect(webextMock.tabs.remove).toHaveBeenCalledWith(5);
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    it.each([
        ['a site', async () => ({ id: 3, url: 'https://taoswap.org/' })],
        ['a tab closed since', async () => Promise.reject(new Error('No tab with id: 3.'))],
    ])('opens the popup rather than go back to %s', async (_opener, get) => {
        webextMock.tabs.getCurrent.mockResolvedValue({ id: 5, openerTabId: 3 });
        webextMock.tabs.get.mockImplementation(get);

        await expect(returnToExtensionPopupScreen('account-ledger')).resolves.toBe(true);

        expect(webextMock.tabs.update).not.toHaveBeenCalled();
        expect(sendMessageMock).toHaveBeenCalledWith('return_to_popup_screen', expect.anything());
    });

    it('asks the background service worker to return to the requested popup screen', async () => {
        await expect(returnToExtensionPopupScreen('account-ledger')).resolves.toBe(true);

        expect(sendMessageMock).toHaveBeenCalledWith('return_to_popup_screen', {
            screen: 'account-ledger',
            sidePanelOpened: false,
        });
        expect(chrome.sidePanel.open).not.toHaveBeenCalled();
        expect(webextMock.storage.session.set).not.toHaveBeenCalled();
    });

    it('opens the default side panel and records a pending route before asking the background service worker to close the auth tab', async () => {
        const calls: string[] = [];
        webextMock.storage.local.get.mockResolvedValue({ ui_mode: 'sidepanel' });
        webextMock.storage.session.set.mockImplementation(async (items: Record<string, unknown>) => {
            calls.push(`session:${JSON.stringify(items)}`);
        });
        vi.mocked(chrome.sidePanel.open).mockImplementation(async ({ windowId }: { windowId?: number }) => {
            calls.push(`open:${windowId}`);
        });
        sendMessageMock.mockImplementation(async () => {
            calls.push('sendMessage');
        });

        await expect(returnToExtensionPopupScreen('account-vault')).resolves.toBe(true);

        expect(calls.slice(1)).toEqual(['open:7', 'sendMessage']);
        // The background applied these when side panel mode was stored and re-applies them on every
        // wake-up. A page writing them too is how the toolbar icon and the stored mode drifted apart.
        expect(chrome.action.setPopup).not.toHaveBeenCalled();
        expect(chrome.sidePanel.setOptions).not.toHaveBeenCalled();
        expect(chrome.sidePanel.setPanelBehavior).not.toHaveBeenCalled();
        expect(calls[0]).toContain('"screen":"account-vault"');
        expect(calls[0]).toContain('"windowId":7');
        expect(sendMessageMock).toHaveBeenCalledWith('return_to_popup_screen', {
            screen: 'account-vault',
            sidePanelOpened: true,
        });
    });

    it('still asks the background service worker to close the auth tab when direct side panel opening fails', async () => {
        webextMock.storage.local.get.mockResolvedValue({ ui_mode: 'sidepanel' });
        vi.mocked(chrome.sidePanel.open).mockRejectedValue(new Error('gesture expired'));

        await expect(returnToExtensionPopupScreen('account-ledger')).resolves.toBe(true);

        expect(sendMessageMock).toHaveBeenCalledWith('return_to_popup_screen', {
            screen: 'account-ledger',
            sidePanelOpened: false,
        });
        expect(webextMock.storage.session.remove).toHaveBeenCalledWith('tao_wallet_pending_return_route_v1');
        expect(debugMock).toHaveBeenCalledWith(
            '[extension-popup]',
            'open side panel from auth page failed',
            expect.any(Error),
        );
    });

    it('reports failure when the background service worker rejects the handoff', async () => {
        sendMessageMock.mockRejectedValue(new Error('popup unavailable'));

        await expect(returnToExtensionPopupScreen('account-vault')).resolves.toBe(false);

        expect(debugMock).toHaveBeenCalledWith('[extension-popup]', 'return to popup screen failed', expect.any(Error));
    });
});
