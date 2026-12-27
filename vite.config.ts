/**
 * Vite build for MV3: service worker, HTML entries (popup, approval, ledger-auth, webauthn, sidepanel,
 * vault-scan, operation-details),
 * Buffer inject for polkadot libs, `src` as root.
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import inject from '@rollup/plugin-inject';

const ROOT_DIR = __dirname;
const SRC_DIR = path.resolve(ROOT_DIR, 'src');
const pkg = JSON.parse(readFileSync(path.resolve(ROOT_DIR, 'package.json'), 'utf-8'));

function mlkemBrowserCryptoPlugin(): Plugin {
    return {
        name: 'mlkem-browser-crypto',
        transform(code: string, id: string) {
            if (!id.endsWith('/node_modules/mlkem/esm/src/utils.js')) return null;

            const loadCryptoSource = `export async function loadCrypto() {
    if (typeof dntShim.dntGlobalThis !== "undefined" && globalThis.crypto !== undefined) {
        // Browsers, Node.js >= v19, Cloudflare Workers, Bun, etc.
        return globalThis.crypto;
    }
    // Node.js <= v18
    try {
        // @ts-ignore: to ignore "crypto"
        const { webcrypto } = await import("crypto"); // node:crypto
        return webcrypto;
    }
    catch (_e) {
        throw new Error("failed to load Crypto");
    }
}`;

            const loadCryptoReplacement = `export async function loadCrypto() {
    if (typeof globalThis !== "undefined" && globalThis.crypto !== undefined) {
        return globalThis.crypto;
    }
    throw new Error("WebCrypto is not available.");
}`;

            if (!code.includes(loadCryptoSource)) {
                this.error('mlkem loadCrypto implementation changed; review the browser crypto patch.');
            }

            return {
                code: code.replace(loadCryptoSource, loadCryptoReplacement),
                map: null,
            };
        },
    };
}

export default defineConfig(({ mode }) => ({
    plugins: [preact({ prefreshEnabled: false, devtoolsInProd: false }), mlkemBrowserCryptoPlugin()],
    define: {
        __APP_VERSION__: JSON.stringify(pkg.version),
    },
    root: SRC_DIR,
    resolve: {
        alias: {
            '@': SRC_DIR,
        },
    },
    build: {
        modulePreload: false,
        target: 'es2022',
        outDir: path.resolve(ROOT_DIR, 'dist', mode),
        emptyOutDir: true,
        sourcemap: mode === 'development',
        rollupOptions: {
            plugins: [
                inject({
                    Buffer: ['buffer', 'Buffer'],
                }),
            ],
            input: {
                background: path.resolve(SRC_DIR, 'background/entry.ts'),
                'ui/popup/index': path.resolve(SRC_DIR, 'ui/popup/index.html'),
                'ui/approval/index': path.resolve(SRC_DIR, 'ui/approval/index.html'),
                'ui/ledger-auth/index': path.resolve(SRC_DIR, 'ui/ledger-auth/index.html'),
                'ui/webauthn/index': path.resolve(SRC_DIR, 'ui/webauthn/index.html'),
                'ui/sidepanel/index': path.resolve(SRC_DIR, 'ui/sidepanel/index.html'),
                'ui/tab/index': path.resolve(SRC_DIR, 'ui/tab/index.html'),
                'ui/vault-scan/index': path.resolve(SRC_DIR, 'ui/vault-scan/index.html'),
                'ui/operation-details/index': path.resolve(SRC_DIR, 'ui/operation-details/index.html'),
            },
            output: {
                entryFileNames: (chunk) => {
                    if (chunk.name === 'background') return 'background.js';
                    return 'assets/[name]-[hash].js';
                },
                chunkFileNames: 'assets/chunks/[name]-[hash].js',
                assetFileNames: 'assets/[name]-[hash][extname]',
            },
        },
    },
}));
