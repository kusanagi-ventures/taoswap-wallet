// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/preact';
import pallet from '../../../../../background/__fixtures__/pallet-limits.json';
import type { SimulateSwapPayload } from '../../../../../shared/messages';

const sendMessageMock = vi.fn();
vi.mock('../../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

let useStakingQuote: typeof import('../useStakingQuote').useStakingQuote;
let quoteSwap: typeof import('../../../../../background/swap-pools').quoteSwap;
let swapOutput: typeof import('../../../../../background/swap-pools').swapOutput;

type Params = Parameters<typeof useStakingQuote>[0];
const MODES = ['input', 'output'] as const;
const STAKE: Params = {
    operation: 'stake',
    selectedNetuid: 1,
    destNetuid: null,
    amountStr: '2',
    outputAmountStr: '2',
    lastEditedField: 'input',
    alphaPrices: { '1': 0.5, '2': 0.25 },
    slippagePercent: 1,
};
const UNSTAKE: Params = { ...STAKE, operation: 'unstake' };
const SWAP: Params = { ...STAKE, operation: 'swap', destNetuid: 2 };
const TRANSFER: Params = { ...SWAP, operation: 'transfer' };
const NOTHING = {
    loading: false,
    error: undefined,
    estimatedInputRao: null,
    estimatedOutputRao: null,
    priceImpact: null,
    destPriceImpact: null,
    limitPriceRao: null,
    saleTaoRao: null,
    purchaseFeeRate: 0,
};

const settle = () =>
    act(async () => {
        await vi.advanceTimersByTimeAsync(400);
    });
const quote = (initialProps: Params) => renderHook((props: Params) => useStakingQuote(props), { initialProps });

/** A pool that keeps a tenth of a sale and a fifth of a purchase, at one TAO per alpha. */
function answer({ amountRao, direction, exactOutput, feePaid }: SimulateSwapPayload) {
    const typed = BigInt(amountRao);
    const kept = direction === 'alpha_to_tao' ? 9n : 8n;
    const input = exactOutput ? (typed * 10n + kept - 1n) / kept : typed;
    const output = (input * kept) / 10n;
    const [tao, alpha] = direction === 'alpha_to_tao' ? [output, input] : [input, output];
    return {
        taoAmountRao: tao.toString(),
        alphaAmountRao: alpha.toString(),
        price: 1,
        priceAfter: direction === 'alpha_to_tao' ? 0.8 : 1.2,
        feeRate: feePaid ? 0 : 33,
        taoReserveRao: '1000000000000',
        alphaReserveRao: '1000000000000',
    };
}
const simulate = () => sendMessageMock.mockImplementation((_type, payload) => Promise.resolve(answer(payload)));

beforeEach(async () => {
    sendMessageMock.mockReset();
    vi.useFakeTimers();
    ({ useStakingQuote } = await import('../useStakingQuote'));
    ({ quoteSwap, swapOutput } = await import('../../../../../background/swap-pools'));
});

afterEach(() => {
    vi.useRealTimers();
    cleanup();
});

describe('against the staking pallet', () => {
    const pools = pallet.pools as Record<string, { taoRao: string; alphaRao: string; quote: string; feeRate: number }>;
    const tao = (rao: bigint) => `${rao / 1_000_000_000n}.${(rao % 1_000_000_000n).toString().padStart(9, '0')}`;
    const routes = pallet.trades.flatMap(({ from, to, ...trade }): (typeof trade & { params: Params })[] => {
        const route = { ...STAKE, slippagePercent: 0, amountStr: tao(BigInt(trade.amountRao)) };
        const moves = { ...route, selectedNetuid: from, destNetuid: to };
        return [
            ...(from ? [] : [{ ...trade, params: { ...route, selectedNetuid: to } }]),
            ...(to ? [] : [{ ...trade, params: { ...route, operation: 'unstake' as const, selectedNetuid: from } }]),
            { ...trade, params: { ...moves, operation: 'swap' as const } },
            { ...trade, params: { ...moves, operation: 'transfer' as const } },
        ];
    });
    const near = (figure: string | null, told: string, rao: number) =>
        Math.abs(Number(figure) - Number(told)) <= Math.max(rao, Number(told) * 1e-9);
    /** A rao of the TAO in between buys several of alpha. */
    const slack = ({ params }: (typeof routes)[number]) => {
        const bought = params.operation === 'stake' ? params.selectedNetuid : params.destNetuid;
        if (!bought) return 1;
        const { taoRao, alphaRao, quote: weight } = pools[bought];
        const taoWeight = Number(weight) / 1e18;
        return 2 + (Number(alphaRao) / Number(taoRao)) * (taoWeight / (1 - taoWeight));
    };

    const poolOf = (netuid: number) => {
        const { taoRao, alphaRao, quote: weight, feeRate } = pools[netuid];
        const taoWeight = Number(weight) / 1e18;
        return { taoRao: BigInt(taoRao), alphaRao: BigInt(alphaRao), feeRate, taoWeight, open: true };
    };

    beforeEach(() => {
        sendMessageMock.mockImplementation((_type, { netuid, ...payload }: SimulateSwapPayload) =>
            Promise.resolve(quoteSwap(poolOf(netuid), payload)),
        );
    });

    /** The tightest limit of the last call of a batch, run after a first one that sells `firstRao` through both pools. */
    function tightestAfter(firstRao: bigint, lastRao: bigint, from: number, to: number) {
        const [sold, bought] = [poolOf(from), poolOf(to)];
        const taoRao = swapOutput(sold, firstRao, 'alpha_to_tao');
        // The fee goes through the pool too, sold for the block's author.
        sold.taoRao -= swapOutput({ ...sold, feeRate: 0 }, firstRao, 'alpha_to_tao');
        sold.alphaRao += firstRao;
        bought.alphaRao -= swapOutput({ ...bought, feeRate: 0 }, taoRao, 'tao_to_alpha');
        bought.taoRao += taoRao;
        const [t1, a1, t2, a2] = [sold.taoRao, sold.alphaRao, bought.taoRao, bought.alphaRao].map(Number);
        const priceOf = (tao: number, alpha: number, weight: number) => (((1 - weight) / weight) * tao) / alpha;
        const ratio = priceOf(t1, a1, sold.taoWeight) / priceOf(t2, a2, bought.taoWeight);
        // `get_max_amount_move`, solved for the limit.
        return Math.min(ratio, (a2 * t1) / (t2 * a1 + Number(lastRao) * (t1 + t2))) * 1e9;
    }

    it('signs for a batch between two subnets the limit its last call is filled at', async () => {
        const off: string[] = [];
        const { result, rerender } = quote(STAKE);
        for (const { from, to, amountRao } of pallet.trades.filter((trade) => trade.from && trade.to)) {
            for (const share of [10n, 50n, 90n]) {
                const [sold, last] = [BigInt(amountRao), (BigInt(amountRao) * share) / 100n];
                const swap = { ...SWAP, selectedNetuid: from, destNetuid: to, amountStr: tao(sold) };
                rerender({ ...swap, slippagePercent: 0, lastCallRao: last.toString() });
                await settle();
                const signed = Number(result.current.limitPriceRao);
                const gap = signed / tightestAfter(sold - last, last, from, to) - 1;
                // To within the fee, whose own sale the quote of the former calls leaves out.
                if (Math.abs(gap) > pools[from].feeRate / 65_535)
                    off.push(`${from} > ${to}, ${amountRao}, ${share} %: ${gap}`);
            }
        }
        expect(off).toEqual([]);
    });

    it('returns what each trade received and signs the tightest limit it is filled at', async () => {
        const off: string[] = [];
        const { result, rerender } = quote(STAKE);
        for (const route of routes) {
            rerender(route.params);
            await settle();
            const { estimatedOutputRao, limitPriceRao, isCurrent } = result.current;
            const told =
                near(estimatedOutputRao, route.outputRao, slack(route)) && near(limitPriceRao, route.limitRao, 1);
            if (!isCurrent || !told)
                off.push(`${JSON.stringify(route.params)}: ${estimatedOutputRao}, ${limitPriceRao}`);
        }
        expect(off).toEqual([]);
    });

    it('takes the least amount that returns the output typed, never less than it', async () => {
        const off: string[] = [];
        const { result, rerender } = quote(STAKE);
        for (const route of routes) {
            rerender(route.params);
            await settle();
            const output = BigInt(result.current.estimatedOutputRao!);
            rerender({ ...route.params, lastEditedField: 'output', outputAmountStr: tao(output) });
            await settle();
            const { estimatedInputRao, estimatedOutputRao } = result.current;
            const least = BigInt(estimatedInputRao!) <= BigInt(route.amountRao);
            if (!least || BigInt(estimatedOutputRao!) < output)
                off.push(`${JSON.stringify(route.params)}: ${estimatedInputRao}`);
        }
        expect(off).toEqual([]);
    });
});

describe('what is simulated', () => {
    it.each([
        ['stake', STAKE, [[1, 'tao_to_alpha', false, '2000000000']]],
        ['unstake', UNSTAKE, [[1, 'alpha_to_tao', undefined, '2000000000']]],
        ['swap out of root', { ...SWAP, selectedNetuid: 0 }, [[2, 'tao_to_alpha', false, '2000000000']]],
        ['swap into root', { ...SWAP, destNetuid: 0 }, [[1, 'alpha_to_tao', undefined, '2000000000']]],
        [
            'swap between subnets',
            SWAP,
            [
                [1, 'alpha_to_tao', undefined, '2000000000'],
                [2, 'tao_to_alpha', true, '1800000000'],
            ],
        ],
    ])('%s: each half once, the fee on the pool it leaves', async (_, params, halves) => {
        simulate();
        quote(params);
        await settle();
        expect(sendMessageMock.mock.calls.map(([type]) => type)).toEqual(halves.map(() => 'simulate_swap'));
        expect(
            sendMessageMock.mock.calls.map(([, p]) => [p.netuid, p.direction, p.feePaid, p.amountRao, p.exactOutput]),
        ).toEqual(halves.map((half) => [...half, false]));
    });

    it('works back from an output typed, the purchase first', async () => {
        simulate();
        const { result } = quote({ ...SWAP, lastEditedField: 'output' });
        await settle();
        expect(sendMessageMock.mock.calls.map(([, p]) => [p.netuid, p.amountRao, p.exactOutput])).toEqual([
            [2, '2000000000', true],
            [1, '2500000000', true],
        ]);
        expect(result.current).toMatchObject({ estimatedInputRao: '2777777778', estimatedOutputRao: '2000000000' });
    });

    it('waits for the amount to stop changing', async () => {
        simulate();
        const { rerender } = quote({ ...STAKE, amountStr: '1' });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(200);
        });
        rerender({ ...STAKE, amountStr: '12' });
        await settle();
        expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith(
            'simulate_swap',
            expect.objectContaining({ amountRao: '12000000000' }),
        );
    });

    it('simulates again when the price of a pool it goes through moves, and no other', async () => {
        simulate();
        const { rerender } = quote(STAKE);
        await settle();
        rerender({ ...STAKE, alphaPrices: { '1': 0.5, '2': 0.9 } });
        await settle();
        expect(sendMessageMock).toHaveBeenCalledTimes(1);
        rerender({ ...STAKE, alphaPrices: { '1': 0.55, '2': 0.9 } });
        await settle();
        expect(sendMessageMock).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['stake on root', { ...STAKE, selectedNetuid: 0 }],
        ['unstake from root', { ...UNSTAKE, selectedNetuid: 0 }],
        ['swap within root', { ...SWAP, selectedNetuid: 0, destNetuid: 0 }],
        ['swap within a subnet', { ...SWAP, destNetuid: 1 }],
        ['transfer within a subnet', { ...TRANSFER, destNetuid: 1, alphaPrices: {} }],
    ])('%s is one for one, to the rao, and asks nothing', async (_, params) => {
        for (const lastEditedField of MODES) {
            for (const [typed, rao] of [
                ['0.000000001', '1'],
                ['9007199.254740993', '9007199254740993'],
            ]) {
                const { result, unmount } = quote({
                    ...params,
                    lastEditedField,
                    amountStr: typed,
                    outputAmountStr: typed,
                });
                expect(result.current).toMatchObject({
                    ...NOTHING,
                    isCurrent: true,
                    estimatedOutputRao: rao,
                    estimatedInputRao: lastEditedField === 'output' ? rao : null,
                });
                unmount();
            }
        }
        await settle();
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    it.each([
        ['no amount', { ...STAKE, amountStr: '', outputAmountStr: '' }],
        ['an amount of zero', { ...STAKE, amountStr: '0', outputAmountStr: '0' }],
        ['no subnet', { ...STAKE, selectedNetuid: null }],
        ['no origin', { ...TRANSFER, selectedNetuid: null }],
        ['no destination', { ...TRANSFER, destNetuid: null }],
        ['no destination, from root', { ...SWAP, selectedNetuid: 0, destNetuid: null }],
    ])('asks nothing with %s, and clears what an order before it left', async (_, params) => {
        for (const lastEditedField of MODES) {
            simulate();
            const { result, rerender, unmount } = quote({ ...SWAP, lastEditedField });
            await settle();
            expect(result.current.estimatedOutputRao).not.toBeNull();
            sendMessageMock.mockClear();
            rerender({ ...params, lastEditedField });
            await settle();
            act(() => result.current.retry?.());
            await settle();
            expect(result.current).toMatchObject(NOTHING);
            expect(sendMessageMock).not.toHaveBeenCalled();
            unmount();
        }
    });
});

describe('what is shown', () => {
    it('gives each pool its own price impact', async () => {
        simulate();
        const { result, rerender } = quote(STAKE);
        await settle();
        expect(result.current).toMatchObject({ priceImpact: '20.00%', destPriceImpact: null });
        rerender(UNSTAKE);
        await settle();
        expect(result.current).toMatchObject({ priceImpact: '10.00%', destPriceImpact: null });
        rerender(SWAP);
        await settle();
        expect(result.current).toMatchObject({ priceImpact: '10.00%', destPriceImpact: '20.00%' });
        rerender({ ...SWAP, selectedNetuid: 0 });
        await settle();
        expect(result.current).toMatchObject({ priceImpact: null, destPriceImpact: '20.00%' });
        rerender({ ...SWAP, destNetuid: 1 });
        expect(result.current).toMatchObject({ priceImpact: null, destPriceImpact: null });
    });

    it('says what the runtime holds to its minimum', async () => {
        simulate();
        const { result, rerender } = quote(STAKE);
        await settle();
        expect(result.current).toMatchObject({ saleTaoRao: null, purchaseFeeRate: 33 });
        rerender(SWAP);
        await settle();
        expect(result.current).toMatchObject({ saleTaoRao: '1800000000', purchaseFeeRate: 0 });
    });

    it.each(MODES)('keeps the last figures of an order typed by its %s until the new ones come', async (field) => {
        simulate();
        const params = { ...STAKE, lastEditedField: field };
        const { result, rerender } = quote(params);
        expect(result.current).toMatchObject({ loading: true, isCurrent: false });
        await settle();
        const { estimatedInputRao, estimatedOutputRao, limitPriceRao } = result.current;
        expect(result.current).toMatchObject({ loading: false, isCurrent: true });
        rerender({ ...params, amountStr: '4', outputAmountStr: '4' });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(150);
        });
        const kept = { estimatedInputRao, estimatedOutputRao, limitPriceRao };
        expect(result.current).toMatchObject({ ...kept, loading: false, isCurrent: false });
        await settle();
        expect(result.current.isCurrent).toBe(true);
        expect(result.current.estimatedOutputRao).not.toBe(estimatedOutputRao);
    });

    it('takes no amount for an output the pool cannot give', async () => {
        sendMessageMock.mockResolvedValue({ ...answer({ amountRao: '0' } as never), priceAfter: null });
        const { result } = quote({ ...STAKE, lastEditedField: 'output', outputAmountStr: '900000' });
        await settle();
        expect(result.current).toMatchObject({ isCurrent: true, estimatedInputRao: null });
    });

    it('replaces every figure through 128 alternating amounts, routes and fields', async () => {
        simulate();
        const { result, rerender } = quote(TRANSFER);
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
            const [selectedNetuid, destNetuid] = routes[i % routes.length];
            const lastEditedField = MODES[i % 2];
            rerender({
                ...TRANSFER,
                selectedNetuid,
                destNetuid,
                amountStr: text,
                outputAmountStr: text,
                lastEditedField,
            });
            await settle();
            const { isCurrent, estimatedInputRao, estimatedOutputRao } = result.current;
            const input = i % 2 ? BigInt(estimatedInputRao!) : amount;
            let output = input;
            if (selectedNetuid !== destNetuid && selectedNetuid) output = (output * 9n) / 10n;
            if (selectedNetuid !== destNetuid && destNetuid) output = (output * 8n) / 10n;
            expect(isCurrent, `request ${i}`).toBe(true);
            expect(estimatedOutputRao, `request ${i}`).toBe(output.toString());
            if (i % 2) expect(output >= amount && output - amount <= 2n, `request ${i}`).toBe(true);
        }
    });
});

describe('when a pool cannot be read', () => {
    const fail = (direction?: string) =>
        sendMessageMock.mockImplementation((_type, payload) =>
            !direction || payload.direction === direction
                ? Promise.reject(new Error('offline'))
                : Promise.resolve(answer(payload)),
        );

    it.each([
        ['stake', STAKE, '505000000', null],
        ['unstake', UNSTAKE, '495000000', '1500000000'],
        ['swap out of root', { ...SWAP, selectedNetuid: 0 }, '252500000', null],
        ['swap into root', { ...SWAP, destNetuid: 0 }, '495000000', '1500000000'],
        ['swap between subnets', SWAP, '1980000000', '1500000000'],
    ])('%s: tolerance and minimum are counted from the spot price, no former figure stays', async (...row) => {
        const [, params, limit, saleTaoRao] = row;
        simulate();
        const { result, rerender } = quote(params);
        await settle();
        fail();
        rerender({ ...params, amountStr: '3' });
        await settle();
        expect(result.current).toMatchObject({
            ...NOTHING,
            isCurrent: true,
            limitPriceRao: limit,
            saleTaoRao,
            purchaseFeeRate: 33,
        });
    });

    it.each([
        [0, 2, 'tao_to_alpha'],
        [1, 0, 'alpha_to_tao'],
        [1, 2, 'alpha_to_tao'],
        [1, 2, 'tao_to_alpha'],
    ])('a transfer %s > %s stops there when %s fails, and goes on after a retry', async (from, to, direction) => {
        for (const lastEditedField of MODES) {
            simulate();
            const params = { ...TRANSFER, selectedNetuid: from, destNetuid: to, lastEditedField };
            const { result, rerender, unmount } = quote(params);
            await settle();
            fail(direction);
            rerender({ ...params, amountStr: '5', outputAmountStr: '5' });
            await settle();
            expect(result.current).toMatchObject({ ...NOTHING, error: 'simulation', isCurrent: false });
            simulate();
            act(() => result.current.retry?.());
            expect(result.current).toMatchObject({ error: undefined, isCurrent: false });
            await settle();
            expect(result.current).toMatchObject({ error: undefined, isCurrent: true, loading: false });
            expect(result.current.estimatedOutputRao).not.toBeNull();
            unmount();
        }
    });

    it('forgets the failure once the amount is cleared', async () => {
        fail();
        const { result, rerender } = quote(TRANSFER);
        await settle();
        expect(result.current.error).toBe('simulation');
        rerender({ ...TRANSFER, amountStr: '' });
        expect(result.current).toMatchObject(NOTHING);
    });
});

describe('answers that come late', () => {
    const deferred = () => {
        let resolve!: (value: unknown) => void;
        let reject!: (error: Error) => void;
        const promise = new Promise((yes, no) => {
            resolve = yes;
            reject = no;
        });
        return { promise, resolve, reject };
    };
    const FROM_ROOT = { ...TRANSFER, selectedNetuid: 0 };
    const received = (amountRao: string) => ({ ...answer({ amountRao: '0' } as never), alphaAmountRao: amountRao });

    it.each(MODES)('count for nothing once the route typed by its %s is cleared', async (lastEditedField) => {
        for (const rejectOld of [false, true]) {
            const old = deferred();
            sendMessageMock.mockReset().mockReturnValue(old.promise);
            const { result, rerender, unmount } = quote({ ...FROM_ROOT, lastEditedField });
            await settle();
            rerender({ ...FROM_ROOT, lastEditedField, destNetuid: null });
            await settle();
            await act(async () => (rejectOld ? old.reject(new Error('obsolete')) : old.resolve(received('123'))));
            expect(result.current).toMatchObject(NOTHING);
            expect(sendMessageMock).toHaveBeenCalledTimes(1);
            unmount();
        }
    });

    it.each([false, true])('count for nothing after a newer amount (rejected: %s)', async (rejectOld) => {
        const old = deferred();
        sendMessageMock.mockReturnValueOnce(old.promise).mockResolvedValue(received('3000000000'));
        const { result, rerender } = quote(FROM_ROOT);
        await settle();
        rerender({ ...FROM_ROOT, amountStr: '4' });
        await settle();
        await act(async () => (rejectOld ? old.reject(new Error('obsolete')) : old.resolve(received('1'))));
        expect(result.current).toMatchObject({ isCurrent: true, estimatedOutputRao: '3000000000', error: undefined });
    });

    it('never make current again an amount typed before another', async () => {
        sendMessageMock.mockResolvedValueOnce(received('1000000000'));
        const { result, rerender } = quote(FROM_ROOT);
        await settle();
        const pending = deferred();
        sendMessageMock.mockReturnValue(pending.promise);
        rerender({ ...FROM_ROOT, amountStr: '4' });
        await settle();
        rerender(FROM_ROOT);
        await settle();
        expect(result.current.isCurrent).toBe(false);
        await act(async () => pending.resolve(received('900000000')));
        await settle();
        expect(result.current).toMatchObject({ isCurrent: true, estimatedOutputRao: '900000000' });
    });
});
