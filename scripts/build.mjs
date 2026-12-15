/**
 * Build: merges manifest JSON per target, runs Vite production build, copies assets to `dist/`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { watch as fsWatch } from 'node:fs';
import { build as viteBuild } from 'vite';
import { copyLicenseNotices } from './copy-license-notices.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_DIR = path.resolve(ROOT_DIR, 'manifest');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const SUPPORTED_TARGETS = ['chromium'];

function isObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function mergeDeep(base, override) {
    if (Array.isArray(base) || Array.isArray(override)) {
        return override ?? base;
    }

    if (!isObject(base) || !isObject(override)) {
        return override ?? base;
    }

    const result = { ...base };
    for (const [key, value] of Object.entries(override)) {
        if (DANGEROUS_KEYS.has(key)) continue;
        if (value === null) {
            delete result[key];
        } else {
            result[key] = key in result ? mergeDeep(result[key], value) : value;
        }
    }

    return result;
}

async function readJson(filePath) {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
}

async function writeTargetManifest(target) {
    const pkg = await readJson(path.resolve(ROOT_DIR, 'package.json'));
    const base = await readJson(path.resolve(MANIFEST_DIR, 'manifest.base.json'));

    let merged = base;
    try {
        const override = await readJson(path.resolve(MANIFEST_DIR, `manifest.${target}.json`));
        merged = mergeDeep(base, override);
    } catch {
        /* no per-target override — use base as-is */
    }

    merged.version = pkg.version;

    const targetDir = path.resolve(DIST_DIR, target);
    await fs.mkdir(targetDir, { recursive: true });
    await fs.writeFile(path.resolve(targetDir, 'manifest.json'), `${JSON.stringify(merged, null, 4)}\n`);
}

const SRC_DIR = path.resolve(ROOT_DIR, 'src');

async function buildContentScriptIife(target) {
    const outDir = path.resolve(DIST_DIR, target);
    await viteBuild({
        configFile: false,
        root: SRC_DIR,
        resolve: {
            alias: { '@': SRC_DIR },
        },
        define: {
            __APP_VERSION__: JSON.stringify(
                JSON.parse(await fs.readFile(path.resolve(ROOT_DIR, 'package.json'), 'utf8')).version,
            ),
        },
        build: {
            outDir,
            emptyOutDir: false,
            target: 'es2022',
            sourcemap: false,
            lib: {
                entry: path.resolve(SRC_DIR, 'content-script/index.ts'),
                name: 'taoWalletContentScript',
                formats: ['iife'],
                fileName: () => 'content-script.js',
            },
            rollupOptions: {
                output: {
                    inlineDynamicImports: true,
                },
            },
        },
    });
}

async function buildInpageIife(target) {
    const outDir = path.resolve(DIST_DIR, target);
    await viteBuild({
        configFile: false,
        root: SRC_DIR,
        resolve: {
            alias: { '@': SRC_DIR },
        },
        define: {
            __APP_VERSION__: JSON.stringify(
                JSON.parse(await fs.readFile(path.resolve(ROOT_DIR, 'package.json'), 'utf8')).version,
            ),
        },
        build: {
            outDir,
            emptyOutDir: false,
            target: 'es2022',
            sourcemap: false,
            lib: {
                entry: path.resolve(SRC_DIR, 'inpage/index.ts'),
                name: 'taoWalletInpage',
                formats: ['iife'],
                fileName: () => 'inpage.js',
            },
            rollupOptions: {
                output: {
                    inlineDynamicImports: true,
                },
            },
        },
    });
}

async function buildTarget(target, watchMode) {
    const outDir = path.resolve(DIST_DIR, target);

    if (watchMode) {
        await fs.rm(outDir, { recursive: true, force: true });
        await fs.mkdir(outDir, { recursive: true });

        await buildContentScriptIife(target);
        await buildInpageIife(target);
        await writeTargetManifest(target);
        await copyLicenseNotices(outDir);
        await fs.cp(path.resolve(ROOT_DIR, '_locales'), path.resolve(outDir, '_locales'), { recursive: true });
        console.log('[taoswap-wallet] Initial IIFE + manifest built');

        const watcher = await viteBuild({
            configFile: path.resolve(ROOT_DIR, 'vite.config.ts'),
            mode: target,
            build: { watch: {}, emptyOutDir: false },
        });

        if (watcher && typeof watcher.on === 'function') {
            watcher.on('event', async (event) => {
                if (event.code === 'END') {
                    try {
                        await buildContentScriptIife(target);
                        await buildInpageIife(target);
                        await writeTargetManifest(target);
                        await copyLicenseNotices(outDir);
                        console.log('[taoswap-wallet] Rebuilt IIFE bundles + manifest');
                    } catch (err) {
                        console.error('[taoswap-wallet] IIFE rebuild failed', err);
                    }
                }
            });
        }

        const debounceTimers = new Map();
        for (const subdir of ['content-script', 'inpage']) {
            const dir = path.resolve(SRC_DIR, subdir);
            fsWatch(dir, { recursive: true }, (_eventType, filename) => {
                if (!filename || !/\.(ts|tsx)$/.test(filename)) return;
                clearTimeout(debounceTimers.get(subdir));
                debounceTimers.set(
                    subdir,
                    setTimeout(async () => {
                        try {
                            if (subdir === 'content-script') {
                                await buildContentScriptIife(target);
                                console.log('[taoswap-wallet] Rebuilt content-script.js');
                            } else {
                                await buildInpageIife(target);
                                console.log('[taoswap-wallet] Rebuilt inpage.js');
                            }
                        } catch (err) {
                            console.error(`[taoswap-wallet] ${subdir} rebuild failed`, err);
                        }
                    }, 300),
                );
            });
        }
    } else {
        await viteBuild({
            configFile: path.resolve(ROOT_DIR, 'vite.config.ts'),
            mode: target,
        });
        await buildContentScriptIife(target);
        await buildInpageIife(target);
        await writeTargetManifest(target);
        await copyLicenseNotices(outDir);
        await fs.cp(path.resolve(ROOT_DIR, '_locales'), path.resolve(outDir, '_locales'), { recursive: true });
    }

    console.log(`[taoswap-wallet] Built ${target}${watchMode ? ' (watch)' : ''}`);
}

async function main() {
    const rawTarget = process.argv[2] ?? 'all';
    const watchMode = process.argv.includes('--watch');

    const targets = rawTarget === 'all' ? SUPPORTED_TARGETS : [rawTarget];
    const unsupported = targets.filter((target) => !SUPPORTED_TARGETS.includes(target));

    if (unsupported.length > 0) {
        throw new Error(`Unsupported target(s): ${unsupported.join(', ')}`);
    }

    if (watchMode && targets.length !== 1) {
        throw new Error('Watch mode supports a single target only.');
    }

    for (const target of targets) {
        await buildTarget(target, watchMode);
    }

    if (watchMode) {
        console.log('[taoswap-wallet] Watching for changes...');
    }
}

main().catch((error) => {
    console.error('[taoswap-wallet] Build failed');
    console.error(error);
    process.exitCode = 1;
});
