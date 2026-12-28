/**
 * Shared MEV Shield utilities for inner transaction verification.
 */
import { getChainHandle } from '../chain';
import { orderFollowed, orderRan, ordersEnded } from '../chain/open-orders';
import { followTransaction, type BlockWindow, type InnerTxVerifyResult } from '../mev-verify';
import { INNER_NOT_INCLUDED_ERROR } from '../../shared/tx-messages';
import type { TxLifecycleEvent } from '../signing';
import { debug, errDetail } from '../../shared/logger';

/** Follows what an envelope opened on, from the block of the envelope to the last one that can hold it. The next order of
 *  its signer waits until this ends, whatever stops it. */
export async function verifyInnerTx(
    rpcEndpoint: string,
    innerTxHash: string | undefined,
    innerWindow: BlockWindow,
    progressCb: (event: TxLifecycleEvent) => void | Promise<void>,
): Promise<void> {
    if (!innerTxHash) return;
    orderFollowed(innerTxHash);
    let result: InnerTxVerifyResult;
    try {
        await progressCb({ phase: 'verifying_inner', innerTxHash, dispatchOutcome: 'unknown' });
        const chain = await getChainHandle(rpcEndpoint);
        result = await followTransaction(chain, innerTxHash, innerWindow);
        if (result.found) await orderRan(chain, innerTxHash, result);
    } finally {
        await ordersEnded([{ hash: innerTxHash }]);
    }
    const isAbsent = !result.found && !result.error;
    const dispatchOutcome = isAbsent ? 'failure' : (result.dispatchOutcome ?? 'unknown');
    await progressCb({ phase: 'verifying_inner', innerTxHash, dispatchOutcome });
    if (!result.success) {
        debug('[mev-utils]', 'inner tx verification failed', errDetail(result.error));
        throw new Error(result.error || INNER_NOT_INCLUDED_ERROR);
    }
}
