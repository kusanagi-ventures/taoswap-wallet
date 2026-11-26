/**
 * Unit tests for latency measurement (src/background/__tests__/latency.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let mockWsInstances: MockWs[];

class MockWs {
    onopen: (() => void) | null = null;
    onmessage: (() => void) | null = null;
    onerror: (() => void) | null = null;
    close = vi.fn();
    send = vi.fn();

    constructor(public url: string) {
        mockWsInstances.push(this);
    }
}

vi.stubGlobal('WebSocket', MockWs);

beforeEach(() => {
    mockWsInstances = [];
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('measureEndpointLatency', () => {
    it('returns RTT in ms on successful response', async () => {
        const { measureEndpointLatency } = await import('../latency');

        const promise = measureEndpointLatency('wss://node.example.com:443');

        await vi.advanceTimersByTimeAsync(0);
        expect(mockWsInstances).toHaveLength(1);
        const ws = mockWsInstances[0];

        const t0 = performance.now();
        vi.spyOn(performance, 'now')
            .mockReturnValueOnce(t0)
            .mockReturnValueOnce(t0 + 42);

        ws.onopen!();
        expect(ws.send).toHaveBeenCalledWith(expect.stringContaining('"method":"system_health"'));

        ws.onmessage!();

        const result = await promise;
        expect(result).toBe(42);
        expect(ws.close).toHaveBeenCalled();
    });

    it('returns null on connection error', async () => {
        const { measureEndpointLatency } = await import('../latency');

        const promise = measureEndpointLatency('wss://bad.example.com');

        await vi.advanceTimersByTimeAsync(0);
        const ws = mockWsInstances[0];
        ws.onerror!();

        const result = await promise;
        expect(result).toBeNull();
        expect(ws.close).toHaveBeenCalled();
    });

    it('returns null on timeout', async () => {
        const { measureEndpointLatency } = await import('../latency');

        const promise = measureEndpointLatency('wss://slow.example.com');

        await vi.advanceTimersByTimeAsync(12_000);

        const result = await promise;
        expect(result).toBeNull();
    });

    it('returns null when WebSocket constructor throws', async () => {
        const originalWs = globalThis.WebSocket;
        globalThis.WebSocket = class ThrowingWs {
            constructor() {
                throw new Error('Invalid URL');
            }
        } as unknown as typeof WebSocket;

        const { measureEndpointLatency } = await import('../latency');
        const result = await measureEndpointLatency('not-a-valid-url');

        expect(result).toBeNull();

        globalThis.WebSocket = originalWs;
    });
});

describe('measureEndpointsLatency', () => {
    it('measures multiple endpoints sequentially (no bandwidth contention)', async () => {
        const { measureEndpointsLatency } = await import('../latency');

        const promise = measureEndpointsLatency(['wss://node-a.example.com', 'wss://node-b.example.com']);

        // First endpoint connects
        await vi.advanceTimersByTimeAsync(0);
        expect(mockWsInstances).toHaveLength(1);

        const t0 = performance.now();
        vi.spyOn(performance, 'now')
            .mockReturnValueOnce(t0)
            .mockReturnValueOnce(t0 + 100);

        mockWsInstances[0].onopen!();
        mockWsInstances[0].onmessage!();

        // Second endpoint connects after first completes
        await vi.advanceTimersByTimeAsync(0);
        expect(mockWsInstances).toHaveLength(2);

        vi.spyOn(performance, 'now')
            .mockReturnValueOnce(t0)
            .mockReturnValueOnce(t0 + 250);

        mockWsInstances[1].onopen!();
        mockWsInstances[1].onmessage!();

        const result = await promise;
        expect(result['wss://node-a.example.com']).toBe(100);
        expect(result['wss://node-b.example.com']).toBe(250);
    });

    it('handles mixed success and failure sequentially', async () => {
        const { measureEndpointsLatency } = await import('../latency');

        const promise = measureEndpointsLatency(['wss://good.example.com', 'wss://bad.example.com']);

        await vi.advanceTimersByTimeAsync(0);
        expect(mockWsInstances).toHaveLength(1);

        const t0 = performance.now();
        vi.spyOn(performance, 'now')
            .mockReturnValueOnce(t0)
            .mockReturnValueOnce(t0 + 55);

        mockWsInstances[0].onopen!();
        mockWsInstances[0].onmessage!();

        // Second endpoint connects after first completes
        await vi.advanceTimersByTimeAsync(0);
        expect(mockWsInstances).toHaveLength(2);

        mockWsInstances[1].onerror!();

        const result = await promise;
        expect(result['wss://good.example.com']).toBe(55);
        expect(result['wss://bad.example.com']).toBeNull();
    });
});
