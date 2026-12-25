/** The bytes that a signature covers, laid out by the real runtime 602. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { metadata as codec } from '@polkadot-api/substrate-bindings';
import { fromHex, toHex } from '@polkadot-api/utils';
import { describe, expect, it } from 'vitest';
import { CONTRADICTORY_NODE_ERROR } from '../../shared/tx-messages';
import { computeMetadataHash } from '../metadata-hash';
import { assertEndsWithDigest, bytesToSign } from '../signed-payload';

const REAL = new Uint8Array(
    gunzipSync(readFileSync(new URL('../../background/signing/__fixtures__/runtime-602.scale.gz', import.meta.url))),
);
type Extensions = Extract<ReturnType<typeof codec.dec>['metadata'], { tag: 'v15' }>['value']['extrinsic'];

function withExtensions(change: (extensions: Extensions['signedExtensions']) => Extensions['signedExtensions']) {
    const decoded = codec.dec(REAL);
    const { extrinsic } = decoded.metadata.value as { extrinsic: Extensions };
    extrinsic.signedExtensions = change(extrinsic.signedExtensions);
    return toHex(codec.enc(decoded));
}

const FINNEY = toHex(REAL);
const HASH = computeMetadataHash(FINNEY);
const payload = {
    address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    blockHash: `0x${'22'.repeat(32)}`,
    blockNumber: '0x64',
    era: '0x4502',
    genesisHash: `0x${'33'.repeat(32)}`,
    method: '0x000008aabb',
    nonce: '0x00000007',
    specVersion: '0x0000025a',
    tip: '0x0000000000000000',
    transactionVersion: '0x00000003',
    signedExtensions: [],
    version: 4,
    mode: 1,
    metadataHash: HASH,
};
/** The call, the era, the nonce and the tip; then the versions, the genesis and the block. */
const BEFORE = '000008aabb45021c00';
const SIGNED = `5a02000003000000${'33'.repeat(32)}${'22'.repeat(32)}`;

const digestAt = (extensions: Extensions['signedExtensions']) =>
    extensions.findIndex(({ identifier }) => identifier === 'CheckMetadataHash');

describe('bytesToSign', () => {
    it('ends with the digest of the metadata when the payload names it', () => {
        const { callData, bytes } = bytesToSign(FINNEY, payload);
        expect(toHex(callData)).toBe(payload.method);
        expect(toHex(bytes)).toBe(`0x${BEFORE}01${SIGNED}01${HASH.slice(2)}`);
    });

    it('names no digest in the other mode', () => {
        const { bytes } = bytesToSign(FINNEY, { ...payload, mode: 0, metadataHash: null });
        expect(toHex(bytes)).toBe(`0x${BEFORE}00${SIGNED}00`);
    });

    it.each<[string, (extensions: Extensions['signedExtensions']) => Extensions['signedExtensions']]>([
        ['signs no digest', (extensions) => extensions.filter((_, i) => i !== digestAt(extensions))],
        [
            'signs something after the digest',
            (extensions) => [
                extensions[digestAt(extensions)],
                ...extensions.filter((_, i) => i !== digestAt(extensions)),
            ],
        ],
    ])('refuses a runtime that %s', (_, change) => {
        const metadataHex = withExtensions(change);
        const named = { ...payload, metadataHash: computeMetadataHash(metadataHex) };
        expect(() => bytesToSign(metadataHex, named)).toThrow(CONTRADICTORY_NODE_ERROR);
        expect(() => bytesToSign(metadataHex, { ...payload, mode: 0, metadataHash: null })).not.toThrow();
    });

    it('refuses a digest that is not signed as one', () => {
        const named = { mode: 1, metadataHash: HASH };
        const ending = (option: string) => fromHex(`0x${BEFORE}${option}${HASH.slice(2)}`);
        expect(() => assertEndsWithDigest(ending('01'), FINNEY, named)).not.toThrow();
        expect(() => assertEndsWithDigest(ending('00'), FINNEY, named)).toThrow(CONTRADICTORY_NODE_ERROR);
    });

    it('refuses the digest of another metadata than the one that lays them out', () => {
        const other = withExtensions((extensions) => [...extensions].reverse());
        const metadataHash = computeMetadataHash(other);
        expect(() => bytesToSign(FINNEY, { ...payload, metadataHash })).toThrow(CONTRADICTORY_NODE_ERROR);
    });

    it('refuses the mode that names a digest without one', () => {
        expect(() => bytesToSign(FINNEY, { ...payload, metadataHash: null })).toThrow('Metadata hash is required.');
    });
});
