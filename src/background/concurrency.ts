/**
 * Bounded-concurrency helper shared across background sync/discovery tasks.
 */
import { debug, errDetail } from '../shared/logger';

export class SerialTaskQueue {
    private tail: Promise<void> = Promise.resolve();

    async run<R>(operation: () => Promise<R>): Promise<R> {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const wait = this.tail;
        this.tail = gate;
        await wait;
        try {
            return await operation();
        } finally {
            release();
        }
    }
}

/** Runs `worker` over `items` with at most `concurrency` in-flight, mirroring Promise.allSettled. */
export async function mapWithConcurrency<T, R>(
    items: readonly T[],
    concurrency: number,
    worker: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
    const results: PromiseSettledResult<R>[] = new Array(items.length);
    let nextIndex = 0;
    const workerCount = Math.min(concurrency, items.length);

    await Promise.all(
        Array.from({ length: workerCount }, async () => {
            while (nextIndex < items.length) {
                const currentIndex = nextIndex;
                nextIndex += 1;
                try {
                    results[currentIndex] = {
                        status: 'fulfilled',
                        value: await worker(items[currentIndex]),
                    };
                } catch (reason) {
                    debug('[concurrency]', 'concurrent task item failed', errDetail(reason));
                    results[currentIndex] = { status: 'rejected', reason };
                }
            }
        }),
    );

    return results;
}
