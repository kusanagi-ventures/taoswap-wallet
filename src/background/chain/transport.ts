/**
 * PAPI-based WebSocket transport layer.
 *
 * Manages a singleton substrate-client per endpoint with idle disconnect,
 * single-flight connection, and TTL-based refresh.
 */
import { createClient, type SubstrateClient } from '@polkadot-api/substrate-client';
import { getWsProvider } from '@polkadot-api/ws-provider';
import { RPC_TIMEOUT_MS, WS_CONNECT_TIMEOUT_MS } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { withTimeout } from '../utils';
import { RPC_METHODS } from './consts';

const CACHED_CLIENT_TTL_MS = 5 * 60 * 1_000;
const IDLE_DISCONNECT_MS = 30_000;

interface CachedTransport {
    client: SubstrateClient;
    createdAt: number;
    endpoint: string;
}

let activeTransport: CachedTransport | null = null;
let connectingPromise: Promise<SubstrateClient> | null = null;
let connectingEndpoint = '';
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCalls = 0;

function clearIdleTimer(): void {
    if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
    }
}

function startIdleTimer(): void {
    clearIdleTimer();
    idleTimer = setTimeout(() => {
        if (pendingCalls > 0) return;
        debug('[chain/transport]', 'idle timeout — disconnecting', null);
        destroyTransport();
    }, IDLE_DISCONNECT_MS);
}

export function trackCallStart(): void {
    pendingCalls++;
    clearIdleTimer();
}

export function trackCallEnd(): void {
    pendingCalls = Math.max(0, pendingCalls - 1);
    if (pendingCalls === 0) startIdleTimer();
}

function destroyTransport(): void {
    clearIdleTimer();
    const transport = activeTransport;
    activeTransport = null;
    connectingPromise = null;
    connectingEndpoint = '';
    pendingCalls = 0;
    if (transport) {
        try {
            transport.client.destroy();
        } catch (err) {
            debug('[chain/transport]', 'client destroy failed', errDetail(err));
        }
    }
}

/**
 * Get or create a PAPI substrate-client for the given endpoint.
 * Single-flight: concurrent callers share the same connecting promise.
 * TTL-based refresh when socket is idle.
 */
async function ensureClient(endpoint: string): Promise<SubstrateClient> {
    if (activeTransport && activeTransport.endpoint === endpoint) {
        const fresh = Date.now() - activeTransport.createdAt < CACHED_CLIENT_TTL_MS;
        if (fresh || pendingCalls > 0) {
            return activeTransport.client;
        }
        destroyTransport();
    } else if (activeTransport && activeTransport.endpoint !== endpoint) {
        destroyTransport();
    }

    if (connectingPromise && connectingEndpoint === endpoint) return connectingPromise;

    connectingEndpoint = endpoint;
    connectingPromise = (async () => {
        const provider = getWsProvider(endpoint);
        const client = createClient(provider);

        try {
            await withTimeout(
                client.request(RPC_METHODS.system_chain, []),
                WS_CONNECT_TIMEOUT_MS,
                'WebSocket connection',
            );
        } catch (err) {
            debug('[chain/transport]', 'connection handshake failed', errDetail(err));
            try {
                client.destroy();
            } catch (destroyErr) {
                debug('[chain/transport]', 'destroy on connect failure', errDetail(destroyErr));
            }
            throw err;
        }

        if (connectingEndpoint !== endpoint) {
            try {
                client.destroy();
            } catch (err) {
                debug('[chain/transport]', 'stale client destroy', errDetail(err));
            }
            throw new Error('Endpoint switched during connection');
        }

        activeTransport = { client, createdAt: Date.now(), endpoint };
        return client;
    })();

    try {
        return await connectingPromise;
    } catch (err) {
        if (connectingEndpoint === endpoint) {
            connectingEndpoint = '';
        }
        throw err;
    } finally {
        if (connectingEndpoint === endpoint) connectingPromise = null;
    }
}

/**
 * Raw JSON-RPC call via PAPI substrate-client.
 * Drop-in replacement for the PJS wsRpcCall.
 */
export async function papiRpcCall(
    endpoint: string,
    method: string,
    params: unknown[],
    timeoutMs: number = RPC_TIMEOUT_MS,
): Promise<unknown> {
    trackCallStart();
    try {
        const client = await ensureClient(endpoint);
        return await withTimeout(client.request(method, params), timeoutMs, `RPC ${method}`);
    } finally {
        trackCallEnd();
    }
}

/**
 * Create a disposable substrate-client for one-off connections (e.g. archive queries).
 * Caller is responsible for calling client.destroy() when done.
 */
export function createDisposableClient(endpoint: string): SubstrateClient {
    const provider = getWsProvider(endpoint);
    return createClient(provider);
}

/**
 * Get the cached substrate-client (or create one) for ChainHandle usage.
 */
export async function getClient(endpoint: string): Promise<SubstrateClient> {
    return ensureClient(endpoint);
}

/**
 * Force-disconnect the transport (e.g. on network switch).
 */
export function closeTransport(): void {
    destroyTransport();
}

/**
 * Verify the transport connection is alive; reconnect if stale.
 */
export async function ensureTransportAlive(endpoint: string): Promise<SubstrateClient> {
    try {
        const client = await ensureClient(endpoint);
        await withTimeout(client.request(RPC_METHODS.system_chain, []), 5_000, 'Transport liveness check');
        return client;
    } catch (err) {
        debug('[chain/transport]', 'liveness check failed, reconnecting', errDetail(err));
        destroyTransport();
        return ensureClient(endpoint);
    }
}
