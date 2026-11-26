/** Prepared public fixture entry; this is never included in the wallet build. */
import {
    CRYPTO_PROFILES,
    loadCryptoSdk,
    withCryptoKey,
    type CryptoProfile,
} from '../../../../src/platform/subtensor-crypto';
import init from '../../../../src/platform/subtensor-crypto/generated/wallet_crypto';
declare const chrome: {
    runtime: {
        onMessage: {
            addListener(
                callback: (message: unknown, sender: unknown, sendResponse: (result: unknown) => void) => boolean,
            ): void;
        };
    };
};
const bootId = crypto.randomUUID();
async function runFixture() {
    const started = performance.now();
    const ready = loadCryptoSdk();
    const sharedInitialization = ready === loadCryptoSdk();
    const sdk = await ready;
    const initializationMs = performance.now() - started;
    const wasm = await init();
    const wasmBytesBefore = wasm.memory.buffer.byteLength;
    const timings: Array<{ profile: CryptoProfile; deriveMs: number; signMs: number }> = [];
    const identities: string[] = [];
    for (const profile of Object.keys(CRYPTO_PROFILES) as CryptoProfile[]) {
        const config = CRYPTO_PROFILES[profile];
        const generation = config.mode === 'rotating' ? 9007199254740993n : 0n;
        const deriveStarted = performance.now();
        await withCryptoKey(profile, { kind: 'seed', bytes: new Uint8Array(32).fill(41) }, generation, (key) => {
            const deriveMs = performance.now() - deriveStarted;
            const payload = new Uint8Array(257).fill(91);
            const signStarted = performance.now();
            const proof = key.signAuthorization(payload);
            timings.push({ profile, deriveMs, signMs: performance.now() - signStarted });
            const dummy = sdk.dummyAuthorization(config.code, key.accountId, generation);
            if (
                dummy.length !== proof.length ||
                sdk.verifyAuthorization(config.code, key.descriptor, generation, key.currentCommitment, payload, dummy)
            )
                throw new Error('Packaged fee proof shape failed.');
            if (
                !sdk.verifyAuthorization(config.code, key.descriptor, generation, key.currentCommitment, payload, proof)
            )
                throw new Error('Packaged proof verification failed.');
            identities.push(Array.from(key.accountId, (byte) => byte.toString(16).padStart(2, '0')).join(''));
        });
    }
    return {
        bootId,
        sharedInitialization,
        identities,
        initializationMs,
        timings,
        wasmBytesBefore,
        wasmBytesAfter: wasm.memory.buffer.byteLength,
    };
}
chrome.runtime.onMessage.addListener((message: unknown, _sender: unknown, sendResponse: (result: unknown) => void) => {
    if ((message as { type?: string })?.type !== 'crypto_fixture') return false;
    void runFixture().then(sendResponse, (error: unknown) => {
        console.error('Crypto fixture failed.', error);
        sendResponse({ error: String(error) });
    });
    return true;
});
