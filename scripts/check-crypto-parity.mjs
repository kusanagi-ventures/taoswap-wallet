/** Bidirectional native/WASM cross verification, with public deterministic test seeds. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import init, * as sdk from '../src/platform/subtensor-crypto/generated/wallet_crypto.js';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function native(args, example = 'parity') {
    const result = spawnSync('cargo', ['+1.89', 'run', '--locked', '--release', '--example', example, '--', ...args], {
        cwd: path.join(root, 'crypto'),
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
    });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout;
}
const rows = JSON.parse(native(['generate']));
if (process.argv.includes('--update-transactions')) {
    const directory = path.join(root, 'src/platform/subtensor-crypto/__fixtures__');
    const metadataPath = path.join(directory, 'metadata.json');
    fs.writeFileSync(
        metadataPath,
        `${JSON.stringify({ kind: 'synthetic-profile-metadata', hex: native([], 'metadata').trim() }, null, 4)}\n`,
    );
    const transactions = JSON.parse(native([metadataPath], 'transactions'));
    fs.writeFileSync(path.join(directory, 'native-transactions.json'), `${JSON.stringify(transactions, null, 4)}\n`);
    console.log(`Generated ${transactions.length} native encoded/decoded transaction fixtures.`);
}

if (process.argv.includes('--update-fixtures')) {
    const directory = path.join(root, 'src/platform/subtensor-crypto/__fixtures__');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'native-vectors.json'), `${JSON.stringify(rows, null, 4)}\n`);
}
await init({
    module_or_path: fs.readFileSync(path.join(root, 'src/platform/subtensor-crypto/generated/wallet_crypto_bg.wasm')),
});
const bytes = (value) => Uint8Array.from(Buffer.from(value, 'hex'));
const hex = (value) => Buffer.from(value).toString('hex');
for (const row of rows) {
    const base = sdk.Keypair.fromSeed(new Uint8Array(32).fill(41), row.code);
    const key = base.atGeneration(BigInt(row.generation));
    const phrase = new TextEncoder().encode(`${'abandon '.repeat(23)}art`);
    const recovered = sdk.Keypair.fromMnemonic(phrase, row.code, new Uint8Array());
    try {
        for (const [field, value] of Object.entries({
            accountId: key.accountId,
            descriptor: key.descriptor,
            currentCommitment: key.currentCommitment,
            nextCommitment: key.nextCommitment,
            mnemonicAccountId: recovered.accountId,
        }))
            assert.equal(hex(value), row[field], `native/WASM ${row.code} ${field}`);
        for (const item of row.authorizations) {
            const payload = bytes(item.payload);
            const args = [row.code, bytes(row.descriptor), BigInt(row.generation), bytes(row.currentCommitment)];
            assert(sdk.verifyAuthorization(...args, payload, bytes(item.proof)));
            const proof = key.signAuthorization(payload);
            assert(sdk.verifyAuthorization(...args, payload, proof));
            const wrong = payload.slice();
            wrong[0] ^= 1;
            assert.equal(sdk.verifyAuthorization(...args, wrong, proof), false);
            assert.equal(sdk.verifyAuthorization(...args, payload, proof.slice(1)), false);
            item.proof = hex(proof);
        }
        const message = row.message;
        if (message.proof === null) {
            assert.throws(() => key.signMessage(bytes(message.payload)), /arbitrary message signing is not supported/);
        } else {
            const args = [row.code, bytes(row.descriptor), bytes(message.payload)];
            assert(sdk.verifyMessage(...args, bytes(message.proof)));
            const proof = key.signMessage(bytes(message.payload));
            assert(sdk.verifyMessage(...args, proof));
            const wrong = bytes(message.payload);
            wrong[0] ^= 1;
            assert.equal(sdk.verifyMessage(row.code, bytes(row.descriptor), wrong, proof), false);
            assert.equal(sdk.verifyMessage(...args, proof.slice(1)), false);
            message.proof = hex(proof);
        }
    } finally {
        recovered.free();
        key.free();
        base.free();
        phrase.fill(0);
    }
}
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tao-crypto-parity-'));
try {
    const fixture = path.join(directory, 'wasm-proofs.json');
    fs.writeFileSync(fixture, JSON.stringify(rows));
    process.stdout.write(native(['verify', fixture]));
    console.log('Native/WASM identity, mnemonic recovery, 255/256/257 authorization and message parity: 8/8.');
} finally {
    fs.rmSync(directory, { recursive: true, force: true });
}
