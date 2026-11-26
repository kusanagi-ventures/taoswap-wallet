import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createMlKem768 } from 'mlkem';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { encryptForMevShield, fetchMevShieldPublicKey } from '../mev-shield';

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: (e: unknown) => String(e),
}));

const { mockChainHandle } = vi.hoisted(() => {
    const ch: any = {
        getStorage: vi.fn(),
        endpoint: 'wss://test.example.com',
    };
    return { mockChainHandle: ch };
});

vi.mock('../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue(mockChainHandle),
}));

vi.mock('../chain/pallets', () => ({
    PALLETS: { MevShield: 'MevShield' },
    STORAGE: { MevShield: { NextKey: 'NextKey' } },
}));

const KEY_HASH_LEN = 16;
const MLKEM_NONCE_LEN = 24;
const MLKEM768_PK_SIZE = 1184;

describe('encryptForMevShield — wire format and round-trip', () => {
    it('produces valid wire format: [keyHash(16)][u16 kemLen LE][kemCt][nonce(24)][aeadCt]', async () => {
        const receiver = await createMlKem768();
        const [pk, sk] = receiver.generateKeyPair();
        const payload = new TextEncoder().encode('test-extrinsic-payload');

        const encrypted = await encryptForMevShield(pk, payload);

        let offset = 0;
        const keyHash = encrypted.slice(offset, offset + KEY_HASH_LEN);
        offset += KEY_HASH_LEN;
        expect(keyHash.length).toBe(KEY_HASH_LEN);

        const kemLen = encrypted[offset] | (encrypted[offset + 1] << 8);
        offset += 2;
        expect(kemLen).toBeGreaterThan(0);

        const kemCt = encrypted.slice(offset, offset + kemLen);
        offset += kemLen;

        const nonce = encrypted.slice(offset, offset + MLKEM_NONCE_LEN);
        offset += MLKEM_NONCE_LEN;

        const aeadCt = encrypted.slice(offset);
        expect(aeadCt.length).toBeGreaterThan(0);
        expect(offset + aeadCt.length).toBe(encrypted.length);

        const sharedSecret = receiver.decap(kemCt, sk);
        const cipher = xchacha20poly1305(sharedSecret, nonce, new Uint8Array(0));
        const decrypted = cipher.decrypt(aeadCt);
        expect(new TextDecoder().decode(decrypted)).toBe('test-extrinsic-payload');
    });

    it('uses different nonce each time (non-deterministic)', async () => {
        const receiver = await createMlKem768();
        const [pk] = receiver.generateKeyPair();
        const payload = new Uint8Array([1, 2, 3]);

        const enc1 = await encryptForMevShield(pk, payload);
        const enc2 = await encryptForMevShield(pk, payload);

        const nonce1 = enc1.slice(
            KEY_HASH_LEN + 2 + (enc1[KEY_HASH_LEN] | (enc1[KEY_HASH_LEN + 1] << 8)),
            KEY_HASH_LEN + 2 + (enc1[KEY_HASH_LEN] | (enc1[KEY_HASH_LEN + 1] << 8)) + MLKEM_NONCE_LEN,
        );
        const nonce2 = enc2.slice(
            KEY_HASH_LEN + 2 + (enc2[KEY_HASH_LEN] | (enc2[KEY_HASH_LEN + 1] << 8)),
            KEY_HASH_LEN + 2 + (enc2[KEY_HASH_LEN] | (enc2[KEY_HASH_LEN + 1] << 8)) + MLKEM_NONCE_LEN,
        );
        expect(Buffer.from(nonce1).equals(Buffer.from(nonce2))).toBe(false);
    });
});

describe('fetchMevShieldPublicKey', () => {
    beforeEach(() => {
        mockChainHandle.getStorage.mockReset();
    });

    it('returns 1184 bytes for a valid storage response', async () => {
        const fakeKey = new Uint8Array(MLKEM768_PK_SIZE);
        crypto.getRandomValues(fakeKey);
        mockChainHandle.getStorage.mockResolvedValueOnce(fakeKey);

        const result = await fetchMevShieldPublicKey('wss://test.example.com');
        expect(result.length).toBe(MLKEM768_PK_SIZE);
        expect(Buffer.from(result).equals(Buffer.from(fakeKey))).toBe(true);
    });

    it('throws when storage returns null/undefined (Option::None)', async () => {
        mockChainHandle.getStorage.mockResolvedValueOnce(null);
        await expect(fetchMevShieldPublicKey('wss://test.example.com')).rejects.toThrow('not available');
    });

    it('throws when storage returns undefined', async () => {
        mockChainHandle.getStorage.mockResolvedValueOnce(undefined);
        await expect(fetchMevShieldPublicKey('wss://test.example.com')).rejects.toThrow('not available');
    });

    it('throws when public key size is wrong', async () => {
        const badKey = new Uint8Array(500);
        mockChainHandle.getStorage.mockResolvedValueOnce(badKey);
        await expect(fetchMevShieldPublicKey('wss://test.example.com')).rejects.toThrow('Invalid ML-KEM-768');
    });
});
