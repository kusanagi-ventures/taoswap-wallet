/**
 * Isolated archive-node RPC helper for historical block queries.
 * Uses a disposable PAPI substrate-client — never touches the main singleton in transport.ts.
 */
import { WS_CONNECT_TIMEOUT_MS, RPC_TIMEOUT_MS } from '../shared/constants';
import { withTimeout } from './utils';
import { debug, errDetail } from '../shared/logger';
import { createDisposableClient } from './chain/transport';
import { RPC_METHODS } from './chain/consts';

/**
 * Opens a disposable WebSocket to an archive endpoint, executes the provided
 * async callback with a bound `send` function, then disconnects.
 * All calls within the callback share a single connection.
 */
export async function withArchiveConnection<T>(
    archiveEndpoint: string,
    callback: (send: (method: string, params: unknown[]) => Promise<unknown>) => Promise<T>,
    connectTimeoutMs: number = WS_CONNECT_TIMEOUT_MS,
): Promise<T> {
    const client = createDisposableClient(archiveEndpoint);
    try {
        await withTimeout(client.request(RPC_METHODS.system_chain, []), connectTimeoutMs, 'Archive WS connect');

        const send = (method: string, params: unknown[]): Promise<unknown> =>
            withTimeout(client.request(method, params), RPC_TIMEOUT_MS, `Archive ${method}`);

        return await callback(send);
    } finally {
        try {
            client.destroy();
        } catch (err) {
            debug('[archive-rpc]', 'disconnect error (non-fatal)', errDetail(err));
        }
    }
}
