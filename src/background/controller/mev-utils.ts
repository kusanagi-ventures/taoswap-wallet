/**
 * Shared MEV Shield utilities for inner transaction verification.
 */
import { getChainHandle } from '../chain';
import { orderFollowed, orderRan, ordersEnded } from '../chain/open-orders';
import {
    verifyInnerTransaction,
    scanRecentBlocks,
    waitAndVerifyInnerTransaction,
    type InnerTxVerifyResult,
} from '../mev-verify';
import { INNER_TX_SCAN_BLOCKS } from '../../shared/constants';
import type { TxLifecycleEvent } from '../signing';
import { debug, errDetail } from '../../shared/logger';

export async function verifyInnerTx(
    rpcEndpoint: string,
    blockHash: string | undefined,
    innerTxHash: string | undefined,
    progressCb: (event: TxLifecycleEvent) => void | Promise<void>,
): Promise<void> {
    if (!innerTxHash) return;
    await progressCb({ phase: 'verifying_inner', innerTxHash, dispatchOutcome: 'unknown' });
    orderFollowed(innerTxHash);
    let result: InnerTxVerifyResult = { found: false, success: false };
    try {
        const chain = await getChainHandle(rpcEndpoint);
        if (blockHash) result = await verifyInnerTransaction(chain, blockHash, innerTxHash);
        if (!result.found) result = await scanRecentBlocks(chain, innerTxHash, INNER_TX_SCAN_BLOCKS);
        if (!result.found) result = await waitAndVerifyInnerTransaction(chain, innerTxHash, INNER_TX_SCAN_BLOCKS);
        await orderRan(innerTxHash, result.dispatchOutcome);
    } finally {
        await ordersEnded([{ hash: innerTxHash }]);
    }
    await progressCb({ phase: 'verifying_inner', innerTxHash, dispatchOutcome: result.dispatchOutcome ?? 'unknown' });
    if (!result.success) {
        debug('[mev-utils]', 'inner tx verification failed', errDetail(result.error));
        throw new Error(result.error || 'Inner transaction was not included or failed');
    }
}
