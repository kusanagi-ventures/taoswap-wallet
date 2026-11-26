import { describe, expect, it, vi } from 'vitest';
import { SerialTaskQueue, mapWithConcurrency } from '../concurrency';

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((err: unknown) => String(err)),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDeferred<T = void>(): {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason: unknown) => void;
} {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------
// SerialTaskQueue
// ---------------------------------------------------------------------------

describe('SerialTaskQueue', () => {
    it('returns the value produced by the operation', async () => {
        const queue = new SerialTaskQueue();
        const result = await queue.run(async () => 42);
        expect(result).toBe(42);
    });

    it('propagates errors thrown by the operation', async () => {
        const queue = new SerialTaskQueue();
        const err = new Error('boom');
        await expect(
            queue.run(async () => {
                throw err;
            }),
        ).rejects.toThrow(err);
    });

    it('remains functional after an operation throws', async () => {
        const queue = new SerialTaskQueue();
        await expect(
            queue.run(async () => {
                throw new Error('first');
            }),
        ).rejects.toThrow('first');
        const result = await queue.run(async () => 'recovered');
        expect(result).toBe('recovered');
    });

    it('executes operations in FIFO order without overlap', async () => {
        const log: string[] = [];
        const gate = makeDeferred<void>();

        const queue = new SerialTaskQueue();
        // Both operations are enqueued synchronously before either runs.
        const p1 = queue.run(async () => {
            log.push('op1:start');
            await gate.promise;
            log.push('op1:end');
        });
        const p2 = queue.run(async () => {
            log.push('op2:start');
        });

        // Release op1 and wait for both to complete.
        gate.resolve();
        await Promise.all([p1, p2]);

        expect(log).toEqual(['op1:start', 'op1:end', 'op2:start']);
    });

    it('processes N sequential operations in strict enqueue order', async () => {
        const queue = new SerialTaskQueue();
        const executionOrder: number[] = [];

        await Promise.all([
            queue.run(async () => {
                executionOrder.push(1);
            }),
            queue.run(async () => {
                executionOrder.push(2);
            }),
            queue.run(async () => {
                executionOrder.push(3);
            }),
        ]);

        expect(executionOrder).toEqual([1, 2, 3]);
    });

    it('two independent instances do not block each other', async () => {
        const order: string[] = [];
        const q1Gate = makeDeferred<void>();

        const q1 = new SerialTaskQueue();
        const q2 = new SerialTaskQueue();

        // q1 is blocked; q2 should still complete.
        const p1 = q1.run(async () => {
            await q1Gate.promise;
            order.push('q1');
        });
        const p2 = q2.run(async () => {
            order.push('q2');
        });

        await p2; // q2 completes while q1 is still blocked
        expect(order).toEqual(['q2']);

        q1Gate.resolve();
        await p1;
        expect(order).toEqual(['q2', 'q1']);
    });
});

// ---------------------------------------------------------------------------
// mapWithConcurrency
// ---------------------------------------------------------------------------

describe('mapWithConcurrency', () => {
    it('returns an empty array for an empty input', async () => {
        const results = await mapWithConcurrency([], 3, async (x) => x);
        expect(results).toEqual([]);
    });

    it('returns fulfilled results in original item order', async () => {
        // Items carry their own controlled deferred so we can complete them
        // in reverse order to verify index-stable output.
        const items = [0, 1, 2].map((id) => {
            const d = makeDeferred<void>();
            return { id, ...d };
        });

        const resultPromise = mapWithConcurrency(items, 3, async (item) => {
            await item.promise;
            return item.id;
        });

        // Complete in reverse to prove ordering is index-based, not completion-based.
        items[2].resolve();
        items[1].resolve();
        items[0].resolve();

        const results = await resultPromise;
        expect(results).toEqual([
            { status: 'fulfilled', value: 0 },
            { status: 'fulfilled', value: 1 },
            { status: 'fulfilled', value: 2 },
        ]);
    });

    it('records rejected items as { status: "rejected" } without aborting others', async () => {
        const boom = new Error('item failed');
        const results = await mapWithConcurrency([1, 2, 3], 3, async (item) => {
            if (item === 2) throw boom;
            return item * 10;
        });

        expect(results[0]).toEqual({ status: 'fulfilled', value: 10 });
        expect(results[1]).toEqual({ status: 'rejected', reason: boom });
        expect(results[2]).toEqual({ status: 'fulfilled', value: 30 });
    });

    it('runs at most `concurrency` workers in-flight simultaneously', async () => {
        const CONCURRENCY = 2;
        const ITEMS = 5;
        let inFlight = 0;
        let maxSeen = 0;

        await mapWithConcurrency(
            Array.from({ length: ITEMS }, (_, i) => i),
            CONCURRENCY,
            async () => {
                inFlight++;
                maxSeen = Math.max(maxSeen, inFlight);
                await Promise.resolve(); // yield to let other goroutines run
                inFlight--;
            },
        );

        expect(maxSeen).toBeLessThanOrEqual(CONCURRENCY);
        expect(maxSeen).toBeGreaterThan(0);
    });

    it('handles concurrency greater than items.length without errors', async () => {
        const results = await mapWithConcurrency([10, 20, 30], 100, async (x) => x * 2);

        expect(results).toEqual([
            { status: 'fulfilled', value: 20 },
            { status: 'fulfilled', value: 40 },
            { status: 'fulfilled', value: 60 },
        ]);
    });

    it('processes a single item correctly', async () => {
        const results = await mapWithConcurrency([42], 5, async (x) => x);
        expect(results).toEqual([{ status: 'fulfilled', value: 42 }]);
    });
});
