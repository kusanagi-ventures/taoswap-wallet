/**
 * The network that each order followed by this window went to, by its hashes: the wallet may be on another one since.
 */
import type { TxOperationStatus } from '../../shared/types';
import type { ResultNetworkContext } from './result-builders';

const networks = new Map<string, ResultNetworkContext>();

export function rememberNetwork({ txHash, innerTxHash, verificationContext }: TxOperationStatus): void {
    if (!verificationContext) return;
    for (const hash of [txHash, innerTxHash]) if (hash) networks.set(hash, verificationContext);
}

export function networkOf(txHash: string | undefined, shown: ResultNetworkContext): ResultNetworkContext {
    return (txHash && networks.get(txHash)) || shown;
}
