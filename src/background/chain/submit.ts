/**
 * Transaction submission and watching.
 *
 * submitExtrinsic: fire-and-forget via author_submitExtrinsic.
 * submitAndWatch: author_submitAndWatchExtrinsic subscription. Resolves on
 * finalized inclusion; rejects immediately with an explicit reason when the
 * node reports invalid / dropped / usurped / finalityTimeout, instead of
 * silently waiting for the inclusion timeout.
 */
import type { SubstrateClient } from '@polkadot-api/substrate-client';
import { blake2b } from '@noble/hashes/blake2b';
import { toHex, fromHex } from '@polkadot-api/utils';
import { debug, errDetail } from '../../shared/logger';
import { TX_INCLUSION_TIMEOUT_MS } from '../../shared/constants';
import { NODE_REFUSED_ERROR } from '../../shared/tx-messages';
import { withTimeout } from '../utils';
import { RPC_METHODS, TX_STATUS } from './consts';

export interface SubmitAndWatchResult {
    txHash: string;
    blockHash: string;
    /** Decimal block number string. */
    blockNumber: string;
    extrinsicIndex: number;
}

/** The node does not take the transaction, which may still go through: others may hold it. */
export class TransactionRefusedError extends Error {
    readonly i18nKey = NODE_REFUSED_ERROR;
}

/** The answers of a pool that did not take the transaction, whose place another one holds or which it met before included. */
const isPoolRefusal = ({ code = 0 }: { code?: number }): boolean => code > 1000 && code < 1022;

const REFUSED_STATUSES: readonly string[] = [TX_STATUS.invalid, TX_STATUS.dropped, TX_STATUS.usurped];

/** Terminal failure statuses with explicit user-facing reasons. */
const TX_FAILURE_REASONS: Record<string, string> = {
    [TX_STATUS.invalid]:
        'Transaction rejected as invalid by the node (bad signature, stale nonce, or insufficient funds)',
    [TX_STATUS.dropped]: 'Transaction dropped from the transaction pool',
    [TX_STATUS.usurped]: 'Transaction replaced by another transaction with the same nonce',
    [TX_STATUS.finalityTimeout]: 'Transaction was included in a block that did not reach finality',
};

/** Parse a TransactionStatus update into { kind, value }. */
function parseTxStatus(status: unknown): { kind: string; value?: string } {
    if (typeof status === 'string') return { kind: status };
    if (status && typeof status === 'object') {
        const keys = Object.keys(status);
        if (keys.length === 1) return { kind: keys[0], value: (status as Record<string, string>)[keys[0]] };
    }
    return { kind: '' };
}

/**
 * Fire-and-forget extrinsic submission. Returns the tx hash.
 */
export async function submitExtrinsic(client: SubstrateClient, signedTxHex: string): Promise<string> {
    const txHash = (await client.request(RPC_METHODS.author_submitExtrinsic, [signedTxHex])) as string;
    return txHash;
}

/**
 * Submit a signed extrinsic and watch for its inclusion in a finalized block.
 *
 * 1. Subscribes via author_submitAndWatchExtrinsic, which streams
 *    TransactionStatus updates (ready, broadcast, inBlock, finalized, ...).
 * 2. On `finalized`, fetches the block body via chain_getBlock(hash) to
 *    resolve the block number and the extrinsic index within the block.
 * 3. On `invalid` / `dropped` / `usurped` / `finalityTimeout`, rejects with
 *    an explicit reason.
 *
 * Events are NOT fetched here — callers should use ChainHandle.getBlockEvents()
 * after inclusion to retrieve events and check for dispatch errors.
 */
export async function submitAndWatch(
    client: SubstrateClient,
    signedTxHex: string,
    timeoutMs: number = TX_INCLUSION_TIMEOUT_MS,
    onStatusUpdate?: (kind: string, value?: string) => void,
): Promise<SubmitAndWatchResult> {
    const txHash = toHex(blake2b(fromHex(signedTxHex), { dkLen: 32 }));
    let cancelWatch: () => void = () => {};

    const inclusion = new Promise<SubmitAndWatchResult>((resolve, reject) => {
        let settled = false;
        let subscriptionId: string | null = null;
        let unsubLocal: (() => void) | null = null;

        function unwatch(): void {
            if (unsubLocal) {
                unsubLocal();
                unsubLocal = null;
            }
            if (subscriptionId !== null) {
                const id = subscriptionId;
                subscriptionId = null;
                client.request(RPC_METHODS.author_unwatchExtrinsic, [id]).catch((err: unknown) => {
                    debug('[chain/submit]', 'author_unwatchExtrinsic failed', errDetail(err));
                });
            }
        }

        cancelWatch = () => {
            if (settled) return;
            settled = true;
            unwatch();
        };

        function fail(err: Error): void {
            if (settled) return;
            settled = true;
            unwatch();
            debug('[chain/submit]', 'transaction watch failed', errDetail(err));
            reject(err);
        }

        async function resolveFinalized(blockHash: string): Promise<void> {
            try {
                const blockData = (await client.request(RPC_METHODS.chain_getBlock, [blockHash])) as {
                    block: { extrinsics: string[]; header: { number: string } };
                };
                if (settled) return;
                const extrinsicIndex = blockData.block.extrinsics.findIndex((ext) => ext === signedTxHex);
                settled = true;
                unwatch();
                resolve({
                    txHash,
                    blockHash,
                    blockNumber: String(Number(blockData.block.header.number)),
                    extrinsicIndex,
                });
            } catch (err) {
                debug('[chain/submit]', 'fetch finalized block failed', errDetail(err));
                fail(err instanceof Error ? err : new Error(String(err)));
            }
        }

        function onStatus(status: unknown): void {
            if (settled) return;
            const { kind, value } = parseTxStatus(status);
            debug('[chain/submit]', 'tx status', { txHash, kind });
            onStatusUpdate?.(kind, value);
            if (kind === TX_STATUS.finalized && value) {
                void resolveFinalized(value);
                return;
            }
            const failureReason = TX_FAILURE_REASONS[kind];
            if (failureReason) {
                fail(
                    REFUSED_STATUSES.includes(kind)
                        ? new TransactionRefusedError(failureReason)
                        : new Error(failureReason),
                );
            }
            // ready / future / broadcast / inBlock / retracted: keep watching.
        }

        client._request(RPC_METHODS.author_submitAndWatchExtrinsic, [signedTxHex], {
            onSuccess: (subId: unknown, followSubscription: unknown) => {
                const follow = followSubscription as (
                    id: string,
                    cb: { next: (data: unknown) => void; error: (e: Error) => void },
                ) => () => void;

                subscriptionId = String(subId);
                unsubLocal = follow(subscriptionId, {
                    next: onStatus,
                    error: fail,
                });
                // Settled before the subscription was confirmed (e.g. timeout).
                if (settled) unwatch();
            },
            onError: (err: Error & { code?: number }) => {
                if (!isPoolRefusal(err)) return fail(err);
                debug('[chain/submit]', 'refused by the pool', errDetail(err));
                fail(new TransactionRefusedError(err.message));
            },
        });
    });

    try {
        return await withTimeout(inclusion, timeoutMs, 'Transaction inclusion');
    } catch (err) {
        cancelWatch();
        throw err;
    }
}
