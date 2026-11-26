/** Packaging/lifecycle acceptance for the production crypto loader under the production MV3 CSP. */
import { test, expect, chromium } from '@playwright/test';
import { build } from 'vite';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
test('bundled SDK WASM initializes once and recovers after MV3 worker restart', async ({}, testInfo) => {
    test.setTimeout(120_000);
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'tao-crypto-mv3-'));
    const extension = path.join(temporary, 'extension');
    try {
        await build({
            configFile: false,
            root,
            logLevel: 'error',
            build: {
                target: 'es2022',
                outDir: extension,
                rollupOptions: {
                    input: path.join(root, 'tests/e2e/extension/testbed/crypto-worker-entry.ts'),
                    output: { entryFileNames: 'background.js' },
                },
            },
        });
        const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest/manifest.base.json'), 'utf8'));
        await fs.writeFile(
            path.join(extension, 'manifest.json'),
            JSON.stringify({
                manifest_version: 3,
                name: 'TAO crypto lifecycle fixture',
                version: '0.0.0',
                background: { service_worker: 'background.js', type: 'module' },
                content_security_policy: manifest.content_security_policy,
            }),
        );
        await fs.writeFile(
            path.join(extension, 'fixture.html'),
            '<!doctype html><html><body>Crypto lifecycle fixture</body></html>',
        );
        const browser = await chromium.launchPersistentContext(path.join(temporary, 'profile'), {
            channel: 'chromium',
            headless: true,
            args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-first-run'],
        });
        try {
            const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent('serviceworker'));
            const extensionId = new URL(worker.url()).host;
            const page = await browser.newPage();
            await page.goto(`chrome-extension://${extensionId}/fixture.html`);
            const run = () =>
                page.evaluate(() => chrome.runtime.sendMessage({ type: 'crypto_fixture' })) as Promise<{
                    bootId: string;
                    sharedInitialization: boolean;
                    identities: string[];
                    initializationMs: number;
                    timings: Array<{ profile: string; deriveMs: number; signMs: number }>;
                    wasmBytesBefore: number;
                    wasmBytesAfter: number;
                    error?: string;
                }>;
            const first = await run();
            expect(first.error).toBeUndefined();
            expect(first.sharedInitialization).toBe(true);
            expect(first.identities).toHaveLength(8);
            expect((await run()).bootId).toBe(first.bootId);
            const cdp = await browser.newCDPSession(page);
            await cdp.send('ServiceWorker.enable');
            await cdp.send('ServiceWorker.stopAllWorkers');
            const restarted = await run();
            expect(restarted.error).toBeUndefined();
            expect(restarted.bootId).not.toBe(first.bootId);
            expect(restarted.sharedInitialization).toBe(true);
            expect(restarted.identities).toEqual(first.identities);
            const samples = [first, restarted];
            // Ten cold worker boots; no warm-up is discarded. Browser disk/compiled-code
            // caches remain enabled, so this is cold JS/WASM-instance startup, not cold OS I/O.
            for (let index = samples.length; index < 10; index++) {
                await cdp.send('ServiceWorker.stopAllWorkers');
                const sample = await run();
                expect(sample.error).toBeUndefined();
                expect(sample.identities).toEqual(first.identities);
                samples.push(sample);
            }
            const currentWorker = browser.serviceWorkers()[0];
            const workerTarget = await cdp.send('Target.getTargets');
            const target = workerTarget.targetInfos.find((item) => item.url === currentWorker.url());
            expect(target).toBeDefined();
            // Heap collection uses the worker's CDP target, not the unrelated fixture page.
            const session = await cdp.send('Target.attachToTarget', { targetId: target!.targetId, flatten: false });
            const heapReply = new Promise<string>((resolve) =>
                cdp.on('Target.receivedMessageFromTarget', (event) => {
                    if (event.sessionId === session.sessionId && JSON.parse(event.message).id === 1)
                        resolve(event.message);
                }),
            );
            await cdp.send('Target.sendMessageToTarget', {
                sessionId: session.sessionId,
                message: JSON.stringify({ id: 1, method: 'Runtime.getHeapUsage' }),
            });
            const heap = JSON.parse(await heapReply);
            expect(heap.error).toBeUndefined();
            const percentile = (values: number[], fraction: number) =>
                [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1];
            const summary = (values: number[]) => ({
                samples: values.length,
                medianMs: (percentile(values, 0.5) + percentile(values, 0.5 + 1 / values.length)) / 2,
                p95Ms: percentile(values, 0.95),
            });
            const measurements = {
                measuredAt: new Date().toISOString(),
                browser: browser.browser()?.version(),
                environment: {
                    platform: os.platform(),
                    architecture: os.arch(),
                    cpu: os.cpus()[0]?.model,
                    logicalCpus: os.cpus().length,
                },
                method: 'Ten fresh MV3 worker instances, identical public seed32 filled with byte41 in every sample (same-key repeatability, not a key distribution); one seed32 derive at generation 9007199254740993 (rotating) or zero (fixed), one 257-byte authorization per profile in fixed profile order per boot. Derive includes base and generation key creation. Sign excludes verification/free. No process-memory or baseline-browser measurement. Nearest-rank p95 of ten is the maximum observed sample, not a worst-case bound. No performance budget.',
                initialization: summary(samples.map((sample) => sample.initializationMs)),
                profiles: Object.fromEntries(
                    first.timings.map(({ profile }) => [
                        profile,
                        {
                            derive: summary(
                                samples.flatMap((sample) =>
                                    sample.timings
                                        .filter((timing) => timing.profile === profile)
                                        .map((timing) => timing.deriveMs),
                                ),
                            ),
                            sign: summary(
                                samples.flatMap((sample) =>
                                    sample.timings
                                        .filter((timing) => timing.profile === profile)
                                        .map((timing) => timing.signMs),
                                ),
                            ),
                        },
                    ]),
                ),
                wasmLinearMemoryBytes: {
                    before: samples.map((sample) => sample.wasmBytesBefore),
                    after: samples.map((sample) => sample.wasmBytesAfter),
                },
                workerJsHeap: heap.result,
                samples,
            };
            await testInfo.attach('crypto-browser-metrics.json', {
                body: Buffer.from(JSON.stringify(measurements, null, 2)),
                contentType: 'application/json',
            });
            await fs.writeFile(
                testInfo.outputPath('crypto-browser-metrics.json'),
                JSON.stringify(measurements, null, 2),
            );
        } finally {
            await browser.close();
        }
    } finally {
        await fs.rm(temporary, { recursive: true, force: true });
    }
});
