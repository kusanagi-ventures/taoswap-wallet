// @vitest-environment jsdom
import { fromBufferToBase58 } from '@polkadot-api/substrate-bindings';
import { describe, expect, it } from 'vitest';
import { accountAddressesEqual, canonicalizeAccountAddress } from '../identity';

describe('account identity in browser environments', () => {
    const publicKey = new Uint8Array(32).fill(7);
    const prefix42 = fromBufferToBase58(42)(publicKey);
    const prefix43 = fromBufferToBase58(43)(publicKey);

    it('matches one AccountId across SS58 prefixes', () => {
        expect(accountAddressesEqual(prefix42, prefix43)).toBe(true);
    });

    it('rejects hex, invalid, and non-AccountId SS58 values', () => {
        expect(canonicalizeAccountAddress(`0x${'07'.repeat(32)}`)).toBeNull();
        expect(canonicalizeAccountAddress('not-an-address')).toBeNull();
        expect(canonicalizeAccountAddress(fromBufferToBase58(42)(new Uint8Array(8).fill(7)))).toBeNull();
    });
});
