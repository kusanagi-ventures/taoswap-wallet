/**
 * Unit tests for src/shared/identity.ts.
 * Tests are written before implementation (TDD).
 */
import { encodeAddress } from '@polkadot/util-crypto';
import { describe, expect, it } from 'vitest';
import {
    accountAddressesEqual,
    canonicalizeAccountAddress,
    findAccountByAddress,
    isValidSS58Address,
} from '../identity';
import addresses from './fixtures/ss58_derivation_vectors.json';

const ZERO_PUBLIC_KEY = new Uint8Array(32);
const ADDR_PREFIX_0 = encodeAddress(ZERO_PUBLIC_KEY, 0);
const ADDR_PREFIX_42 = encodeAddress(ZERO_PUBLIC_KEY, 42);
const ADDR_PREFIX_13116 = encodeAddress(ZERO_PUBLIC_KEY, 13116);

describe('findAccountByAddress', () => {
    const accounts = [
        { id: 'a', address: ADDR_PREFIX_42 },
        { id: 'b', address: ADDR_PREFIX_13116 },
    ];

    it('finds by exact match (fast path)', () => {
        expect(findAccountByAddress(accounts, ADDR_PREFIX_42)?.id).toBe('a');
        expect(findAccountByAddress(accounts, ADDR_PREFIX_13116)?.id).toBe('b');
    });

    it('finds by canonical AccountId when prefix differs (cross-prefix dApp address)', () => {
        // dApp sends prefix-0 address; vault stores prefix-42 — same public key
        expect(findAccountByAddress(accounts, ADDR_PREFIX_0)?.id).toBe('a');
    });

    it('returns undefined for a genuinely unknown address (different key)', () => {
        const other = encodeAddress(new Uint8Array(32).fill(1), 42);
        expect(findAccountByAddress(accounts, other)).toBeUndefined();
    });

    it('returns undefined for an invalid/non-SS58 address', () => {
        expect(findAccountByAddress(accounts, 'not-an-address')).toBeUndefined();
        expect(findAccountByAddress(accounts, '')).toBeUndefined();
    });

    it('returns undefined on empty accounts list', () => {
        expect(findAccountByAddress([], ADDR_PREFIX_42)).toBeUndefined();
    });

    it('prefers exact match over canonical when both would match', () => {
        const multiPrefixAccounts = [
            { id: 'exact', address: ADDR_PREFIX_42 },
            { id: 'canonical', address: ADDR_PREFIX_13116 },
        ];
        // Both share the same public key; exact match should win
        expect(findAccountByAddress(multiPrefixAccounts, ADDR_PREFIX_42)?.id).toBe('exact');
    });
});

describe('canonicalizeAccountAddress (re-exported from shared/identity)', () => {
    it('is independent of SS58 prefix', () => {
        expect(canonicalizeAccountAddress(ADDR_PREFIX_0)).toBe(canonicalizeAccountAddress(ADDR_PREFIX_42));
        expect(canonicalizeAccountAddress(ADDR_PREFIX_42)).toBe(canonicalizeAccountAddress(ADDR_PREFIX_13116));
    });

    it('returns null for invalid input', () => {
        expect(canonicalizeAccountAddress('')).toBeNull();
        expect(canonicalizeAccountAddress('not-an-address')).toBeNull();
        expect(canonicalizeAccountAddress(`0x${'00'.repeat(32)}`)).toBeNull();
    });
});

describe('accountAddressesEqual', () => {
    it('matches the same AccountId across SS58 prefixes', () => {
        expect(accountAddressesEqual(ADDR_PREFIX_0, ADDR_PREFIX_42)).toBe(true);
        expect(accountAddressesEqual(ADDR_PREFIX_42, ADDR_PREFIX_13116)).toBe(true);
    });

    it('retains exact matching for synthetic test addresses', () => {
        expect(accountAddressesEqual('5Synthetic', '5Synthetic')).toBe(true);
        expect(accountAddressesEqual('5Synthetic', '5Other')).toBe(false);
    });
});

describe('isValidSS58Address', () => {
    it.each(addresses.vectors.map((vector) => [vector.note ?? vector.path, vector] as const))(
        'takes an account of any path, and nothing that is none: %s',
        (_name, { kind, address, input, note }) => {
            if (kind === 'derivation') expect(isValidSS58Address(address!)).toBe(true);
            // A field takes an address pasted with blanks around it.
            else expect(isValidSS58Address(input!)).toBe(note === 'a leading space');
        },
    );

    it('trims whitespace before validating', () => {
        expect(isValidSS58Address('  5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY  ')).toBe(true);
    });
});
