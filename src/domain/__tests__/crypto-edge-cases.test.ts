/**
 * Unit tests for crypto-edge-cases (src/domain/__tests__/crypto-edge-cases.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
    validateNewPasswordStrength,
    assertNewPassword,
    encryptVault,
    encryptVaultWithSession,
    decryptVaultWithSession,
    createUnlockSession,
} from '../crypto';
import { KIND, type VaultPlaintext } from '../../shared/types';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', {
        value: webcrypto,
        configurable: true,
    });
}

const sampleVault: VaultPlaintext = {
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    settings: {
        autoLockMinutes: 15,
        network: {
            name: 'Test',
            rpcEndpoint: 'wss://test',
            genesisHash: '0x01',
            chainId: 'test',
        },
    },
    accounts: [
        {
            id: 'acct_1',
            label: 'Test',
            address: '5Test',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.software, mnemonic: 'test mnemonic' },
        },
    ],
    permissions: {},
    networkData: {},
};

const STRONG_PASS = 'TestPass1!';

describe('validateNewPasswordStrength', () => {
    it('accepts strong password', () => {
        const result = validateNewPasswordStrength('MyPass1!');
        expect(result.valid).toBe(true);
        expect(result.error).toBeNull();
        expect(result.requirements.minLength).toBe(true);
        expect(result.requirements.hasUppercase).toBe(true);
        expect(result.requirements.hasDigit).toBe(true);
        expect(result.requirements.hasSpecial).toBe(true);
    });

    it('rejects short password', () => {
        const result = validateNewPasswordStrength('Ab1!');
        expect(result.valid).toBe(false);
        expect(result.error).toContain('8 characters');
        expect(result.requirements.minLength).toBe(false);
    });

    it('rejects password without uppercase', () => {
        const result = validateNewPasswordStrength('lowercas1!');
        expect(result.valid).toBe(false);
        expect(result.error).toContain('uppercase');
        expect(result.requirements.hasUppercase).toBe(false);
    });

    it('rejects password without digit', () => {
        const result = validateNewPasswordStrength('NoDigits!A');
        expect(result.valid).toBe(false);
        expect(result.error).toContain('number');
        expect(result.requirements.hasDigit).toBe(false);
    });

    it('rejects password without special character', () => {
        const result = validateNewPasswordStrength('NoSpecial1A');
        expect(result.valid).toBe(false);
        expect(result.error).toContain('special');
        expect(result.requirements.hasSpecial).toBe(false);
    });

    it('empty password fails all requirements', () => {
        const result = validateNewPasswordStrength('');
        expect(result.valid).toBe(false);
        expect(result.requirements.minLength).toBe(false);
        expect(result.requirements.hasUppercase).toBe(false);
        expect(result.requirements.hasDigit).toBe(false);
        expect(result.requirements.hasSpecial).toBe(false);
    });
});

describe('assertNewPassword', () => {
    it('does not throw for valid password', () => {
        expect(() => assertNewPassword('ValidPass1!')).not.toThrow();
    });

    it('throws for weak password', () => {
        expect(() => assertNewPassword('weak')).toThrow();
    });

    it('throws for password without uppercase', () => {
        expect(() => assertNewPassword('nouppercase1!')).toThrow('uppercase');
    });
});

describe('encrypt/decrypt with session', () => {
    it('roundtrips through session-based encrypt/decrypt', async () => {
        const encrypted = await encryptVault(sampleVault, STRONG_PASS);
        const session = await createUnlockSession(STRONG_PASS, encrypted);
        const decrypted = await decryptVaultWithSession(encrypted, session);

        expect(decrypted.accounts[0].address).toBe('5Test');
        expect(decrypted.version).toBe(1);
    });

    it('session re-encryption produces different ciphertext (fresh IV)', async () => {
        const encrypted = await encryptVault(sampleVault, STRONG_PASS);
        const session = await createUnlockSession(STRONG_PASS, encrypted);

        const re1 = await encryptVaultWithSession(sampleVault, session, encrypted);
        const re2 = await encryptVaultWithSession(sampleVault, session, encrypted);

        expect(re1.ciphertext).not.toBe(re2.ciphertext);
        expect(re1.cipher.iv).not.toBe(re2.cipher.iv);
    });

    it('decryptVaultWithSession throws for wrong key', async () => {
        const encrypted = await encryptVault(sampleVault, STRONG_PASS);
        const wrongSession = await createUnlockSession('WrongPass1!', await encryptVault(sampleVault, 'WrongPass1!'));

        await expect(decryptVaultWithSession(encrypted, wrongSession)).rejects.toThrow();
    });
});

describe('encryptVault with existing', () => {
    it('reuses salt from existing vault', async () => {
        const first = await encryptVault(sampleVault, STRONG_PASS);
        const second = await encryptVault(sampleVault, STRONG_PASS, first);

        expect(second.kdf.salt).toBe(first.kdf.salt);
        expect(second.kdf.iterations).toBe(first.kdf.iterations);
    });
});

describe('decryptVault version check', () => {
    it('rejects vault with wrong version', async () => {
        const encrypted = await encryptVault(sampleVault, STRONG_PASS);
        const session = await createUnlockSession(STRONG_PASS, encrypted);

        const badVault = { ...sampleVault, version: 3 as any };
        const badEncrypted = await encryptVaultWithSession(badVault, session);
        await expect(decryptVaultWithSession(badEncrypted, session)).rejects.toThrow('Unsupported vault version');
    });
});

describe('createUnlockSession with wrong password', () => {
    it('short/empty password reaches decryption and throws Invalid password', async () => {
        const encrypted = await encryptVault(sampleVault, STRONG_PASS);
        await expect(
            createUnlockSession('', encrypted).then((s) => decryptVaultWithSession(encrypted, s)),
        ).rejects.toThrow('Invalid password.');
        await expect(
            createUnlockSession('short', encrypted).then((s) => decryptVaultWithSession(encrypted, s)),
        ).rejects.toThrow('Invalid password.');
    });
});
