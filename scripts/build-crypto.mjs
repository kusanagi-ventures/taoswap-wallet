/** Rebuild the bundled SDK seam from its recorded, unmodified Subtensor revision. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const crate = path.join(root, 'crypto');
const upstream = path.join(crate, 'upstream');
const repository = 'https://github.com/RaoFoundation/subtensor';
const output = path.join(root, 'src/platform/subtensor-crypto/generated');
const provenance = JSON.parse(fs.readFileSync(path.join(output, 'provenance.json'), 'utf8'));
const requestedRevision = process.env.SUBTENSOR_REVISION ?? provenance.revision;
if (!/^[a-f0-9]{40}$/i.test(requestedRevision)) throw new Error('SUBTENSOR_REVISION must be a full Git commit hash.');
const bindingVersion = '0.2.104';
const rustToolchain = '1.89';
function run(command, args, options = {}) {
    const result = spawnSync(command, args, { cwd: crate, encoding: 'utf8', stdio: 'pipe', ...options });
    if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr ?? result.error}`);
    return result.stdout?.trim();
}
if (!fs.existsSync(upstream)) {
    const source = process.env.SUBTENSOR_SOURCE ?? `${repository}.git`;
    run('git', ['clone', '--no-hardlinks', '--no-checkout', source, upstream], { stdio: 'inherit' });
}
if (!fs.existsSync(path.join(upstream, '.git'))) throw new Error('crypto/upstream must be a Git checkout.');
if (run('git', ['-C', upstream, 'status', '--porcelain', '--untracked-files=all']))
    throw new Error('crypto/upstream has local modifications.');
run('git', ['-C', upstream, 'fetch', `${repository}.git`, requestedRevision], { stdio: 'inherit' });
run('git', ['-C', upstream, 'checkout', '--detach', 'FETCH_HEAD'], { stdio: 'inherit' });
const revision = run('git', ['-C', upstream, 'rev-parse', 'HEAD']);
if (revision.toLowerCase() !== requestedRevision.toLowerCase()) throw new Error('Upstream revision mismatch.');
const bindgen = process.env.WASM_BINDGEN ?? 'wasm-bindgen';
if (run(bindgen, ['--version']) !== `wasm-bindgen ${bindingVersion}`)
    throw new Error(`wasm-bindgen ${bindingVersion} is required.`);
// Keep local checkout and package-cache paths out of generated diagnostic strings.
const cargoHome = path.resolve(process.env.CARGO_HOME ?? path.join(os.homedir(), '.cargo'));
const rustFlags = process.env.CARGO_ENCODED_RUSTFLAGS
    ? process.env.CARGO_ENCODED_RUSTFLAGS.split('\u001f')
    : (process.env.RUSTFLAGS ?? '').split(/\s+/).filter(Boolean);
rustFlags.push(`--remap-path-prefix=${root}=/src`, `--remap-path-prefix=${cargoHome}=/cargo`);
run('cargo', [`+${rustToolchain}`, 'build', '--locked', '--release', '--target', 'wasm32-unknown-unknown'], {
    stdio: 'inherit',
    env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: rustFlags.join('\u001f') },
});
const target = process.env.CARGO_TARGET_DIR ?? path.join(crate, 'target');
fs.mkdirSync(output, { recursive: true });
run(
    bindgen,
    [
        path.join(target, 'wasm32-unknown-unknown/release/tao_wallet_crypto.wasm'),
        '--target',
        'web',
        '--out-dir',
        output,
        '--out-name',
        'wallet_crypto',
    ],
    { stdio: 'inherit' },
);
const hash = (name) =>
    createHash('sha256')
        .update(fs.readFileSync(path.join(output, name)))
        .digest('hex');
fs.writeFileSync(
    path.join(output, 'provenance.json'),
    `${JSON.stringify({ source: repository, revision, rust: run('rustc', [`+${rustToolchain}`, '--version']), wasmBindgen: bindingVersion, wasmSha256: hash('wallet_crypto_bg.wasm'), glueSha256: hash('wallet_crypto.js') }, null, 4)}\n`,
);
