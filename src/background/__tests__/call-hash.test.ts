import { blake2AsHex } from '@polkadot/util-crypto';
import { describe, expect, it } from 'vitest';
import { keptCall, makesCallHash } from '../call-hash';

const CALL = '0x00000401';
const HASH = blake2AsHex(CALL, 256);

describe('the bytes of a call', () => {
    it.each([
        [CALL, HASH],
        [CALL.toUpperCase().replace('0X', '0x'), HASH.toUpperCase().replace('0X', '0x')],
    ])('make its hash: %s', (bytes, hash) => {
        expect(makesCallHash(bytes, hash)).toBe(true);
    });

    it.each(['0x00000402', '0x0000040', '0x', '', '00000401', 'a text'])('do not when they are %j', (bytes) => {
        expect(makesCallHash(bytes, HASH)).toBe(false);
        // A text has a hash too, which is not the one of a call.
        expect(makesCallHash(bytes, blake2AsHex(bytes, 256))).toBe(bytes === '0x00000402');
    });

    it('are taken from those kept only when they are its own', () => {
        const other = blake2AsHex('0x0504', 256);
        const kept = { [HASH]: CALL, [other]: CALL };
        expect([HASH, other, 'unknown'].map((hash) => keptCall(kept, hash))).toEqual([CALL, undefined, undefined]);
        expect(keptCall(undefined, HASH)).toBeUndefined();
    });
});
