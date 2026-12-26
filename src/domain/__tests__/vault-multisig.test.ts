/**
 * Unit tests for vault-multisig (src/domain/__tests__/vault-multisig.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createKeyMulti, decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import { KIND, type VaultPlaintext } from '../../shared/types';
import { BITTENSOR_SS58_PREFIX } from '../../shared/constants';
import { addMultisigAccountToVault, deriveMultisigAddress, deriveSafeMultisigAddress } from '../vault';
import { buildSigningKey, toPublicAccountInfo } from '../accounts';
import shared from './fixtures/multisig_vectors.json';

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
                genesisHash: '0x00',
                chainId: 'test',
            },
        },
        accounts: [
            {
                id: 'acct_1',
                label: 'Main',
                address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: {
                    kind: KIND.software,
                    mnemonic:
                        'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
                },
            },
        ],
        permissions: {},
        networkData: {},
    };
}

describe('multisig vault helpers', () => {
    const signatories = [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`, `0x${'33'.repeat(32)}`];

    it("derives the account of a safe multisig as the runtime's own test does, in any order", () => {
        // `uses_first_full_hash_and_binds_every_manifest_field`, primitives/hashed/src/safe.rs
        const [first, second] = [1, 2].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
        const account = '0x2a229586f1080d8fe0c8b0054e714552eeff5d1c852d931c07075c3c5acd5f6d';
        expect(u8aToHex(decodeAddress(deriveSafeMultisigAddress([first, second], 2)))).toBe(account);
        expect(u8aToHex(decodeAddress(deriveSafeMultisigAddress([second, first], 2)))).toBe(account);
        expect(u8aToHex(decodeAddress(deriveSafeMultisigAddress([first, second], 1)))).not.toBe(account);
    });

    it('adds multisig account to vault', () => {
        const result = addMultisigAccountToVault(baseVault(), signatories, 2, 'Treasury multisig');
        expect(result.accounts).toHaveLength(2);
        const added = result.accounts[1];
        expect(added.address).toMatch(/^5/);
        expect(added.signer.kind).toBe(KIND.multisig);
        if (added.signer.kind === KIND.multisig) expect(added.signer.threshold).toBe(2);
    });

    it('rejects duplicate signatories', () => {
        expect(() => addMultisigAccountToVault(baseVault(), [signatories[0], signatories[0]], 2)).toThrow(
            'Duplicate signatories',
        );
    });

    it('derives address compatible with util-crypto', () => {
        const expected = encodeAddress(createKeyMulti(signatories, 2), BITTENSOR_SS58_PREFIX);
        expect(deriveMultisigAddress(signatories, 2)).toBe(expected);
    });

    it.each(shared.multisigs)('derives the account every Taoswap client derives: $legacy', (multisig) => {
        const { signatories, threshold, legacy, safe } = multisig;
        for (const set of [signatories, [...signatories].reverse()])
            expect([deriveMultisigAddress(set, threshold), deriveSafeMultisigAddress(set, threshold)]).toEqual([
                legacy,
                safe,
            ]);
    });

    it('buildSigningKey rejects multisig account', () => {
        const multisigVault = addMultisigAccountToVault(baseVault(), signatories, 2);
        const multisig = multisigVault.accounts[1];
        expect(() => buildSigningKey(multisig)).toThrow('Cannot build signing key for non-software account.');
    });

    it('toPublicAccountInfo includes multisig fields', () => {
        const multisigVault = addMultisigAccountToVault(baseVault(), signatories, 2);
        const multisig = multisigVault.accounts[1];
        const info = toPublicAccountInfo(multisig);
        expect(info.signer.kind).toBe(KIND.multisig);
        if (info.signer.kind === KIND.multisig) {
            expect(info.signer.threshold).toBe(2);
            expect(info.signer.signatories).toEqual(signatories);
        }
    });
});
