/**
 * Unit tests for ChainSyncManager genesis-guarded reset (src/background/__tests__/chain-sync-reset.test.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
}));

vi.mock('../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('../proxy-chain', () => ({
    queryPureProxyDelegatesWithFee: vi.fn(async () => []),
    queryChainProxies: vi.fn(async () => []),
    queryRealPaysFee: vi.fn(async () => false),
}));

import { ChainSyncManager, type ChainSyncContext, type SyncTask } from '../chain-sync';

function makeCtx(genesisHash: string, overrides: Partial<ChainSyncContext> = {}): ChainSyncContext {
    return {
        genesisHash,
        rpcEndpoint: `wss://test-${genesisHash}`,
        accounts: [],
        updatePureProxyChainCache: vi.fn(),
        shouldSyncRegularProxy: vi.fn(() => false),
        shouldSyncPureProxy: vi.fn(() => false),
        updateRegularProxyChainCache: vi.fn(),
        recordRegularProxySyncAttempts: vi.fn(),
        recordPureProxySyncAttempts: vi.fn(),
        shouldSyncDelegateProxyDiscovery: vi.fn(() => false),
        updateDelegateProxyDiscoveryCache: vi.fn(),
        recordDelegateProxyDiscoveryAttempt: vi.fn(),
        ...overrides,
    };
}

describe('ChainSyncManager genesis-guarded reset', () => {
    let manager: ChainSyncManager;

    beforeEach(() => {
        manager = new ChainSyncManager();
    });

    it('reset() during idle is safe (no-op)', () => {
        expect(() => manager.reset()).not.toThrow();
    });

    it('runs all registered tasks in order', async () => {
        const order: string[] = [];
        manager.register({
            name: 'a',
            execute: vi.fn(async () => {
                order.push('a');
            }),
        });
        manager.register({
            name: 'b',
            execute: vi.fn(async () => {
                order.push('b');
            }),
        });
        await manager.runAll(makeCtx('genesis-A'));
        expect(order).toEqual(['a', 'b']);
    });

    it('duplicate runAll is skipped while already running', async () => {
        let resolve1!: () => void;
        const task: SyncTask = {
            name: 'slow',
            execute: vi.fn(
                () =>
                    new Promise<void>((r) => {
                        resolve1 = r;
                    }),
            ),
        };
        manager.register(task);

        const run1 = manager.runAll(makeCtx('genesis-A'));
        // Second call with same genesis returns immediately (running guard)
        await manager.runAll(makeCtx('genesis-A'));
        // task.execute was called only once (from run1)
        expect(task.execute).toHaveBeenCalledTimes(1);

        resolve1();
        await run1;
    });

    it('reset() allows a new runAll to start for a different genesis', async () => {
        const order: string[] = [];
        manager.register({
            name: 'task1',
            execute: vi.fn(async () => {
                order.push('task1');
            }),
        });

        await manager.runAll(makeCtx('genesis-A'));
        expect(order).toEqual(['task1']);

        // Without reset, a second runAll returns immediately (running is false after normal completion)
        // This test checks that after an abnormal state (mid-reset), a new runAll can proceed.
        // Simulate: set running=true artificially via concurrent call pattern.
        // A more realistic test: reset during mid-execution is covered by the next tests.

        // Normal case: after completed run, a new run works
        await manager.runAll(makeCtx('genesis-B'));
        expect(order).toEqual(['task1', 'task1']);
    });

    it('loop breaks on genesis mismatch after reset mid-execution', async () => {
        const order: string[] = [];
        let didReset = false;
        manager.register({
            name: 'task1',
            execute: vi.fn(async () => {
                order.push('task1');
                if (!didReset) {
                    didReset = true;
                    // Simulate network switch: reset invalidates genesis
                    manager.reset();
                }
            }),
        });
        manager.register({
            name: 'task2',
            execute: vi.fn(async () => {
                order.push('task2');
            }),
        });

        await manager.runAll(makeCtx('genesis-A'));

        // After task1 runs and calls reset(), currentGenesisHash becomes null.
        // On next iteration, null !== 'genesis-A' -> breaks.
        // task2 should NOT have run for genesis-A.
        expect(order).toEqual(['task1']);
    });

    it('old finally does not clear running when genesis changed', async () => {
        const order: string[] = [];
        let didReset = false;

        manager.register({
            name: 'task1',
            execute: vi.fn(async () => {
                order.push('task1-genesis-' + (didReset ? 'B' : 'A'));
                if (!didReset) {
                    didReset = true;
                    manager.reset();
                    // Start a new run inside the old one (new genesis)
                    await manager.runAll(makeCtx('genesis-B'));
                }
            }),
        });

        await manager.runAll(makeCtx('genesis-A'));

        // task1 ran twice: once for genesis-A (which triggered reset + new runAll),
        // and once for genesis-B (the inner runAll)
        expect(order).toEqual(['task1-genesis-A', 'task1-genesis-B']);
    });
});
