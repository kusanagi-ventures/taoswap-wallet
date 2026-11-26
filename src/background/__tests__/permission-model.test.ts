import { describe, expect, it } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import type { AuthorizedSitesCache, VaultPlaintext, WalletAccountPublic } from '../../shared/types';
import { prunePermissionsForAccountIds } from '../../domain/vault';
import {
    buildAuthorizedSitesProjection,
    computePermissionRevocations,
    haveEqualAuthorizedSites,
    haveEqualEffectivePermissions,
    intersectAuthorizedSites,
} from '../permissions/model';

const ACCOUNT_A_KEY = new Uint8Array(32);
const ACCOUNT_A_PREFIX_0 = encodeAddress(ACCOUNT_A_KEY, 0);
const ACCOUNT_A_PREFIX_42 = encodeAddress(ACCOUNT_A_KEY, 42);
const ACCOUNT_B = encodeAddress(new Uint8Array(32).fill(1), 42);

function publicAccount(address: string, name = address): WalletAccountPublic {
    return { address, name, type: 'sr25519', genesisHash: '0xgenesis' };
}

function sites(entries: Array<[string, string[]]>): AuthorizedSitesCache {
    return Object.fromEntries(
        entries.map(([origin, addresses]) => [
            origin,
            {
                origin,
                accounts: addresses.map((address) => publicAccount(address)),
                updatedAt: '2026-01-01T00:00:00.000Z',
            },
        ]),
    );
}

describe('permission model', () => {
    it('builds a deterministic projection using permission updatedAt', () => {
        const vault = {
            version: 1,
            updatedAt: '2026-01-02T00:00:00.000Z',
            settings: {
                autoLockMinutes: 15,
                network: {
                    name: 'test',
                    rpcEndpoint: 'wss://example.test',
                    genesisHash: '0xgenesis',
                    chainId: 'test',
                },
            },
            accounts: [
                {
                    id: 'account-a',
                    label: 'A',
                    address: ACCOUNT_A_PREFIX_42,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: 'software', mnemonic: 'test-only' },
                },
            ],
            permissions: {
                'https://example.test': {
                    origin: 'https://example.test',
                    accountIds: ['account-a'],
                    updatedAt: '2026-01-01T03:00:00.000Z',
                },
            },
            networkData: {},
        } as VaultPlaintext;

        const first = buildAuthorizedSitesProjection(vault);
        const second = buildAuthorizedSitesProjection(vault);
        expect(second).toEqual(first);
        expect(first['https://example.test']?.updatedAt).toBe('2026-01-01T03:00:00.000Z');
    });

    it('rejects a permission whose storage key is not its canonical origin', () => {
        const vault = {
            version: 1,
            updatedAt: '2026-01-02T00:00:00.000Z',
            settings: {
                autoLockMinutes: 15,
                network: {
                    name: 'test',
                    rpcEndpoint: 'wss://example.test',
                    genesisHash: '0xgenesis',
                    chainId: 'test',
                },
            },
            accounts: [
                {
                    id: 'account-a',
                    label: 'A',
                    address: ACCOUNT_A_PREFIX_42,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: 'software', mnemonic: 'test-only' },
                },
            ],
            permissions: {
                'HTTPS://EXAMPLE.TEST': {
                    origin: 'HTTPS://EXAMPLE.TEST',
                    accountIds: ['account-a'],
                    updatedAt: '2026-01-01T03:00:00.000Z',
                },
            },
            networkData: {},
        } as VaultPlaintext;

        expect(() => buildAuthorizedSitesProjection(vault)).toThrow('Invalid permission origin.');
    });

    it('intersects logical AccountIds and is idempotent', () => {
        const left = sites([
            ['https://a.test', [ACCOUNT_A_PREFIX_0, ACCOUNT_B]],
            ['https://left-only.test', [ACCOUNT_B]],
        ]);
        const right = sites([
            ['https://a.test', [ACCOUNT_A_PREFIX_42]],
            ['https://right-only.test', [ACCOUNT_B]],
        ]);
        const intersection = intersectAuthorizedSites(left, right);

        expect(Object.keys(intersection)).toEqual(['https://a.test']);
        expect(intersection['https://a.test'].accounts.map((account) => account.address)).toEqual([ACCOUNT_A_PREFIX_0]);
        expect(intersectAuthorizedSites(intersection, intersection)).toEqual(intersection);
    });

    it('computes the exact revocation difference without touching unrelated origins', () => {
        const previous = sites([
            ['https://a.test', [ACCOUNT_A_PREFIX_0, ACCOUNT_B]],
            ['https://removed.test', [ACCOUNT_B]],
        ]);
        const target = sites([
            ['https://a.test', [ACCOUNT_A_PREFIX_42]],
            ['https://new.test', [ACCOUNT_B]],
        ]);

        expect(computePermissionRevocations(previous, target)).toEqual([
            {
                origin: 'https://a.test',
                accountIds: [expect.stringMatching(/^0x[0-9a-f]{64}$/)],
            },
            { origin: 'https://removed.test', accountIds: null },
        ]);
        expect(haveEqualEffectivePermissions(sites([['https://a.test', [ACCOUNT_A_PREFIX_0]]]), target)).toBe(false);
        expect(
            haveEqualEffectivePermissions(
                sites([['https://a.test', [ACCOUNT_A_PREFIX_0]]]),
                sites([['https://a.test', [ACCOUNT_A_PREFIX_42]]]),
            ),
        ).toBe(true);
    });

    it('distinguishes metadata changes from effective permission changes', () => {
        const base = sites([['https://a.test', [ACCOUNT_A_PREFIX_0]]]);
        const renamed = structuredClone(base);
        renamed['https://a.test'].accounts[0].name = 'Renamed';

        expect(haveEqualEffectivePermissions(base, renamed)).toBe(true);
        expect(haveEqualAuthorizedSites(base, renamed)).toBe(false);
        expect(haveEqualAuthorizedSites(base, structuredClone(base))).toBe(true);
    });

    it('removes duplicates and dangling internal account ids while preserving valid permissions', () => {
        const permissions = {
            'https://a.test': {
                origin: 'https://a.test',
                accountIds: ['a', 'missing', 'a'],
                updatedAt: '2026-01-01T00:00:00.000Z',
            },
            'https://empty.test': {
                origin: 'https://empty.test',
                accountIds: ['missing'],
                updatedAt: '2026-01-01T00:00:00.000Z',
            },
        };

        expect(prunePermissionsForAccountIds(permissions, new Set(['missing']))).toEqual({
            'https://a.test': {
                origin: 'https://a.test',
                accountIds: ['a'],
                updatedAt: '2026-01-01T00:00:00.000Z',
            },
        });
    });
});
