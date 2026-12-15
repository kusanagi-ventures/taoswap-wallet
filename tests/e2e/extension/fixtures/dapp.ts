import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Minimal dApp host for bridge tests. Serves one page over plain HTTP on
 * 127.0.0.1 so the content script injects the provider exactly as it does
 * for the real dashboard. The page talks to `window.injectedWeb3` directly
 * (no @polkadot/extension-dapp), mirroring the fleet dashboard bridge.
 */
export interface DappServer {
    url: string;
    close(): Promise<void>;
}

const DAPP_PAGE = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>bridge-e2e</title></head>
<body>
<script>
const KEY = 'taoswap-wallet';

function waitInjected(ms = 3000) {
    return new Promise((resolve) => {
        const has = () => window.injectedWeb3 && window.injectedWeb3[KEY];
        if (has()) return resolve(true);
        const done = () => {
            window.removeEventListener('wallet#initialized', done);
            resolve(Boolean(has()));
        };
        window.addEventListener('wallet#initialized', done);
        setTimeout(done, ms);
    });
}

// Fresh handshake on every call — the pre-fix dashboard behavior.
async function enableFresh(appName) {
    const provider = window.injectedWeb3[KEY];
    const connect = provider.enable || provider.connect;
    const ext = await connect.call(provider, appName || 'bridge-e2e');
    if (!ext || !ext.accounts || !ext.accounts.get) throw new Error('Wallet returned an invalid extension API.');
    const accounts = await ext.accounts.get();
    return { ext, accounts };
}

window.bridge = {
    waitInjected,
    async enableAndList(appName) {
        const { accounts } = await enableFresh(appName);
        return accounts;
    },
    async enableStorm(times) {
        const out = [];
        for (let i = 0; i < times; i++) {
            const { accounts } = await enableFresh('bridge-e2e-storm');
            out.push(accounts.length);
        }
        return out;
    },
    async signRaw(address, dataHex) {
        const { ext, accounts } = await enableFresh('bridge-e2e-sign');
        if (!accounts.some((a) => a.address === address)) throw new Error('Account not connected.');
        return ext.signer.signRaw({ address, data: dataHex, type: 'bytes' });
    },
    listProviders() {
        return Object.keys(window.injectedWeb3 || {});
    },
    // Fleet-dashboard collectAccounts(): walk every injector, gather accounts
    // and per-provider errors instead of failing on the first one.
    async collectAll(appName) {
        const out = { accounts: [], errors: {} };
        for (const key of Object.keys(window.injectedWeb3 || {})) {
            try {
                const provider = window.injectedWeb3[key];
                const connect = provider.enable || provider.connect;
                const ext = await connect.call(provider, appName || 'bridge-e2e');
                const accounts = await ext.accounts.get();
                accounts.forEach((a) => out.accounts.push({ ...a, _key: key }));
            } catch (e) {
                out.errors[key] = e && e.message ? e.message : String(e);
            }
        }
        return out;
    },
};
</script>
</body>
</html>`;

export async function startDappServer(): Promise<DappServer> {
    const server = http.createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(DAPP_PAGE);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    return {
        url: `http://127.0.0.1:${port}/`,
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((err) => (err ? reject(err) : resolve()));
                // The page keeps keep-alive sockets open; close() alone would hang.
                server.closeAllConnections();
            }),
    };
}
