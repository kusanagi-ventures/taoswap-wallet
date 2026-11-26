/**
 * Service worker module: latency.
 * Measures JSON-RPC round-trip time to WebSocket endpoints using isolated connections.
 */
import { LATENCY_MEASURE_TIMEOUT_MS } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';

const JSON_RPC_HEALTH_REQUEST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'system_health', params: [] });

export class LatencyAbortError extends Error {
    constructor() {
        super('Latency measurement aborted');
        this.name = 'LatencyAbortError';
    }
}

/**
 * Measures the RTT of a single JSON-RPC `system_health` call over a fresh WebSocket connection.
 * Returns latency in ms, or null if the endpoint is unreachable / times out.
 * Throws LatencyAbortError if signal is aborted.
 */
export function measureEndpointLatency(endpoint: string, signal?: AbortSignal): Promise<number | null> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new LatencyAbortError());
            return;
        }

        let settled = false;
        let t0: number;

        const settle = (value: number | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            try {
                ws.close();
            } catch {
                /* no-op */
            }
            resolve(value);
        };

        const onAbort = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try {
                ws.close();
            } catch {
                /* no-op */
            }
            reject(new LatencyAbortError());
        };

        signal?.addEventListener('abort', onAbort, { once: true });

        const timer = setTimeout(() => {
            debug('[latency]', `timeout for ${endpoint}`, null);
            settle(null);
        }, LATENCY_MEASURE_TIMEOUT_MS);

        let ws: WebSocket;
        try {
            ws = new WebSocket(endpoint);
        } catch (err) {
            debug('[latency]', `failed to create WebSocket for ${endpoint}`, errDetail(err));
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve(null);
            return;
        }

        ws.onopen = () => {
            t0 = performance.now();
            ws.send(JSON_RPC_HEALTH_REQUEST);
        };

        ws.onmessage = () => {
            settle(Math.round(performance.now() - t0));
        };

        ws.onerror = () => {
            debug('[latency]', `connection error for ${endpoint}`, null);
            settle(null);
        };

        ws.onclose = () => {
            settle(null);
        };
    });
}

let activeAbort: AbortController | null = null;

/**
 * Aborts the current in-flight latency run if any.
 * Safe to call even when no run is active.
 */
export function abortLatencyTest(): void {
    if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
    }
}

/**
 * Measures latency to multiple endpoints sequentially.
 * Sequential execution prevents bandwidth contention from skewing results.
 * Only one run is allowed at a time — a new call aborts the previous in-flight run
 * (including any active WebSocket connection) immediately.
 * Throws LatencyAbortError if superseded by a newer call.
 */
export async function measureEndpointsLatency(endpoints: string[]): Promise<Record<string, number | null>> {
    if (activeAbort) activeAbort.abort();
    const controller = new AbortController();
    activeAbort = controller;

    const results: Record<string, number | null> = {};
    for (const ep of endpoints) {
        results[ep] = await measureEndpointLatency(ep, controller.signal);
    }

    if (activeAbort === controller) activeAbort = null;
    return results;
}
