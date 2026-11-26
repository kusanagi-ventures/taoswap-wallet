import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCreateTx = vi.fn(
    async (_pk: Uint8Array, _st: string, _sign: () => Uint8Array) => new Uint8Array([0x84, 0x01, 0x02]),
);

vi.mock('@polkadot-api/tx-utils', () => ({
    getPjsTxHelper: vi.fn(() => () => ({
        createTx: mockCreateTx,
    })),
}));

vi.mock('../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue({
        getMetadataHex: vi.fn().mockReturnValue('0x' + '00'.repeat(50)),
    }),
}));

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: (e: unknown) => String(e),
}));

import { buildSignedExtrinsic } from '../signing/build-extrinsic';

const ALICE_SS58 = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const FAKE_SIG = '0x' + 'ab'.repeat(64);

function makeParams(address: string) {
    return {
        method: '0x0501',
        version: 4,
        address,
        signature: FAKE_SIG,
        blockHash: '0x' + '00'.repeat(32),
        era: '0x0000',
        genesisHash: '0x' + '00'.repeat(32),
        nonce: '0x00000000',
        specVersion: '0x000001b0',
        tip: '0x' + '00'.repeat(8),
        transactionVersion: '0x00000001',
        metadataRpc: '0x' + '00'.repeat(50),
    };
}

describe('buildSignedExtrinsic', () => {
    beforeEach(() => {
        mockCreateTx.mockClear();
    });

    it('derives 32-byte publicKey from SS58 address', async () => {
        await buildSignedExtrinsic(makeParams(ALICE_SS58), 'wss://test');

        expect(mockCreateTx).toHaveBeenCalledTimes(1);
        const receivedPubKey = mockCreateTx.mock.calls[0]![0];
        expect(receivedPubKey).toBeInstanceOf(Uint8Array);
        expect(receivedPubKey.length).toBe(32);
    });

    it('throws on invalid address', async () => {
        await expect(buildSignedExtrinsic(makeParams('garbage'), 'wss://test')).rejects.toThrow(
            'Invalid signer address',
        );
    });

    it('signs with Sr25519 for a bare 64-byte signature', async () => {
        await buildSignedExtrinsic(makeParams(ALICE_SS58), 'wss://test');
        expect(mockCreateTx.mock.calls[0]![1]).toBe('Sr25519');
    });

    it('signs with Ed25519 for a 0x00-prefixed MultiSignature and strips the prefix', async () => {
        const params = { ...makeParams(ALICE_SS58), signature: '0x00' + 'ab'.repeat(64) };
        await buildSignedExtrinsic(params, 'wss://test');
        expect(mockCreateTx.mock.calls[0]![1]).toBe('Ed25519');
        const signFn = mockCreateTx.mock.calls[0]![2];
        expect(signFn()).toEqual(new Uint8Array(64).fill(0xab));
    });

    it('signs with Sr25519 for a 0x01-prefixed MultiSignature and strips the prefix', async () => {
        const params = { ...makeParams(ALICE_SS58), signature: '0x01' + 'ab'.repeat(64) };
        await buildSignedExtrinsic(params, 'wss://test');
        expect(mockCreateTx.mock.calls[0]![1]).toBe('Sr25519');
        const signFn = mockCreateTx.mock.calls[0]![2];
        expect(signFn()).toEqual(new Uint8Array(64).fill(0xab));
    });
});
