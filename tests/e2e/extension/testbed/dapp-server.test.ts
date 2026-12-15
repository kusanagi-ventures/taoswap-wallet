import { afterEach, describe, expect, it } from 'vitest';
import { DappServer } from './dapp-server';

describe('DappServer', () => {
    let server: DappServer | null = null;

    afterEach(async () => {
        await server?.stop();
        server = null;
    });

    it('serves the interactive dApp and its assets on a dynamic loopback port', async () => {
        server = new DappServer();
        await server.start();

        const [page, script, stylesheet, health] = await Promise.all([
            fetch(server.origin),
            fetch(`${server.origin}/dapp-page.js`),
            fetch(`${server.origin}/dapp-page.css`),
            fetch(`${server.origin}/health`),
        ]);

        expect(page.headers.get('content-type')).toContain('text/html');
        expect(await page.text()).toContain('Taoswap E2E dApp');
        expect(script.headers.get('content-type')).toContain('text/javascript');
        expect(await script.text()).toContain('window.testDapp');
        expect(stylesheet.headers.get('content-type')).toContain('text/css');
        expect(await stylesheet.text()).toContain('.evidence-grid');
        await expect(health.json()).resolves.toEqual({ ok: true });
    });

    it('does not expose files outside the explicit asset map', async () => {
        server = new DappServer();
        await server.start();

        const response = await fetch(`${server.origin}/../package.json`);

        expect(response.status).toBe(404);
        await expect(response.text()).resolves.toBe('Not found');
    });
});
