/**
 * MEV Shield encryption: ML-KEM-768 + XChaCha20-Poly1305.
 * Ported from TAOApp frontend/lib/mev-shield.ts.
 */
import { createMlKem768 } from 'mlkem';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { xxhashAsU8a } from '@polkadot/util-crypto';
import { getChainHandle } from './chain';
import { PALLETS, STORAGE } from './chain/pallets';
import { debug, errDetail } from '../shared/logger';

const MLKEM768_PUBLIC_KEY_SIZE = 1184;
const KEY_HASH_LEN = 16;
const MLKEM_NONCE_LEN = 24;

/**
 * Fetches the MEV Shield NextKey from chain storage via ChainHandle.
 * Returns the raw ML-KEM-768 public key bytes (1184 bytes).
 */
export async function fetchMevShieldPublicKey(rpcEndpoint: string): Promise<Uint8Array> {
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const result = await chain.getStorage(PALLETS.MevShield, STORAGE.MevShield.NextKey);

        if (!result) {
            throw new Error('MEV Shield NextKey not available on this network.');
        }

        const pkBytes = result instanceof Uint8Array ? result : new Uint8Array(Object.values(result as any));

        if (pkBytes.length !== MLKEM768_PUBLIC_KEY_SIZE) {
            throw new Error(
                `Invalid ML-KEM-768 public key size: ${pkBytes.length} bytes. Expected ${MLKEM768_PUBLIC_KEY_SIZE}.`,
            );
        }

        return pkBytes;
    } catch (err) {
        debug('[mev-shield]', 'fetchMevShieldPublicKey failed', errDetail(err));
        throw err;
    }
}

/**
 * Encrypts a signed extrinsic payload using ML-KEM-768 + XChaCha20-Poly1305.
 * Wire format: [key_hash(16)][u16 kem_len LE][kem_ct][nonce(24)][aead_ct]
 */
export async function encryptForMevShield(pkBytes: Uint8Array, payload: Uint8Array): Promise<Uint8Array> {
    const sender = await createMlKem768();
    const [kemCt, sharedSecret] = sender.encap(pkBytes);

    if (sharedSecret.length !== 32) {
        throw new Error(`Unexpected shared secret length: ${sharedSecret.length}`);
    }

    const nonce = new Uint8Array(MLKEM_NONCE_LEN);
    crypto.getRandomValues(nonce);

    const cipher = xchacha20poly1305(sharedSecret, nonce, new Uint8Array(0));
    const aeadCt = cipher.encrypt(payload);

    const keyHash = xxhashAsU8a(pkBytes, 128);
    const kemCtLen = kemCt.length;

    const totalLen = KEY_HASH_LEN + 2 + kemCtLen + MLKEM_NONCE_LEN + aeadCt.length;
    const out = new Uint8Array(totalLen);
    let offset = 0;

    out.set(keyHash, offset);
    offset += KEY_HASH_LEN;

    out[offset] = kemCtLen & 0xff;
    out[offset + 1] = (kemCtLen >> 8) & 0xff;
    offset += 2;

    out.set(kemCt, offset);
    offset += kemCtLen;

    out.set(nonce, offset);
    offset += MLKEM_NONCE_LEN;

    out.set(aeadCt, offset);

    debug('[mev-shield]', 'encrypted payload', { inputLen: payload.length, outputLen: totalLen });
    return out;
}
