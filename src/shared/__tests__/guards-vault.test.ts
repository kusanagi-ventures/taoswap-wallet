/**
 * Unit tests for guards-vault (src/shared/__tests__/guards-vault.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { validateEncryptedVault } from '../guards';

const validVault = {
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    kdf: {
        algorithm: 'PBKDF2',
        hash: 'SHA-256',
        iterations: 600_000,
        salt: 'c2FsdA==',
    },
    cipher: {
        algorithm: 'AES-GCM',
        iv: 'aXY=',
    },
    ciphertext: 'Y2lwaGVydGV4dA==',
};

describe('validateEncryptedVault', () => {
    it('accepts a valid vault', () => {
        const result = validateEncryptedVault({ ...validVault });
        expect(result.version).toBe(1);
    });

    it('rejects null', () => {
        expect(() => validateEncryptedVault(null)).toThrow(/expected an object/i);
    });

    it('rejects string', () => {
        expect(() => validateEncryptedVault('bad')).toThrow(/expected an object/i);
    });

    it('rejects wrong version', () => {
        expect(() => validateEncryptedVault({ ...validVault, version: 2 })).toThrow(/unsupported version/i);
    });

    it('rejects missing updatedAt', () => {
        const v = { ...validVault };
        delete (v as Record<string, unknown>).updatedAt;
        expect(() => validateEncryptedVault(v)).toThrow(/updatedAt/i);
    });

    it('rejects empty ciphertext', () => {
        expect(() => validateEncryptedVault({ ...validVault, ciphertext: '' })).toThrow(/ciphertext/i);
    });

    it('rejects non-string ciphertext', () => {
        expect(() => validateEncryptedVault({ ...validVault, ciphertext: 123 })).toThrow(/ciphertext/i);
    });

    it('rejects missing kdf', () => {
        expect(() => validateEncryptedVault({ ...validVault, kdf: null })).toThrow(/kdf must be an object/i);
    });

    it('rejects wrong kdf algorithm', () => {
        expect(() =>
            validateEncryptedVault({ ...validVault, kdf: { ...validVault.kdf, algorithm: 'scrypt' } }),
        ).toThrow(/kdf.algorithm must be PBKDF2/i);
    });

    it('rejects wrong kdf hash', () => {
        expect(() => validateEncryptedVault({ ...validVault, kdf: { ...validVault.kdf, hash: 'SHA-512' } })).toThrow(
            /kdf.hash must be SHA-256/i,
        );
    });

    it('rejects non-integer iterations', () => {
        expect(() => validateEncryptedVault({ ...validVault, kdf: { ...validVault.kdf, iterations: 350.5 } })).toThrow(
            /iterations must be a positive integer/i,
        );
    });

    it('rejects zero iterations', () => {
        expect(() => validateEncryptedVault({ ...validVault, kdf: { ...validVault.kdf, iterations: 0 } })).toThrow(
            /iterations must be a positive integer/i,
        );
    });

    it('rejects empty salt', () => {
        expect(() => validateEncryptedVault({ ...validVault, kdf: { ...validVault.kdf, salt: '' } })).toThrow(
            /kdf.salt/i,
        );
    });

    it('rejects missing cipher', () => {
        expect(() => validateEncryptedVault({ ...validVault, cipher: undefined })).toThrow(/cipher must be an object/i);
    });

    it('rejects wrong cipher algorithm', () => {
        expect(() =>
            validateEncryptedVault({ ...validVault, cipher: { ...validVault.cipher, algorithm: 'AES-CBC' } }),
        ).toThrow(/cipher.algorithm must be AES-GCM/i);
    });

    it('rejects empty cipher iv', () => {
        expect(() => validateEncryptedVault({ ...validVault, cipher: { ...validVault.cipher, iv: '' } })).toThrow(
            /cipher.iv/i,
        );
    });
});
