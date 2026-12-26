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
import { SILENT_NETWORK_ERROR } from '../../shared/tx-messages';
import { answered, withTimeout } from '../utils';
import { RPC_METHODS } from './consts';

const CACHED_CLIENT_TTL_MS = 5 * 60 * 1_000;
const IDLE_DISCONNECT_MS = 30_000;
/** A silent line can still be replaced within the time of an answer. */
const LINE_CHECK_TIMEOUT_MS = RPC_TIMEOUT_MS - WS_CONNECT_TIMEOUT_MS;

interface CachedTransport {
    client: SubstrateClient;
    createdAt: number;
    endpoint: string;
}

let activeTransport: CachedTransport | null = null;
let connectingPromise: Promise<SubstrateClient> | null = null;
let connectingEndpoint = '';
let connectingClient: SubstrateClient | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCalls = 0;
/** Transactions handed to the line, which the node has not answered. */
let unansweredSendings = 0;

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
    const isCurrent = () => connectingPromise === connection;
    const connection = (async (): Promise<SubstrateClient> => {
        const provider = getWsProvider(endpoint, {
            // A socket that fails leaves to the next one all that is unanswered.
            onStatusChanged: () => {
                if (unansweredSendings > 0 && activeTransport?.client === client) queueMicrotask(destroyTransport);
            },
        });
        const client = createClient(provider);
        connectingClient = client;

        try {
            await answered(client.request(RPC_METHODS.system_chain, []), 'WebSocket connection', WS_CONNECT_TIMEOUT_MS);
        } catch (err) {
            debug('[chain/transport]', 'connection handshake failed', errDetail(err));
            try {
                client.destroy();
            } catch (destroyErr) {
                debug('[chain/transport]', 'destroy on connect failure', errDetail(destroyErr));
            }
            throw err;
        }

        if (!isCurrent()) {
            try {
                client.destroy();
            } catch (err) {
                debug('[chain/transport]', 'stale client destroy', errDetail(err));
            }
            throw Object.assign(new Error('Endpoint switched during connection'), { i18nKey: SILENT_NETWORK_ERROR });
        }

        activeTransport = { client, createdAt: Date.now(), endpoint };
        return client;
    })();
    connectingPromise = connection;

    try {
        return await connection;
    } finally {
        if (isCurrent()) {
            connectingPromise = null;
            connectingClient = null;
        }
    }
}

/**
 * The same client before the node has greeted: what it is asked leaves with the greeting, and counts once `opened` says
 * that the node serves.
 */
export async function openClient(
    endpoint: string,
): Promise<{ client: SubstrateClient; opened: Promise<SubstrateClient> }> {
    const opened = ensureClient(endpoint);
    const client = activeTransport?.endpoint === endpoint ? activeTransport.client : connectingClient;
    return { client: client ?? (await opened), opened };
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
        return await answered(client.request(method, params), `RPC ${method}`, timeoutMs);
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
 * The same client, whose every request ends and keeps the line open while it waits: the socket library holds a request
 * for as long as the node is away, and sends it again on its next socket. A transaction would then leave long after its
 * order: one that the node leaves unanswered, or whose socket drops first, closes the line.
 */
export async function getAnsweringClient(endpoint: string): Promise<SubstrateClient> {
    const client = await getClient(endpoint);
    return {
        ...client,
        request: async (...args) => {
            trackCallStart();
            try {
                return await answered(client.request(...args), `RPC ${args[0]}`);
            } finally {
                trackCallEnd();
            }
        },
        _request: (method, params, callbacks) => {
            if (method !== RPC_METHODS.author_submitAndWatchExtrinsic || !callbacks)
                return client._request(method, params, callbacks);
            const ends = () => {
                clearTimeout(timer);
                unansweredSendings--;
            };
            const forget = client._request<any, any>(method, params, {
                onSuccess: (...answer) => {
                    ends();
                    callbacks.onSuccess(...answer);
                },
                onError: (error) => {
                    ends();
                    callbacks.onError(error);
                },
            });
            const timer = setTimeout(destroyTransport, RPC_TIMEOUT_MS);
            unansweredSendings++;
            return forget;
        },
    };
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
    const client = await ensureClient(endpoint);
    try {
        await withTimeout(
            client.request(RPC_METHODS.system_chain, []),
            LINE_CHECK_TIMEOUT_MS,
            'Transport liveness check',
        );
        return client;
    } catch (err) {
        debug('[chain/transport]', 'liveness check failed, reconnecting', errDetail(err));
        // Another caller may have replaced it already.
        if (activeTransport?.client === client) destroyTransport();
        return ensureClient(endpoint);
    }
}
