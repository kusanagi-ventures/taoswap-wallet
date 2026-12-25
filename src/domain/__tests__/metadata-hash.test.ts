import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { metadata as codec } from '@polkadot-api/substrate-bindings';
import { toHex } from '@polkadot-api/utils';
import { expect, it } from 'vitest';
import { computeMetadataHash, createMerkleized } from '../metadata-hash';

const REAL = new Uint8Array(
    gunzipSync(readFileSync(new URL('../../background/signing/__fixtures__/runtime-602.scale.gz', import.meta.url))),
);

it('gives the digest of Finney for its runtime 602, as the chain computes it', () => {
    expect(computeMetadataHash(toHex(REAL))).toBe('0xa2e60623d66ff8a26fef3f88595cf77cd1fa4612354f2b98fd9e7a1d570d0b67');
});

it('gives each metadata its own digest, whichever was hashed before', () => {
    const decoded = codec.dec(REAL);
    const { extrinsic } = decoded.metadata.value as { extrinsic: { signedExtensions: unknown[] } };
    extrinsic.signedExtensions.reverse();
    const other = codec.enc(decoded);
    expect(other.length).toBe(REAL.length);
    const [first, second] = [REAL, other].map((metadata) => toHex(createMerkleized(metadata).digest()));
    expect(second).not.toBe(first);
    expect([REAL, other, REAL].map((metadata) => computeMetadataHash(toHex(metadata)))).toEqual([first, second, first]);
});
