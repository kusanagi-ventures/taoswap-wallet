/**
 * Unit tests for crypto-security (src/domain/__tests__/crypto-security.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
    encryptVault,
    serializeUnlockSession,
    deserializeUnlockSession,
    createUnlockSession,
    needsIterationUpgrade,
    upgradeSessionIterations,
    decryptVaultWithSession,
} from '../crypto';
import { fromBase64, toBase64 } from '../../shared/base64';
import { KIND, type EncryptedVault, type VaultPlaintext } from '../../shared/types';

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
            name: 'Bittensor Finney',
            rpcEndpoint: 'wss://lite.sub.latent.to:443',
            genesisHash: '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03',
            chainId: 'bittensor-finney',
        },
    },
    accounts: [
        {
            id: 'acct_1',
            label: 'Account 1',
            address: '5ExampleAddress',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.software, mnemonic: 'example mnemonic phrase' },
        },
    ],
    permissions: {},
    networkData: {},
};

const password = 'TestPass1!';

describe('serializeUnlockSession key export', () => {
    it('exports key as valid base64 string during serialization', async () => {
        const encrypted = await encryptVault(sampleVault, password);
        const session = await createUnlockSession(password, encrypted);

        const rawBytes = new Uint8Array(await crypto.subtle.exportKey('raw', session.key));
        expect(rawBytes.some((b) => b !== 0)).toBe(true);

        const serialized = await serializeUnlockSession(session);

        expect(typeof serialized.key).toBe('string');
        expect(serialized.key.length).toBeGreaterThan(0);

        const deserializedBytes = fromBase64(serialized.key);
        expect(deserializedBytes.length).toBe(32);
        expect(deserializedBytes.some((b) => b !== 0)).toBe(true);
    });
});

describe('deserializeUnlockSession key import', () => {
    it('produces a working session after deserialization', async () => {
        const encrypted = await encryptVault(sampleVault, password);
        const session = await createUnlockSession(password, encrypted);
        const serialized = await serializeUnlockSession(session);

        const restored = await deserializeUnlockSession(serialized);

        expect(restored.iterations).toBe(session.iterations);
        expect(restored.salt).toEqual(session.salt);

        const reExported = new Uint8Array(await crypto.subtle.exportKey('raw', restored.key));
        expect(reExported.length).toBe(32);
        expect(reExported.some((b) => b !== 0)).toBe(true);
    });
});

describe('PBKDF2 iteration bounds check', () => {
    it('rejects iterations below 10,000', async () => {
        const encrypted = await encryptVault(sampleVault, password);
        encrypted.kdf.iterations = 5_000;

        await expect(createUnlockSession(password, encrypted)).rejects.toThrow(/out of safe range/i);
    });

    it('rejects iterations above 1,000,000', async () => {
        const encrypted = await encryptVault(sampleVault, password);
        encrypted.kdf.iterations = 2_000_000;

        await expect(createUnlockSession(password, encrypted)).rejects.toThrow(/out of safe range/i);
    });

    it('rejects non-integer iterations', async () => {
        const encrypted = await encryptVault(sampleVault, password);
        encrypted.kdf.iterations = 350_000.5;

        await expect(createUnlockSession(password, encrypted)).rejects.toThrow(/out of safe range/i);
    });

    it('accepts iterations at boundaries', async () => {
        const encrypted = await encryptVault(sampleVault, password);

        encrypted.kdf.iterations = 10_000;
        await expect(createUnlockSession(password, encrypted)).resolves.toBeDefined();
    });
});

describe('PBKDF2 iteration migration', () => {
    async function encryptWithIterations(
        vault: VaultPlaintext,
        pwd: string,
        iterations: number,
    ): Promise<EncryptedVault> {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const template: EncryptedVault = {
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            kdf: { algorithm: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(salt) },
            cipher: { algorithm: 'AES-GCM', iv: '' },
            ciphertext: '',
        };
        return encryptVault(vault, pwd, template);
    }

    it('needsIterationUpgrade returns true for sessions below 600k', async () => {
        const encrypted = await encryptWithIterations(sampleVault, password, 350_000);
        const session = await createUnlockSession(password, encrypted);
        expect(session.iterations).toBe(350_000);
        expect(needsIterationUpgrade(session)).toBe(true);
    });

    it('needsIterationUpgrade returns false for sessions at 600k', async () => {
        const encrypted = await encryptVault(sampleVault, password);
        const session = await createUnlockSession(password, encrypted);
        expect(session.iterations).toBe(600_000);
        expect(needsIterationUpgrade(session)).toBe(false);
    });

    it('upgradeSessionIterations produces a vault with 600k iterations and new salt', async () => {
        const oldEncrypted = await encryptWithIterations(sampleVault, password, 350_000);
        const oldSession = await createUnlockSession(password, oldEncrypted);
        const oldVault = await decryptVaultWithSession(oldEncrypted, oldSession);

        const { encryptedVault, session } = await upgradeSessionIterations(password, oldVault, oldEncrypted);

        expect(encryptedVault.kdf.iterations).toBe(600_000);
        expect(session.iterations).toBe(600_000);
        expect(encryptedVault.kdf.salt).not.toBe(oldEncrypted.kdf.salt);
    });

    it('upgraded vault can be decrypted with the new session', async () => {
        const oldEncrypted = await encryptWithIterations(sampleVault, password, 350_000);
        const oldSession = await createUnlockSession(password, oldEncrypted);
        const oldVault = await decryptVaultWithSession(oldEncrypted, oldSession);

        const { encryptedVault, session } = await upgradeSessionIterations(password, oldVault, oldEncrypted);
        const decrypted = await decryptVaultWithSession(encryptedVault, session);

        expect(decrypted.accounts[0].address).toBe(sampleVault.accounts[0].address);
        expect(decrypted.settings.network.chainId).toBe(sampleVault.settings.network.chainId);
    });
});
