/**
 * Shared MEV Shield utilities for inner transaction verification.
 */
import { getChainHandle } from '../chain';
import { verifyInnerTransaction, scanRecentBlocks, waitAndVerifyInnerTransaction } from '../mev-verify';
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
    const chain = await getChainHandle(rpcEndpoint);

    let result = blockHash
        ? await verifyInnerTransaction(chain, blockHash, innerTxHash)
        : { found: false, success: false };

    if (!result.found) {
        result = await scanRecentBlocks(chain, innerTxHash, INNER_TX_SCAN_BLOCKS);
    }
    if (!result.found) {
        result = await waitAndVerifyInnerTransaction(chain, innerTxHash, INNER_TX_SCAN_BLOCKS);
    }
    await progressCb({ phase: 'verifying_inner', innerTxHash, dispatchOutcome: result.dispatchOutcome ?? 'unknown' });
    if (!result.success) {
        debug('[mev-utils]', 'inner tx verification failed', errDetail(result.error));
        throw new Error(result.error || 'Inner transaction was not included or failed');
    }
}
