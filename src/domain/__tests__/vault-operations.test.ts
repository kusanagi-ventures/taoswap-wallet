/**
 * Unit tests for vault-operations (src/domain/__tests__/vault-operations.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { KIND, type LedgerSigner, type VaultPlaintext } from '../../shared/types';
import {
    getNetworkData,
    renameAccountInVault,
    setPinAccountInVault,
    addLedgerAccountToVault,
    addMultisigAccountToVault,
    getAllowedAccountIdsForOrigin,
    allowOriginForAccountIds,
    updateAutoLockMinutes,
    updateNetwork,
    isOriginAllowed,
    upgradeAccountSigner,
} from '../vault';
import { addProxyRelationship } from '../proxy';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', {
        value: webcrypto,
        configurable: true,
    });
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
        accounts: [
            {
                id: 'acct_a',
                label: 'Alice',
                address: '5Alice',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software, mnemonic: 'ma' },
            },
            {
                id: 'acct_b',
                label: 'Bob',
                address: '5Bob',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software, mnemonic: 'mb' },
            },
        ],
        permissions: {},
        networkData: {},
    };
}

describe('renameAccountInVault', () => {
    it('renames an existing account', () => {
        const result = renameAccountInVault(baseVault(), '5Alice', 'New Alice');
        expect(result.accounts[0].label).toBe('New Alice');
        expect(result.accounts[1].label).toBe('Bob');
    });

    it('trims whitespace from label', () => {
        const result = renameAccountInVault(baseVault(), '5Alice', '  Trimmed  ');
        expect(result.accounts[0].label).toBe('Trimmed');
    });

    it('bumps updatedAt', () => {
        const vault = baseVault();
        const result = renameAccountInVault(vault, '5Alice', 'Renamed');
        expect(result.updatedAt).not.toBe(vault.updatedAt);
    });

    it('does not mutate original vault', () => {
        const vault = baseVault();
        const snapshot = JSON.parse(JSON.stringify(vault));
        renameAccountInVault(vault, '5Alice', 'Changed');
        expect(vault).toEqual(snapshot);
    });

    it('throws for empty name', () => {
        expect(() => renameAccountInVault(baseVault(), '5Alice', '')).toThrow('empty');
    });

    it('throws for whitespace-only name', () => {
        expect(() => renameAccountInVault(baseVault(), '5Alice', '   ')).toThrow('empty');
    });

    it('throws for non-existent address', () => {
        expect(() => renameAccountInVault(baseVault(), '5Missing', 'X')).toThrow('not found');
    });
});

describe('setPinAccountInVault', () => {
    it('unpins an account', () => {
        const result = setPinAccountInVault(baseVault(), '5Alice', false);
        expect(result.accounts[0].pinned).toBe(false);
        expect(result.accounts[1].pinned).toBeUndefined();
    });

    it('re-pins a previously unpinned account', () => {
        const unpinned = setPinAccountInVault(baseVault(), '5Alice', false);
        const repinned = setPinAccountInVault(unpinned, '5Alice', true);
        expect(repinned.accounts[0].pinned).toBeUndefined();
    });

    it('bumps updatedAt', () => {
        const vault = baseVault();
        const result = setPinAccountInVault(vault, '5Alice', false);
        expect(result.updatedAt).not.toBe(vault.updatedAt);
    });

    it('does not mutate original vault', () => {
        const vault = baseVault();
        const snapshot = JSON.parse(JSON.stringify(vault));
        setPinAccountInVault(vault, '5Alice', false);
        expect(vault).toEqual(snapshot);
    });

    it('throws when unpinning the last pinned account', () => {
        const vault = setPinAccountInVault(baseVault(), '5Alice', false);
        expect(() => setPinAccountInVault(vault, '5Bob', false)).toThrow('At least one');
    });

    it('throws for non-existent address', () => {
        expect(() => setPinAccountInVault(baseVault(), '5Missing', false)).toThrow('not found');
    });
});

describe('addLedgerAccountToVault', () => {
    const ledgerParams = {
        address: '5LedgerAddr',
        publicKeyHex: '0xabc123',
        derivationPath: "m/44'/354'/0'/0'/0'",
        ledgerAccountIndex: 0,
        ledgerAddressOffset: 0,
    };

    it('adds ledger account to vault', () => {
        const result = addLedgerAccountToVault(baseVault(), ledgerParams);
        expect(result.accounts).toHaveLength(3);
        const added = result.accounts[2];
        expect(added.address).toBe('5LedgerAddr');
        expect(added.signer.kind).toBe(KIND.ledger);
        expect((added.signer as LedgerSigner).derivationPath).toBe("m/44'/354'/0'/0'/0'");
        expect('mnemonic' in added).toBe(false);
    });

    it('uses custom label', () => {
        const result = addLedgerAccountToVault(baseVault(), { ...ledgerParams, label: 'My Ledger' });
        expect(result.accounts[2].label).toBe('My Ledger');
    });

    it('uses default label from ledgerAccountIndex', () => {
        const result = addLedgerAccountToVault(baseVault(), { ...ledgerParams, ledgerAccountIndex: 3 });
        expect(result.accounts[2].label).toBe('Ledger 3');
    });

    it('generates unique id starting with acct_', () => {
        const result = addLedgerAccountToVault(baseVault(), ledgerParams);
        expect(result.accounts[2].id).toMatch(/^acct_/);
    });

    it('bumps updatedAt', () => {
        const vault = baseVault();
        const result = addLedgerAccountToVault(vault, ledgerParams);
        expect(result.updatedAt).not.toBe(vault.updatedAt);
    });

    it('throws on duplicate address', () => {
        expect(() => addLedgerAccountToVault(baseVault(), { ...ledgerParams, address: '5Alice' })).toThrow(
            'already exists',
        );
    });

    it('does not mutate original vault', () => {
        const vault = baseVault();
        const snapshot = JSON.parse(JSON.stringify(vault));
        addLedgerAccountToVault(vault, ledgerParams);
        expect(vault).toEqual(snapshot);
    });

    it('upgrades watch-only to ledger preserving id; delegate can hold vault-level proxy relationships after upgrade', () => {
        let vault: VaultPlaintext = {
            ...baseVault(),
            accounts: [
                ...baseVault().accounts,
                {
                    id: 'acct_watch',
                    label: 'My Watch',
                    address: '5WatchAddr',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.watch_only },
                },
            ],
        };
        let result = addLedgerAccountToVault(vault, { ...ledgerParams, address: '5WatchAddr', label: 'Ledger HW' });
        result = addProxyRelationship(result, {
            kind: KIND.proxy,
            delegateAddress: '5WatchAddr',
            realAddress: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
            proxyType: 'Any',
            delay: 0,
            realPaysFee: false,
        });
        expect(result.accounts).toHaveLength(3);
        const upgraded = result.accounts.find((a) => a.address === '5WatchAddr')!;
        expect(upgraded.id).toBe('acct_watch');
        expect(upgraded.signer.kind).toBe(KIND.ledger);
        expect(upgraded.label).toBe('Ledger HW');
        expect(getNetworkData(result).proxyRelationships).toHaveLength(1);
        expect(getNetworkData(result).proxyRelationships[0].delegateAddress).toBe('5WatchAddr');
    });

    it('upgrades watch-only to ledger keeping original label when none provided', () => {
        const vault: VaultPlaintext = {
            ...baseVault(),
            accounts: [
                ...baseVault().accounts,
                {
                    id: 'acct_w2',
                    label: 'My Watch',
                    address: '5WatchAddr2',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.watch_only },
                },
            ],
        };
        const result = addLedgerAccountToVault(vault, { ...ledgerParams, address: '5WatchAddr2' });
        expect(result.accounts.find((a) => a.address === '5WatchAddr2')!.label).toBe('My Watch');
    });

    it('throws when upgrading pure proxy address with ledger', () => {
        const vault: VaultPlaintext = {
            ...baseVault(),
            accounts: [
                ...baseVault().accounts,
                {
                    id: 'acct_pure',
                    label: 'Pure',
                    address: '5PureAddr',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.pure_proxy },
                },
            ],
        };
        expect(() => addLedgerAccountToVault(vault, { ...ledgerParams, address: '5PureAddr' })).toThrow(
            'already exists',
        );
    });
});

describe('upgradeAccountSigner', () => {
    const ledgerSigner: LedgerSigner = {
        kind: KIND.ledger,
        publicKeyHex: '0xabc123',
        derivationPath: "m/44'/354'/0'/0'/0'",
        ledgerAccountIndex: 0,
        ledgerAddressOffset: 0,
    };

    it('replaces signer and updates label', () => {
        const vault: VaultPlaintext = {
            ...baseVault(),
            accounts: [
                ...baseVault().accounts,
                {
                    id: 'acct_w',
                    label: 'Watch',
                    address: '5Watch',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.watch_only },
                },
            ],
        };
        const result = upgradeAccountSigner(vault, '5Watch', ledgerSigner, 'My Ledger');
        const upgraded = result.accounts.find((a) => a.address === '5Watch')!;
        expect(upgraded.signer).toEqual(ledgerSigner);
        expect(upgraded.label).toBe('My Ledger');
        expect(upgraded.id).toBe('acct_w');
    });

    it('keeps original label when no label provided', () => {
        const vault: VaultPlaintext = {
            ...baseVault(),
            accounts: [
                ...baseVault().accounts,
                {
                    id: 'acct_w',
                    label: 'Old Name',
                    address: '5Watch',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.watch_only },
                },
            ],
        };
        const result = upgradeAccountSigner(vault, '5Watch', ledgerSigner);
        expect(result.accounts.find((a) => a.address === '5Watch')!.label).toBe('Old Name');
    });

    it('throws for non-watch-only accounts', () => {
        expect(() => upgradeAccountSigner(baseVault(), '5Alice', ledgerSigner)).toThrow(
            'Can only upgrade watch only accounts.',
        );
    });

    it('throws for pure proxy accounts', () => {
        const vault: VaultPlaintext = {
            ...baseVault(),
            accounts: [
                ...baseVault().accounts,
                {
                    id: 'acct_p',
                    label: 'Pure',
                    address: '5Pure',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.pure_proxy },
                },
            ],
        };
        expect(() => upgradeAccountSigner(vault, '5Pure', ledgerSigner)).toThrow(
            'Can only upgrade watch only accounts.',
        );
    });
});

describe('addMultisigAccountToVault', () => {
    const signatories = [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`, `0x${'33'.repeat(32)}`];

    it('adds multisig account and stores metadata', () => {
        const result = addMultisigAccountToVault(baseVault(), signatories, 2, 'Treasury');
        const added = result.accounts.at(-1);
        expect(added?.signer.kind).toBe(KIND.multisig);
        if (added?.signer.kind === KIND.multisig) {
            expect(added.signer.threshold).toBe(2);
            expect(added.signer.signatories).toEqual(signatories);
        }
    });

    it('rejects invalid threshold', () => {
        expect(() => addMultisigAccountToVault(baseVault(), signatories, 4)).toThrow('Threshold');
    });
});

describe('getAllowedAccountIdsForOrigin', () => {
    it('returns empty array for unknown origin', () => {
        expect(getAllowedAccountIdsForOrigin(baseVault(), 'https://unknown')).toEqual([]);
    });

    it('returns account ids for allowed origin', () => {
        const vault = allowOriginForAccountIds(baseVault(), 'https://app.example', ['acct_a', 'acct_b']);
        expect(getAllowedAccountIdsForOrigin(vault, 'https://app.example')).toEqual(['acct_a', 'acct_b']);
    });

    it('normalizes origin', () => {
        const vault = allowOriginForAccountIds(baseVault(), 'https://app.example/path', ['acct_a']);
        expect(getAllowedAccountIdsForOrigin(vault, 'https://app.example/other')).toEqual(['acct_a']);
    });
});

describe('updateAutoLockMinutes edge cases', () => {
    it('handles large values', () => {
        const result = updateAutoLockMinutes(baseVault(), 999);
        expect(result.settings.autoLockMinutes).toBe(999);
    });

    it('NaN propagates through Math.max/floor (no clamping)', () => {
        const result = updateAutoLockMinutes(baseVault(), NaN);
        expect(result.settings.autoLockMinutes).toBeNaN();
    });
});

describe('updateNetwork', () => {
    it('replaces network settings', () => {
        const newNetwork = {
            name: 'Custom Net',
            rpcEndpoint: 'wss://custom.io',
            genesisHash: '0xdeadbeef',
            chainId: 'custom',
        };
        const result = updateNetwork(baseVault(), newNetwork);
        expect(result.settings.network).toEqual(newNetwork);
    });

    it('bumps updatedAt', () => {
        const vault = baseVault();
        const result = updateNetwork(vault, vault.settings.network);
        expect(result.updatedAt).not.toBe(vault.updatedAt);
    });

    it('does not mutate original', () => {
        const vault = baseVault();
        const snapshot = JSON.parse(JSON.stringify(vault));
        updateNetwork(vault, { name: 'X', rpcEndpoint: 'wss://x', genesisHash: '0x', chainId: 'x' });
        expect(vault).toEqual(snapshot);
    });
});

describe('isOriginAllowed', () => {
    it('returns true for allowed origin', () => {
        const vault = allowOriginForAccountIds(baseVault(), 'https://dapp.io', ['acct_a']);
        expect(isOriginAllowed(vault, 'https://dapp.io')).toBe(true);
    });

    it('returns false for unknown origin', () => {
        expect(isOriginAllowed(baseVault(), 'https://evil.com')).toBe(false);
    });
});
