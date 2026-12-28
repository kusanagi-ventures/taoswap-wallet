import { parseMetadataHex } from './chain/metadata';
import { decodeCallRecursive } from './chain/call-decoder';
/**
 * MEV Shield inner transaction verification utilities.
 * Ported from taoapp/frontend/lib/subtensor-utils.ts (lines 219-370).
 *
 * Uses ChainHandle for all chain interactions (PAPI-based).
 */
import { blake2b } from '@noble/hashes/blake2b';
import { toHex, fromHex } from '@polkadot-api/utils';
import type { ChainHandle } from './chain';
import { RPC_METHODS } from './chain/consts';
import { debug, errDetail } from '../shared/logger';
import { verifyDispatchOutcome } from './signing/dispatch';
import { getExtrinsicDecoder } from '@polkadot-api/tx-utils';
import { INNER_TX_SCAN_BLOCKS, INNER_TX_WAIT_MS } from '../shared/constants';

export interface InnerTxVerifyResult {
    /** Evidence scoped to the exact included extrinsic; not persisted as a second history. */
    callDataHex?: string;
    signer?: { type: string; address?: unknown };
    events?: import('./chain').InclusionEvent[];
    found: boolean;
    success: boolean;
    error?: string;
    dispatchOutcome?: 'success' | 'failure' | 'unknown';
    blockHash?: string;
    blockNumber?: string;
}

function extrinsicHash(extHex: string): string {
    return toHex(blake2b(fromHex(extHex), { dkLen: 32 }));
}

/**
 * Check a specific block for the inner transaction by hash.
 * Iterates all extrinsics and compares their blake2b-256 hash against innerTxHash.
 */
export async function verifyInnerTransaction(
    chain: ChainHandle,
    blockHash: string,
    innerTxHash: string,
    finalizedOnly = false,
): Promise<InnerTxVerifyResult> {
    try {
        const blockData = (await chain.request(RPC_METHODS.chain_getBlock, [blockHash])) as {
            block: { extrinsics: string[]; header?: { number: string } };
        };
        if (finalizedOnly) {
            const number = blockData.block.header?.number;
            if (!number) return { found: false, success: false, dispatchOutcome: 'unknown' };
            const finalized = (await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
            const head = (await chain.request(RPC_METHODS.chain_getHeader, [finalized])) as { number: string };
            const canonical = await chain.request(RPC_METHODS.chain_getBlockHash, [number]);
            if (BigInt(number) > BigInt(head.number) || canonical !== blockHash)
                return { found: false, success: false, dispatchOutcome: 'unknown' };
        }
        const extrinsics = blockData.block.extrinsics;
        for (let idx = 0; idx < extrinsics.length; idx++) {
            if (extrinsicHash(extrinsics[idx]) === innerTxHash) {
                const receipt = { found: true, blockHash, blockNumber: blockData.block.header?.number };
                try {
                    const events = await chain.getBlockEvents(blockHash);
                    const failure = verifyDispatchOutcome(events, idx, undefined, chain);
                    if (failure.outcome === 'failure')
                        return { ...receipt, success: false, dispatchOutcome: 'failure', error: failure.error };
                    const metadata = await chain.getMetadataAtBlock(blockHash);
                    const decoded = getExtrinsicDecoder(fromHex(metadata))(fromHex(extrinsics[idx]));
                    const call = decodeCallRecursive(parseMetadataHex(metadata), toHex(decoded.callData));
                    const result = verifyDispatchOutcome(events, idx, call, chain);
                    return {
                        found: true,
                        success: result.outcome === 'success',
                        callDataHex: toHex(decoded.callData),
                        signer: { type: decoded.type, address: 'address' in decoded ? decoded.address : undefined },
                        events: events.filter(
                            (event) => event.phase?.isApplyExtrinsic && event.phase.asApplyExtrinsic === idx,
                        ),
                        dispatchOutcome: result.outcome,
                        error: result.error,
                        blockHash,
                        blockNumber: blockData.block.header?.number,
                    };
                } catch (err) {
                    debug('[mev-verify]', 'included transaction evidence unavailable', errDetail(err));
                    return {
                        ...receipt,
                        success: false,
                        dispatchOutcome: 'unknown',
                        error: 'accounts:messageAuthority.verificationUnknown',
                    };
                }
            }
        }
        return { found: false, success: false };
    } catch (err) {
        debug('[mev-verify]', 'verifyInnerTransaction error', errDetail(err));
        return { found: false, success: false, error: 'accounts:messageAuthority.verificationUnknown' };
    }
}

/**
 * Scan N recent blocks backwards for the inner transaction. Optional original-window
 * bounds restrict both ends even when the finalized head is below the upper bound.
 */
export async function scanRecentBlocks(
    chain: ChainHandle,
    innerTxHash: string,
    blocksBack: number = INNER_TX_SCAN_BLOCKS,
    finalizedOnly = false,
    upperBlock?: number,
    lowerBlock = 0,
): Promise<InnerTxVerifyResult> {
    try {
        const finalized = finalizedOnly ? await chain.request(RPC_METHODS.chain_getFinalizedHead, []) : undefined;
        const latestHeader = (await chain.request(RPC_METHODS.chain_getHeader, finalized ? [finalized] : [])) as {
            number: string;
        };
        const currentNum = Math.min(Number(latestHeader.number), upperBlock ?? Number.MAX_SAFE_INTEGER);

        for (let i = 0; i <= blocksBack; i++) {
            const blockNum = currentNum - i;
            if (blockNum < lowerBlock) break;
            const hash = (await chain.request(RPC_METHODS.chain_getBlockHash, [blockNum])) as string;
            const result = await verifyInnerTransaction(chain, hash, innerTxHash, finalizedOnly);
            if (result.found) return result;
        }
        return { found: false, success: false };
    } catch (err) {
        debug('[mev-verify]', 'scanRecentBlocks error', errDetail(err));
        return { found: false, success: false, error: 'accounts:messageAuthority.verificationUnknown' };
    }
}

/**
 * Subscribe to new block heads and verify each one until the inner tx is found or maxBlocks are checked.
 */
export async function waitAndVerifyInnerTransaction(
    chain: ChainHandle,
    innerTxHash: string,
    maxBlocks: number = INNER_TX_SCAN_BLOCKS,
): Promise<InnerTxVerifyResult> {
    return new Promise<InnerTxVerifyResult>((resolve) => {
        let blocksChecked = 0;
        let resolved = false;
        let unsubscribe: (() => void) | null = null;

        const finish = (result: InnerTxVerifyResult) => {
            if (resolved) return;
            resolved = true;
            clearTimeout(deadline);
            if (unsubscribe) {
                unsubscribe();
                unsubscribe = null;
            }
            resolve(result);
        };
        const giveUp = (reason: unknown) => {
            debug('[mev-verify]', 'no more new heads', errDetail(reason));
            finish({ found: false, success: false, error: 'accounts:messageAuthority.verificationUnknown' });
        };
        const deadline = setTimeout(giveUp, INNER_TX_WAIT_MS, 'timeout');

        const onHead = async (data: unknown) => {
            if (resolved) return;
            if (typeof data !== 'object' || data === null) return;
            const hdr = data as { number: string };
            blocksChecked++;
            try {
                const blockHash = (await chain.request(RPC_METHODS.chain_getBlockHash, [hdr.number])) as string;
                const result = await verifyInnerTransaction(chain, blockHash, innerTxHash);
                if (result.found) {
                    finish(result);
                    return;
                }
            } catch (err) {
                debug('[mev-verify]', 'waitAndVerify block check error', errDetail(err));
            }

            if (blocksChecked >= maxBlocks) {
                finish({ found: false, success: false, error: `Inner tx not found after ${maxBlocks} blocks` });
            }
        };

        void chain
            .subscribe(RPC_METHODS.chain_subscribeNewHeads, [], onHead, giveUp)
            .then((unsub) => {
                if (resolved) {
                    unsub();
                } else {
                    unsubscribe = unsub;
                }
            })
            .catch((err) => {
                debug('[mev-verify]', 'subscribeNewHeads failed', errDetail(err));
                finish({ found: false, success: false, error: `Failed to subscribe to new blocks: ${errDetail(err)}` });
            });
    });
}
