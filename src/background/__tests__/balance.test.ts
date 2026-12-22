/**
 * Unit tests for balance (src/background/__tests__/balance.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_KEYS } from '../../shared/constants';

const sessionStore: Record<string, unknown> = {};
const localStore: Record<string, unknown> = {};
const fetchMock = vi.fn();

const mockChain = {
    getStorage: vi.fn(),
    batchGetStorage: vi.fn(),
    runtimeCall: vi.fn(),
    request: vi.fn(),
};

vi.mock('../../platform/storage', () => ({
    getSessionStorageValue: vi.fn(async (key: string) => (sessionStore[key] as unknown) ?? null),
    setSessionStorageValue: vi.fn(async (key: string, value: unknown) => {
        sessionStore[key] = value;
    }),
    getLocalStorageValue: vi.fn(async (key: string) => (localStore[key] as unknown) ?? null),
    setLocalStorageValue: vi.fn(async (key: string, value: unknown) => {
        localStore[key] = value;
    }),
}));

vi.mock('../chain', () => ({
    getChainHandle: vi.fn(async () => mockChain),
}));

vi.mock('@polkadot/util-crypto', async () => {
    const actual = await vi.importActual<typeof import('@polkadot/util-crypto')>('@polkadot/util-crypto');
    return {
        ...actual,
        decodeAddress: vi.fn((addr: string) => {
            const map: Record<string, Uint8Array> = {
                '5Alice': new Uint8Array(32).fill(1),
                '5Bob': new Uint8Array(32).fill(2),
            };
            return map[addr] ?? actual.decodeAddress(addr);
        }),
    };
});

function jsonResponse(json: unknown, ok = true): Response {
    return {
        ok,
        json: vi.fn(async () => json),
    } as unknown as Response;
}

describe('balance helpers', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        for (const key of Object.keys(sessionStore)) delete sessionStore[key];
        for (const key of Object.keys(localStore)) delete localStore[key];
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        mockChain.getStorage.mockReset();
        mockChain.batchGetStorage.mockReset();
        mockChain.runtimeCall.mockReset();
        mockChain.request.mockReset();
    });

    describe('fetchTaoPrice', () => {
        it('uses in-memory cache on repeated call', async () => {
            fetchMock.mockResolvedValueOnce(jsonResponse({ bittensor: { usd: 12.5 } }));
            const { fetchTaoPrice } = await import('../balance');

            const first = await fetchTaoPrice();
            const second = await fetchTaoPrice();

            expect(first).toBe(12.5);
            expect(second).toBe(12.5);
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });

        it('uses fresh session cache without network fetch', async () => {
            sessionStore[SESSION_KEYS.taoPrice] = { price: 42, currency: 'usd', fetchedAt: Date.now() };
            const { fetchTaoPrice } = await import('../balance');

            const price = await fetchTaoPrice();

            expect(price).toBe(42);
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it('parses coingecko bittensor format for default currency', async () => {
            fetchMock.mockResolvedValueOnce(jsonResponse({ bittensor: { usd: 7.77 } }));
            const { fetchTaoPrice } = await import('../balance');

            const price = await fetchTaoPrice();

            expect(price).toBe(7.77);
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });

        it('returns null when provider fails and no stale cache exists', async () => {
            fetchMock.mockRejectedValueOnce(new Error('network down'));
            const { fetchTaoPrice } = await import('../balance');

            const price = await fetchTaoPrice();
            expect(price).toBeNull();
        });

        it('re-fetches after cache TTL expiry', async () => {
            sessionStore[SESSION_KEYS.taoPrice] = { price: 5, currency: 'usd', fetchedAt: Date.now() - 120_000 };
            fetchMock.mockResolvedValueOnce(jsonResponse({ bittensor: { usd: 6 } }));
            const { fetchTaoPrice } = await import('../balance');

            const price = await fetchTaoPrice();
            expect(price).toBe(6);
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });

        it('fetches price for non-default currency', async () => {
            fetchMock.mockResolvedValueOnce(jsonResponse({ bittensor: { eur: 11.5 } }));
            const { fetchTaoPrice, setSelectedFiatCurrency } = await import('../balance');
            await setSelectedFiatCurrency('eur');

            const price = await fetchTaoPrice();
            expect(price).toBe(11.5);
            expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('vs_currencies=eur'), expect.anything());
        });

        it('falls back to USD when selected currency missing from response', async () => {
            fetchMock
                .mockResolvedValueOnce(jsonResponse({ bittensor: {} }))
                .mockResolvedValueOnce(jsonResponse({ bittensor: { usd: 9.99 } }));
            const { fetchTaoPrice, setSelectedFiatCurrency, getSelectedFiatCurrency } = await import('../balance');
            await setSelectedFiatCurrency('xyz');

            const price = await fetchTaoPrice();
            expect(price).toBe(9.99);
            expect(getSelectedFiatCurrency()).toBe('usd');
        });

        it('shares one request between the callers of a same moment, and none across currencies', async () => {
            const answers: Array<(body: unknown) => void> = [];
            fetchMock.mockImplementation(
                () => new Promise((resolve) => answers.push((body) => resolve(jsonResponse(body)))),
            );
            const { fetchTaoPrice, setSelectedFiatCurrency } = await import('../balance');

            const inUsd = [fetchTaoPrice(), fetchTaoPrice()];
            await vi.waitFor(() => expect(answers).toHaveLength(1));
            await setSelectedFiatCurrency('eur');
            const inEur = fetchTaoPrice();
            await vi.waitFor(() => expect(answers).toHaveLength(2));
            answers[0]({ bittensor: { usd: 300 } });
            answers[1]({ bittensor: { eur: 280 } });

            expect(await Promise.all(inUsd)).toEqual([300, 300]);
            expect(await inEur).toBe(280);
        });

        it('ignores session cache for different currency', async () => {
            sessionStore[SESSION_KEYS.taoPrice] = { price: 42, currency: 'eur', fetchedAt: Date.now() };
            fetchMock.mockResolvedValueOnce(jsonResponse({ bittensor: { usd: 10 } }));
            const { fetchTaoPrice } = await import('../balance');

            const price = await fetchTaoPrice();
            expect(price).toBe(10);
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });
    });

    describe('loadSelectedFiatCurrency', () => {
        it('loads currency from storage', async () => {
            localStore['tao_wallet_fiat_currency'] = 'eur';
            const { loadSelectedFiatCurrency, getSelectedFiatCurrency } = await import('../balance');
            await loadSelectedFiatCurrency();
            expect(getSelectedFiatCurrency()).toBe('eur');
        });

        it('defaults to usd when storage is empty', async () => {
            const { loadSelectedFiatCurrency, getSelectedFiatCurrency } = await import('../balance');
            await loadSelectedFiatCurrency();
            expect(getSelectedFiatCurrency()).toBe('usd');
        });

        it('defaults to usd for invalid stored value', async () => {
            localStore['tao_wallet_fiat_currency'] = 'invalid!!';
            const { loadSelectedFiatCurrency, getSelectedFiatCurrency } = await import('../balance');
            await loadSelectedFiatCurrency();
            expect(getSelectedFiatCurrency()).toBe('usd');
        });
    });

    describe('fetchSupportedFiatCurrencies', () => {
        it('returns filtered list from API', async () => {
            fetchMock.mockResolvedValueOnce(jsonResponse(['usd', 'eur', 'jpy', 'btc', 'eth']));
            const { fetchSupportedFiatCurrencies } = await import('../balance');

            const list = await fetchSupportedFiatCurrencies();
            expect(list).toContain('usd');
            expect(list).toContain('eur');
            expect(list).toContain('jpy');
            expect(list).not.toContain('btc');
            expect(list).not.toContain('eth');
        });

        it('returns default on API failure', async () => {
            fetchMock.mockRejectedValueOnce(new Error('network'));
            const { fetchSupportedFiatCurrencies } = await import('../balance');

            const list = await fetchSupportedFiatCurrencies();
            expect(list).toEqual(['usd']);
        });

        it('uses cached list within TTL', async () => {
            sessionStore[SESSION_KEYS.supportedCurrencies] = {
                list: ['usd', 'eur'],
                fetchedAt: Date.now(),
            };
            const { fetchSupportedFiatCurrencies } = await import('../balance');

            const list = await fetchSupportedFiatCurrencies();
            expect(list).toEqual(['usd', 'eur']);
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it('resets selected currency if no longer in supported list', async () => {
            fetchMock.mockResolvedValueOnce(jsonResponse(['usd', 'eur']));
            const { fetchSupportedFiatCurrencies, setSelectedFiatCurrency, getSelectedFiatCurrency } =
                await import('../balance');
            await setSelectedFiatCurrency('gbp');

            await fetchSupportedFiatCurrencies();
            expect(getSelectedFiatCurrency()).toBe('usd');
        });
    });

    describe('assertColdkey', () => {
        it('accepts a valid SS58 coldkey', async () => {
            const { assertColdkey } = await import('../balance');
            expect(() => assertColdkey('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY')).not.toThrow();
        });

        it('throws for malformed address', async () => {
            const { assertColdkey } = await import('../balance');
            expect(() => assertColdkey('invalid-address')).toThrow('Address must be a valid SS58 coldkey.');
        });

        it('throws for empty address', async () => {
            const { assertColdkey } = await import('../balance');
            expect(() => assertColdkey('')).toThrow('Address must be a valid SS58 coldkey.');
        });
    });

    describe('fetchBalance', () => {
        it('returns balance from chain.getStorage decoded result', async () => {
            mockChain.getStorage.mockResolvedValueOnce({ data: { free: 2_500_000_000n } });
            const { fetchBalance } = await import('../balance');

            const balance = await fetchBalance('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc.example');

            expect(balance).toBe(2.5);
            expect(mockChain.getStorage).toHaveBeenCalledWith('System', 'Account', [
                '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            ]);
        });

        it('returns null when getStorage throws', async () => {
            mockChain.getStorage.mockRejectedValueOnce(new Error('RPC error'));
            const { fetchBalance } = await import('../balance');
            expect(await fetchBalance('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc')).toBeNull();
        });

        it('returns null when result is undefined', async () => {
            mockChain.getStorage.mockResolvedValueOnce(undefined);
            const { fetchBalance } = await import('../balance');
            expect(await fetchBalance('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc')).toBeNull();
        });

        it('returns 0 for account with zero balance', async () => {
            mockChain.getStorage.mockResolvedValueOnce({ data: { free: 0n } });
            const { fetchBalance } = await import('../balance');
            expect(await fetchBalance('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc')).toBe(0);
        });
    });

    describe('fetchStakedTao', () => {
        it('aggregates staked tao using inline logic', async () => {
            mockChain.runtimeCall
                .mockResolvedValueOnce([
                    { netuid: 0, hotkey: '5HotA', stake: 1_000_000_000n },
                    { netuid: 1, hotkey: '5HotB', stake: 500_000_000n },
                ])
                .mockResolvedValueOnce([{ netuid: 1, price: 2_000_000_000n }]);

            const { fetchStakedTao } = await import('../balance');
            const value = await fetchStakedTao('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc');

            expect(value).toBe(2);
        });

        it('returns zero when runtimeCall returns empty array', async () => {
            mockChain.runtimeCall.mockResolvedValueOnce([]);
            const { fetchStakedTao } = await import('../balance');
            expect(await fetchStakedTao('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc')).toBe(0);
        });

        it('returns zero when runtimeCall returns undefined', async () => {
            mockChain.runtimeCall.mockResolvedValueOnce(undefined);
            const { fetchStakedTao } = await import('../balance');
            expect(await fetchStakedTao('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc')).toBe(0);
        });

        it('returns null when runtimeCall throws', async () => {
            mockChain.runtimeCall.mockRejectedValueOnce(new Error('network down'));
            const { fetchStakedTao } = await import('../balance');
            expect(await fetchStakedTao('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc')).toBeNull();
        });
    });

    describe('fetchStakePositions', () => {
        it('groups positions by netuid:hotkey and calculates taoValue', async () => {
            mockChain.runtimeCall
                .mockResolvedValueOnce([
                    { netuid: 1, hotkey: '5HotA', stake: 500_000_000n },
                    { netuid: 1, hotkey: '5HotA', stake: 300_000_000n },
                    { netuid: 5, hotkey: '5HotB', stake: 1_000_000_000n },
                ])
                .mockResolvedValueOnce([
                    { netuid: 1, price: 500_000_000n },
                    { netuid: 5, price: 2_000_000_000n },
                ]);

            const { fetchStakePositions } = await import('../balance');
            const result = await fetchStakePositions('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc');

            expect(result).not.toBeNull();
            expect(result!.length).toBe(2);

            const sn1 = result!.find((p) => p.netuid === 1)!;
            expect(sn1.alphaAmount).toBeCloseTo(0.8);
            expect(sn1.taoValue).not.toBeNull();

            const sn5 = result!.find((p) => p.netuid === 5)!;
            expect(sn5.alphaAmount).toBeCloseTo(1.0);
            expect(sn5.taoValue).not.toBeNull();
        });

        it('returns empty array when no stakes', async () => {
            mockChain.runtimeCall.mockResolvedValueOnce(undefined);
            const { fetchStakePositions } = await import('../balance');
            const result = await fetchStakePositions('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc');
            expect(result).toEqual([]);
        });

        it('returns null on RPC error', async () => {
            mockChain.runtimeCall.mockRejectedValueOnce(new Error('timeout'));
            const { fetchStakePositions } = await import('../balance');
            const result = await fetchStakePositions('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc');
            expect(result).toBeNull();
        });

        it('sets taoValue=null when subnet price is unavailable', async () => {
            mockChain.runtimeCall
                .mockResolvedValueOnce([{ netuid: 7, hotkey: '5HotC', stake: 1_000_000_000n }])
                .mockResolvedValueOnce([]);

            const { fetchStakePositions } = await import('../balance');
            const result = await fetchStakePositions('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc');

            expect(result).not.toBeNull();
            expect(result!.length).toBe(1);
            expect(result![0].taoValue).toBeNull();
        });

        it('treats root subnet (netuid=0) as 1:1 alpha=TAO', async () => {
            mockChain.runtimeCall
                .mockResolvedValueOnce([{ netuid: 0, hotkey: '5HotD', stake: 2_000_000_000n }])
                .mockResolvedValueOnce([]);

            const { fetchStakePositions } = await import('../balance');
            const result = await fetchStakePositions('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 'wss://rpc');

            expect(result).not.toBeNull();
            expect(result![0].netuid).toBe(0);
            expect(result![0].taoValue).toBeCloseTo(2.0);
        });

        // ── positions cache ──

        it('returns cached data on second call within TTL (no extra RPC)', async () => {
            mockChain.runtimeCall.mockResolvedValue(undefined);
            const { fetchStakePositions } = await import('../balance');
            const ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
            const ENDPOINT = 'wss://rpc';

            await fetchStakePositions(ADDR, ENDPOINT);
            mockChain.runtimeCall.mockClear();

            const result = await fetchStakePositions(ADDR, ENDPOINT);

            expect(mockChain.runtimeCall).not.toHaveBeenCalled();
            expect(result).toEqual([]);
        });

        it('concurrent calls share one in-flight promise (single-flight)', async () => {
            let resolveRpc!: (v: undefined) => void;
            const rpcPromise = new Promise<undefined>((res) => {
                resolveRpc = res;
            });
            mockChain.runtimeCall.mockReturnValueOnce(rpcPromise);

            const { fetchStakePositions } = await import('../balance');
            const ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
            const ENDPOINT = 'wss://rpc';

            const p1 = fetchStakePositions(ADDR, ENDPOINT);
            const p2 = fetchStakePositions(ADDR, ENDPOINT);

            resolveRpc(undefined);

            const [r1, r2] = await Promise.all([p1, p2]);
            expect(r1).toEqual([]);
            expect(r2).toEqual([]);
            expect(mockChain.runtimeCall).toHaveBeenCalledTimes(1);
        });

        it('invalidates only the requested owner and endpoint, preserving other cached readers', async () => {
            mockChain.runtimeCall.mockResolvedValue([]);
            const { fetchStakePositions, invalidateStakePositions } = await import('../balance');
            await fetchStakePositions('5Alice', 'wss://rpc');
            await fetchStakePositions('5Bob', 'wss://rpc');
            await fetchStakePositions('5Alice', 'wss://other');
            mockChain.runtimeCall.mockClear();

            invalidateStakePositions('5Alice', 'wss://rpc');
            invalidateStakePositions('5Alice', 'wss://rpc');
            await fetchStakePositions('5Bob', 'wss://rpc');
            await fetchStakePositions('5Alice', 'wss://other');
            expect(mockChain.runtimeCall).not.toHaveBeenCalled();
            await Promise.all([fetchStakePositions('5Alice', 'wss://rpc'), fetchStakePositions('5Alice', 'wss://rpc')]);
            expect(mockChain.runtimeCall).toHaveBeenCalledTimes(1);
        });

        it.each(
            ['data', 'null', 'throw'].flatMap((oldOutcome) =>
                ['absent', 'pending', 'settled'].map((replacement) => ({ oldOutcome, replacement })),
            ),
        )(
            'redirects every invalidated reader after $oldOutcome with replacement $replacement',
            async ({ oldOutcome, replacement }) => {
                let resolveOld!: (value: unknown) => void;
                let rejectOld!: (error: Error) => void;
                let resolveFresh!: (value: unknown) => void;
                const oldRpc = new Promise((resolve, reject) => {
                    resolveOld = resolve;
                    rejectOld = reject;
                });
                const freshRpc = new Promise((resolve) => {
                    resolveFresh = resolve;
                });
                const readPositions = vi.fn().mockReturnValueOnce(oldRpc).mockReturnValueOnce(freshRpc);
                mockChain.runtimeCall.mockImplementation((api: string) =>
                    api === 'StakeInfoRuntimeApi' ? readPositions() : [],
                );
                const { fetchStakePositions, invalidateStakePositions } = await import('../balance');
                const first = fetchStakePositions('5Alice', 'wss://rpc');
                const joined = fetchStakePositions('5Alice', 'wss://rpc');
                await vi.waitFor(() => expect(readPositions).toHaveBeenCalledTimes(1));
                invalidateStakePositions('5Alice', 'wss://rpc');
                const next = replacement === 'absent' ? undefined : fetchStakePositions('5Alice', 'wss://rpc');
                const fresh = [{ netuid: 0, hotkey: '5HotD', stake: 1_000_000_000n }];
                if (replacement !== 'absent') await vi.waitFor(() => expect(readPositions).toHaveBeenCalledTimes(2));
                if (replacement === 'settled') {
                    resolveFresh(fresh);
                    await next;
                }
                if (oldOutcome === 'null') rejectOld(new Error('old RPC failed'));
                else if (oldOutcome === 'throw')
                    resolveOld([
                        {
                            netuid: 0,
                            hotkey: '5HotD',
                            get stake() {
                                throw new Error('old decode failed');
                            },
                        },
                    ]);
                else resolveOld([{ netuid: 0, hotkey: '5HotD', stake: 2_000_000_000n }]);
                await vi.waitFor(() => expect(readPositions).toHaveBeenCalledTimes(2));
                resolveFresh(fresh);
                const results = await Promise.all([first, joined, ...(next ? [next] : [])]);
                for (const result of results)
                    expect(result).toEqual([
                        { netuid: 0, hotkey: '5HotD', alphaAmount: 1, taoValue: 1, alphaAmountRao: '1000000000' },
                    ]);
                expect(await fetchStakePositions('5Alice', 'wss://rpc')).toBe(results[0]);
                expect(readPositions).toHaveBeenCalledTimes(2);
            },
        );

        it('does not cache a current failed read and retries normally', async () => {
            mockChain.runtimeCall.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue([]);
            const { fetchStakePositions } = await import('../balance');
            expect(await fetchStakePositions('5Alice', 'wss://rpc')).toBeNull();
            expect(await fetchStakePositions('5Alice', 'wss://rpc')).toEqual([]);
            expect(mockChain.runtimeCall).toHaveBeenCalledTimes(2);
        });

        it('retains unexpected errors for current readers and permits a retry', async () => {
            mockChain.runtimeCall
                .mockResolvedValueOnce([
                    {
                        netuid: 0,
                        hotkey: '5HotD',
                        get stake() {
                            throw new Error('decode failed');
                        },
                    },
                ])
                .mockResolvedValue([]);
            const { fetchStakePositions } = await import('../balance');
            const first = fetchStakePositions('5Alice', 'wss://rpc');
            const joined = fetchStakePositions('5Alice', 'wss://rpc');
            const results = await Promise.allSettled([first, joined]);
            for (const result of results)
                expect(result).toEqual({ status: 'rejected', reason: new Error('decode failed') });
            expect(await fetchStakePositions('5Alice', 'wss://rpc')).toEqual([]);
        });

        it('keeps readers current across two invalidations with out-of-order completions', async () => {
            const resolvers: ((value: unknown) => void)[] = [];
            mockChain.runtimeCall.mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolvers.push(resolve);
                    }),
            );
            const { fetchStakePositions, invalidateStakePositions } = await import('../balance');
            const first = fetchStakePositions('5Alice', 'wss://rpc');
            await vi.waitFor(() => expect(resolvers).toHaveLength(1));
            invalidateStakePositions('5Alice', 'wss://rpc');
            const second = fetchStakePositions('5Alice', 'wss://rpc');
            await vi.waitFor(() => expect(resolvers).toHaveLength(2));
            invalidateStakePositions('5Alice', 'wss://rpc');
            const third = fetchStakePositions('5Alice', 'wss://rpc');
            await vi.waitFor(() => expect(resolvers).toHaveLength(3));
            resolvers[1]([]);
            resolvers[0]([]);
            resolvers[2]([]);
            const results = await Promise.all([first, second, third]);
            expect(results).toEqual([[], [], []]);
            expect(results[0]).toBe(results[2]);
            expect(results[1]).toBe(results[2]);
            expect(mockChain.runtimeCall).toHaveBeenCalledTimes(3);
        });

        it('fetches fresh data after TTL expires', async () => {
            mockChain.runtimeCall.mockResolvedValue(undefined);
            const { fetchStakePositions } = await import('../balance');
            const ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
            const ENDPOINT = 'wss://rpc';

            await fetchStakePositions(ADDR, ENDPOINT);
            mockChain.runtimeCall.mockClear();

            const originalNow = Date.now();
            vi.setSystemTime(originalNow + 31_000);
            try {
                await fetchStakePositions(ADDR, ENDPOINT);
                expect(mockChain.runtimeCall).toHaveBeenCalled();
            } finally {
                vi.setSystemTime(originalNow);
            }
        });
    });

    describe('fetchStakedTaoBatch', () => {
        it('returns empty object for empty addresses', async () => {
            const { fetchStakedTaoBatch } = await import('../balance');
            const result = await fetchStakedTaoBatch([], 'wss://rpc');
            expect(result).toEqual({});
            expect(mockChain.runtimeCall).not.toHaveBeenCalled();
        });

        it('returns 0 for all addresses when runtimeCall returns undefined', async () => {
            mockChain.runtimeCall.mockResolvedValueOnce(undefined);
            const { fetchStakedTaoBatch } = await import('../balance');
            const result = await fetchStakedTaoBatch(['5Alice', '5Bob'], 'wss://rpc');
            expect(result['5Alice']).toBe(0);
            expect(result['5Bob']).toBe(0);
        });

        it('returns null for all addresses on RPC error', async () => {
            mockChain.runtimeCall.mockRejectedValueOnce(new Error('timeout'));
            const { fetchStakedTaoBatch } = await import('../balance');
            const result = await fetchStakedTaoBatch(['5Alice'], 'wss://rpc');
            expect(result['5Alice']).toBeNull();
        });
    });

    describe('fetchSubnetMetadata', () => {
        it('returns subnet list from getSubnetMetadataAll', async () => {
            const mockSubnets = [
                { netuid: 0, name: 'Root subnet', tokenSymbol: '\u03C4' },
                { netuid: 1, name: 'Alpha', tokenSymbol: 'ALP' },
            ];
            vi.doMock('../subnet-metadata', () => ({
                getSubnetMetadataAll: vi.fn().mockResolvedValue(mockSubnets),
            }));
            const { fetchSubnetMetadata } = await import('../balance');
            const result = await fetchSubnetMetadata('wss://rpc');
            expect(result).toBe(mockSubnets);
        });

        it('rethrows error from getSubnetMetadataAll', async () => {
            vi.doMock('../subnet-metadata', () => ({
                getSubnetMetadataAll: vi.fn().mockRejectedValue(new Error('Storage work rate limit exceeded')),
            }));
            const { fetchSubnetMetadata } = await import('../balance');
            await expect(fetchSubnetMetadata('wss://rpc')).rejects.toThrow('Storage work rate limit exceeded');
        });

        it('does not call chain handle functions on getSubnetMetadataAll error', async () => {
            vi.doMock('../subnet-metadata', () => ({
                getSubnetMetadataAll: vi.fn().mockRejectedValue(new Error('rate limit')),
            }));
            const { fetchSubnetMetadata } = await import('../balance');
            await expect(fetchSubnetMetadata('wss://rpc')).rejects.toThrow('rate limit');
            expect(mockChain.runtimeCall).not.toHaveBeenCalled();
        });
    });
});
