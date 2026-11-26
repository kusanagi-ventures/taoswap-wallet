/**
 * Service worker module: rpc.
 *
 * Transport: PAPI substrate-client for wsRpcCall + raw RPC.
 */
import { RPC_TIMEOUT_MS } from '../shared/constants';
import { papiRpcCall, closeTransport } from './chain/transport';

/**
 * Low-level JSON-RPC call via the PAPI singleton transport.
 * Does NOT download chain metadata — lightweight, fast.
 */
export async function wsRpcCall(
    endpoint: string,
    method: string,
    params: unknown[],
    timeoutMs: number = RPC_TIMEOUT_MS,
): Promise<unknown> {
    return papiRpcCall(endpoint, method, params, timeoutMs);
}

export interface FinalizedBlockHeader {
    hash: string;
    number: number;
}

/**
 * Reads the latest FINALIZED block header (hash + height) via the lightweight WS RPC.
 * Returns null when the node reports no finalized head or an unreadable header, so
 * callers can safely skip finalized-dependent reconciliation instead of pruning on
 * incomplete chain data (reorg safety).
 */
export async function getFinalizedBlockHeader(
    endpoint: string,
    timeoutMs: number = RPC_TIMEOUT_MS,
): Promise<FinalizedBlockHeader | null> {
    const hash = (await wsRpcCall(endpoint, 'chain_getFinalizedHead', [], timeoutMs)) as unknown;
    if (typeof hash !== 'string' || hash.length === 0) return null;

    const header = (await wsRpcCall(endpoint, 'chain_getHeader', [hash], timeoutMs)) as { number?: unknown } | null;
    if (!header || typeof header.number !== 'string') return null;

    const number = parseInt(header.number, 16);
    if (!Number.isFinite(number)) return null;

    return { hash, number };
}

/** Disconnect all WS connections (PAPI transport). */
export function closeConnection(): void {
    closeTransport();
}
