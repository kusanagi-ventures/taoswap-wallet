/**
 * Instance scoping of the content-script bridge
 * (src/content-script/__tests__/instance-scoping.test.ts).
 *
 * The content script must forward only requests stamped with its own
 * extension id: answering another copy's requests races that copy's content
 * script and surfaces the wrong wallet's state to the page.
 */
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MY_ID = 'a'.repeat(32);
const OTHER_ID = 'b'.repeat(32);

type ChromeStub = {
    runtime: {
        id: string;
        getURL: (path: string) => string;
        sendMessage: ReturnType<typeof vi.fn>;
    };
};

function dispatchRequest(extId: string | undefined): void {
    window.dispatchEvent(
        new MessageEvent('message', {
            source: window,
            origin: window.location.origin,
            data: {
                source: 'tao-wallet:inpage',
                target: 'tao-wallet:content',
                id: `msg_${'0'.repeat(24)}`,
                ...(extId ? { extId } : {}),
                method: 'wallet_getAccounts',
            },
        }),
    );
}

async function flushMicrotasks(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('content-script instance scoping', () => {
    let chromeStub: ChromeStub;

    beforeEach(async () => {
        vi.resetModules();
        chromeStub = {
            runtime: {
                id: MY_ID,
                getURL: (path: string) => `chrome-extension://${MY_ID}/${path}`,
                sendMessage: vi.fn().mockResolvedValue({ ok: true, data: { status: 'approved', result: [] } }),
            },
        };
        (globalThis as { chrome?: unknown }).chrome = chromeStub;
        await import('../index');
    });

    afterEach(() => {
        delete (globalThis as { chrome?: unknown }).chrome;
    });

    it('forwards requests stamped with its own extension id', async () => {
        dispatchRequest(MY_ID);
        await flushMicrotasks();
        expect(chromeStub.runtime.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('ignores requests addressed to another extension instance', async () => {
        dispatchRequest(OTHER_ID);
        await flushMicrotasks();
        expect(chromeStub.runtime.sendMessage).not.toHaveBeenCalled();
    });

    it('ignores legacy requests without an extension id', async () => {
        dispatchRequest(undefined);
        await flushMicrotasks();
        expect(chromeStub.runtime.sendMessage).not.toHaveBeenCalled();
    });

    it('stamps its own id on responses back to the page', async () => {
        const posted: unknown[] = [];
        vi.spyOn(window, 'postMessage').mockImplementation(((message: unknown) => {
            posted.push(message);
        }) as typeof window.postMessage);

        dispatchRequest(MY_ID);
        await flushMicrotasks();

        const response = posted.find((m) => (m as { source?: string }).source === 'tao-wallet:content') as
            { extId?: string } | undefined;
        expect(response).toBeDefined();
        expect(response?.extId).toBe(MY_ID);
    });
});
