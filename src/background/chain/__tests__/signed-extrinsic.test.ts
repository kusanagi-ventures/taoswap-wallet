import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCreateTx = vi.fn(
    async (_pk: Uint8Array, _st: string, _sign: () => Uint8Array) => new Uint8Array([0x84, 0x01, 0x02]),
);

vi.mock('@polkadot-api/tx-utils', () => ({
    getPjsTxHelper: vi.fn(() => () => ({
        createTx: mockCreateTx,
    })),
}));

import { assembleSignedExtrinsic } from '../signed-extrinsic';
import type { ParsedMetadata } from '../metadata';

const ALICE_SS58 = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const fakeParsed = { rawHex: '0x00' } as ParsedMetadata;

function makePayload(address: string) {
    return {
        address,
        blockHash: '0x' + '00'.repeat(32),
        blockNumber: '0x01',
        era: '0x0000',
        genesisHash: '0x' + '00'.repeat(32),
        method: '0x0501',
        nonce: '0x00000000',
        specVersion: '0x000001b0',
        tip: '0x' + '00'.repeat(8),
        transactionVersion: '0x00000001',
        signedExtensions: [],
        version: 4,
        mode: 1,
        metadataHash: '0x' + '00'.repeat(32),
        withSignedTransaction: true,
    };
}

describe('assembleSignedExtrinsic', () => {
    beforeEach(() => {
        mockCreateTx.mockClear();
    });

    it('derives 32-byte publicKey from SS58 address when signerPublicKey is omitted', async () => {
        const sig = new Uint8Array(64).fill(0xab);
        await assembleSignedExtrinsic(fakeParsed, makePayload(ALICE_SS58), sig);

        expect(mockCreateTx).toHaveBeenCalledTimes(1);
        const receivedPubKey = mockCreateTx.mock.calls[0]![0] as unknown as Uint8Array;
        expect(receivedPubKey).toBeInstanceOf(Uint8Array);
        expect(receivedPubKey.length).toBe(32);
    });

    it('uses explicit signerPublicKey when provided', async () => {
        const sig = new Uint8Array(64).fill(0xab);
        const explicitKey = new Uint8Array(32).fill(0xff);
        await assembleSignedExtrinsic(fakeParsed, makePayload(ALICE_SS58), sig, explicitKey);

        const receivedPubKey = mockCreateTx.mock.calls[0]![0] as unknown as Uint8Array;
        expect(receivedPubKey).toBe(explicitKey);
    });

    it('throws on invalid address when signerPublicKey is omitted', async () => {
        const sig = new Uint8Array(64).fill(0xab);
        await expect(assembleSignedExtrinsic(fakeParsed, makePayload('garbage'), sig)).rejects.toThrow(
            'Invalid signer address',
        );
    });

    it('returns txHash and signedTxHex', async () => {
        const sig = new Uint8Array(64).fill(0xab);
        const result = await assembleSignedExtrinsic(fakeParsed, makePayload(ALICE_SS58), sig);
        expect(result.txHash).toMatch(/^0x[0-9a-f]{64}$/);
        expect(result.signedTxHex).toMatch(/^0x/);
        expect(result.signedTxBytes).toBeInstanceOf(Uint8Array);
    });

    it('defaults signingType to Sr25519 when omitted', async () => {
        const sig = new Uint8Array(64).fill(0xab);
        await assembleSignedExtrinsic(fakeParsed, makePayload(ALICE_SS58), sig);
        expect(mockCreateTx.mock.calls[0]![1]).toBe('Sr25519');
    });

    it('passes explicit signingType (Ed25519) through to createTx', async () => {
        const sig = new Uint8Array(64).fill(0xab);
        await assembleSignedExtrinsic(fakeParsed, makePayload(ALICE_SS58), sig, undefined, 'Ed25519');
        expect(mockCreateTx.mock.calls[0]![1]).toBe('Ed25519');
    });
});
