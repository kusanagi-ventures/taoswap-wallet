import type { ChainHandle } from '../chain';
import { RPC_METHODS } from '../chain/consts';
import { INNER_ERA_PERIOD, MEV_EXECUTION_BLOCKS } from '../../shared/constants';
import { WRAPPER_RETRY_SESSION_EXPIRED } from '../../shared/tx-messages';
import type { SignPayloadRequest } from '../../shared/types';

/**
 * Refuses to wrap or to send an inner order the chain would no longer execute: the wrapper pays its fee all the same.
 * A device can take minutes to sign, past the few blocks the order lives.
 */
export async function assertInnerExecutable(
    chain: Pick<ChainHandle, 'request'>,
    source: Pick<SignPayloadRequest, 'specVersion' | 'transactionVersion' | 'blockHash' | 'blockNumber'> | undefined,
): Promise<void> {
    if (!source) throw new Error(WRAPPER_RETRY_SESSION_EXPIRED);
    const [version, header, checkpoint] = await Promise.all([
        chain.request(RPC_METHODS.state_getRuntimeVersion, []) as Promise<{
            specVersion: number;
            transactionVersion: number;
        }>,
        chain.request(RPC_METHODS.chain_getHeader, []) as Promise<{ number: string }>,
        chain.request(RPC_METHODS.chain_getBlockHash, [source.blockNumber]),
    ]);
    const executedBy = BigInt(header.number) + BigInt(MEV_EXECUTION_BLOCKS);
    if (
        BigInt(version.specVersion) !== BigInt(source.specVersion) ||
        BigInt(version.transactionVersion) !== BigInt(source.transactionVersion) ||
        checkpoint !== source.blockHash ||
        BigInt(header.number) < BigInt(source.blockNumber) ||
        executedBy >= BigInt(source.blockNumber) + BigInt(INNER_ERA_PERIOD)
    )
        throw new Error(WRAPPER_RETRY_SESSION_EXPIRED);
}
