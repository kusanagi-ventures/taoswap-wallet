// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { SubstrateClient } from '@polkadot-api/substrate-client';
import { subscribe } from '../subscribe';

type Handlers = {
    onSuccess: (id: string, follow: (id: string, sub: Follower) => () => void) => void;
    onError: (error: Error) => void;
};
type Follower = { next: (data: unknown) => void; error: (error: Error) => void };

function setup() {
    const unfollow = vi.fn();
    const cancel = vi.fn();
    const calls: { method: string; params: unknown[]; handlers: Handlers }[] = [];
    let follower!: Follower;
    const client = {
        _request: (method: string, params: unknown[], handlers: Handlers) => {
            calls.push({ method, params, handlers });
            return cancel;
        },
    } as unknown as SubstrateClient;
    const seen = vi.fn();
    const failed = vi.fn();
    const stop = subscribe(client, 'chain_subscribeNewHeads', [], seen, failed);
    const start = () =>
        calls[0].handlers.onSuccess('7', (_id, sub) => {
            follower = sub;
            return unfollow;
        });
    return { calls, cancel, unfollow, seen, failed, stop, start, follower: () => follower };
}

describe('subscribe', () => {
    it('ends the subscription on the node, once', () => {
        const { calls, unfollow, seen, stop, start, follower } = setup();
        start();
        follower().next({ number: '0x64' });
        expect(seen).toHaveBeenLastCalledWith({ number: '0x64' });
        stop();
        expect(unfollow).toHaveBeenCalledTimes(1);
        expect(calls.slice(1).map(({ method, params }) => [method, params])).toEqual([
            ['chain_unsubscribeNewHeads', ['7']],
        ]);
    });

    it('ends one that opens after it was stopped', () => {
        const { calls, cancel, unfollow, stop, start } = setup();
        stop();
        expect(cancel).toHaveBeenCalledTimes(1);
        start();
        expect(unfollow).toHaveBeenCalledTimes(1);
        expect(calls[1].method).toBe('chain_unsubscribeNewHeads');
    });

    it('says when it fails, at the start or later', () => {
        const { calls, failed, start, follower } = setup();
        calls[0].handlers.onError(new Error('refused'));
        start();
        follower().error(new Error('closed'));
        expect(failed.mock.calls.map(([error]) => error.message)).toEqual(['refused', 'closed']);
    });
});
