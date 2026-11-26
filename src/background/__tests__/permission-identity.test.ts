import { encodeAddress } from '@polkadot/util-crypto';
import { describe, expect, it } from 'vitest';
import { canonicalizeAccountAddress, resolveAccountIdentity } from '../permissions/identity';

const ZERO_PUBLIC_KEY = new Uint8Array(32);
const ZERO_KEY_PREFIX_0 = encodeAddress(ZERO_PUBLIC_KEY, 0);
const ZERO_KEY_PREFIX_42 = encodeAddress(ZERO_PUBLIC_KEY, 42);
const ZERO_KEY_PREFIX_BITTENSOR = encodeAddress(ZERO_PUBLIC_KEY, 13116);

describe('canonical account identity', () => {
    it('is independent of the SS58 prefix', () => {
        expect(canonicalizeAccountAddress(ZERO_KEY_PREFIX_0)).toBe(canonicalizeAccountAddress(ZERO_KEY_PREFIX_42));
        expect(canonicalizeAccountAddress(ZERO_KEY_PREFIX_42)).toBe(
            canonicalizeAccountAddress(ZERO_KEY_PREFIX_BITTENSOR),
        );
    });

    it.each(['', 'not-an-address', `0x${'00'.repeat(32)}`, encodeAddress(new Uint8Array(8), 42)])(
        'rejects invalid or non-AccountId32 input: %s',
        (address) => {
            expect(canonicalizeAccountAddress(address)).toBeNull();
        },
    );

    it('distinguishes not found, ambiguous, and unique identities', () => {
        expect(resolveAccountIdentity(ZERO_KEY_PREFIX_42, [])).toEqual({ status: 'not_found' });
        expect(
            resolveAccountIdentity(ZERO_KEY_PREFIX_42, [
                { address: ZERO_KEY_PREFIX_0 },
                { address: ZERO_KEY_PREFIX_BITTENSOR },
            ]),
        ).toEqual({ status: 'ambiguous' });
        expect(resolveAccountIdentity(ZERO_KEY_PREFIX_42, [{ address: ZERO_KEY_PREFIX_0 }])).toEqual({
            status: 'found',
            accountId: `0x${'00'.repeat(32)}`,
        });
        expect(resolveAccountIdentity('invalid', [{ address: ZERO_KEY_PREFIX_0 }])).toEqual({ status: 'invalid' });
    });
});
