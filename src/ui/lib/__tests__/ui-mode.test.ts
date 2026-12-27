/**
 * Unit tests for ui-mode helpers.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POPUP_UI_PATH, SIDEPANEL_UI_PATH, TAB_UI_PATH } from '../../../shared/constants';

const { sendMessageMock, debugMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    debugMock: vi.fn(),
}));

vi.mock('../api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../shared/logger', () => ({
    debug: (...args: unknown[]) => debugMock(...args),
    errDetail: (error: unknown) => error,
}));

function stubChrome(overrides: Record<string, unknown> = {}) {
    const chromeMock = {
        windows: {
            WINDOW_ID_CURRENT: -2,
            getCurrent: vi.fn(async () => ({ id: 42 })),
        },
        storage: {
            local: {
                get: vi.fn(async () => ({ ui_mode: 'popup' })),
                set: vi.fn(async () => undefined),
            },
        },
        sidePanel: {
            open: vi.fn(async () => undefined),
            close: vi.fn(async () => undefined),
            setPanelBehavior: vi.fn(async () => undefined),
        },
        action: {
            setPopup: vi.fn(async () => undefined),
            openPopup: vi.fn(async () => undefined),
        },
        ...overrides,
    };
    vi.stubGlobal('chrome', chromeMock);
    return chromeMock as typeof chromeMock & {
        storage: { local: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> } };
        windows: { WINDOW_ID_CURRENT: number; getCurrent: ReturnType<typeof vi.fn> };
        sidePanel: {
            open: ReturnType<typeof vi.fn>;
            close: ReturnType<typeof vi.fn>;
            setPanelBehavior: ReturnType<typeof vi.fn>;
        };
        action: { setPopup: ReturnType<typeof vi.fn>; openPopup: ReturnType<typeof vi.fn> };
    };
}

async function loadUiModeModule() {
    vi.resetModules();
    return import('../ui-mode');
}

describe('ui-mode helpers', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        debugMock.mockReset();
        vi.useFakeTimers();
        window.history.replaceState(null, '', `/${POPUP_UI_PATH}`);
        vi.spyOn(window, 'close').mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('reads the persisted side panel mode from chrome storage', async () => {
        const chromeMock = stubChrome();
        chromeMock.storage.local.get.mockResolvedValue({ ui_mode: 'sidepanel' });
        const { readUiMode } = await loadUiModeModule();

        await expect(readUiMode()).resolves.toBe('sidepanel');
    });

    it('lets the background apply side panel mode before opening the panel', async () => {
        const calls: string[] = [];
        const chromeMock = stubChrome();
        chromeMock.sidePanel.open.mockImplementation(async () => {
            calls.push('openSidePanel');
        });
        sendMessageMock.mockImplementation(async (_action: string, payload: { mode: string }) => {
            calls.push(`applyInBackground:${payload.mode}`);
            return { mode: payload.mode };
        });
        const { switchUiMode } = await loadUiModeModule();

        await expect(switchUiMode('sidepanel')).resolves.toEqual({ mode: 'sidepanel', immediateOpen: true });

        // The panel must open into a mode the browser already has, or the icon and the stored
        // preference end up pointing at different surfaces.
        expect(calls).toEqual(['applyInBackground:sidepanel', 'openSidePanel']);
        expect(chromeMock.sidePanel.open).toHaveBeenCalledWith({ windowId: -2 });
        expect(sendMessageMock).toHaveBeenCalledWith('set_ui_mode', { mode: 'sidepanel' });
        vi.runOnlyPendingTimers();
        expect(window.close).toHaveBeenCalledTimes(1);
    });

    it('leaves the stored mode and the toolbar settings to the background', async () => {
        const chromeMock = stubChrome();
        sendMessageMock.mockResolvedValue({ mode: 'sidepanel' });
        const { switchUiMode } = await loadUiModeModule();

        await switchUiMode('sidepanel');

        // Three owners of these settings is what let them disagree. The page keeps only `setPopup`
        // on the popup handoff, where the click cannot survive a round trip, and never uses it here.
        expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
        expect(chromeMock.action.setPopup).not.toHaveBeenCalled();
        expect(chromeMock.sidePanel.setPanelBehavior).not.toHaveBeenCalled();
    });

    it('still persists side panel mode when immediate side panel open fails', async () => {
        const chromeMock = stubChrome();
        chromeMock.sidePanel.open.mockRejectedValue(new Error('gesture expired'));
        sendMessageMock.mockResolvedValue({ mode: 'sidepanel' });
        const { switchUiMode } = await loadUiModeModule();

        await expect(switchUiMode('sidepanel')).resolves.toEqual({ mode: 'sidepanel', immediateOpen: false });

        expect(sendMessageMock).toHaveBeenCalledWith('set_ui_mode', { mode: 'sidepanel' });
        expect(debugMock).toHaveBeenCalledWith('[ui-mode]', 'open side panel failed', expect.any(Error));
    });

    it('hands the whole popup handoff to the background', async () => {
        const chromeMock = stubChrome();
        window.history.replaceState(null, '', `/${SIDEPANEL_UI_PATH}`);
        sendMessageMock.mockResolvedValue({ mode: 'popup' });
        const { switchUiMode } = await loadUiModeModule();

        await expect(switchUiMode('popup')).resolves.toEqual({ mode: 'popup', immediateOpen: true });

        expect(sendMessageMock).toHaveBeenCalledWith('set_ui_mode', { mode: 'popup', handoffToPopup: true });
        // Neither order works from this page, so it does neither and the background sequences both.
        expect(chromeMock.sidePanel.close).not.toHaveBeenCalled();
        expect(chromeMock.action.openPopup).not.toHaveBeenCalled();
        expect(chromeMock.action.setPopup).not.toHaveBeenCalled();
        expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
        vi.runOnlyPendingTimers();
        expect(window.close).not.toHaveBeenCalled();
    });

    describe('the full view', () => {
        const url = `chrome-extension://x/${TAB_UI_PATH}`;
        const stubTabs = (open: unknown[] = []) => {
            const tabs = {
                query: vi.fn(async () => open),
                create: vi.fn(async () => ({ id: 1 })),
                update: vi.fn(async () => ({})),
                getCurrent: vi.fn(async () => ({ id: 9 })),
            };
            stubChrome({
                runtime: { getURL: (path: string) => `chrome-extension://x/${path}` },
                windows: { WINDOW_ID_CURRENT: -2, update: vi.fn(async () => ({})) },
                tabs,
            });
            return tabs;
        };

        it.each([POPUP_UI_PATH, SIDEPANEL_UI_PATH])('takes the place of %s', async (path) => {
            window.history.replaceState(null, '', `/${path}`);
            const tabs = stubTabs();
            const { openFullView } = await loadUiModeModule();
            await openFullView();
            expect(tabs.create).toHaveBeenCalledWith({ url, active: true });
            expect(window.close).toHaveBeenCalledOnce();
        });

        it('loads again the tab the wallet already has, for the account chosen here', async () => {
            const tabs = stubTabs([{ id: 3, windowId: 2, url: `${url}?screen=settings` }]);
            const { openFullView } = await loadUiModeModule();
            await openFullView();
            expect(tabs.query).toHaveBeenCalledWith({ url: `${url}*` });
            expect(tabs.update).toHaveBeenCalledWith(3, { active: true, url });
            expect(tabs.create).not.toHaveBeenCalled();
            expect(window.close).toHaveBeenCalledOnce();
        });

        it('leaves the window open when no tab could be', async () => {
            const tabs = stubTabs();
            tabs.create.mockRejectedValue(new Error('no window'));
            const { openFullView } = await loadUiModeModule();
            await openFullView();
            expect(window.close).not.toHaveBeenCalled();
        });

        it('is what the pages it opens lead back to, and a popup is not', async () => {
            stubTabs();
            const { walletTabId } = await loadUiModeModule();
            await expect(walletTabId()).resolves.toBeNull();
            window.history.replaceState(null, '', `/${TAB_UI_PATH}`);
            await expect(walletTabId()).resolves.toBe(9);
        });
    });

    it('changes nothing at all when the background refuses the new mode', async () => {
        const chromeMock = stubChrome();
        chromeMock.storage.local.get.mockResolvedValue({ ui_mode: 'popup' });
        sendMessageMock.mockRejectedValue(new Error('persist failed'));
        const { switchUiMode } = await loadUiModeModule();

        await expect(switchUiMode('sidepanel')).rejects.toThrow('persist failed');

        // A failed switch used to need a rollback, which could only undo half of what it had done.
        // Now nothing moves before the background succeeds, so there is nothing to roll back.
        expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
        expect(chromeMock.sidePanel.open).not.toHaveBeenCalled();
    });
});
