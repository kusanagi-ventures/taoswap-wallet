import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const DEFAULT_STANDALONE_PORT = 4173;
const LOOPBACK_HOST = '127.0.0.1';
const TESTBED_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const STATIC_FILES = new Map([
    ['/', { file: 'dapp-page.html', contentType: 'text/html; charset=utf-8' }],
    ['/index.html', { file: 'dapp-page.html', contentType: 'text/html; charset=utf-8' }],
    ['/dapp-page.css', { file: 'dapp-page.css', contentType: 'text/css; charset=utf-8' }],
    ['/dapp-page.js', { file: 'dapp-page.js', contentType: 'text/javascript; charset=utf-8' }],
]);

interface DappServerOptions {
    port?: number;
}

function parseStandalonePort(raw: string | undefined): number {
    if (raw === undefined || raw === '') return DEFAULT_STANDALONE_PORT;
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        throw new Error('DAPP_SERVER_PORT must be an integer between 1 and 65535.');
    }
    return port;
}

export class DappServer {
    private readonly requestedPort: number;
    private server: http.Server | null = null;
    private port: number | null = null;

    constructor(options: DappServerOptions = {}) {
        this.requestedPort = options.port ?? 0;
    }

    get origin(): string {
        if (this.port === null) throw new Error('dApp server has not started.');
        return `http://${LOOPBACK_HOST}:${this.port}`;
    }

    async start(): Promise<void> {
        if (this.server) throw new Error('dApp server is already running.');
        this.server = http.createServer((request, response) => {
            const pathname = new URL(request.url ?? '/', `http://${LOOPBACK_HOST}`).pathname;
            if (pathname === '/favicon.ico') {
                response.writeHead(204).end();
                return;
            }
            if (pathname === '/health') {
                response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
                response.end('{"ok":true}');
                return;
            }
            const asset = STATIC_FILES.get(pathname);
            if (!asset) {
                response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
                return;
            }
            response.writeHead(200, {
                'content-type': asset.contentType,
                'cache-control': 'no-store',
            });
            response.end(fs.readFileSync(path.resolve(TESTBED_DIRECTORY, asset.file)));
        });
        try {
            await new Promise<void>((resolve, reject) => {
                this.server!.once('error', reject);
                this.server!.listen(this.requestedPort, LOOPBACK_HOST, () => resolve());
            });
        } catch (error) {
            this.server = null;
            throw error;
        }
        const address = this.server.address();
        if (!address || typeof address === 'string') throw new Error('dApp server did not bind a TCP port.');
        this.port = address.port;
    }

    async stop(): Promise<void> {
        const server = this.server;
        this.server = null;
        this.port = null;
        if (!server) return;
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
}

async function runStandalone(): Promise<void> {
    const server = new DappServer({ port: parseStandalonePort(process.env.DAPP_SERVER_PORT) });
    await server.start();
    console.log(`[tao-wallet:test-dapp] ${server.origin}`);
    console.log('[tao-wallet:test-dapp] Press Ctrl+C to stop.');

    const stop = async () => {
        await server.stop();
        process.exitCode = 0;
    };
    process.once('SIGINT', () => void stop());
    process.once('SIGTERM', () => void stop());
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
    void runStandalone().catch((error) => {
        console.error('[tao-wallet:test-dapp] Failed to start.', error);
        process.exitCode = 1;
    });
}
