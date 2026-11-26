/**
 * Unit tests for accountDisplayName.
 *
 * The approval wizard receives addresses that a dApp may have re-encoded with its
 * own chain prefix. Labels must still resolve, otherwise the wizard shows a
 * truncated address where the account has a name.
 */
import { describe, expect, it } from 'vitest';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { accountDisplayName } from '../AccountInfoCard';
import { KIND, type VaultAccountPublicInfo } from '../../../../../shared/types';

const ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const POLKADOT_PREFIX = 0;

const accounts: VaultAccountPublicInfo[] = [
    {
        id: 'a1',
        label: 'Alice',
        address: ADDR,
        createdAt: '2026-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    },
];

describe('accountDisplayName', () => {
    it('resolves the label for the vault-format address', () => {
        expect(accountDisplayName(ADDR, accounts)).toBe('Alice');
    });

    it('resolves the label when the address arrives in a foreign ss58 prefix', () => {
        expect(accountDisplayName(encodeAddress(decodeAddress(ADDR), POLKADOT_PREFIX), accounts)).toBe('Alice');
    });

    it('falls back to a truncated address for an account the wallet does not hold', () => {
        const foreign = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
        expect(accountDisplayName(foreign, accounts)).not.toBe('Alice');
        expect(accountDisplayName(foreign, accounts)).toContain('...');
    });

    it('falls back to a truncated address when the account list is empty', () => {
        expect(accountDisplayName(ADDR, [])).toContain('...');
    });
});
