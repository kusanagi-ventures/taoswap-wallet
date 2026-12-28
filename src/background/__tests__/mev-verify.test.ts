import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { blake2b } from '@noble/hashes/blake2b';
import { toHex, fromHex } from '@polkadot-api/utils';
import metadataFixture from '../../platform/subtensor-crypto/__fixtures__/metadata.json';
import transactionFixtures from '../../platform/subtensor-crypto/__fixtures__/native-transactions.json';
import type { InclusionEvent } from '../chain';
import { followTransaction, scanRecentBlocks, verifyInnerTransaction } from '../mev-verify';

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
            const error = 'accounts:messageAuthority.verificationUnknown';
            const result = await scanRecentBlocks(chain, INNER_TX_HASH, 7, true, 105, 98);
            // Blocks to come may hold it.
            expect(result).toEqual({ found: false, success: false, ...(head < 105 ? { error } : {}) });
            const blocks = chain.request.mock.calls
                .filter(([method]: [string]) => method === 'chain_getBlock')
                .map(([, args]: [string, unknown[]]) => args[0]);
            expect(blocks).toEqual(
                Array.from({ length: Math.max(0, Math.min(head, 105) - 98 + 1) }, (_, i) => `canonical-${98 + i}`),
            );
            expect(chain.getBlockEvents).not.toHaveBeenCalled();
        },
    );

    it('scans forwards and returns result when tx found in 2nd block', async () => {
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
        const read = chain.request.mock.calls.filter(([method]: [string]) => method === 'chain_getBlockHash');
        expect(read.map(([, [number]]: [string, number[]]) => number)).toEqual([95, 96]);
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

describe('followTransaction', () => {
    const [FROM, TO] = [100, 113];
    const FINALITY = 2;
    /** A chain that is at block `head` and makes one every 12 s, as long as it is not told to stop. */
    let head: number;
    let silent: boolean;
    let held: Record<number, string[]>;
    let unreadable: number[];
    let chain: ReturnType<typeof makeChain>;
    let clock: ReturnType<typeof setInterval>;
    beforeEach(() => {
        vi.useFakeTimers();
        [head, silent, held, unreadable] = [FROM, false, {}, []];
        clock = setInterval(() => head++, 12_000);
        chain = makeChain({ events: [makeEvent('system', 'ExtrinsicSuccess', 0)] });
        chain.request.mockImplementation(async (method: string, params: unknown[]) => {
            if (silent) throw new Error('No answer.');
            const number = Number(String(params[0]).replace('block-', ''));
            if (method === 'chain_getFinalizedHead') return `block-${head - FINALITY}`;
            if (method === 'chain_getHeader') return { number: String(params.length > 0 ? number : head) };
            if (method === 'chain_getBlockHash') return `block-${number}`;
            if (unreadable.includes(number)) throw new Error('Unknown block.');
            return { block: { extrinsics: held[number] ?? [EXT_HEX_OTHER], header: { number: String(number) } } };
        });
    });
    afterEach(() => {
        clearInterval(clock);
        vi.useRealTimers();
    });
    /** What is said of the transaction, and after how many seconds. */
    async function follow() {
        const [asked, ended] = [Date.now(), vi.fn()];
        const result = followTransaction(chain, INNER_TX_HASH, { fromBlock: FROM, toBlock: TO }).finally(ended);
        while (ended.mock.calls.length === 0) await vi.advanceTimersByTimeAsync(1_000);
        return { ...(await result), after: Math.round((Date.now() - asked) / 1_000) };
    }
    const done = { found: true, success: true, dispatchOutcome: 'success' };
    const unknown = { found: false, success: false, error: 'accounts:messageAuthority.verificationUnknown' };

    it.each([
        ['the block of its envelope', 100, 100, 24],
        ['one that is final already', 101, 104, 1],
        ['one to come', 102, 100, 48],
        ['the last one that can hold it', 113, 100, 180],
    ])('finds it in %s, and tells it once that block is final', async (_, block, at, after) => {
        head = at;
        held[block] = [EXT_HEX_MATCH];
        const result = await follow();
        expect(result).toMatchObject({ ...done, blockHash: `block-${block}` });
        expect(Math.abs(result.after - after)).toBeLessThanOrEqual(3);
    });

    it.each([
        ['a computer that slept', () => vi.setSystemTime(Date.now() + 2 * 3_600_000)],
        ['a node that was silent for 45 s', () => (silent = true)],
    ])('reads what the chain made behind %s', async (_, stops) => {
        held[103] = [EXT_HEX_MATCH];
        setTimeout(stops, 5_000);
        setTimeout(() => ([silent, head] = [false, 700]), 50_000);
        expect(await follow()).toMatchObject({ ...done, blockHash: 'block-103' });
    });

    it('says that it did not go through once every block of its time is final without it', async () => {
        const { after, ...result } = await follow();
        expect(result).toEqual({ found: false, success: false });
        expect(head - FINALITY).toBe(TO);
        expect(after).toBeLessThanOrEqual((TO - FROM + FINALITY) * 12 + 3);
    });

    it('reads again, once final, a block that another one replaced', async () => {
        setTimeout(() => (held[102] = [EXT_HEX_MATCH]), 60_000);
        expect(await follow()).toMatchObject({ ...done, blockHash: 'block-102' });
    });

    it('looks further when the block that held it is left out before it is final', async () => {
        held[101] = [EXT_HEX_MATCH];
        setTimeout(() => (held = { 104: [EXT_HEX_MATCH] }), 20_000);
        expect(await follow()).toMatchObject({ ...done, blockHash: 'block-104' });
    });

    it.each([
        ['makes one block every 50 s', () => 0],
        ['shows as final one block more every 50 s', () => 700],
    ])('leaves the outcome unknown after twice its time and a minute when the node %s', async (_, ahead) => {
        clearInterval(clock);
        const [best, slow] = [ahead(), setInterval(() => head++, 50_000)];
        if (best) {
            const { getMockImplementation } = chain.request;
            const answer = getMockImplementation.call(chain.request);
            chain.request.mockImplementation(async (method: string, params: unknown[]) =>
                method === 'chain_getHeader' && params.length === 0 ? { number: String(best) } : answer(method, params),
            );
        }
        const { after, ...result } = await follow();
        clearInterval(slow);
        expect(result).toEqual(unknown);
        expect(Math.abs(after - ((TO - FROM + 1) * 24 + 60))).toBeLessThanOrEqual(4);
    });

    it.each([
        ['a block could not be read', () => (unreadable = [102])],
        ['the node says nothing for a minute', () => (silent = true)],
        ['the node makes no block for a minute', () => clearInterval(clock)],
    ])('leaves the outcome unknown when %s', async (_, happens) => {
        happens();
        const { after, ...result } = await follow();
        expect(result).toEqual(unknown);
        if (unreadable.length === 0) expect(Math.abs(after - 60)).toBeLessThanOrEqual(3);
    });
});
