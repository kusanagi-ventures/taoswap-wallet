/**
 * Unit tests for inpage-pure (src/inpage/__tests__/inpage-pure.test.ts).
 */
// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

type InpageRequest = {
    id: string;
    method: string;
    params?: unknown;
};

type InjectedExtension = {
    signer: {
        signRaw: (request: unknown) => Promise<unknown>;
        signPayload: (request: unknown) => Promise<unknown>;
    };
    accounts: {
        subscribe: (callback: (accounts: unknown[]) => void) => () => void;
    };
};

function dispatchContentResponse(id: string, payload: { success: boolean; result?: unknown; error?: string }): void {
    window.dispatchEvent(
        new MessageEvent('message', {
            source: window,
            origin: window.location.origin,
            data: {
                source: 'tao-wallet:content',
                target: 'tao-wallet:inpage',
                id,
                success: payload.success,
                ...(payload.success ? { result: payload.result } : { error: payload.error }),
            },
        }),
    );
}

async function loadProvider() {
    vi.resetModules();
    await import('../index');
    const provider = (
        window as Window & {
            injectedWeb3?: Record<
                string,
                {
                    enable: (appName?: string) => Promise<InjectedExtension>;
                    connect: (appName?: string) => Promise<InjectedExtension>;
                }
            >;
        }
    ).injectedWeb3?.['taoswap-wallet'];
    if (!provider) {
        throw new Error('Injected provider not found');
    }
    return provider;
}

describe('inpage pure behavior', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        delete (window as Window & { injectedWeb3?: unknown }).injectedWeb3;
    });

    it('createId format is msg_<24hex> and ids are unique across calls', async () => {
        const seen: InpageRequest[] = [];
        vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
            const req = message as InpageRequest;
            seen.push(req);
            queueMicrotask(() => {
                dispatchContentResponse(req.id, {
                    success: true,
                    result: { result: { status: 'approved', result: [] } },
                });
            });
        });
        const provider = await loadProvider();

        await provider.enable('App A');
        await provider.enable('App B');

        expect(seen).toHaveLength(2);
        expect(seen[0].id).toMatch(/^msg_[0-9a-f]{24}$/);
        expect(seen[1].id).toMatch(/^msg_[0-9a-f]{24}$/);
        expect(seen[0].id).not.toBe(seen[1].id);
    });

    it('assertPageRpcResult throws when result wrapper is missing', async () => {
        vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
            const req = message as InpageRequest;
            queueMicrotask(() => {
                dispatchContentResponse(req.id, {
                    success: true,
                    result: { status: 'approved' },
                });
            });
        });
        const provider = await loadProvider();

        await expect(provider.enable('App')).rejects.toThrow('Missing RPC result wrapper.');
    });

    it('assertPageRpcResult throws for non-object response payload', async () => {
        vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
            const req = message as InpageRequest;
            queueMicrotask(() => {
                dispatchContentResponse(req.id, {
                    success: true,
                    result: null,
                });
            });
        });
        const provider = await loadProvider();

        await expect(provider.enable('App')).rejects.toThrow('Invalid response from Taoswap Wallet.');
    });

    it('isInpageResponse ignores wrong source and times out request', async () => {
        vi.useFakeTimers();
        try {
            vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
                const req = message as InpageRequest;
                queueMicrotask(() => {
                    window.dispatchEvent(
                        new MessageEvent('message', {
                            source: window,
                            origin: window.location.origin,
                            data: {
                                source: 'wrong-source',
                                target: 'tao-wallet:inpage',
                                id: req.id,
                                success: true,
                                result: { result: { status: 'approved', result: [] } },
                            },
                        }),
                    );
                });
            });
            const provider = await loadProvider();
            const pending = provider.enable('App');
            const captured = pending.catch((error) => error as Error);

            await vi.advanceTimersByTimeAsync(30_100);
            const error = await captured;
            expect((error as Error).message).toBe('Taoswap Wallet request timeout.');
        } finally {
            vi.useRealTimers();
        }
    });

    it('accepts valid inpage response and resolves connect', async () => {
        vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
            const req = message as InpageRequest;
            queueMicrotask(() => {
                dispatchContentResponse(req.id, {
                    success: true,
                    result: { result: { status: 'approved', result: [] } },
                });
            });
        });
        const provider = await loadProvider();

        await expect(provider.connect('App')).resolves.toMatchObject({
            name: 'Taoswap Wallet',
            version: 'dev_version',
        });
    });

    it('accounts.subscribe publishes a reduced account list from the next wallet_getAccounts poll', async () => {
        vi.useFakeTimers();
        try {
            const firstAccount = { address: '5First', name: 'First', type: 'sr25519' };
            const secondAccount = { address: '5Second', name: 'Second', type: 'sr25519' };
            let accountPollCount = 0;

            vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
                const req = message as InpageRequest;
                const result =
                    req.method === 'wallet_getAccounts'
                        ? accountPollCount++ === 0
                            ? [firstAccount, secondAccount]
                            : [secondAccount]
                        : [];
                queueMicrotask(() => {
                    dispatchContentResponse(req.id, {
                        success: true,
                        result: { result: { status: 'approved', result } },
                    });
                });
            });
            const provider = await loadProvider();
            const extension = await provider.enable('App');
            const received: unknown[][] = [];

            const unsubscribe = extension.accounts.subscribe((accounts) => {
                received.push(accounts);
            });
            await vi.advanceTimersByTimeAsync(0);
            expect(received).toEqual([[firstAccount, secondAccount]]);

            await vi.advanceTimersByTimeAsync(10_000);
            expect(received).toEqual([[firstAccount, secondAccount], [secondAccount]]);

            unsubscribe();
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('injected versioned signing results', () => {
    it.each([
        [
            'signRaw',
            { id: 'raw-id', signature: '0x01', genesisHash: '0x02', signatureFormat: 'subtensor-hashed-message-v1' },
        ],
        ['signRaw', { id: 0, signature: '0x01', genesisHash: '0x02', signatureFormat: 'subtensor-hashed-message-v1' }],
        [
            'signPayload',
            {
                id: 'payload-id',
                signature: '0x01',
                signedTransaction: '0x02',
                signatureFormat: 'subtensor-authorization-v1',
            },
        ],
        [
            'signPayload',
            { id: 0, signature: '0x01', signedTransaction: '0x02', signatureFormat: 'subtensor-authorization-v2' },
        ],
    ] as const)('preserves the complete %s result and client id', async (method, expected) => {
        vi.restoreAllMocks();
        delete (window as Window & { injectedWeb3?: unknown }).injectedWeb3;
        vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
            const request = message as InpageRequest;
            queueMicrotask(() =>
                dispatchContentResponse(request.id, {
                    success: true,
                    result: {
                        result: { status: 'approved', result: request.method === 'wallet_enable' ? [] : expected },
                    },
                }),
            );
        });
        const provider = await loadProvider();
        const extension = await provider.enable('SDK app');
        await expect(extension.signer[method]({ id: expected.id })).resolves.toEqual(expected);
    });
});
