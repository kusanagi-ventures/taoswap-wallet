/**
 * Data hook for the standalone "Inspect on chain" page: fetches a single block's
 * details (wrapper + optional inner extrinsic) via the background `get_block_details`
 * action, exposing a deterministic loading/success/error state with retry.
 */
import { useCallback, useEffect, useState } from 'preact/hooks';
import { sendMessage } from './api';
import type { BlockDetailsResult } from '../../shared/messages';
import { debug, errDetail } from '../../shared/logger';

export type BlockDetailsStatus = 'loading' | 'success' | 'error';

export interface BlockDetailsQuery {
    blockHash: string;
    txHashes: string[];
    rpcEndpoint: string;
}

export interface UseBlockDetails {
    status: BlockDetailsStatus;
    data: BlockDetailsResult | null;
    error: string | null;
    reload: () => void;
}

const LOG_TAG = '[useBlockDetails]';

/**
 * Fetches block details for `query`, or stays in the `error` state when `query`
 * is null (invalid URL params). `reload` retriggers the fetch.
 */
export function useBlockDetails(query: BlockDetailsQuery | null): UseBlockDetails {
    const [status, setStatus] = useState<BlockDetailsStatus>(query ? 'loading' : 'error');
    const [data, setData] = useState<BlockDetailsResult | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);

    const reload = useCallback(() => setReloadKey((key) => key + 1), []);

    const txKey = query?.txHashes.join(',') ?? '';

    useEffect(() => {
        if (!query) {
            setStatus('error');
            return;
        }

        let cancelled = false;
        setStatus('loading');
        setError(null);

        sendMessage('get_block_details', {
            blockHash: query.blockHash,
            txHashes: query.txHashes,
            rpcEndpoint: query.rpcEndpoint,
        })
            .then((result) => {
                if (cancelled) return;
                setData(result);
                setStatus('success');
            })
            .catch((err: unknown) => {
                if (cancelled) return;
                debug(LOG_TAG, 'get_block_details failed', errDetail(err));
                setError(err instanceof Error ? err.message : String(err));
                setStatus('error');
            });

        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [query?.blockHash, query?.rpcEndpoint, txKey, reloadKey]);

    return { status, data, error, reload };
}
