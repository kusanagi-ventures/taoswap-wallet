import { describe, it, expect, vi } from 'vitest';
import { blake2b } from '@noble/hashes/blake2b';
import { toHex, fromHex } from '@polkadot-api/utils';
import metadataFixture from '../../platform/subtensor-crypto/__fixtures__/metadata.json';
import transactionFixtures from '../../platform/subtensor-crypto/__fixtures__/native-transactions.json';
import type { InclusionEvent } from '../chain';
import { verifyInnerTransaction, scanRecentBlocks, waitAndVerifyInnerTransaction } from '../mev-verify';

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: (e: unknown) => String(e),
}));

function extHash(hex: string): string {
    return toHex(blake2b(fromHex(hex), { dkLen: 32 }));
}

const EXT_HEX_MATCH = `0x${transactionFixtures[0].signedTransaction}`;
const EXT_HEX_OTHER = `0x${transactionFixtures[1].signedTransaction}`;
const INNER_TX_HASH = extHash(EXT_HEX_MATCH);
const BLOCK_HASH = '0xblock01';

function makeEvent(
    section: string,
    method: string,
    extrinsicIdx: number,
    data: Record<string, unknown> = {},
): InclusionEvent {
    return {
        phase: { isApplyExtrinsic: true, asApplyExtrinsic: extrinsicIdx },
        event: { section, method, data: { ...data, length: Object.keys(data).length } },
    };
}

function makeChain({ extrinsics = [] as string[], events = [] as InclusionEvent[] } = {}) {
    const request = vi.fn().mockImplementation((method: string, params: unknown[]) => {
        if (method === 'chain_getBlock') {
            return Promise.resolve({ block: { extrinsics, header: { number: '0x64' } } });
        }
        if (method === 'chain_getHeader') {
            return Promise.resolve({ number: '0x64' });
        }
        if (method === 'chain_getBlockHash') {
            return Promise.resolve(`0xhash${params[0]}`);
        }
        return Promise.resolve(null);
    });
    return {
        request,
        getMetadataAtBlock: vi.fn().mockResolvedValue(metadataFixture.hex),
        getBlockEvents: vi.fn().mockResolvedValue(events),
        subscribe: vi.fn(),
        decodeModuleError: vi.fn().mockReturnValue('Balances.InsufficientBalance'),
    } as any;
}

describe('verifyInnerTransaction', () => {
    it('returns found+success when the native signed transaction has scoped ExtrinsicSuccess evidence', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_OTHER, EXT_HEX_MATCH],
            events: [makeEvent('system', 'ExtrinsicSuccess', 1)],
        });
        const result = await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH);
        expect(result).toMatchObject({ found: true, success: true, dispatchOutcome: 'success', blockNumber: '0x64' });
    });

    it('returns found+failed with decoded error when ExtrinsicFailed', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_MATCH],
            events: [
                makeEvent('system', 'ExtrinsicFailed', 0, {
                    dispatch_error: { type: 'Module', value: { index: 5, error: 3 } },
                }),
            ],
        });
        const result = await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH);
        expect(result.found).toBe(true);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Balances.InsufficientBalance');
        expect(chain.decodeModuleError).toHaveBeenCalledWith(3, 5);
    });

    it('returns found+failed with generic message when ExtrinsicFailed has no module error', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_MATCH],
            events: [
                makeEvent('system', 'ExtrinsicFailed', 0, {
                    dispatch_error: { type: 'Other' },
                }),
            ],
        });
        const result = await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH);
        expect(result.found).toBe(true);
        expect(result.success).toBe(false);
        expect(result.error).toBe('Inner call failed: Other');
    });

    it.each(['orphan', 'unfinalized', 'canonical'])('requires canonical finalized inclusion for %s', async (state) => {
        const chain = makeChain({ extrinsics: [EXT_HEX_MATCH], events: [makeEvent('system', 'ExtrinsicSuccess', 0)] });
        chain.request.mockImplementation(async (method: string) => {
            if (method === 'chain_getBlock')
                return { block: { extrinsics: [EXT_HEX_MATCH], header: { number: '0x64' } } };
            if (method === 'chain_getFinalizedHead') return 'finalized';
            if (method === 'chain_getHeader') return { number: state === 'unfinalized' ? '0x63' : '0x65' };
            if (method === 'chain_getBlockHash') return state === 'orphan' ? 'different-canonical-hash' : BLOCK_HASH;
            throw new Error(method);
        });
        const result = await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH, true);
        expect(result.dispatchOutcome).toBe(state === 'canonical' ? 'success' : 'unknown');
        expect(chain.getBlockEvents).toHaveBeenCalledTimes(state === 'canonical' ? 1 : 0);
    });
    it('preserves scoped wrapper failure even when call metadata is unavailable', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_MATCH],
            events: [
                makeEvent('system', 'ExtrinsicSuccess', 0),
                makeEvent('proxy', 'ProxyExecuted', 0, { result: { success: false, value: { type: 'BadOrigin' } } }),
            ],
        });
        chain.getMetadataAtBlock.mockRejectedValue(new Error('metadata unavailable'));
        expect(await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH)).toMatchObject({
            found: true,
            success: false,
            dispatchOutcome: 'failure',
            blockHash: BLOCK_HASH,
            error: expect.stringContaining('BadOrigin'),
        });
        expect(chain.getMetadataAtBlock).not.toHaveBeenCalled();
    });

    it('retains a matching receipt when historical metadata cannot be decoded', async () => {
        const chain = makeChain({ extrinsics: [EXT_HEX_MATCH] });
        chain.getMetadataAtBlock.mockResolvedValue('0x00');
        expect(await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH)).toMatchObject({
            found: true,
            success: false,
            dispatchOutcome: 'unknown',
            blockHash: BLOCK_HASH,
            blockNumber: '0x64',
        });
    });

    it('returns not found when no extrinsic hash matches', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_OTHER],
            events: [],
        });
        const result = await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH);
        expect(result).toEqual({ found: false, success: false });
    });

    it('returns not found with error when chain request throws', async () => {
        const chain = makeChain();
        chain.request.mockRejectedValueOnce(new Error('RPC down'));
        const result = await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH);
        expect(result.found).toBe(false);
        expect(result.success).toBe(false);
        expect(result.error).toBe('accounts:messageAuthority.verificationUnknown');
    });

    it('resolves PAPI nested enum dispatch error without calling decodeModuleError', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_MATCH],
            events: [
                makeEvent('system', 'ExtrinsicFailed', 0, {
                    dispatch_error: {
                        type: 'Module',
                        value: { type: 'Balances', value: { type: 'InsufficientBalance' } },
                    },
                }),
            ],
        });
        const result = await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH);
        expect(result.found).toBe(true);
        expect(result.success).toBe(false);
        expect(result.error).toBe('Balances.InsufficientBalance');
        expect(chain.decodeModuleError).not.toHaveBeenCalled();
    });

    it('handles Uint8Array error field in dispatch error', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_MATCH],
            events: [
                makeEvent('system', 'ExtrinsicFailed', 0, {
                    dispatch_error: { type: 'Module', value: { index: 2, error: new Uint8Array([7, 0, 0, 0]) } },
                }),
            ],
        });
        const result = await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH);
        expect(result.found).toBe(true);
        expect(result.success).toBe(false);
        expect(chain.decodeModuleError).toHaveBeenCalledWith(7, 2);
    });

    it('does not accept another extrinsic success for the matching transaction', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_OTHER, EXT_HEX_MATCH],
            events: [makeEvent('system', 'ExtrinsicSuccess', 0)],
        });
        expect(await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH)).toMatchObject({
            found: true,
            success: false,
            dispatchOutcome: 'unknown',
            blockHash: BLOCK_HASH,
        });
    });

    it('does not accept success events when the transaction hash is absent', async () => {
        const chain = makeChain({ extrinsics: [EXT_HEX_OTHER], events: [makeEvent('system', 'ExtrinsicSuccess', 0)] });
        expect(await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH)).toEqual({
            found: false,
            success: false,
        });
    });

    it('keeps an event-read failure unknown even when the block body includes the transaction', async () => {
        const chain = makeChain({ extrinsics: [EXT_HEX_MATCH] });
        chain.getBlockEvents.mockRejectedValueOnce(new Error('events unavailable'));
        expect(await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH)).toEqual({
            found: true,
            success: false,
            dispatchOutcome: 'unknown',
            blockHash: BLOCK_HASH,
            blockNumber: '0x64',
            error: 'accounts:messageAuthority.verificationUnknown',
        });
    });

    it('returns found but success=false when events are empty (no ExtrinsicSuccess)', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_MATCH],
            events: [],
        });
        const result = await verifyInnerTransaction(chain, BLOCK_HASH, INNER_TX_HASH);
        expect(result).toMatchObject({
            found: true,
            success: false,
            dispatchOutcome: 'unknown',
            blockHash: BLOCK_HASH,
        });
    });
});

describe('scanRecentBlocks', () => {
    it.each([97, 102, 120])(
        'limits the original window to finalized head %s without shifting its lower bound',
        async (head) => {
            const chain = makeChain();
            chain.request.mockImplementation(async (method: string, params: unknown[]) => {
                if (method === 'chain_getFinalizedHead') return `canonical-${head}`;
                if (method === 'chain_getHeader') return { number: String(head) };
                if (method === 'chain_getBlockHash') return `canonical-${Number(params[0])}`;
                if (method === 'chain_getBlock')
                    return { block: { extrinsics: [], header: { number: String(params[0]).split('-')[1] } } };
                throw new Error(method);
            });
            expect(await scanRecentBlocks(chain, INNER_TX_HASH, 7, true, 105, 98)).toEqual({
                found: false,
                success: false,
            });
            const blocks = chain.request.mock.calls
                .filter(([method]: [string]) => method === 'chain_getBlock')
                .map(([, args]: [string, unknown[]]) => args[0]);
            expect(blocks).toEqual(
                Array.from(
                    { length: Math.max(0, Math.min(head, 105) - 98 + 1) },
                    (_, i) => `canonical-${Math.min(head, 105) - i}`,
                ),
            );
            expect(chain.getBlockEvents).not.toHaveBeenCalled();
        },
    );

    it('scans backwards and returns result when tx found in 2nd block', async () => {
        let callCount = 0;
        const chain = makeChain();
        chain.request.mockImplementation((method: string, params: unknown[]) => {
            if (method === 'chain_getHeader') {
                return Promise.resolve({ number: '0x64' });
            }
            if (method === 'chain_getBlockHash') {
                return Promise.resolve(`0xhash${params[0]}`);
            }
            if (method === 'chain_getBlock') {
                callCount++;
                const extrinsics = callCount === 2 ? [EXT_HEX_MATCH] : [EXT_HEX_OTHER];
                return Promise.resolve({ block: { extrinsics, header: { number: '0x64' } } });
            }
            return Promise.resolve(null);
        });
        chain.getBlockEvents.mockResolvedValue([makeEvent('system', 'ExtrinsicSuccess', 0)]);

        const result = await scanRecentBlocks(chain, INNER_TX_HASH, 5);
        expect(result.found).toBe(true);
        expect(result.success).toBe(true);
        expect(callCount).toBe(2);
    });

    it('returns not found after scanning all blocks', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_OTHER],
            events: [],
        });
        const result = await scanRecentBlocks(chain, INNER_TX_HASH, 3);
        expect(result.found).toBe(false);
        expect(result.success).toBe(false);
    });
});

describe('waitAndVerifyInnerTransaction', () => {
    it('resolves when tx found in subscribed block', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_MATCH],
            events: [makeEvent('system', 'ExtrinsicSuccess', 0)],
        });
        const unsub = vi.fn();
        chain.subscribe.mockImplementation((_method: string, _params: unknown[], cb: (data: unknown) => void) => {
            queueMicrotask(() => cb({ number: '0x64' }));
            return Promise.resolve(unsub);
        });
        chain.request.mockImplementation((method: string) => {
            if (method === 'chain_getBlockHash') return Promise.resolve(BLOCK_HASH);
            if (method === 'chain_getBlock') {
                return Promise.resolve({ block: { extrinsics: [EXT_HEX_MATCH] } });
            }
            return Promise.resolve(null);
        });

        const result = await waitAndVerifyInnerTransaction(chain, INNER_TX_HASH, 5);
        expect(result.found).toBe(true);
        expect(result.success).toBe(true);
        expect(unsub).toHaveBeenCalled();
    });

    it('resolves with not-found after maxBlocks heads', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_OTHER],
            events: [],
        });
        const unsub = vi.fn();
        chain.subscribe.mockImplementation((_method: string, _params: unknown[], cb: (data: unknown) => void) => {
            queueMicrotask(() => {
                cb({ number: '0x64' });
                queueMicrotask(() => cb({ number: '0x65' }));
            });
            return Promise.resolve(unsub);
        });

        const result = await waitAndVerifyInnerTransaction(chain, INNER_TX_HASH, 2);
        expect(result.found).toBe(false);
        expect(result.error).toContain('not found after 2 blocks');
        expect(unsub).toHaveBeenCalled();
    });

    it('resolves with an error instead of hanging when subscribe rejects', async () => {
        const chain = makeChain();
        chain.subscribe.mockRejectedValue(new Error('subscribe failed'));

        const result = await waitAndVerifyInnerTransaction(chain, INNER_TX_HASH, 5);
        expect(result.found).toBe(false);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Failed to subscribe');
    });

    it.each(['goes silent', 'fails'])('leaves the outcome unknown when the subscription %s', async (how) => {
        vi.useFakeTimers();
        try {
            const chain = makeChain();
            const unsub = vi.fn();
            let fail!: (error: Error) => void;
            chain.subscribe.mockImplementation((_method: string, _params: unknown[], _cb: unknown, onError: never) => {
                fail = onError;
                return Promise.resolve(unsub);
            });
            const waiting = waitAndVerifyInnerTransaction(chain, INNER_TX_HASH, 3);
            await vi.advanceTimersByTimeAsync(0);
            if (how === 'fails') fail(new Error('closed'));
            else await vi.advanceTimersByTimeAsync(60_000);
            expect(await waiting).toEqual({
                found: false,
                success: false,
                error: 'accounts:messageAuthority.verificationUnknown',
            });
            expect(unsub).toHaveBeenCalledTimes(1);
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it('skips non-object subscription ID callbacks', async () => {
        const chain = makeChain({
            extrinsics: [EXT_HEX_MATCH],
            events: [makeEvent('system', 'ExtrinsicSuccess', 0)],
        });
        const unsub = vi.fn();
        chain.subscribe.mockImplementation((_method: string, _params: unknown[], cb: (data: unknown) => void) => {
            queueMicrotask(() => {
                cb('subscription-id-string');
                queueMicrotask(() => cb({ number: '0x64' }));
            });
            return Promise.resolve(unsub);
        });
        chain.request.mockImplementation((method: string) => {
            if (method === 'chain_getBlockHash') return Promise.resolve(BLOCK_HASH);
            if (method === 'chain_getBlock') {
                return Promise.resolve({ block: { extrinsics: [EXT_HEX_MATCH] } });
            }
            return Promise.resolve(null);
        });

        const result = await waitAndVerifyInnerTransaction(chain, INNER_TX_HASH, 5);
        expect(result.found).toBe(true);
        expect(result.success).toBe(true);
    });
});
