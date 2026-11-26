/**
 * Unit tests for QR signer vault operations.
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { KIND, type VaultPlaintext } from '../../shared/types';
import { addQrSignerAccountToVault } from '../vault';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

function baseVault(): VaultPlaintext {
    return {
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
        accounts: [],
        permissions: {},
        networkData: {},
    };
}

function vaultWithWatchOnly(): VaultPlaintext {
    return {
        ...baseVault(),
        accounts: [
            {
                id: 'acct_wo',
                label: 'Watch only',
                address: '5Watch',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.watch_only },
            },
        ],
    };
}

function vaultWithSoftware(): VaultPlaintext {
    return {
        ...baseVault(),
        accounts: [
            {
                id: 'acct_sw',
                label: 'Software',
                address: '5Soft',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software, mnemonic: 'test mnemonic' },
            },
        ],
    };
}

describe('addQrSignerAccountToVault', () => {
    const params = {
        address: '5NewVault',
        publicKeyHex: '0x' + 'ab'.repeat(32),
        cryptoType: 'sr25519' as const,
        label: 'My Vault',
    };

    it('adds a new QR signer account', () => {
        const result = addQrSignerAccountToVault(baseVault(), params);
        expect(result.accounts).toHaveLength(1);
        expect(result.accounts[0].address).toBe('5NewVault');
        expect(result.accounts[0].label).toBe('My Vault');
        expect(result.accounts[0].signer.kind).toBe(KIND.qr_signer);
    });

    it('sets default label when not provided', () => {
        const result = addQrSignerAccountToVault(baseVault(), {
            ...params,
            label: undefined,
        });
        expect(result.accounts[0].label).toBe('Vault Account 1');
    });

    it('uses qr_signer count for default label when adding another vault account', () => {
        const vault = vaultWithSoftware();
        const withVault = addQrSignerAccountToVault(vault, {
            address: '5Vault1',
            publicKeyHex: '0x' + 'aa'.repeat(32),
            cryptoType: 'sr25519',
            label: 'Vault Account 1',
        });
        const result = addQrSignerAccountToVault(withVault, {
            address: '5Vault2',
            publicKeyHex: '0x' + 'bb'.repeat(32),
            cryptoType: 'sr25519',
            label: undefined,
        });
        expect(result.accounts).toHaveLength(3);
        expect(result.accounts[2].label).toBe('Vault Account 2');
    });

    it('trims whitespace from label', () => {
        const result = addQrSignerAccountToVault(baseVault(), {
            ...params,
            label: '  Spaced  ',
        });
        expect(result.accounts[0].label).toBe('Spaced');
    });

    it('bumps updatedAt', () => {
        const vault = baseVault();
        const originalUpdatedAt = vault.updatedAt;
        const result = addQrSignerAccountToVault(vault, params);
        expect(result.updatedAt).not.toBe(originalUpdatedAt);
    });

    it('upgrades watch_only account to qr_signer', () => {
        const vault = vaultWithWatchOnly();
        const result = addQrSignerAccountToVault(vault, {
            ...params,
            address: '5Watch',
        });
        expect(result.accounts).toHaveLength(1);
        expect(result.accounts[0].signer.kind).toBe(KIND.qr_signer);
    });

    it('preserves existing account id on upgrade', () => {
        const vault = vaultWithWatchOnly();
        const result = addQrSignerAccountToVault(vault, {
            ...params,
            address: '5Watch',
        });
        expect(result.accounts[0].id).toBe('acct_wo');
    });

    it('throws for duplicate non-watch_only address', () => {
        const vault = vaultWithSoftware();
        expect(() =>
            addQrSignerAccountToVault(vault, {
                ...params,
                address: '5Soft',
            }),
        ).toThrow('already exists');
    });

    it('stores publicKeyHex on signer and cryptoType on account', () => {
        const result = addQrSignerAccountToVault(baseVault(), params);
        const account = result.accounts[0];
        const signer = account.signer as any;
        expect(signer.publicKeyHex).toBe(params.publicKeyHex);
        expect(account.cryptoType).toBe('sr25519');
    });

    it('generates a unique account id', () => {
        const result = addQrSignerAccountToVault(baseVault(), params);
        expect(result.accounts[0].id).toMatch(/^acct_/);
    });
});
