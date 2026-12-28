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
import { INNER_TX_LOOK_MS, INNER_TX_SCAN_BLOCKS, INNER_TX_WAIT_MS, RPC_TIMEOUT_MS } from '../shared/constants';
import { LANDING_MS_PER_BLOCK } from './chain/signed-nonces';
import { sleep } from '../shared/utils';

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

/** A block that may hold the transaction was not read. */
const UNREAD: InnerTxVerifyResult = {
    found: false,
    success: false,
    error: 'accounts:messageAuthority.verificationUnknown',
};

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
        return UNREAD;
    }
}

async function readBlock(chain: ChainHandle, number: number, txHash: string): Promise<InnerTxVerifyResult> {
    try {
        const hash = (await chain.request(RPC_METHODS.chain_getBlockHash, [number])) as string;
        return await verifyInnerTransaction(chain, hash, txHash);
    } catch (err) {
        debug('[mev-verify]', 'block unavailable', errDetail(err));
        return UNREAD;
    }
}

/**
 * Scan N recent blocks, the first one first, for the inner transaction. Optional original-window
 * bounds restrict both ends even when the finalized head is below the upper bound: blocks to come,
 * as one that could not be read, leave the outcome unknown.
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

        let isWhole = currentNum === (upperBlock ?? currentNum);
        for (let blockNum = Math.max(currentNum - blocksBack, lowerBlock); blockNum <= currentNum; blockNum++) {
            const result = await readBlock(chain, blockNum, innerTxHash);
            if (result.found) return result;
            if (result.error || result.dispatchOutcome) isWhole = false;
        }
        return isWhole ? { found: false, success: false } : UNREAD;
    } catch (err) {
        debug('[mev-verify]', 'scanRecentBlocks error', errDetail(err));
        return UNREAD;
    }
}

/** Where a transaction may be. */
export interface BlockWindow {
    fromBlock: number;
    toBlock: number;
}

/** The time that a node may take in all, that of a computer that slept left out. */
interface Patience {
    leftMs: number;
}

/** Counts what an answer of the node took since `askedAt`. */
function spend(patience: Patience, askedAt: number): number {
    const tookMs = Math.min(Date.now() - askedAt, RPC_TIMEOUT_MS + INNER_TX_LOOK_MS);
    patience.leftMs -= tookMs;
    return tookMs;
}

/** The head once it is `block` or later, or null when the node makes no block, or gives none, for `INNER_TX_WAIT_MS`, or once
 *  `patience` is spent, however its head moves. */
async function headFrom(
    chain: ChainHandle,
    block: number,
    finalizedOnly: boolean,
    patience: Patience,
): Promise<number | null> {
    let last = -1;
    let left = INNER_TX_WAIT_MS;
    while (left > 0 && patience.leftMs > 0) {
        const askedAt = Date.now();
        try {
            const finalized = finalizedOnly ? await chain.request(RPC_METHODS.chain_getFinalizedHead, []) : undefined;
            const header = await chain.request(RPC_METHODS.chain_getHeader, finalized ? [finalized] : []);
            const head = Number((header as { number: string }).number);
            if (head >= block) return head;
            if (head > last) [last, left] = [head, INNER_TX_WAIT_MS];
        } catch (err) {
            debug('[mev-verify]', 'head unavailable', errDetail(err));
        }
        await sleep(INNER_TX_LOOK_MS);
        left -= spend(patience, askedAt);
    }
    return null;
}

/**
 * Looks for a transaction in each block of `window`, as the chain makes them, and tells what the final one that holds it says.
 * In none of them once they are final, it did not go through. The outcome is unknown when one of them could not be read, and
 * when the node takes twice the time of the window and more to show them.
 */
export async function followTransaction(
    chain: ChainHandle,
    txHash: string,
    { fromBlock, toBlock }: BlockWindow,
): Promise<InnerTxVerifyResult> {
    const patience = { leftMs: (toBlock - fromBlock + 1) * LANDING_MS_PER_BLOCK + INNER_TX_WAIT_MS };
    const readInTime = async (number: number) => {
        const askedAt = Date.now();
        const result = await readBlock(chain, number, txHash);
        spend(patience, askedAt);
        return result;
    };
    let next = fromBlock;
    while (next <= toBlock) {
        const head = await headFrom(chain, next, false, patience);
        if (head === null) return UNREAD;
        for (; next <= Math.min(head, toBlock) && patience.leftMs > 0; next++) {
            if (!(await readInTime(next)).found) continue;
            // Another branch of the chain may still leave that block out.
            if ((await headFrom(chain, next, true, patience)) === null) return UNREAD;
            const final = await readInTime(next);
            if (final.found) return final;
        }
    }
    if ((await headFrom(chain, toBlock, true, patience)) === null) return UNREAD;
    return scanRecentBlocks(chain, txHash, toBlock - fromBlock, true, toBlock, fromBlock);
}
