import fs from 'node:fs';
import path from 'node:path';
import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { STORAGE_KEYS } from '../../../../src/shared/storage-keys';
import {
    E2E_EXTENSION_VIEWPORT,
    E2E_POPUP_URL_PATH,
    E2E_SIDEPANEL_URL_PATH,
    E2E_TOUR_SEEN_LOCAL_STORAGE,
    EXTENSION_DIST_DIR,
    isEnabledEnv,
} from './config';

/**
 * The browser-side settings a toolbar icon click reads. Playwright cannot click the real icon, so
 * this is how a test checks which surface that click would open.
 */
export interface ToolbarIconTarget {
    popupPath: string;
    openPanelOnActionClick: boolean;
    sidePanelEnabled: boolean;
}

export interface ExtensionHarness {
    context: BrowserContext;
    serviceWorker: Worker;
    extensionId: string;
    serviceWorkerUrl(): Promise<string>;
    openPopup(screen?: string): Promise<Page>;
    openSidePanel(screen?: string): Promise<Page>;
    setUiMode(mode: 'popup' | 'sidepanel'): Promise<void>;
    getUiMode(): Promise<'popup' | 'sidepanel'>;
    getToolbarIconTarget(): Promise<ToolbarIconTarget>;
    getExtensionPageCount(): number;
    closeExtensionPages(except?: Page): Promise<void>;
    close(): Promise<void>;
}

async function getServiceWorker(context: BrowserContext): Promise<Worker> {
    const existing = context.serviceWorkers()[0];
    if (existing) return existing;
    return context.waitForEvent('serviceworker');
}

export async function launchExtension(userDataDir: string): Promise<ExtensionHarness> {
    const manifestPath = path.join(EXTENSION_DIST_DIR, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
        throw new Error(`Extension build is missing at ${EXTENSION_DIST_DIR}. Run yarn build:chromium first.`);
    }

    const context = await chromium.launchPersistentContext(userDataDir, {
        channel: 'chromium',
        headless: !isEnabledEnv(process.env.E2E_SHOW_BROWSER),
        viewport: E2E_EXTENSION_VIEWPORT,
        args: [
            `--disable-extensions-except=${EXTENSION_DIST_DIR}`,
            `--load-extension=${EXTENSION_DIST_DIR}`,
            '--no-first-run',
            '--no-default-browser-check',
        ],
    });

    await context.addInitScript((seenTours) => {
        if (window.location.protocol !== 'chrome-extension:') return;
        for (const [key, value] of Object.entries(seenTours as Record<string, string>)) {
            window.localStorage.setItem(key, value);
            window.localStorage.removeItem(`${key}_pending`);
        }
    }, E2E_TOUR_SEEN_LOCAL_STORAGE);

    const serviceWorker = await getServiceWorker(context);
    const extensionId = new URL(serviceWorker.url()).host;
    const setUiMode = async (mode: 'popup' | 'sidepanel'): Promise<void> => {
        const worker = await getServiceWorker(context);
        await worker.evaluate(({ key, nextMode }) => chrome.storage.local.set({ [key]: nextMode }), {
            key: STORAGE_KEYS.uiMode,
            nextMode: mode,
        });
    };
    const getUiMode = async (): Promise<'popup' | 'sidepanel'> => {
        const worker = await getServiceWorker(context);
        const stored = await worker.evaluate((key) => chrome.storage.local.get(key), STORAGE_KEYS.uiMode);
        return stored[STORAGE_KEYS.uiMode] === 'sidepanel' ? 'sidepanel' : 'popup';
    };
    const getToolbarIconTarget = async (): Promise<ToolbarIconTarget> => {
        const worker = await getServiceWorker(context);
        return worker.evaluate(async () => {
            const [popupPath, behavior, options] = await Promise.all([
                chrome.action.getPopup({}),
                chrome.sidePanel.getPanelBehavior(),
                chrome.sidePanel.getOptions({}),
            ]);
            return {
                popupPath,
                openPanelOnActionClick: behavior.openPanelOnActionClick === true,
                sidePanelEnabled: options.enabled === true,
            };
        });
    };
    const isExtensionPage = (page: Page): boolean => {
        try {
            const url = new URL(page.url());
            return url.protocol === 'chrome-extension:' && url.host === extensionId;
        } catch {
            return false;
        }
    };
    const closeExtensionPages = async (except?: Page): Promise<void> => {
        for (const page of context.pages()) {
            if (page === except || page.isClosed() || !isExtensionPage(page)) continue;
            await page.close().catch(() => undefined);
        }
    };

    return {
        context,
        serviceWorker,
        extensionId,
        async serviceWorkerUrl(): Promise<string> {
            return (await getServiceWorker(context)).url();
        },
        async openPopup(screen?: string): Promise<Page> {
            const page = await context.newPage();
            const url = new URL(`chrome-extension://${extensionId}${E2E_POPUP_URL_PATH}`);
            if (screen) url.searchParams.set('screen', screen);
            await page.goto(url.toString());
            await page.waitForLoadState('domcontentloaded');
            return page;
        },
        async openSidePanel(screen?: string): Promise<Page> {
            await setUiMode('sidepanel');
            const page = await context.newPage();
            const url = new URL(`chrome-extension://${extensionId}${E2E_SIDEPANEL_URL_PATH}`);
            if (screen) url.searchParams.set('screen', screen);
            await page.goto(url.toString());
            await page.waitForLoadState('domcontentloaded');
            return page;
        },
        setUiMode,
        getUiMode,
        getToolbarIconTarget,
        getExtensionPageCount(): number {
            return context.pages().filter((page) => !page.isClosed() && isExtensionPage(page)).length;
        },
        closeExtensionPages,
        async close(): Promise<void> {
            await context.close();
        },
    };
}
