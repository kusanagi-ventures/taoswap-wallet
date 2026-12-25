/**
 * Unit tests for ledger-signing (src/domain/__tests__/ledger-signing.test.ts).
 */
import { hexToU8a } from '@polkadot/util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NetworkConfig, SignPayloadRequest } from '../../shared/types';
import { createLedgerSigningPayload } from '../../background/ledger/signing';

const merkleizeMetadataMock = vi.fn();

const mockChainHandle: any = {
    getMetadataHex: vi.fn(),
    getMetadataAtBlock: vi.fn(),
    specVersion: 1,
    endpoint: 'wss://lite.sub.latent.to:443',
};

vi.mock('../../background/chain', () => ({
    getChainHandle: vi.fn().mockImplementation(async () => mockChainHandle),
}));

vi.mock('@polkadot-api/merkleize-metadata', () => ({
    merkleizeMetadata: (...args: unknown[]) => merkleizeMetadataMock(...args),
}));

vi.mock('../../background/utils', () => ({
    withTimeout: vi.fn((_p: Promise<unknown>) => _p),
}));

vi.mock('@polkadot-api/tx-utils', () => ({
    getPjsTxHelper: vi.fn(() => ({ mode, metadataHash }: { mode?: number; metadataHash?: string }) => ({
        callData: new Uint8Array([0xab, 0xcd]),
        extra: new Uint8Array([0x01]),
        additionalSigned: mode === 1 ? hexToU8a(`0x01${metadataHash!.slice(2)}`) : new Uint8Array([0x02]),
    })),
}));

function makeNetwork(): NetworkConfig {
    return {
        name: 'Latent',
        rpcEndpoint: 'wss://lite.sub.latent.to:443',
        genesisHash: `0x${'11'.repeat(32)}`,
        chainId: 'bittensor-finney',
    };
}

function makeRequest(): SignPayloadRequest {
    return {
        id: 1,
        address: '5Main',
        blockHash: `0x${'22'.repeat(32)}`,
        blockNumber: '1',
        era: '0x00',
        genesisHash: `0x${'11'.repeat(32)}`,
        method: '0x0501',
        nonce: '0',
        specVersion: '1',
        tip: '0',
        transactionVersion: '1',
        version: 4,
    };
}

function toHex(bytes: Uint8Array): string {
    return (
        '0x' +
        Array.from(bytes)
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('')
    );
}

describe('ledger-signing domain', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        merkleizeMetadataMock.mockImplementation((metadataBytes: Uint8Array) => {
            const first = metadataBytes[0] ?? 0;
            const digest = new Uint8Array(32).fill(first);
            return {
                digest: () => digest,
                getProofForExtrinsicPayload: () => new Uint8Array([first, 99]),
            };
        });
        mockChainHandle.getMetadataHex.mockReturnValue(toHex(new Uint8Array([9, 9])));
        mockChainHandle.getMetadataAtBlock.mockResolvedValue(toHex(new Uint8Array([5, 5])));
    });

    it('createLedgerSigningPayload uses inline metadata path without chain call', async () => {
        const request: SignPayloadRequest = {
            ...makeRequest(),
            metadataBytesHex: '0x010203',
            payloadToSignHex: '0xaabb',
        };

        const payload = await createLedgerSigningPayload(request, makeNetwork());
        expect(mockChainHandle.getMetadataAtBlock).not.toHaveBeenCalled();
        expect(Array.from(payload.payloadToSign)).toEqual([0xaa, 0xbb]);
        expect(payload.metadataProof).toBeInstanceOf(Uint8Array);
    });

    it('createLedgerSigningPayload throws on inline metadata hash mismatch in mode=1', async () => {
        const request: SignPayloadRequest = {
            ...makeRequest(),
            mode: 1,
            metadataHash: `0x${'ff'.repeat(32)}`,
            metadataBytesHex: '0x010203',
            payloadToSignHex: '0xaabb',
        };

        await expect(createLedgerSigningPayload(request, makeNetwork())).rejects.toThrow(
            'Ledger metadata digest mismatch',
        );
    });

    it('createLedgerSigningPayload chain path selects first candidate in mode=0', async () => {
        const payload = await createLedgerSigningPayload(makeRequest(), makeNetwork());
        expect(payload.metadataProof).toEqual(new Uint8Array([5, 99]));
    });

    it('createLedgerSigningPayload mode=1 selects candidate matching metadataHash', async () => {
        const latestDigest = `0x${'09'.repeat(32)}`;

        const payload = await createLedgerSigningPayload(
            { ...makeRequest(), mode: 1, metadataHash: latestDigest },
            makeNetwork(),
        );

        expect(payload.metadataProof).toEqual(new Uint8Array([9, 99]));
    });

    it('createLedgerSigningPayload mode=1 throws when no candidate hash matches', async () => {
        await expect(
            createLedgerSigningPayload(
                { ...makeRequest(), mode: 1, metadataHash: `0x${'ff'.repeat(32)}` },
                makeNetwork(),
            ),
        ).rejects.toThrow('Ledger metadata digest mismatch');
    });

    it('createLedgerSigningPayload throws when chain handle fails', async () => {
        const { getChainHandle } = await import('../../background/chain');
        (getChainHandle as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('WS timeout'));

        await expect(createLedgerSigningPayload(makeRequest(), makeNetwork())).rejects.toThrow();
    });
});
