/**
 * Unit tests for browser platform boundary.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('platform browser wrapper', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    it('does not throw at import time when Chrome extension API is unavailable', async () => {
        vi.stubGlobal('chrome', undefined);
        vi.resetModules();

        const mod = await import('../browser');

        expect(mod.webext).toBeUndefined();
    });

    it('exports the Chrome extension API object when it is available', async () => {
        const chromeApi = { runtime: { id: 'extension-id' } };
        vi.stubGlobal('chrome', chromeApi);
        vi.resetModules();

        const mod = await import('../browser');

        expect(mod.webext).toBe(chromeApi);
    });
});
