/**
 * TDD tests for lock-related callData builders.
 * Verifies correct ChainHandle.buildCall invocations and batchAll for perpetual locks.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest';
import {
    buildLockStakeCallData,
    buildLockStakeBatchCallData,
    buildMoveLockCallData,
    buildSetPerpetualLockCallData,
} from '../staking-tx';
import { PALLETS, CALLS } from '../../chain/pallets';

const HOTKEY = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const lockStakeBytes = new Uint8Array([1, 1]);
const moveLockBytes = new Uint8Array([2, 2]);
const setPerpetualBytes = new Uint8Array([3, 3]);
const batchBytes = new Uint8Array([4, 4]);

const mockChain: any = {
    buildCall: vi.fn((pallet: string, method: string) => {
        if (method === CALLS.SubtensorModule.lock_stake) return lockStakeBytes;
        if (method === CALLS.SubtensorModule.move_lock) return moveLockBytes;
        if (method === CALLS.SubtensorModule.set_perpetual_lock) return setPerpetualBytes;
        return new Uint8Array([0]);
    }),
    buildBatchAll: vi.fn(() => batchBytes),
};

describe('buildLockStakeCallData', () => {
    it('calls chain.buildCall with SubtensorModule.lock_stake', () => {
        const result = buildLockStakeCallData(mockChain, HOTKEY, 1, '1000000000');
        expect(mockChain.buildCall).toHaveBeenCalledWith(PALLETS.SubtensorModule, CALLS.SubtensorModule.lock_stake, [
            HOTKEY,
            1,
            '1000000000',
        ]);
        expect(result).toBe(lockStakeBytes);
    });

    it('accepts bigint amount', () => {
        buildLockStakeCallData(mockChain, HOTKEY, 5, 500n);
        expect(mockChain.buildCall).toHaveBeenCalledWith(PALLETS.SubtensorModule, CALLS.SubtensorModule.lock_stake, [
            HOTKEY,
            5,
            500n,
        ]);
    });
});

describe('buildMoveLockCallData', () => {
    it('calls chain.buildCall with SubtensorModule.move_lock', () => {
        const dest = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
        const result = buildMoveLockCallData(mockChain, dest, 3);
        expect(mockChain.buildCall).toHaveBeenCalledWith(PALLETS.SubtensorModule, CALLS.SubtensorModule.move_lock, [
            dest,
            3,
        ]);
        expect(result).toBe(moveLockBytes);
    });
});

describe('buildSetPerpetualLockCallData', () => {
    it('calls chain.buildCall with enabled=true', () => {
        const result = buildSetPerpetualLockCallData(mockChain, 7, true);
        expect(mockChain.buildCall).toHaveBeenCalledWith(
            PALLETS.SubtensorModule,
            CALLS.SubtensorModule.set_perpetual_lock,
            [7, true],
        );
        expect(result).toBe(setPerpetualBytes);
    });

    it('calls chain.buildCall with enabled=false', () => {
        buildSetPerpetualLockCallData(mockChain, 2, false);
        expect(mockChain.buildCall).toHaveBeenCalledWith(
            PALLETS.SubtensorModule,
            CALLS.SubtensorModule.set_perpetual_lock,
            [2, false],
        );
    });
});

describe('buildLockStakeBatchCallData', () => {
    beforeEach(() => vi.clearAllMocks());

    it('returns bare lockStake when no move and no mode change', () => {
        const result = buildLockStakeBatchCallData(mockChain, { hotkey: HOTKEY, netuid: 1, amountRao: '500' });
        expect(mockChain.buildCall).toHaveBeenCalledWith(PALLETS.SubtensorModule, CALLS.SubtensorModule.lock_stake, [
            HOTKEY,
            1,
            '500',
        ]);
        expect(mockChain.buildBatchAll).not.toHaveBeenCalled();
        expect(result).toBe(lockStakeBytes);
    });

    it('prepends moveLock before lockStake when relocating an existing lock', () => {
        buildLockStakeBatchCallData(mockChain, {
            hotkey: HOTKEY,
            netuid: 2,
            amountRao: '500',
            moveExistingLock: true,
        });
        expect(mockChain.buildBatchAll).toHaveBeenCalledWith([moveLockBytes, lockStakeBytes]);
    });

    it('appends setPerpetualLock(true) after lockStake when enabling perpetual', () => {
        buildLockStakeBatchCallData(mockChain, { hotkey: HOTKEY, netuid: 3, amountRao: '500', setPerpetual: true });
        expect(mockChain.buildBatchAll).toHaveBeenCalledWith([lockStakeBytes, setPerpetualBytes]);
    });

    it('appends setPerpetualLock(false) after lockStake when switching to decaying', () => {
        buildLockStakeBatchCallData(mockChain, { hotkey: HOTKEY, netuid: 3, amountRao: '500', setPerpetual: false });
        expect(mockChain.buildBatchAll).toHaveBeenCalledWith([lockStakeBytes, setPerpetualBytes]);
    });

    it('composes [moveLock, lockStake, setPerpetualLock] in order when both change', () => {
        buildLockStakeBatchCallData(mockChain, {
            hotkey: HOTKEY,
            netuid: 4,
            amountRao: '500',
            moveExistingLock: true,
            setPerpetual: true,
        });
        expect(mockChain.buildBatchAll).toHaveBeenCalledWith([moveLockBytes, lockStakeBytes, setPerpetualBytes]);
    });
});
