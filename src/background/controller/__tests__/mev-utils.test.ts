import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../chain', () => ({ getChainHandle: vi.fn(async () => 'mock-chain') }));
vi.mock('../../mev-verify', () => ({ followTransaction: vi.fn() }));
const records = vi.hoisted(() => ({
    orderAbsent: vi.fn(),
    orderFollowed: vi.fn(),
    orderRan: vi.fn(),
    ordersEnded: vi.fn(),
}));
vi.mock('../../chain/open-orders', () => records);

import { INNER_NOT_INCLUDED_ERROR } from '../../../shared/tx-messages';
import type { TxLifecycleEvent } from '../../signing';
import { getChainHandle } from '../../chain';
import { followTransaction } from '../../mev-verify';
import { verifyInnerTx } from '../mev-utils';

describe('verifyInnerTx', () => {
    const innerWindow = { fromBlock: 100, toBlock: 113 };
    const progressCb = vi.fn<(event: TxLifecycleEvent) => void>();
    const verify = () => verifyInnerTx('wss://rpc', '0xinner', innerWindow, progressCb);
    const says = vi.mocked(followTransaction);
    const outcomes = () => progressCb.mock.calls.map(([event]) => event.dispatchOutcome);
    beforeEach(() => vi.clearAllMocks());

    it('no-ops when innerTxHash is undefined', async () => {
        await verifyInnerTx('wss://rpc', undefined, innerWindow, progressCb);
        expect(progressCb).not.toHaveBeenCalled();
        expect(getChainHandle).not.toHaveBeenCalled();
    });

    it('follows the transaction through its blocks, and tells what the one that holds it says', async () => {
        const done = { found: true, success: true, dispatchOutcome: 'success' as const, blockHash: '0xblock' };
        says.mockResolvedValue(done);
        await expect(verify()).resolves.toBeUndefined();
        expect(says).toHaveBeenCalledExactlyOnceWith('mock-chain', '0xinner', innerWindow);
        expect(progressCb.mock.calls.map(([event]) => event)).toEqual([
            { phase: 'verifying_inner', innerTxHash: '0xinner', dispatchOutcome: 'unknown' },
            { phase: 'verifying_inner', innerTxHash: '0xinner', dispatchOutcome: 'success' },
        ]);
        expect(records.orderFollowed).toHaveBeenCalledWith('0xinner');
        expect(records.orderRan).toHaveBeenCalledWith('mock-chain', '0xinner', done);
        expect(records.ordersEnded).toHaveBeenCalledWith([{ hash: '0xinner' }]);
    });

    it.each([
        ['its block refused it', { found: true, dispatchOutcome: 'failure', error: 'Refused' }, 'Refused', 'failure'],
        ['its block does not tell', { found: true, dispatchOutcome: 'unknown', error: 'Unread' }, 'Unread', 'unknown'],
        ['a block was not read', { found: false, error: 'Unread' }, 'Unread', 'unknown'],
        ['no block holds it', { found: false }, INNER_NOT_INCLUDED_ERROR, 'failure'],
    ] as const)('fails with the reason when %s', async (_, result, reason, outcome) => {
        says.mockResolvedValue({ ...result, success: false });
        await expect(verify()).rejects.toThrow(reason);
        expect(outcomes()).toEqual(['unknown', outcome]);
        expect(records.orderRan).toHaveBeenCalledTimes(result.found ? 1 : 0);
        expect(records.orderAbsent).toHaveBeenCalledTimes(reason === INNER_NOT_INCLUDED_ERROR ? 1 : 0);
        expect(records.ordersEnded).toHaveBeenCalledOnce();
    });

    it('lets go of the order when its chain is out of reach', async () => {
        vi.mocked(getChainHandle).mockRejectedValueOnce(new Error('No line.'));
        await expect(verify()).rejects.toThrow('No line.');
        expect(records.ordersEnded).toHaveBeenCalledOnce();
    });
});
