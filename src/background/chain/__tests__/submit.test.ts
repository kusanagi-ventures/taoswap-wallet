import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SubstrateClient } from '@polkadot-api/substrate-client';
import { blake2b } from '@noble/hashes/blake2b';
import { toHex, fromHex } from '@polkadot-api/utils';
import { submitAndWatch, submitExtrinsic, TransactionRefusedError } from '../submit';
import { RPC_METHODS } from '../consts';

const SIGNED_TX_HEX = '0x' + 'ab'.repeat(40);
const EXPECTED_TX_HASH = toHex(blake2b(fromHex(SIGNED_TX_HEX), { dkLen: 32 }));
const BLOCK_HASH = '0x' + '11'.repeat(32);
const SUB_ID = 'watch-sub-1';

interface StatusSubscriber {
    next: (data: unknown) => void;
    error: (e: Error) => void;
}

/**
 * Build a SubstrateClient mock where _request simulates the
 * author_submitAndWatchExtrinsic subscription handshake and exposes
 * the status subscriber for the test to push TransactionStatus updates.
 */
function makeClient(blockExtrinsics: string[] = [SIGNED_TX_HEX]) {
    let subscriber: StatusSubscriber | null = null;
    const unsubLocal = vi.fn();
    const request = vi.fn(async (method: string) => {
        if (method === RPC_METHODS.chain_getBlock) {
            return { block: { extrinsics: blockExtrinsics, header: { number: '0x2a' } } };
        }
        if (method === RPC_METHODS.author_unwatchExtrinsic) return true;
        if (method === RPC_METHODS.author_submitExtrinsic) return EXPECTED_TX_HASH;
        throw new Error(`unexpected request: ${method}`);
    });
    const _request = vi.fn(
        (
            _method: string,
            _params: unknown[],
            cb: { onSuccess: (result: unknown, follow: unknown) => void; onError: (e: Error) => void },
        ) => {
            cb.onSuccess(SUB_ID, (_id: string, sub: StatusSubscriber) => {
                subscriber = sub;
                return unsubLocal;
            });
            return () => {};
        },
    );
    const client = { request, _request } as unknown as SubstrateClient;
    return {
        client,
        request,
        _request,
        unsubLocal,
        pushStatus: (status: unknown) => subscriber?.next(status),
        failSubscription: (err: Error) => subscriber?.error(err),
    };
}

describe('submitExtrinsic', () => {
    it('submits via author_submitExtrinsic and returns the tx hash', async () => {
        const { client, request } = makeClient();
        const hash = await submitExtrinsic(client, SIGNED_TX_HEX);
        expect(hash).toBe(EXPECTED_TX_HASH);
        expect(request).toHaveBeenCalledWith(RPC_METHODS.author_submitExtrinsic, [SIGNED_TX_HEX]);
    });
});

describe('submitAndWatch', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('subscribes via author_submitAndWatchExtrinsic with the signed tx', async () => {
        const { client, _request, pushStatus } = makeClient();
        const promise = submitAndWatch(client, SIGNED_TX_HEX);
        pushStatus({ finalized: BLOCK_HASH });
        await promise;
        expect(_request).toHaveBeenCalledWith(
            RPC_METHODS.author_submitAndWatchExtrinsic,
            [SIGNED_TX_HEX],
            expect.anything(),
        );
    });

    it('resolves on finalized with blake2b txHash, decimal blockNumber and extrinsic index', async () => {
        const { client, pushStatus } = makeClient(['0x00', SIGNED_TX_HEX]);
        const promise = submitAndWatch(client, SIGNED_TX_HEX);
        pushStatus('ready');
        pushStatus({ broadcast: ['peer1'] });
        pushStatus({ inBlock: BLOCK_HASH });
        pushStatus({ finalized: BLOCK_HASH });
        const result = await promise;
        expect(result).toEqual({
            txHash: EXPECTED_TX_HASH,
            blockHash: BLOCK_HASH,
            blockNumber: '42',
            extrinsicIndex: 1,
        });
    });

    it('unwatches the subscription after resolution', async () => {
        const { client, request, unsubLocal, pushStatus } = makeClient();
        const promise = submitAndWatch(client, SIGNED_TX_HEX);
        pushStatus({ finalized: BLOCK_HASH });
        await promise;
        expect(unsubLocal).toHaveBeenCalledTimes(1);
        expect(request).toHaveBeenCalledWith(RPC_METHODS.author_unwatchExtrinsic, [SUB_ID]);
    });

    it('rejects immediately when the node reports invalid', async () => {
        const { client, pushStatus } = makeClient();
        const promise = submitAndWatch(client, SIGNED_TX_HEX);
        pushStatus('invalid');
        await expect(promise).rejects.toThrow('Transaction rejected as invalid');
    });

    it('rejects immediately when the transaction is dropped', async () => {
        const { client, pushStatus } = makeClient();
        const promise = submitAndWatch(client, SIGNED_TX_HEX);
        pushStatus('dropped');
        await expect(promise).rejects.toThrow('dropped from the transaction pool');
    });

    it('rejects immediately when the transaction is usurped', async () => {
        const { client, pushStatus } = makeClient();
        const promise = submitAndWatch(client, SIGNED_TX_HEX);
        pushStatus({ usurped: '0x' + '22'.repeat(32) });
        await expect(promise).rejects.toThrow('replaced by another transaction');
    });

    it('rejects on finalityTimeout', async () => {
        const { client, pushStatus } = makeClient();
        const promise = submitAndWatch(client, SIGNED_TX_HEX);
        pushStatus({ finalityTimeout: BLOCK_HASH });
        await expect(promise).rejects.toThrow('did not reach finality');
    });

    it('keeps watching through non-terminal statuses (ready, broadcast, inBlock, retracted)', async () => {
        const { client, pushStatus } = makeClient();
        const promise = submitAndWatch(client, SIGNED_TX_HEX);
        pushStatus('future');
        pushStatus('ready');
        pushStatus({ broadcast: ['peer1'] });
        pushStatus({ inBlock: BLOCK_HASH });
        pushStatus({ retracted: BLOCK_HASH });
        pushStatus({ finalized: BLOCK_HASH });
        await expect(promise).resolves.toMatchObject({ blockHash: BLOCK_HASH });
    });

    it.each([
        ['invalid', 'invalid', true],
        ['usurped', { usurped: BLOCK_HASH }, true],
        ['dropped by this node, which others may still hold', 'dropped', false],
        ['in a block that waits for its finality', { finalityTimeout: BLOCK_HASH }, false],
    ])('tells a refusal from an unknown outcome: %s', async (_, status, refused) => {
        const { client, pushStatus } = makeClient();
        const outcome = submitAndWatch(client, SIGNED_TX_HEX).catch((error: unknown) => error);
        pushStatus(status);
        expect((await outcome) instanceof TransactionRefusedError).toBe(refused);
    });

    it.each([
        [1010, 'Invalid Transaction', true],
        [1014, 'Priority is too low', true],
        [1012, 'Transaction is temporarily banned', false],
        [1013, 'Transaction Already Imported', false],
        [-32603, 'Internal error', false],
        [undefined, 'Client destroyed', false],
    ])('reads the answer %s of a node, %s', async (code, message, refused) => {
        const { client, _request } = makeClient();
        _request.mockImplementation((_method, _params, cb) => {
            cb.onError(Object.assign(new Error(message), { code }));
            return () => {};
        });
        const error = await submitAndWatch(client, SIGNED_TX_HEX).catch((reason: unknown) => reason);
        expect(error).toMatchObject({ message });
        expect(error instanceof TransactionRefusedError).toBe(refused);
    });

    it('leaves open the outcome of a final block it cannot read', async () => {
        const { client, request, pushStatus } = makeClient();
        request.mockRejectedValueOnce(new Error('socket closed'));
        const outcome = submitAndWatch(client, SIGNED_TX_HEX).catch((error: unknown) => error);
        pushStatus({ finalized: BLOCK_HASH });
        expect((await outcome) instanceof TransactionRefusedError).toBe(false);
    });

    it('rejects when the status subscription errors', async () => {
        const { client, failSubscription, pushStatus } = makeClient();
        const promise = submitAndWatch(client, SIGNED_TX_HEX);
        void pushStatus;
        failSubscription(new Error('socket closed'));
        await expect(promise).rejects.toThrow('socket closed');
    });

    it('rejects with a timeout and unwatches when no terminal status arrives', async () => {
        vi.useFakeTimers();
        try {
            const { client, request, unsubLocal } = makeClient();
            const promise = submitAndWatch(client, SIGNED_TX_HEX, 1000);
            const assertion = expect(promise).rejects.toThrow('Transaction inclusion');
            await vi.advanceTimersByTimeAsync(1001);
            await assertion;
            expect(unsubLocal).toHaveBeenCalledTimes(1);
            expect(request).toHaveBeenCalledWith(RPC_METHODS.author_unwatchExtrinsic, [SUB_ID]);
        } finally {
            vi.useRealTimers();
        }
    });
});
