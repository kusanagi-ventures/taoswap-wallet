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

    it('creates batchAll with 2 move_stake calls', () => {
        const chain = makeChain();
        buildBatchMoveStakeCallData(chain, entries, '5Dest', 1, 2);
        expect(chain.buildCall).toHaveBeenCalledTimes(2);
        expect(chain.buildCall).toHaveBeenCalledWith(PALLETS.SubtensorModule, CALLS.SubtensorModule.move_stake, [
            '5Hk1',
            '5Dest',
            1,
            2,
            '100000000000',
        ]);
        expect(chain.buildCall).toHaveBeenCalledWith(PALLETS.SubtensorModule, CALLS.SubtensorModule.move_stake, [
            '5Hk2',
            '5Dest',
            1,
            2,
            '200000000000',
        ]);
        expect(chain.buildBatchAll).toHaveBeenCalledWith([singleCallBytes, singleCallBytes]);
    });

    it('returns single move_stake for 1 entry', () => {
        const chain = makeChain();
        const result = buildBatchMoveStakeCallData(chain, [entries[0]], '5Dest', 1, 2);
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
