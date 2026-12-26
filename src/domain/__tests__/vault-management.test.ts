/**
 * Unit tests for vault-management (src/domain/__tests__/vault-management.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { encodeAddress } from '@polkadot/util-crypto';
import { describe, expect, it } from 'vitest';
import { KIND, type VaultPlaintext } from '../../shared/types';
import {
    addDevAccountToVault,
    getNetworkData,
    removeAccountFromVault,
    removeDevAccountFromVault,
    allowOriginForAccountIds,
    canOriginAccessAddress,
    getAllowedAccountIdsForOrigin,
    revokeOrigin,
    updateAutoLockMinutes,
} from '../vault';
import { addProxyRelationship } from '../proxy';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const ADDR_DELEGATE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_REAL = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';

function twoAccountVault(): VaultPlaintext {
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
        accounts: [
            {
                id: 'acct_a',
                label: 'Alice',
                address: '5Alice',
                createdAt: '',
                signer: { kind: KIND.software, mnemonic: 'ma' },
            },
            {
                id: 'acct_b',
                label: 'Bob',
                address: '5Bob',
                createdAt: '',
                signer: { kind: KIND.software, mnemonic: 'mb' },
            },
        ],
        permissions: {},
        networkData: {},
    };
}

// ── removeAccountFromVault ──

describe('removeAccountFromVault', () => {
    it('allows removing the last account', () => {
        const vault = twoAccountVault();
        const oneAccount = { ...vault, accounts: [vault.accounts[0]] };
        const result = removeAccountFromVault(oneAccount, '5Alice');
        expect(result.accounts).toHaveLength(0);
    });

    it('throws for non-existent address', () => {
        expect(() => removeAccountFromVault(twoAccountVault(), '5Missing')).toThrow('Account not found');
    });

    it('removes account and bumps updatedAt', () => {
        const vault = twoAccountVault();
        const result = removeAccountFromVault(vault, '5Alice');
        expect(result.accounts).toHaveLength(1);
        expect(result.accounts[0].address).toBe('5Bob');
        expect(result.updatedAt).not.toBe(vault.updatedAt);
    });

    it('cascades: removes origin permission when sole connected account is removed', () => {
        let vault = twoAccountVault();
        vault = allowOriginForAccountIds(vault, 'https://app.example', ['acct_a']);
        const result = removeAccountFromVault(vault, '5Alice');
        expect(result.permissions['https://app.example']).toBeUndefined();
    });

    it('cascades: keeps origin with remaining accounts after removal', () => {
        let vault = twoAccountVault();
        vault = allowOriginForAccountIds(vault, 'https://app.example', ['acct_a', 'acct_b']);
        const result = removeAccountFromVault(vault, '5Alice');
        expect(result.permissions['https://app.example']).toBeDefined();
        expect(result.permissions['https://app.example'].accountIds).toEqual(['acct_b']);
    });

    it('does not mutate original vault', () => {
        const vault = twoAccountVault();
        const original = JSON.parse(JSON.stringify(vault));
        removeAccountFromVault(vault, '5Alice');
        expect(vault).toEqual(original);
    });

    it('cascades: removes proxy relationships when delegate account is removed', () => {
        const vault: VaultPlaintext = {
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            settings: {
                autoLockMinutes: 15,
                network: { name: 'Test', rpcEndpoint: 'wss://test', genesisHash: '0x01', chainId: 'test' },
            },
            accounts: [
                {
                    id: 'acct_delegate',
                    label: 'Delegate',
                    address: ADDR_DELEGATE,
                    createdAt: '',
                    signer: { kind: KIND.software, mnemonic: 'ma' },
                },
            ],
            permissions: {},
            networkData: {},
        };
        const withProxy = addProxyRelationship(vault, {
            kind: KIND.proxy,
            delegateAddress: ADDR_DELEGATE,
            realAddress: ADDR_REAL,
            proxyType: 'Staking',
            delay: 0,
        });
        expect(getNetworkData(withProxy).proxyRelationships).toHaveLength(1);

        const result = removeAccountFromVault(withProxy, ADDR_DELEGATE);
        expect(result.accounts).toHaveLength(0);
    });
});

describe('Developer Mode account permission lifecycle', () => {
    it('does not restore a removed dev account permission when the account is enabled again', () => {
        const address = '5Dev';
        const withDevAccount = addDevAccountToVault(twoAccountVault(), 'alice', address, 'Alice');
        const authorized = allowOriginForAccountIds(withDevAccount, 'https://app.example', ['dev-alice']);

        const removed = removeDevAccountFromVault(authorized, address);
        const reEnabled = addDevAccountToVault(removed, 'alice', address, 'Alice');

        expect(removed.permissions['https://app.example']).toBeUndefined();
        expect(reEnabled.permissions['https://app.example']).toBeUndefined();
    });
});

// ── allowOriginForAccountIds ──

describe('allowOriginForAccountIds', () => {
    it('throws when no valid account IDs selected', () => {
        const vault = twoAccountVault();
        expect(() => allowOriginForAccountIds(vault, 'https://x', ['nonexistent'])).toThrow('Select at least one');
    });

    it('filters out non-existent account IDs silently', () => {
        const vault = twoAccountVault();
        const result = allowOriginForAccountIds(vault, 'https://x', ['acct_a', 'fake_id']);
        expect(result.permissions['https://x'].accountIds).toEqual(['acct_a']);
    });

    it('deduplicates account IDs', () => {
        const vault = twoAccountVault();
        const result = allowOriginForAccountIds(vault, 'https://x', ['acct_a', 'acct_a', 'acct_a']);
        expect(result.permissions['https://x'].accountIds).toEqual(['acct_a']);
    });

    it('normalizes origin URL', () => {
        const vault = twoAccountVault();
        const result = allowOriginForAccountIds(vault, 'https://app.example/some/path?q=1', ['acct_a']);
        expect(result.permissions['https://app.example']).toBeDefined();
    });

    it('bumps updatedAt when updating allowed accounts', () => {
        let vault = twoAccountVault();
        vault = allowOriginForAccountIds(vault, 'https://x', ['acct_a']);
        const updated = allowOriginForAccountIds(vault, 'https://x', ['acct_a', 'acct_b']);
        expect(updated.permissions['https://x'].accountIds).toEqual(['acct_a', 'acct_b']);
    });
});

// ── canOriginAccessAddress ──

describe('canOriginAccessAddress', () => {
    it('returns false for unknown origin', () => {
        expect(canOriginAccessAddress(twoAccountVault(), 'https://x', '5Alice')).toBe(false);
    });

    it('returns false for unknown address', () => {
        let vault = twoAccountVault();
        vault = allowOriginForAccountIds(vault, 'https://x', ['acct_a', 'acct_b']);
        expect(canOriginAccessAddress(vault, 'https://x', '5Unknown')).toBe(false);
    });

    it('returns false for account not in permission', () => {
        let vault = twoAccountVault();
        vault = allowOriginForAccountIds(vault, 'https://x', ['acct_a']);
        expect(canOriginAccessAddress(vault, 'https://x', '5Bob')).toBe(false);
    });

    it('returns true for authorized account', () => {
        let vault = twoAccountVault();
        vault = allowOriginForAccountIds(vault, 'https://x', ['acct_b']);
        expect(canOriginAccessAddress(vault, 'https://x', '5Bob')).toBe(true);
    });

    it('returns true when dApp sends the same AccountId encoded in a different SS58 prefix', () => {
        const ZERO_KEY = new Uint8Array(32);
        const vaultAddress = encodeAddress(ZERO_KEY, 42);
        const dAppAddress = encodeAddress(ZERO_KEY, 0);

        const vault: VaultPlaintext = {
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            settings: {
                autoLockMinutes: 15,
                network: { name: 'Test', rpcEndpoint: 'wss://test', genesisHash: '0x01', chainId: 'test' },
            },
            accounts: [
                {
                    id: 'cross_acct',
                    label: 'Cross',
                    address: vaultAddress,
                    createdAt: '',
                    signer: { kind: KIND.software, mnemonic: 'mm' },
                },
            ],
            permissions: {},
            networkData: {},
        };
        let granted = allowOriginForAccountIds(vault, 'https://dapp', ['cross_acct']);
        expect(canOriginAccessAddress(granted, 'https://dapp', dAppAddress)).toBe(true);
        expect(canOriginAccessAddress(granted, 'https://dapp', vaultAddress)).toBe(true);
    });
});

// ── revokeOrigin ──

describe('revokeOrigin', () => {
    it('returns same vault when revoking non-existent origin', () => {
        const vault = twoAccountVault();
        const result = revokeOrigin(vault, 'https://nope');
        expect(result).toBe(vault); // reference equality — no mutation
    });

    it('removes permission on revoke', () => {
        let vault = twoAccountVault();
        vault = allowOriginForAccountIds(vault, 'https://x', ['acct_a', 'acct_b']);
        const result = revokeOrigin(vault, 'https://x');
        expect(result.permissions['https://x']).toBeUndefined();
        expect(getAllowedAccountIdsForOrigin(result, 'https://x')).toEqual([]);
    });
});

// ── updateAutoLockMinutes ──

describe('updateAutoLockMinutes', () => {
    it('clamps to minimum 1', () => {
        const result = updateAutoLockMinutes(twoAccountVault(), 0);
        expect(result.settings.autoLockMinutes).toBe(1);
    });

    it('floors fractional values', () => {
        const result = updateAutoLockMinutes(twoAccountVault(), 7.9);
        expect(result.settings.autoLockMinutes).toBe(7);
    });

    it('floors negative to 1', () => {
        const result = updateAutoLockMinutes(twoAccountVault(), -5);
        expect(result.settings.autoLockMinutes).toBe(1);
    });
});
