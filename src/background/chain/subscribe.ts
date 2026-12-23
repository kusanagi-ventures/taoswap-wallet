/**
 * Generic WS subscription wrapper.
 *
 * Used by mev-verify.ts for chain_subscribeNewHeads and similar patterns.
 * Uses client._request with proper ClientRequestCb typing.
 */
import type { SubstrateClient } from '@polkadot-api/substrate-client';

/**
 * Create a generic JSON-RPC subscription.
 * Returns an unsubscribe function, which also ends the subscription on the node.
 *
 * Uses the lower-level _request API which supports subscription-style
 * RPC methods. The onSuccess callback receives the initial subscription
 * result and a followSubscription handle for notifications.
 */
export function subscribe(
    client: SubstrateClient,
    method: string,
    params: unknown[],
    callback: (data: unknown) => void,
    onError: (error: unknown) => void = () => {},
): () => void {
    let end: (() => void) | null = null;
    let ended = false;

    const requestUnsub = client._request(method, params as any[], {
        onSuccess: (subscriptionId: unknown, followSubscription) => {
            callback(subscriptionId);

            const unfollow = followSubscription(String(subscriptionId), {
                next: (data: unknown) => callback(data),
                error: onError,
            });
            end = () => {
                unfollow();
                client._request(method.replace('_subscribe', '_unsubscribe'), [subscriptionId], {
                    onSuccess: () => {},
                    onError: () => {},
                });
            };
            if (ended) end();
        },
        onError,
    });

    return () => {
        ended = true;
        if (end) end();
        else requestUnsub();
    };
}
