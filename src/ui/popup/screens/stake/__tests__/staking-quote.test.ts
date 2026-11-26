// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/preact';

const sendMessageMock = vi.fn();
vi.mock('../../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

let useStakingQuote: typeof import('../useStakingQuote').useStakingQuote;

const BASE_QUOTE = {
    slippagePercent: 0.1,
    alphaPrices: {} as Record<string, number>,
    outputAmountStr: '',
    lastEditedField: 'input' as const,
};

type Params = Parameters<typeof useStakingQuote>[0];
const TRANSFER_QUOTE: Params = {
    ...BASE_QUOTE,
    operation: 'transfer',
    selectedNetuid: 1,
    destNetuid: 2,
    amountStr: '2',
    outputAmountStr: '2',
    alphaPrices: { '1': 1, '2': 1 },
};
const settle = () =>
    act(async () => {
        await vi.advanceTimersByTimeAsync(400);
    });
const simulate = () =>
    sendMessageMock.mockImplementation((_type, payload) =>
        Promise.resolve(
            payload.direction === 'alpha_to_tao'
                ? { taoAmountRao: ((BigInt(payload.amountRao) * 9n) / 10n).toString() }
                : { alphaAmountRao: ((BigInt(payload.amountRao) * 8n) / 10n).toString() },
        ),
    );

beforeEach(async () => {
    sendMessageMock.mockReset();
    vi.useFakeTimers();
    ({ useStakingQuote } = await import('../useStakingQuote'));
});

afterEach(() => {
    vi.useRealTimers();
    cleanup();
});

describe('useStakingQuote', () => {
    it('returns loading=false and null outputs initially', () => {
        const { result } = renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'stake',
                selectedNetuid: null,
                destNetuid: null,
                amountStr: '',
            }),
        );
        expect(result.current.loading).toBe(false);
        expect(result.current.estimatedOutputRao).toBeNull();
    });

    it('debounces simulation calls for stake tab', async () => {
        sendMessageMock.mockResolvedValue({ alphaAmountRao: '1000000000' });

        renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'stake',
                selectedNetuid: 1,
                destNetuid: null,
                amountStr: '1.0',
                alphaPrices: { '1': 0.5 },
            }),
        );

        await act(() => {
            vi.advanceTimersByTime(300);
        });
        await act(() => {
            vi.advanceTimersByTime(100);
        });

        expect(sendMessageMock).toHaveBeenCalledWith(
            'simulate_swap',
            expect.objectContaining({
                netuid: 1,
                direction: 'tao_to_alpha',
            }),
        );
    });

    it('keeps estimatedOutputRao during refetch until new simulate resolves', async () => {
        sendMessageMock
            .mockResolvedValueOnce({ alphaAmountRao: '1000000000' })
            .mockResolvedValueOnce({ alphaAmountRao: '2000000000' });

        type QuoteParams = Parameters<typeof useStakingQuote>[0];
        const initialProps: QuoteParams = {
            ...BASE_QUOTE,
            operation: 'stake',
            selectedNetuid: 1,
            destNetuid: null,
            amountStr: '1.0',
            alphaPrices: { '1': 0.5 },
        };
        const { result, rerender } = renderHook((props: QuoteParams) => useStakingQuote(props), { initialProps });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(result.current.estimatedOutputRao).toBe('1000000000');
        expect(result.current.isCurrent).toBe(true);

        rerender({ ...initialProps, amountStr: '2.0' });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(150);
        });
        expect(result.current.estimatedOutputRao).toBe('1000000000');
        expect(result.current.isCurrent).toBe(false);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(150);
        });
        expect(result.current.estimatedOutputRao).toBe('2000000000');
        expect(result.current.isCurrent).toBe(true);
    });

    it('keeps loading=false during alpha price background refresh when stale output exists', async () => {
        sendMessageMock
            .mockResolvedValueOnce({ alphaAmountRao: '1000000000' })
            .mockResolvedValueOnce({ alphaAmountRao: '1100000000' });

        type QuoteParams = Parameters<typeof useStakingQuote>[0];
        const initialProps: QuoteParams = {
            ...BASE_QUOTE,
            operation: 'stake',
            selectedNetuid: 1,
            destNetuid: null,
            amountStr: '1.0',
            alphaPrices: { '1': 0.5 },
        };
        const { result, rerender } = renderHook((props: QuoteParams) => useStakingQuote(props), { initialProps });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(result.current.estimatedOutputRao).toBe('1000000000');
        expect(result.current.loading).toBe(false);

        rerender({ ...initialProps, alphaPrices: { '1': 0.55 } });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(150);
        });
        expect(result.current.estimatedOutputRao).toBe('1000000000');
        expect(result.current.isCurrent).toBe(false);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(150);
        });
        expect(result.current.estimatedOutputRao).toBe('1100000000');
        expect(result.current.loading).toBe(false);
        expect(result.current.isCurrent).toBe(true);
    });

    it('keeps limitPriceRao during refetch until new simulation completes', async () => {
        sendMessageMock
            .mockResolvedValueOnce({ alphaAmountRao: '1000000000' })
            .mockResolvedValueOnce({ alphaAmountRao: '800000000' });

        type QuoteParams = Parameters<typeof useStakingQuote>[0];
        const initialProps: QuoteParams = {
            ...BASE_QUOTE,
            operation: 'stake',
            selectedNetuid: 1,
            destNetuid: null,
            amountStr: '1.0',
            alphaPrices: { '1': 0.5 },
        };
        const { result, rerender } = renderHook((props: QuoteParams) => useStakingQuote(props), { initialProps });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        const firstLimitPrice = result.current.limitPriceRao;
        expect(firstLimitPrice).not.toBeNull();

        rerender({ ...initialProps, amountStr: '2.0' });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(150);
        });
        expect(result.current.limitPriceRao).toBe(firstLimitPrice);
        expect(result.current.isCurrent).toBe(false);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(150);
        });
        expect(result.current.loading).toBe(false);
        expect(result.current.estimatedOutputRao).toBe('800000000');
        expect(result.current.limitPriceRao).not.toBe(firstLimitPrice);
        expect(result.current.isCurrent).toBe(true);
    });

    it('stake tab + subnet 0: returns 1:1 output without simulation', () => {
        const { result } = renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'stake',
                selectedNetuid: 0,
                destNetuid: null,
                amountStr: '1.0',
            }),
        );
        vi.advanceTimersByTime(500);
        expect(sendMessageMock).not.toHaveBeenCalled();
        expect(result.current.estimatedOutputRao).toBe('1000000000');
        expect(result.current.priceImpact).toBeNull();
        expect(result.current.loading).toBe(false);
    });

    it('unstake tab + subnet 0: returns 1:1 output without simulation', () => {
        const { result } = renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'unstake',
                selectedNetuid: 0,
                destNetuid: null,
                amountStr: '2.0',
            }),
        );
        vi.advanceTimersByTime(500);
        expect(sendMessageMock).not.toHaveBeenCalled();
        expect(result.current.estimatedOutputRao).toBe('2000000000');
        expect(result.current.priceImpact).toBeNull();
        expect(result.current.loading).toBe(false);
    });

    it('swap tab + source=0, dest=0: returns 1:1 output without simulation', () => {
        const { result } = renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'swap',
                selectedNetuid: 0,
                destNetuid: 0,
                amountStr: '3.0',
            }),
        );
        vi.advanceTimersByTime(500);
        expect(sendMessageMock).not.toHaveBeenCalled();
        expect(result.current.estimatedOutputRao).toBe('3000000000');
        expect(result.current.loading).toBe(false);
    });

    it('clears a stale source price impact when an unstake route changes to Root', async () => {
        sendMessageMock.mockResolvedValue({ taoAmountRao: '500000000' });

        type QuoteParams = Parameters<typeof useStakingQuote>[0];
        const initialProps: QuoteParams = {
            ...BASE_QUOTE,
            operation: 'unstake',
            selectedNetuid: 1,
            destNetuid: null,
            amountStr: '2.0',
            alphaPrices: { '1': 0.5 },
        };
        const { result, rerender } = renderHook((props: QuoteParams) => useStakingQuote(props), { initialProps });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(result.current.priceImpact).toBe('100.00%');
        expect(sendMessageMock).toHaveBeenCalledTimes(1);

        rerender({ ...initialProps, selectedNetuid: 0 });

        expect(result.current.estimatedOutputRao).toBe('2000000000');
        expect(result.current.priceImpact).toBeNull();
        expect(result.current.destPriceImpact).toBeNull();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(sendMessageMock).toHaveBeenCalledTimes(1);
    });

    it('clears both stale price impacts when a cross-subnet swap becomes a same-subnet transfer', async () => {
        sendMessageMock.mockImplementation((_type: string, payload: { direction: 'alpha_to_tao' | 'tao_to_alpha' }) =>
            Promise.resolve(
                payload.direction === 'alpha_to_tao' ? { taoAmountRao: '400000000' } : { alphaAmountRao: '1200000000' },
            ),
        );

        type QuoteParams = Parameters<typeof useStakingQuote>[0];
        const initialProps: QuoteParams = {
            ...BASE_QUOTE,
            operation: 'swap',
            selectedNetuid: 1,
            destNetuid: 5,
            amountStr: '1.0',
            alphaPrices: { '1': 0.5, '5': 0.25 },
        };
        const { result, rerender } = renderHook((props: QuoteParams) => useStakingQuote(props), { initialProps });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(result.current.priceImpact).toBe('25.00%');
        expect(result.current.destPriceImpact).toBe('33.33%');
        expect(sendMessageMock).toHaveBeenCalledTimes(2);

        rerender({ ...initialProps, destNetuid: 1 });

        expect(result.current.estimatedOutputRao).toBe('1000000000');
        expect(result.current.priceImpact).toBeNull();
        expect(result.current.destPriceImpact).toBeNull();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(sendMessageMock).toHaveBeenCalledTimes(2);
    });

    it('swap tab + source=0, dest=X: simulates dest only (tao_to_alpha)', async () => {
        sendMessageMock.mockResolvedValue({ alphaAmountRao: '500000000' });

        renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'swap',
                selectedNetuid: 0,
                destNetuid: 5,
                amountStr: '1.0',
                alphaPrices: { '5': 0.5 },
            }),
        );

        await act(() => {
            vi.advanceTimersByTime(300);
        });
        await act(() => {
            vi.advanceTimersByTime(100);
        });

        expect(sendMessageMock).toHaveBeenCalledTimes(1);
        expect(sendMessageMock).toHaveBeenCalledWith(
            'simulate_swap',
            expect.objectContaining({ netuid: 5, direction: 'tao_to_alpha' }),
        );
    });

    it('swap tab + source=X, dest=0: simulates source only (alpha_to_tao)', async () => {
        sendMessageMock.mockResolvedValue({ taoAmountRao: '800000000' });

        renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'swap',
                selectedNetuid: 3,
                destNetuid: 0,
                amountStr: '1.0',
                alphaPrices: { '3': 0.8 },
            }),
        );

        await act(() => {
            vi.advanceTimersByTime(300);
        });
        await act(() => {
            vi.advanceTimersByTime(100);
        });

        expect(sendMessageMock).toHaveBeenCalledTimes(1);
        expect(sendMessageMock).toHaveBeenCalledWith(
            'simulate_swap',
            expect.objectContaining({ netuid: 3, direction: 'alpha_to_tao' }),
        );
    });

    it('cross-subnet swap calls source simulate_swap exactly once', async () => {
        sendMessageMock
            .mockResolvedValueOnce({ taoAmountRao: '800000000' })
            .mockResolvedValueOnce({ alphaAmountRao: '500000000' });

        renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'swap',
                selectedNetuid: 3,
                destNetuid: 5,
                amountStr: '1.0',
                alphaPrices: { '3': 0.8, '5': 0.5 },
            }),
        );

        await act(() => {
            vi.advanceTimersByTime(300);
        });
        await act(() => {
            vi.advanceTimersByTime(100);
        });

        const sourceCalls = sendMessageMock.mock.calls.filter(
            (c: unknown[]) => c[0] === 'simulate_swap' && (c[1] as any).netuid === 3,
        );
        expect(sourceCalls).toHaveLength(1);
    });

    it('same-subnet stake transfer preserves the exact alpha amount without AMM simulation', async () => {
        const { result } = renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'transfer',
                selectedNetuid: 3,
                destNetuid: 3,
                amountStr: '1.25',
                alphaPrices: { '3': 0.8 },
            }),
        );

        await act(() => {
            vi.advanceTimersByTime(400);
        });

        expect(result.current.estimatedOutputRao).toBe('1250000000');
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    it('cross-subnet stake transfer reuses the source and destination AMM simulations', async () => {
        sendMessageMock
            .mockResolvedValueOnce({ taoAmountRao: '800000000' })
            .mockResolvedValueOnce({ alphaAmountRao: '500000000' });

        const { result } = renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'transfer',
                selectedNetuid: 3,
                destNetuid: 5,
                amountStr: '1.0',
                alphaPrices: { '3': 0.8, '5': 0.5 },
            }),
        );

        await act(() => {
            vi.advanceTimersByTime(400);
        });
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(sendMessageMock).toHaveBeenCalledWith('simulate_swap', {
            netuid: 3,
            amountRao: '1000000000',
            direction: 'alpha_to_tao',
        });
        expect(sendMessageMock).toHaveBeenCalledWith('simulate_swap', {
            netuid: 5,
            amountRao: '800000000',
            direction: 'tao_to_alpha',
        });
        expect(result.current.estimatedOutputRao).toBe('500000000');
    });

    it('does not call simulation when amount is empty', () => {
        renderHook(() =>
            useStakingQuote({
                ...BASE_QUOTE,
                operation: 'stake',
                selectedNetuid: 1,
                destNetuid: null,
                amountStr: '',
            }),
        );
        vi.advanceTimersByTime(500);
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    describe('bidirectional (lastEditedField=output)', () => {
        it('calls simulate_swap after debounce for reverse calc (forward sim for price impact)', async () => {
            sendMessageMock.mockResolvedValue({ alphaAmountRao: '980000000' });
            renderHook(() =>
                useStakingQuote({
                    ...BASE_QUOTE,
                    operation: 'stake',
                    selectedNetuid: 1,
                    destNetuid: null,
                    amountStr: '',
                    outputAmountStr: '1.0',
                    lastEditedField: 'output',
                    alphaPrices: { '1': 0.5 },
                }),
            );
            await act(() => {
                vi.advanceTimersByTime(300);
            });
            await act(() => {
                vi.advanceTimersByTime(100);
            });
            expect(sendMessageMock).toHaveBeenCalledWith(
                'simulate_swap',
                expect.objectContaining({ netuid: 1, direction: 'tao_to_alpha' }),
            );
        });

        it('stake: estimatedInputRao = output * spotPrice (sync)', () => {
            sendMessageMock.mockResolvedValue({ alphaAmountRao: '980000000' });
            const { result } = renderHook(() =>
                useStakingQuote({
                    ...BASE_QUOTE,
                    operation: 'stake',
                    selectedNetuid: 1,
                    destNetuid: null,
                    amountStr: '',
                    outputAmountStr: '1.0',
                    lastEditedField: 'output',
                    alphaPrices: { '1': 0.5 },
                }),
            );
            // Want 1.0 alpha, spot=0.5 TAO/alpha → need 0.5 TAO = 500000000 rao
            expect(result.current.estimatedInputRao).toBe('500000000');
        });

        it('unstake: estimatedInputRao = output / spotPrice', () => {
            const { result } = renderHook(() =>
                useStakingQuote({
                    ...BASE_QUOTE,
                    operation: 'unstake',
                    selectedNetuid: 1,
                    destNetuid: null,
                    amountStr: '',
                    outputAmountStr: '1.0',
                    lastEditedField: 'output',
                    alphaPrices: { '1': 0.5 },
                }),
            );
            // Want 1.0 TAO, spot=0.5 TAO/alpha → need 2.0 alpha = 2000000000 rao
            expect(result.current.estimatedInputRao).toBe('2000000000');
        });

        it('swap: estimatedInputRao = output * destPrice / sourcePrice', () => {
            const { result } = renderHook(() =>
                useStakingQuote({
                    ...BASE_QUOTE,
                    operation: 'swap',
                    selectedNetuid: 1,
                    destNetuid: 5,
                    amountStr: '',
                    outputAmountStr: '1.0',
                    lastEditedField: 'output',
                    alphaPrices: { '1': 0.5, '5': 0.3 },
                }),
            );
            // Want 1.0 destAlpha, destSpot=0.3, sourceSpot=0.5 → 1.0 * 0.3 / 0.5 = 0.6 = 600000000 rao
            expect(result.current.estimatedInputRao).toBe('600000000');
        });

        it('reverse calc: priceImpact is null before sim resolves', () => {
            sendMessageMock.mockResolvedValue({ alphaAmountRao: '980000000' });
            const { result } = renderHook(() =>
                useStakingQuote({
                    ...BASE_QUOTE,
                    operation: 'stake',
                    selectedNetuid: 1,
                    destNetuid: null,
                    amountStr: '',
                    outputAmountStr: '1.0',
                    lastEditedField: 'output',
                    alphaPrices: { '1': 0.5 },
                }),
            );
            expect(result.current.priceImpact).toBeNull();
            expect(result.current.destPriceImpact).toBeNull();
        });

        it('root subnet: estimatedInputRao equals output 1:1', () => {
            const { result } = renderHook(() =>
                useStakingQuote({
                    ...BASE_QUOTE,
                    operation: 'stake',
                    selectedNetuid: 0,
                    destNetuid: null,
                    amountStr: '',
                    outputAmountStr: '2.0',
                    lastEditedField: 'output',
                }),
            );
            expect(result.current.estimatedInputRao).toBe('2000000000');
        });

        it('clears a stale source price impact when reverse unstake changes to Root', async () => {
            sendMessageMock.mockResolvedValue({ taoAmountRao: '500000000' });

            type QuoteParams = Parameters<typeof useStakingQuote>[0];
            const initialProps: QuoteParams = {
                ...BASE_QUOTE,
                operation: 'unstake',
                selectedNetuid: 1,
                destNetuid: null,
                amountStr: '',
                outputAmountStr: '1.0',
                lastEditedField: 'output',
                alphaPrices: { '1': 0.5 },
            };
            const { result, rerender } = renderHook((props: QuoteParams) => useStakingQuote(props), { initialProps });

            await act(async () => {
                await vi.advanceTimersByTimeAsync(500);
            });
            expect(result.current.priceImpact).toBe('100.00%');
            expect(sendMessageMock).toHaveBeenCalledTimes(1);

            rerender({ ...initialProps, selectedNetuid: 0 });

            expect(result.current.estimatedInputRao).toBe('1000000000');
            expect(result.current.priceImpact).toBeNull();
            expect(result.current.destPriceImpact).toBeNull();

            await act(async () => {
                await vi.advanceTimersByTimeAsync(500);
            });
            expect(sendMessageMock).toHaveBeenCalledTimes(1);
        });

        it('swap same netuid: estimatedInputRao equals output 1:1', () => {
            const { result } = renderHook(() =>
                useStakingQuote({
                    ...BASE_QUOTE,
                    operation: 'swap',
                    selectedNetuid: 5,
                    destNetuid: 5,
                    amountStr: '',
                    outputAmountStr: '3.0',
                    lastEditedField: 'output',
                    alphaPrices: { '5': 0.3 },
                }),
            );
            expect(result.current.estimatedInputRao).toBe('3000000000');
        });

        it('switching back to input resumes simulation', async () => {
            sendMessageMock.mockResolvedValue({ alphaAmountRao: '1000000000' });

            type QuoteParams = Parameters<typeof useStakingQuote>[0];
            const initialProps: QuoteParams = {
                ...BASE_QUOTE,
                operation: 'stake',
                selectedNetuid: 1,
                destNetuid: null,
                amountStr: '',
                outputAmountStr: '1.0',
                lastEditedField: 'output',
                alphaPrices: { '1': 0.5 },
            };
            const { rerender } = renderHook((props: QuoteParams) => useStakingQuote(props), { initialProps });

            await act(() => {
                vi.advanceTimersByTime(300);
            });
            await act(() => {
                vi.advanceTimersByTime(100);
            });

            sendMessageMock.mockClear();

            rerender({
                ...BASE_QUOTE,
                operation: 'stake',
                selectedNetuid: 1,
                destNetuid: null,
                amountStr: '0.5',
                outputAmountStr: '',
                lastEditedField: 'input',
                alphaPrices: { '1': 0.5 },
            });

            await act(() => {
                vi.advanceTimersByTime(300);
            });
            await act(() => {
                vi.advanceTimersByTime(100);
            });

            expect(sendMessageMock).toHaveBeenCalledWith(
                'simulate_swap',
                expect.objectContaining({ direction: 'tao_to_alpha' }),
            );
        });

        it('reverse calc: loading is true before sim completes', () => {
            sendMessageMock.mockReturnValue(new Promise(() => {}));
            const { result } = renderHook(() =>
                useStakingQuote({
                    ...BASE_QUOTE,
                    operation: 'stake',
                    selectedNetuid: 1,
                    destNetuid: null,
                    amountStr: '',
                    outputAmountStr: '1.0',
                    lastEditedField: 'output',
                    alphaPrices: { '1': 0.5 },
                }),
            );
            expect(result.current.loading).toBe(true);
        });

        describe('reverse async forward sim', () => {
            it('stake: forward sim called with computed inputRao for price impact', async () => {
                sendMessageMock.mockResolvedValue({ alphaAmountRao: '980000000' });
                renderHook(() =>
                    useStakingQuote({
                        ...BASE_QUOTE,
                        operation: 'stake',
                        selectedNetuid: 1,
                        destNetuid: null,
                        amountStr: '',
                        outputAmountStr: '1.0',
                        lastEditedField: 'output',
                        alphaPrices: { '1': 0.5 },
                    }),
                );
                await act(() => {
                    vi.advanceTimersByTime(300);
                });
                // Sim should use computedInputRao (500000000) derived from outputRao * spot
                expect(sendMessageMock).toHaveBeenCalledWith('simulate_swap', {
                    netuid: 1,
                    amountRao: '500000000',
                    direction: 'tao_to_alpha',
                });
            });

            it('unstake: forward sim called with computed inputRao for price impact', async () => {
                sendMessageMock.mockResolvedValue({ taoAmountRao: '900000000' });
                renderHook(() =>
                    useStakingQuote({
                        ...BASE_QUOTE,
                        operation: 'unstake',
                        selectedNetuid: 1,
                        destNetuid: null,
                        amountStr: '',
                        outputAmountStr: '1.0',
                        lastEditedField: 'output',
                        alphaPrices: { '1': 0.5 },
                    }),
                );
                await act(() => {
                    vi.advanceTimersByTime(300);
                });
                // Sim should use computedInputRao (2000000000) derived from outputRao / spot
                expect(sendMessageMock).toHaveBeenCalledWith('simulate_swap', {
                    netuid: 1,
                    amountRao: '2000000000',
                    direction: 'alpha_to_tao',
                });
            });

            it('reverse does not overwrite estimatedOutputRao (user typed output)', async () => {
                sendMessageMock.mockResolvedValue({ alphaAmountRao: '980000000' });
                const { result } = renderHook(() =>
                    useStakingQuote({
                        ...BASE_QUOTE,
                        operation: 'stake',
                        selectedNetuid: 1,
                        destNetuid: null,
                        amountStr: '',
                        outputAmountStr: '1.0',
                        lastEditedField: 'output',
                        alphaPrices: { '1': 0.5 },
                    }),
                );
                await act(async () => {
                    await vi.runAllTimersAsync();
                });
                expect(result.current.estimatedOutputRao).toBeNull();
            });

            it('reverse does not overwrite estimatedInputRao after sim', async () => {
                sendMessageMock.mockResolvedValue({ alphaAmountRao: '980000000' });
                const { result } = renderHook(() =>
                    useStakingQuote({
                        ...BASE_QUOTE,
                        operation: 'stake',
                        selectedNetuid: 1,
                        destNetuid: null,
                        amountStr: '',
                        outputAmountStr: '1.0',
                        lastEditedField: 'output',
                        alphaPrices: { '1': 0.5 },
                    }),
                );
                const inputBefore = result.current.estimatedInputRao;
                await act(async () => {
                    await vi.runAllTimersAsync();
                });
                expect(result.current.estimatedInputRao).toBe(inputBefore);
            });

            it('root subnet reverse does not trigger sim', () => {
                renderHook(() =>
                    useStakingQuote({
                        ...BASE_QUOTE,
                        operation: 'stake',
                        selectedNetuid: 0,
                        destNetuid: null,
                        amountStr: '',
                        outputAmountStr: '1.0',
                        lastEditedField: 'output',
                    }),
                );
                vi.advanceTimersByTime(500);
                expect(sendMessageMock).not.toHaveBeenCalled();
            });
        });

        describe('BigInt safety for large amounts', () => {
            it('stake reverse handles amounts exceeding MAX_SAFE_INTEGER', () => {
                // 100M alpha = 100_000_000e9 rao = 1e17, exceeds Number.MAX_SAFE_INTEGER (9.007e15)
                const { result } = renderHook(() =>
                    useStakingQuote({
                        ...BASE_QUOTE,
                        operation: 'stake',
                        selectedNetuid: 1,
                        destNetuid: null,
                        amountStr: '',
                        outputAmountStr: '100000000.0',
                        lastEditedField: 'output',
                        alphaPrices: { '1': 0.5 },
                    }),
                );
                // 100M alpha * 0.5 TAO/alpha = 50M TAO = 50_000_000e9 rao
                expect(result.current.estimatedInputRao).toBe('50000000000000000');
            });

            it('unstake reverse handles amounts exceeding MAX_SAFE_INTEGER', () => {
                const { result } = renderHook(() =>
                    useStakingQuote({
                        ...BASE_QUOTE,
                        operation: 'unstake',
                        selectedNetuid: 1,
                        destNetuid: null,
                        amountStr: '',
                        outputAmountStr: '100000000.0',
                        lastEditedField: 'output',
                        alphaPrices: { '1': 0.5 },
                    }),
                );
                // 100M TAO / 0.5 TAO/alpha = 200M alpha = 200_000_000e9 rao
                expect(result.current.estimatedInputRao).toBe('200000000000000000');
            });

            it('swap reverse handles amounts exceeding MAX_SAFE_INTEGER', () => {
                const { result } = renderHook(() =>
                    useStakingQuote({
                        ...BASE_QUOTE,
                        operation: 'swap',
                        selectedNetuid: 1,
                        destNetuid: 5,
                        amountStr: '',
                        outputAmountStr: '100000000.0',
                        lastEditedField: 'output',
                        alphaPrices: { '1': 0.5, '5': 0.3 },
                    }),
                );
                // 100M destAlpha * 0.3 / 0.5 = 60M sourceAlpha = 60_000_000e9 rao
                expect(result.current.estimatedInputRao).toBe('60000000000000000');
            });
        });
    });
});

describe('transfer quote validity and review output', () => {
    it.each([
        [0, 0, '2000000000', 0],
        [1, 1, '2000000000', 0],
        [0, 2, '1600000000', 1],
        [1, 0, '1800000000', 1],
        [1, 2, '1440000000', 2],
    ])('publishes forward and reverse output for %s -> %s', async (source, dest, output, calls) => {
        for (const lastEditedField of ['input', 'output'] as const) {
            simulate();
            const { result, unmount } = renderHook(() =>
                useStakingQuote({
                    ...TRANSFER_QUOTE,
                    selectedNetuid: source as number,
                    destNetuid: dest as number,
                    lastEditedField,
                }),
            );
            await settle();
            expect(result.current.estimatedOutputRao).toBe(output);
            expect(result.current.isCurrent).toBe(true);
            if (lastEditedField === 'output') expect(result.current.estimatedInputRao).toBe('2000000000');
            expect(sendMessageMock).toHaveBeenCalledTimes(calls as number);
            unmount();
            sendMessageMock.mockReset();
        }
    });

    describe.each([
        { source: 0, dest: 2, subnet: 2, direction: 'tao_to_alpha', inputRao: '1000000000' },
        { source: 1, dest: 0, subnet: 1, direction: 'alpha_to_tao', inputRao: '16000000000' },
    ])('reverse Root transfer $source -> $dest', ({ source, dest, subnet, direction, inputRao }) => {
        const params: Params = {
            ...TRANSFER_QUOTE,
            selectedNetuid: source,
            destNetuid: dest,
            lastEditedField: 'output',
            outputAmountStr: '4',
            alphaPrices: { [subnet]: 0.25 },
        };

        it.each([undefined, 0, -1, NaN, Infinity, 1e-12, 7, 1])(
            'uses TAO units regardless of the cached Root price %s',
            async (rootPrice) => {
                sendMessageMock.mockResolvedValue({ taoAmountRao: '3600000000', alphaAmountRao: '3600000000' });
                const { result } = renderHook(() =>
                    useStakingQuote({
                        ...params,
                        alphaPrices:
                            rootPrice === undefined ? params.alphaPrices : { ...params.alphaPrices, '0': rootPrice },
                    }),
                );
                await settle();
                expect(result.current).toMatchObject({
                    estimatedInputRao: inputRao,
                    estimatedOutputRao: '3600000000',
                    isCurrent: true,
                    loading: false,
                    error: undefined,
                });
                expect(source === 0 ? result.current.priceImpact : result.current.destPriceImpact).toBeNull();
                expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith('simulate_swap', {
                    netuid: subnet,
                    direction,
                    amountRao: inputRao,
                });
            },
        );

        it.each([undefined, 0, -1, NaN, Infinity, 1e-12])(
            'still rejects an unusable non-Root price %s',
            async (price) => {
                const { result } = renderHook(() =>
                    useStakingQuote({ ...params, alphaPrices: price === undefined ? {} : { [subnet]: price } }),
                );
                await settle();
                expect(result.current).toMatchObject({
                    error: 'prices',
                    isCurrent: false,
                    loading: false,
                    estimatedInputRao: null,
                    estimatedOutputRao: null,
                });
                expect(sendMessageMock).not.toHaveBeenCalled();
            },
        );

        it('recovers from simulation failure and non-Root price loss without a Root price', async () => {
            sendMessageMock.mockRejectedValue(new Error('offline'));
            const { result, rerender } = renderHook((props: Params) => useStakingQuote(props), {
                initialProps: params,
            });
            await settle();
            expect(result.current.error).toBe('simulation');
            expect(result.current.isCurrent).toBe(false);
            sendMessageMock.mockResolvedValue({ taoAmountRao: '3600000000', alphaAmountRao: '3600000000' });
            act(() => result.current.retry?.());
            await settle();
            expect(result.current.isCurrent).toBe(true);
            rerender({ ...params, alphaPrices: {} });
            await settle();
            expect(result.current).toMatchObject({
                error: 'prices',
                isCurrent: false,
                estimatedInputRao: null,
                estimatedOutputRao: null,
            });
            rerender(params);
            await settle();
            expect(result.current).toMatchObject({
                error: undefined,
                isCurrent: true,
                estimatedInputRao: inputRao,
                estimatedOutputRao: '3600000000',
            });
        });
    });

    it.each(['input', 'output'] as const)('clears failed %s quotes and recovers on retry', async (lastEditedField) => {
        simulate();
        const initialProps = { ...TRANSFER_QUOTE, lastEditedField };
        const { result, rerender } = renderHook((props: Params) => useStakingQuote(props), { initialProps });
        await settle();
        expect(result.current.isCurrent).toBe(true);
        sendMessageMock.mockRejectedValue(new Error('offline'));
        rerender({ ...initialProps, amountStr: '5', outputAmountStr: '5' });
        await settle();
        expect(result.current.isCurrent).toBe(false);
        expect(result.current.loading).toBe(false);
        expect(result.current.estimatedInputRao).toBeNull();
        expect(result.current.estimatedOutputRao).toBeNull();
        expect(result.current.error).toBe('simulation');
        simulate();
        act(() => result.current.retry?.());
        expect(result.current.isCurrent).toBe(false);
        await settle();
        expect(result.current.error).toBeUndefined();
        expect(result.current.isCurrent).toBe(true);
        expect(result.current.estimatedOutputRao).toBe('3600000000');
    });

    it('clears reverse input when prices disappear and recovers when prices return', async () => {
        simulate();
        const initialProps: Params = { ...TRANSFER_QUOTE, lastEditedField: 'output' };
        const { result, rerender } = renderHook((props: Params) => useStakingQuote(props), { initialProps });
        await settle();
        rerender({ ...initialProps, outputAmountStr: '9', alphaPrices: { '1': 1 } });
        await settle();
        expect(result.current.isCurrent).toBe(false);
        expect(result.current.estimatedInputRao).toBeNull();
        expect(result.current.estimatedOutputRao).toBeNull();
        expect(result.current.error).toBe('prices');
        rerender({ ...initialProps, outputAmountStr: '9' });
        await settle();
        expect(result.current.isCurrent).toBe(true);
        expect(result.current.estimatedInputRao).toBe('9000000000');
        expect(result.current.estimatedOutputRao).toBe('6480000000');
    });

    it.each([
        [null, 2],
        [1, null],
        [null, null],
        [null, 0],
        [0, null],
    ])('keeps incomplete transfer %s -> %s idle in both input modes', async (selectedNetuid, destNetuid) => {
        for (const lastEditedField of ['input', 'output'] as const) {
            const { result, unmount } = renderHook(() =>
                useStakingQuote({
                    ...TRANSFER_QUOTE,
                    selectedNetuid,
                    destNetuid,
                    lastEditedField,
                }),
            );
            await settle();
            expect(result.current).toMatchObject({
                error: undefined,
                loading: false,
                estimatedInputRao: null,
                estimatedOutputRao: null,
                priceImpact: null,
                destPriceImpact: null,
                limitPriceRao: null,
            });
            expect(sendMessageMock).not.toHaveBeenCalled();
            act(() => result.current.retry?.());
            await settle();
            expect(result.current.error).toBeUndefined();
            expect(sendMessageMock).not.toHaveBeenCalled();
            unmount();
        }
    });

    it.each(['input', 'output'] as const)(
        'clears successful %s quote when a subnet is removed and restores it when selected',
        async (lastEditedField) => {
            simulate();
            const initialProps = { ...TRANSFER_QUOTE, lastEditedField };
            const { result, rerender } = renderHook((props: Params) => useStakingQuote(props), { initialProps });
            await settle();
            expect(result.current.estimatedOutputRao).toBe('1440000000');
            for (const incomplete of [
                { selectedNetuid: null },
                { destNetuid: null },
                { selectedNetuid: null, destNetuid: null },
            ]) {
                sendMessageMock.mockClear();
                rerender({ ...initialProps, ...incomplete });
                await settle();
                expect(result.current).toMatchObject({
                    error: undefined,
                    loading: false,
                    estimatedInputRao: null,
                    estimatedOutputRao: null,
                    priceImpact: null,
                    destPriceImpact: null,
                    limitPriceRao: null,
                });
                expect(sendMessageMock).not.toHaveBeenCalled();
                rerender(initialProps);
                await settle();
                expect(result.current.estimatedOutputRao).toBe('1440000000');
                expect(result.current.isCurrent).toBe(true);
            }
        },
    );

    it('clears a real price error when the route is cleared and reports it again only for a complete route', async () => {
        const initialProps: Params = { ...TRANSFER_QUOTE, lastEditedField: 'output', alphaPrices: {} };
        const { result, rerender } = renderHook((props: Params) => useStakingQuote(props), { initialProps });
        await settle();
        expect(result.current.error).toBe('prices');
        rerender({ ...initialProps, selectedNetuid: null });
        await settle();
        expect(result.current.error).toBeUndefined();
        rerender(initialProps);
        await settle();
        expect(result.current.error).toBe('prices');
        expect(result.current.isCurrent).toBe(false);
    });

    it('replaces a previous forward output when switching to reverse', async () => {
        simulate();
        const { result, rerender } = renderHook((props: Params) => useStakingQuote(props), {
            initialProps: TRANSFER_QUOTE,
        });
        await settle();
        rerender({ ...TRANSFER_QUOTE, lastEditedField: 'output', outputAmountStr: '5' });
        expect(result.current.isCurrent).toBe(false);
        await settle();
        expect(result.current.estimatedOutputRao).toBe('3600000000');
        expect(result.current.estimatedInputRao).toBe('5000000000');
    });
});

describe('transfer quote adversarial completion order', () => {
    const deferred = () => {
        let resolve!: (value: any) => void;
        let reject!: (error: Error) => void;
        const promise = new Promise<any>((yes, no) => {
            resolve = yes;
            reject = no;
        });
        return { promise, resolve, reject };
    };

    it.each(['input', 'output'] as const)(
        'ignores late success and failure after clearing the %s route',
        async (lastEditedField) => {
            for (const rejectOld of [false, true]) {
                const old = deferred();
                sendMessageMock.mockReset().mockReturnValue(old.promise);
                const initialProps = { ...TRANSFER_QUOTE, selectedNetuid: 0, lastEditedField };
                const { result, rerender, unmount } = renderHook((props: Params) => useStakingQuote(props), {
                    initialProps,
                });
                await settle();
                expect(sendMessageMock).toHaveBeenCalledTimes(1);
                rerender({ ...initialProps, destNetuid: null });
                await settle();
                await act(async () => {
                    if (rejectOld) old.reject(new Error('obsolete'));
                    else old.resolve({ alphaAmountRao: '123' });
                });
                expect(result.current).toMatchObject({
                    error: undefined,
                    loading: false,
                    estimatedInputRao: null,
                    estimatedOutputRao: null,
                    priceImpact: null,
                    destPriceImpact: null,
                    limitPriceRao: null,
                });
                expect(sendMessageMock).toHaveBeenCalledTimes(1);
                unmount();
            }
        },
    );

    it.each([false, true])('ignores an old completion after retrying the route (reject=%s)', async (rejectOld) => {
        const old = deferred();
        sendMessageMock.mockReturnValueOnce(old.promise).mockResolvedValue({ alphaAmountRao: '3000000000' });
        const props = { ...TRANSFER_QUOTE, selectedNetuid: 0 };
        const { result, rerender } = renderHook((p: Params) => useStakingQuote(p), { initialProps: props });
        await settle();
        rerender({ ...props, amountStr: '4' });
        await settle();
        expect(result.current.estimatedOutputRao).toBe('3000000000');
        await act(async () => {
            if (rejectOld) old.reject(new Error('obsolete'));
            else old.resolve({ alphaAmountRao: '1' });
        });
        expect(result.current).toMatchObject({ isCurrent: true, estimatedOutputRao: '3000000000', error: undefined });
    });

    it('does not revive an earlier successful A quote while a new A request is pending', async () => {
        sendMessageMock.mockResolvedValueOnce({ alphaAmountRao: '1000000000' });
        const props = { ...TRANSFER_QUOTE, selectedNetuid: 0 };
        const { result, rerender } = renderHook((p: Params) => useStakingQuote(p), { initialProps: props });
        await settle();
        const pending = deferred();
        sendMessageMock.mockReturnValue(pending.promise);
        rerender({ ...props, amountStr: '4' });
        await settle();
        rerender(props);
        expect(result.current.isCurrent).toBe(false);
        await settle();
        expect(result.current.isCurrent).toBe(false);
        await act(async () => pending.resolve({ alphaAmountRao: '900000000' }));
        await settle();
        expect(sendMessageMock).toHaveBeenCalledTimes(3);
        expect(result.current.isCurrent).toBe(true);
        expect(result.current.estimatedOutputRao).toBe('900000000');
    });

    it.each([0, -1, NaN, Infinity, 1e-12])('fails closed for unusable reverse source price %s', async (price) => {
        const { result } = renderHook(() =>
            useStakingQuote({ ...TRANSFER_QUOTE, lastEditedField: 'output', alphaPrices: { '1': price, '2': 1 } }),
        );
        await settle();
        expect(result.current).toMatchObject({
            isCurrent: false,
            error: 'prices',
            estimatedInputRao: null,
            estimatedOutputRao: null,
        });
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    it('clears errors on empty input and restores exact one-rao same-subnet quotes without prices', async () => {
        sendMessageMock.mockRejectedValue(new Error('offline'));
        const { result, rerender } = renderHook((p: Params) => useStakingQuote(p), { initialProps: TRANSFER_QUOTE });
        await settle();
        rerender({ ...TRANSFER_QUOTE, amountStr: '' });
        await settle();
        expect(result.current).toMatchObject({ error: undefined, loading: false, estimatedOutputRao: null });
        rerender({
            ...TRANSFER_QUOTE,
            destNetuid: 1,
            lastEditedField: 'output',
            outputAmountStr: '0.000000001',
            alphaPrices: {},
        });
        await settle();
        expect(result.current).toMatchObject({
            isCurrent: true,
            error: undefined,
            estimatedInputRao: '1',
            estimatedOutputRao: '1',
        });
    });

    it('retains exact reverse rao above Number.MAX_SAFE_INTEGER', async () => {
        sendMessageMock.mockImplementation((_action, p) =>
            Promise.resolve(
                p.direction === 'alpha_to_tao'
                    ? { taoAmountRao: (BigInt(p.amountRao) - 1n).toString() }
                    : { alphaAmountRao: (BigInt(p.amountRao) - 1n).toString() },
            ),
        );
        const { result } = renderHook(() =>
            useStakingQuote({ ...TRANSFER_QUOTE, lastEditedField: 'output', outputAmountStr: '9007199.254740993' }),
        );
        await settle();
        expect(result.current.estimatedInputRao).toBe('9007199254740993');
        expect(result.current.estimatedOutputRao).toBe('9007199254740991');
        expect(result.current.isCurrent).toBe(true);
    });
});

describe('transfer quote amount and failure stress matrix', () => {
    const base: Params = { ...TRANSFER_QUOTE, amountStr: '1', outputAmountStr: '1' };

    it('preserves rao and replaces every snapshot through 128 alternating amounts and routes', async () => {
        simulate();
        const { result, rerender } = renderHook((p: Params) => useStakingQuote(p), { initialProps: base });
        const routes = [
            [0, 0],
            [1, 1],
            [0, 2],
            [1, 0],
            [1, 2],
        ];
        for (let i = 1; i <= 128; i++) {
            const amount = BigInt(i) * 1000000000n + BigInt(i * 7919);
            const text = `${amount / 1000000000n}.${(amount % 1000000000n).toString().padStart(9, '0')}`;
            const [source, dest] = routes[i % routes.length];
            rerender({
                ...base,
                selectedNetuid: source,
                destNetuid: dest,
                amountStr: text,
                outputAmountStr: text,
                lastEditedField: i % 2 ? 'output' : 'input',
            });
            await settle();
            let expected = amount;
            if (source !== dest) {
                if (source !== 0) expected = (expected * 9n) / 10n;
                if (dest !== 0) expected = (expected * 8n) / 10n;
            }
            expect(result.current.isCurrent, `request ${i}`).toBe(true);
            expect(result.current.estimatedOutputRao, `request ${i}`).toBe(expected.toString());
            if (i % 2) expect(result.current.estimatedInputRao).toBe(amount.toString());
        }
    });

    it.each([
        [0, 2, 'tao_to_alpha'],
        [1, 0, 'alpha_to_tao'],
        [1, 2, 'alpha_to_tao'],
        [1, 2, 'tao_to_alpha'],
    ])('blocks both input modes on %s -> %s when %s fails', async (source, dest, failedDirection) => {
        for (const lastEditedField of ['input', 'output'] as const) {
            sendMessageMock
                .mockReset()
                .mockImplementation((_action, p) =>
                    p.direction === failedDirection
                        ? Promise.reject(new Error('unavailable'))
                        : Promise.resolve({ taoAmountRao: p.amountRao, alphaAmountRao: p.amountRao }),
                );
            const { result, unmount } = renderHook(() =>
                useStakingQuote({
                    ...base,
                    selectedNetuid: source as number,
                    destNetuid: dest as number,
                    lastEditedField,
                }),
            );
            await settle();
            expect(result.current).toMatchObject({
                isCurrent: false,
                loading: false,
                error: 'simulation',
                estimatedInputRao: null,
                estimatedOutputRao: null,
                priceImpact: null,
                destPriceImpact: null,
                limitPriceRao: null,
            });
            expect(sendMessageMock).toHaveBeenCalledTimes(
                source === 1 && dest === 2 && failedDirection === 'tao_to_alpha' ? 2 : 1,
            );
            unmount();
        }
    });
});
