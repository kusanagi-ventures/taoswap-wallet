import { describe, expect, it, vi } from 'vitest';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { blake2AsHex, blake2AsU8a } from '@polkadot/util-crypto';
import { asMultiAnchors, callBytesByHash } from '../call-in-extrinsic';

// Counted, not replaced: how many runs a search hashes is what keeps it linear.
vi.mock('@polkadot/util-crypto', async (original) => {
    const actual = await original<typeof import('@polkadot/util-crypto')>();
    return { ...actual, blake2AsU8a: vi.fn(actual.blake2AsU8a) };
});

// Testnet block 7,502,044, extrinsic 8: a multisig operation opened by `as_multi`, read here
// with no runtime and no state of that block.
const OPENED =
    '0x0d048400ee3eb232a97232689b52a0307237fd397829c22958980649a96f3880f1aae04b01ae076e6110f7ca3b688c89d27a6ecec693831cbf73f3ec4d77ed5c819709ff45b288a003e1d32cf6cd13ba71c8b9756e9d970caaf9a45748a4bce02913b427815401550300000d010200080668cb3d398af44edf86c7bd98ec84a788120a735ee5a0f3d9c7155754b3ec7b98b5e72d1758bd4f590f4d3eb253048d55976baafa93032365790f1410be7a2c001000000ec49a06c71124155084983d2512fb8c8e3ee065d39868fb8704f6e9b1dac4e4010005030098b5e72d1758bd4f590f4d3eb253048d55976baafa93032365790f1410be7a2c821a060002286bee82841e00';
const OPENED_HASH = '0x7853d26f6c2c881c0c63db5c59e16c284d42508baf860e78c1729930be6ac1ee';
const OPENED_CALL =
    '0x1000000ec49a06c71124155084983d2512fb8c8e3ee065d39868fb8704f6e9b1dac4e4010005030098b5e72d1758bd4f590f4d3eb253048d55976baafa93032365790f1410be7a2c821a0600';

// The multisig it opened: 2 of 3, opened by its depositor.
const DEPOSITOR = '5HT5su1qsrUwpAxmJANLjgmqzUajvqQvS3kFQaHaQWi4tsAr';
const SIGNATORIES = [
    DEPOSITOR,
    '5CD7GtYfxdQYFwWtdEhoYW6bfGNa6vwBVZmwvWxBMFwY8w5C',
    '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu',
];
const anchors = asMultiAnchors({ threshold: 2, signatories: SIGNATORIES, signers: [DEPOSITOR] });

describe('a call found in an extrinsic by its hash alone', () => {
    it('finds it right after the arguments the multisig encodes before it', () => {
        const found = callBytesByHash(hexToU8a(OPENED), OPENED_HASH, anchors);
        expect(found && u8aToHex(found)).toBe(OPENED_CALL);
    });

    it('a large extrinsic is read in linear time when its arguments are known, never searched blind', () => {
        // The same opening, its call carried with 64 KB before it: found at once by its arguments.
        const opened = hexToU8a(OPENED);
        const large = new Uint8Array(64 * 1024 + opened.length);
        large.set(opened, 64 * 1024);
        const started = performance.now();
        expect(u8aToHex(callBytesByHash(large, OPENED_HASH, anchors)!)).toBe(OPENED_CALL);
        expect(performance.now() - started).toBeLessThan(1_000);
        // Without them, a large extrinsic is not searched: the cost would be its length squared.
        expect(callBytesByHash(large, OPENED_HASH)).toBeNull();
    });

    it('copies of the arguments put in a call on purpose do not make the search square', () => {
        // 64 KB of the multisig's arguments over and over: only the first places are tried.
        const copy = new Uint8Array([...anchors[0], 0]);
        const decoys = new Uint8Array(copy.length * Math.floor(65_536 / copy.length));
        for (let at = 0; at < decoys.length; at += copy.length) decoys.set(copy, at);
        vi.mocked(blake2AsU8a).mockClear();
        expect(callBytesByHash(decoys, OPENED_HASH, anchors)).toBeNull();
        // Four places, each against the last ends the call may take (`max_weight` after it).
        expect(vi.mocked(blake2AsU8a).mock.calls.length).toBeLessThanOrEqual(4 * 19);
    });

    it('finds the call a real opening carries, byte for byte', () => {
        const found = callBytesByHash(hexToU8a(OPENED), OPENED_HASH);
        expect(found && u8aToHex(found)).toBe(OPENED_CALL);
        expect(blake2AsHex(OPENED_CALL, 256)).toBe(OPENED_HASH);
    });

    it('finds a call carried by a wrapper, anywhere in a short extrinsic', () => {
        const call = '0x0503' + '11'.repeat(33);
        const hash = blake2AsHex(call, 256);
        const wrapped = hexToU8a(`0x${'ab'.repeat(40)}${call.slice(2)}${'cd'.repeat(30)}`);
        expect(u8aToHex(callBytesByHash(wrapped, hash)!)).toBe(call);
    });

    it('an approval by hash carries no call: nothing is found', () => {
        const hash = blake2AsHex('0x0503' + '11'.repeat(33), 256);
        const byHash = hexToU8a(`0x${'ab'.repeat(40)}${hash.slice(2)}${'cd'.repeat(30)}`);
        expect(callBytesByHash(byHash, hash)).toBeNull();
        expect(callBytesByHash(hexToU8a(OPENED), hash)).toBeNull();
        expect(callBytesByHash(hexToU8a(OPENED), '0x1234')).toBeNull();
    });
});
