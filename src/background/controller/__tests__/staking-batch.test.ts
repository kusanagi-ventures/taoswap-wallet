// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { ROOT_SUBNET } from '../../../shared/constants';
import { PALLETS, CALLS } from '../../chain/pallets';

import {
    buildBatchUnstakeCallData,
    buildBatchSwapStakeCallData,
    buildBatchMoveStakeCallData,
    buildTransferStakeCallData,
    shouldUseMoveStakeForSwap,
    shouldUseMoveStakeForSwapBatch,
    SWAP_SAME_SUBNET_SAME_HOTKEY_ERROR,
} from '../staking-tx';

const singleCallBytes = new Uint8Array([5, 1]);
const batchBytes = new Uint8Array([26, 0]);

function makeChain() {
    return {
        buildCall: vi.fn(() => singleCallBytes),
        buildBatchAll: vi.fn(() => batchBytes),
    } as any;
}

describe('buildBatchUnstakeCallData', () => {
    const entries = [
        { hotkey: '5Hk1', amountRao: '100000000000' },
        { hotkey: '5Hk2', amountRao: '200000000000' },
    ];

    it('creates batchAll with 2 remove_stake_full_limit for non-root subnet', () => {
        const chain = makeChain();
        buildBatchUnstakeCallData(chain, entries, 1, '500000000');
        expect(chain.buildCall).toHaveBeenCalledTimes(2);
        expect(chain.buildCall).toHaveBeenCalledWith(
            PALLETS.SubtensorModule,
            CALLS.SubtensorModule.remove_stake_full_limit,
            ['5Hk1', 1, '500000000'],
        );
        expect(chain.buildCall).toHaveBeenCalledWith(
            PALLETS.SubtensorModule,
            CALLS.SubtensorModule.remove_stake_full_limit,
            ['5Hk2', 1, '500000000'],
        );
        expect(chain.buildBatchAll).toHaveBeenCalledWith([singleCallBytes, singleCallBytes]);
    });

    it('creates single callData (no batchAll) with 1 entry', () => {
        const chain = makeChain();
        const result = buildBatchUnstakeCallData(chain, [entries[0]], 1, '500000000');
        expect(chain.buildCall).toHaveBeenCalledTimes(1);
        expect(chain.buildBatchAll).not.toHaveBeenCalled();
        expect(result).toBe(singleCallBytes);
    });

    it('uses remove_stake for root subnet', () => {
        const chain = makeChain();
        buildBatchUnstakeCallData(chain, entries, ROOT_SUBNET.netuid, '0');
        expect(chain.buildCall).toHaveBeenCalledTimes(2);
        expect(chain.buildCall).toHaveBeenCalledWith(PALLETS.SubtensorModule, CALLS.SubtensorModule.remove_stake, [
            '5Hk1',
            ROOT_SUBNET.netuid,
            '100000000000',
        ]);
        expect(chain.buildCall).toHaveBeenCalledWith(PALLETS.SubtensorModule, CALLS.SubtensorModule.remove_stake, [
            '5Hk2',
            ROOT_SUBNET.netuid,
            '200000000000',
        ]);
    });
});

describe('buildBatchSwapStakeCallData', () => {
    const entries = [
        { hotkey: '5Hk1', amountRao: '100000000000' },
        { hotkey: '5Hk2', amountRao: '200000000000' },
    ];

    it('creates batchAll with 2 swap_stake_limit calls', () => {
        const chain = makeChain();
        buildBatchSwapStakeCallData(chain, entries, 1, 2, '500000000', false);
        expect(chain.buildCall).toHaveBeenCalledTimes(2);
        expect(chain.buildCall).toHaveBeenCalledWith(PALLETS.SubtensorModule, CALLS.SubtensorModule.swap_stake_limit, [
            '5Hk1',
            1,
            2,
            '100000000000',
            '500000000',
            false,
        ]);
        expect(chain.buildCall).toHaveBeenCalledWith(PALLETS.SubtensorModule, CALLS.SubtensorModule.swap_stake_limit, [
            '5Hk2',
            1,
            2,
            '200000000000',
            '500000000',
            false,
        ]);
        expect(chain.buildBatchAll).toHaveBeenCalledWith([singleCallBytes, singleCallBytes]);
    });

    /** `get_max_amount_move`: out of root, the limit is origin price over destination price, 1 over the ceiling it reads back. */
    const ceilingRead = (limit: bigint) => (1_000_000_000n * 1_000_000_000n) / limit;

    it.each([
        ['a ceiling of 0.0105 TAO per alpha', '10500000'],
        ['a ceiling of 0.125 TAO per alpha', '125000000'],
        ['a ceiling of 1.7 TAO per alpha', '1700000001'],
    ])('signs %s as the runtime reads it, out of root', (_, ceiling) => {
        const chain = makeChain();
        buildBatchSwapStakeCallData(chain, [entries[0]], ROOT_SUBNET.netuid, 64, ceiling, false);
        const signed = BigInt(chain.buildCall.mock.calls[0][2][4]);
        const read = ceilingRead(signed);
        expect(read >= BigInt(ceiling)).toBe(true);
        expect(read - BigInt(ceiling)).toBeLessThanOrEqual(BigInt(ceiling) / 1_000_000n);
    });

    it.each([
        ['into root', 64, ROOT_SUBNET.netuid, '10500000', '10500000'],
        ['between two subnets', 64, 51, '548693140', '548693140'],
        ['out of root without a limit', ROOT_SUBNET.netuid, 64, '0', '0'],
    ])('signs the limit as given %s', (_, origin, destination, limit, signed) => {
        const chain = makeChain();
        buildBatchSwapStakeCallData(chain, [entries[0]], origin, destination, limit, false);
        expect(String(chain.buildCall.mock.calls[0][2][4])).toBe(signed);
    });

    it('returns single callData for 1 entry', () => {
        const chain = makeChain();
        const result = buildBatchSwapStakeCallData(chain, [entries[0]], 1, 2, '500000000', true);
        expect(chain.buildCall).toHaveBeenCalledTimes(1);
        expect(chain.buildBatchAll).not.toHaveBeenCalled();
        expect(result).toBe(singleCallBytes);
    });
});

describe('buildBatchMoveStakeCallData', () => {
    const entries = [
        { hotkey: '5Hk1', amountRao: '100000000000' },
        { hotkey: '5Hk2', amountRao: '200000000000' },
    ];

    it('limits the price of each move to another subnet', () => {
        const chain = makeChain();
        buildBatchMoveStakeCallData(chain, entries, '5Dest', 1, 2, '500000000', true);
        expect(chain.buildCall.mock.calls).toEqual([
            ['SubtensorModule', 'move_stake_limit', ['5Hk1', '5Dest', 1, 2, '100000000000', '500000000', true]],
            ['SubtensorModule', 'move_stake_limit', ['5Hk2', '5Dest', 1, 2, '200000000000', '500000000', true]],
        ]);
        expect(chain.buildBatchAll).toHaveBeenCalledWith([singleCallBytes, singleCallBytes]);
    });

    it('moves within a subnet without a limit, which has no price there', () => {
        const chain = makeChain();
        buildBatchMoveStakeCallData(chain, entries, '5Dest', 1, 1, '500000000', true);
        expect(chain.buildCall.mock.calls).toEqual([
            ['SubtensorModule', 'move_stake', ['5Hk1', '5Dest', 1, 1, '100000000000']],
            ['SubtensorModule', 'move_stake', ['5Hk2', '5Dest', 1, 1, '200000000000']],
        ]);
    });

    it('signs the limit of a move out of root as a swap does', () => {
        const [moved, swapped] = [makeChain(), makeChain()];
        buildBatchMoveStakeCallData(moved, [entries[0]], '5Dest', ROOT_SUBNET.netuid, 64, '125000000', false);
        buildBatchSwapStakeCallData(swapped, [entries[0]], ROOT_SUBNET.netuid, 64, '125000000', false);
        expect(moved.buildCall.mock.calls[0][2].slice(-2)).toEqual(['8000000000', false]);
        expect(swapped.buildCall.mock.calls[0][2].slice(-2)).toEqual(['8000000000', false]);
    });

    it('returns a single move for 1 entry', () => {
        const chain = makeChain();
        const result = buildBatchMoveStakeCallData(chain, [entries[0]], '5Dest', 1, 2, '500000000', false);
        expect(chain.buildCall).toHaveBeenCalledTimes(1);
        expect(chain.buildBatchAll).not.toHaveBeenCalled();
        expect(result).toBe(singleCallBytes);
    });
});

describe('buildTransferStakeCallData', () => {
    it('builds transfer_stake with the destination coldkey and retained hotkey', () => {
        const chain = makeChain();

        const result = buildTransferStakeCallData(chain, '5DestinationColdkey', '5RetainedHotkey', 1, 2, '123');

        expect(result).toBe(singleCallBytes);
        expect(chain.buildCall).toHaveBeenCalledExactlyOnceWith(
            PALLETS.SubtensorModule,
            CALLS.SubtensorModule.transfer_stake,
            ['5DestinationColdkey', '5RetainedHotkey', 1, 2, '123'],
        );
    });
});

describe('shouldUseMoveStakeForSwap', () => {
    it('same subnet + different hotkey → move_stake', () => {
        expect(shouldUseMoveStakeForSwap(1, 1, '5Src', '5Dest')).toBe(true);
    });

    it('same subnet + same hotkey → error', () => {
        expect(() => shouldUseMoveStakeForSwap(1, 1, '5Src')).toThrow(SWAP_SAME_SUBNET_SAME_HOTKEY_ERROR);
        expect(() => shouldUseMoveStakeForSwap(1, 1, '5Src', '5Src')).toThrow(SWAP_SAME_SUBNET_SAME_HOTKEY_ERROR);
    });

    it('cross subnet + same hotkey → swap_stake_limit', () => {
        expect(shouldUseMoveStakeForSwap(1, 2, '5Src')).toBe(false);
        expect(shouldUseMoveStakeForSwap(1, 2, '5Src', '5Src')).toBe(false);
    });

    it('cross subnet + different hotkey → move_stake', () => {
        expect(shouldUseMoveStakeForSwap(1, 2, '5Src', '5Dest')).toBe(true);
    });
});

describe('shouldUseMoveStakeForSwapBatch', () => {
    it('cross subnet without destination hotkey → swap_stake_limit', () => {
        expect(shouldUseMoveStakeForSwapBatch(1, 2)).toBe(false);
    });

    it('cross subnet with destination hotkey → move_stake', () => {
        expect(shouldUseMoveStakeForSwapBatch(1, 2, '5Dest')).toBe(true);
    });

    it('same subnet without destination hotkey → error', () => {
        expect(() => shouldUseMoveStakeForSwapBatch(1, 1)).toThrow(SWAP_SAME_SUBNET_SAME_HOTKEY_ERROR);
    });

    it('same subnet with destination hotkey → move_stake', () => {
        expect(shouldUseMoveStakeForSwapBatch(1, 1, '5Dest')).toBe(true);
    });
});
