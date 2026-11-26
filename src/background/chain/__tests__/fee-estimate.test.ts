/**
 * Unit tests for fee-estimate (src/background/chain/fee-estimate.ts).
 *
 * The payment_queryInfo response fixture mirrors a real Finney node response:
 * weight is returned as snake_case JSON numbers.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { SubstrateClient } from '@polkadot-api/substrate-client';
import { getFeeEstimate, getPaymentInfo } from '../fee-estimate';
import type { ParsedMetadata } from '../metadata';
import type { SignerPayloadJSON } from '../types';

const createTxMock = vi.fn(async () => new Uint8Array([0xde, 0xad]));

vi.mock('@polkadot-api/tx-utils', () => ({
    getPjsTxHelper: vi.fn(() => vi.fn(() => ({ createTx: createTxMock }))),
}));

const parsed = { rawHex: '0x00' } as ParsedMetadata;
const payload = {} as SignerPayloadJSON;

function makeClient(response: unknown): SubstrateClient & { request: ReturnType<typeof vi.fn> } {
    return { request: vi.fn(async () => response) } as unknown as SubstrateClient & {
        request: ReturnType<typeof vi.fn>;
    };
}

const liveFinneyResponse = {
    weight: { ref_time: 793661000, proof_size: 9753 },
    class: 'normal',
    partialFee: '124560',
};

beforeEach(() => {
    createTxMock.mockClear();
});

describe('getPaymentInfo', () => {
    it('parses snake_case weight from a real node response into bigints', async () => {
        const client = makeClient(liveFinneyResponse);
        const info = await getPaymentInfo(client, parsed, payload);
        expect(info).toEqual({
            partialFee: 124560n,
            weight: { refTime: 793661000n, proofSize: 9753n },
        });
    });

    it('accepts camelCase weight field spelling', async () => {
        const client = makeClient({
            weight: { refTime: '793661000', proofSize: '9753' },
            class: 'normal',
            partialFee: '124560',
        });
        const info = await getPaymentInfo(client, parsed, payload);
        expect(info.weight).toEqual({ refTime: 793661000n, proofSize: 9753n });
    });

    it('throws when the response has no weight', async () => {
        const client = makeClient({ class: 'normal', partialFee: '124560' });
        await expect(getPaymentInfo(client, parsed, payload)).rejects.toThrow(
            'payment_queryInfo response is missing weight',
        );
    });

    it('calls payment_queryInfo with the fake-signed extrinsic hex', async () => {
        const client = makeClient(liveFinneyResponse);
        await getPaymentInfo(client, parsed, payload);
        expect(client.request).toHaveBeenCalledWith('payment_queryInfo', ['0xdead']);
    });
});

describe('getFeeEstimate', () => {
    it('returns the partial fee as bigint', async () => {
        const client = makeClient(liveFinneyResponse);
        await expect(getFeeEstimate(client, parsed, payload)).resolves.toBe(124560n);
    });

    it('does not require weight in the response', async () => {
        const client = makeClient({ class: 'normal', partialFee: '42' });
        await expect(getFeeEstimate(client, parsed, payload)).resolves.toBe(42n);
    });
});
