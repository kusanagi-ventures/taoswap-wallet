/**
 * Unit tests for crypto (src/domain/__tests__/crypto.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptVault, encryptVault } from '../crypto';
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

describe('vault crypto', () => {
    it('encrypts and decrypts vault data', async () => {
        const encrypted = await encryptVault(sampleVault, 'supersecurepassword');
        const decrypted = await decryptVault(encrypted, 'supersecurepassword');

        expect(decrypted.accounts[0].address).toBe(sampleVault.accounts[0].address);
        expect(decrypted.settings.network.genesisHash).toBe(sampleVault.settings.network.genesisHash);
    });

    it('rejects wrong password', async () => {
        const encrypted = await encryptVault(sampleVault, 'supersecurepassword');

        await expect(decryptVault(encrypted, 'wrongpassword')).rejects.toThrow('Invalid password.');
    });
});
