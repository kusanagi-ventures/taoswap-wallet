/** The terms of a limit order, read from the bytes that a call signs. The figures are those of real orders. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_PREFLIGHT_TIMEOUT_MS, RPC_TIMEOUT_MS } from '../../shared/constants';
import type { DecodedCallInfo, LimitOrderTerms } from '../../shared/messages';
import type { ChainHandle } from '../chain';
import { buildCall } from '../chain/call';
import { decodeCallRecursive } from '../chain/call-decoder';
import { parseMetadataHex } from '../chain/metadata';

const { names, positions, invalidate } = vi.hoisted(() => ({
    names: { subnets: vi.fn(), validator: vi.fn(), alone: vi.fn() },
    positions: vi.fn(),
    invalidate: vi.fn(),
}));
vi.mock('../subnet-metadata', () => ({ getSubnetMetadataAll: names.subnets }));
vi.mock('../validator-data', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../validator-data')>()),
    getOrderValidatorName: names.validator,
    getValidatorNames: names.alone,
}));
vi.mock('../balance', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../balance')>()),
    fetchStakePositions: positions,
    invalidateStakePositions: invalidate,
}));

import { decodeCallInfo } from '../controller/extrinsic';
import { readOrderFacts } from '../limit-orders';

const runtime = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-602.scale.gz', import.meta.url)))),
);
const chain = { decodeCallRecursive: (hex: string) => decodeCallRecursive(runtime, hex) } as ChainHandle;

const US = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const VALIDATOR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const PAID = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const RELAYER = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';
const PROVIDER = '0x45f717633d8208dcd278926284b5c50fd6d821733f39affb8efc4c8c51f9a774';
const MAX_U64 = 2n ** 64n - 1n;

const read = (pallet: string, method: string, args: unknown): DecodedCallInfo =>
    decodeCallInfo(chain, toHex(buildCall(runtime, pallet, method, args))).info!;

const V1 = {
    signer: US,
    hotkey: VALIDATOR,
    netuid: 118,
    order_type: { type: 'TakeProfit', value: undefined },
    amount: 2_028_355_366_532n,
    limit_price: 2_875_800n,
    expiry: 1_799_759_373_865n,
    fee_rate: 0,
    fee_recipient: PAID,
    relayer: [RELAYER] as string[] | undefined,
    max_slippage: 5_000_000 as number | undefined,
    chain_id: 964n,
    partial_fills_enabled: true,
};
const V2 = {
    ...V1,
    netuid: 74,
    order_type: { type: 'StopLoss', value: undefined },
    amount: { type: 'LinkedPercentage', value: { provider: PROVIDER, pct: 999_999_000 } } as object,
    limit_price: 5_805_901n,
    expiry: 1_813_694_516_675n,
    fee_rate: 3_000_000,
    max_slippage: 50_000_000 as number | undefined,
    partial_fills_enabled: false,
    has_linked_order: false,
};
const authorize = (type: 'V1' | 'V2', value: object): DecodedCallInfo =>
    read('LimitOrders', 'authorize_order', {
        order: { type: 'Authorized', value: { nonce: 3n, terms: { type, value } } },
    });

describe('the terms of an order that a call authorizes', () => {
    it('are the ones of a take-profit written in the first version', () => {
        expect(authorize('V1', V1).limitOrder).toEqual<LimitOrderTerms>({
            type: 'TakeProfit',
            signer: US,
            netuid: 118,
            hotkey: VALIDATOR,
            amount: { rao: '2028355366532' },
            limitPriceRao: '2875800',
            worstPriceRao: '2861421',
            expiresAt: '1799759373865',
            feePpb: 0,
            feeRecipient: PAID,
            relayers: [RELAYER],
            allowsPartialFills: true,
            feedsLinkedOrder: false,
            nonce: '3',
            chainId: '964',
        });
    });

    it('are the ones of a stop on what another order brings, written in the second', () => {
        expect(authorize('V2', V2).limitOrder).toMatchObject({
            type: 'StopLoss',
            netuid: 74,
            amount: { ofOrder: PROVIDER, ppb: 999_999_000 },
            limitPriceRao: '5805901',
            worstPriceRao: '5515606',
            expiresAt: '1813694516675',
            feePpb: 3_000_000,
            allowsPartialFills: false,
        });
    });

    it.each([
        ['a purchase pays at most its limit and its slippage', 'LimitBuy', 101_937_000n, 5_000_000, '102446685'],
        ['a purchase at any price', 'LimitBuy', MAX_U64, 5_000_000, String(MAX_U64)],
        ['a sale without a slippage takes any price', 'StopLoss', 5_805_901n, undefined, null],
        ['a purchase without a slippage pays any price', 'LimitBuy', 101_937_000n, undefined, null],
        ['a slippage of nothing is the limit itself', 'TakeProfit', 2_875_800n, 0, '2875800'],
        ['a slippage of everything sells for nothing', 'TakeProfit', 2_875_800n, 1_000_000_000, '0'],
    ])('%s', (_, type, limit_price, max_slippage, worst) => {
        const order = { ...V2, amount: { type: 'Fixed', value: 6_000_000_000n }, limit_price, max_slippage };
        const { limitOrder } = authorize('V2', { ...order, order_type: { type, value: undefined } });
        expect(limitOrder).toMatchObject({ amount: { rao: '6000000000' }, worstPriceRao: worst });
    });

    it.each([
        ['anyone', undefined, null],
        ['nobody', [], []],
    ])('say that %s may execute it', (_, relayer, relayers) => {
        expect(authorize('V1', { ...V1, relayer }).limitOrder?.relayers).toEqual(relayers);
    });

    it('say when what it brings is kept for another order', () => {
        expect(authorize('V2', { ...V2, has_linked_order: true }).limitOrder?.feedsLinkedOrder).toBe(true);
    });

    it('are not those of an order that a call cancels', () => {
        const order = { type: 'Authorized', value: { nonce: 1n, terms: { type: 'V1', value: V1 } } };
        expect(read('LimitOrders', 'cancel_order', { order }).limitOrder).toBeUndefined();
    });

    it('are read in a call that others carry', () => {
        const order = { type: 'Authorized', value: { nonce: 1n, terms: { type: 'V1', value: V1 } } };
        const call = { type: 'LimitOrders', value: { type: 'authorize_order', value: { order } } };
        const real = { type: 'Id', value: PAID };
        const wrapped = read('Proxy', 'proxy', { real, force_proxy_type: undefined, call });
        expect(wrapped.limitOrder).toBeUndefined();
        expect(wrapped.innerCalls?.[0].limitOrder).toMatchObject({ type: 'TakeProfit', netuid: 118 });
    });

    it('are left to the parts of the argument when the order is written otherwise', () => {
        const raw = (order: unknown) => ({
            decodeCallRecursive: () => ({ palletName: 'LimitOrders', methodName: 'authorize_order', args: { order } }),
        });
        const read = (order: unknown) => decodeCallInfo(raw(order) as unknown as ChainHandle, '0x00').info!;
        const authorized = (terms: unknown, more = {}) => ({
            type: 'Authorized',
            value: { nonce: 1n, terms, ...more },
        });
        const share = { provider: PROVIDER, pct: 5 };
        const v2 = (amount: unknown) => authorized({ type: 'V2', value: { ...V2, amount } });
        expect(read(v2({ type: 'LinkedPercentage', value: share })).limitOrder).toBeDefined();
        expect(read(authorized({ type: 'V1', value: V1 })).limitOrder).toBeDefined();
        for (const odd of [
            authorized({ type: 'V3', value: V1 }),
            authorized({ type: 'V1', value: { ...V1, referral_rate: 5 } }),
            authorized({ type: 'V1', value: { ...V1, limit_price: '2875800' } }),
            authorized({ type: 'V1', value: { ...V1, order_type: { type: 'Market' } } }),
            authorized({ type: 'V1', value: { ...V1, order_type: { type: 'StopLoss', value: 5n } } }),
            authorized({ type: 'V1', value: V1 }, { valid_from: 5n }),
            v2({ type: 'Percentage', value: 5 }),
            v2({ type: 'Fixed', value: { least: 1n, most: 5n } }),
            v2({ type: 'LinkedPercentage', value: { ...share, of: 'fee' } }),
            v2({ type: 'constructor', value: 5n }),
            { type: 'Delegated', value: { nonce: 1n, terms: { type: 'V1', value: V1 } } },
            { type: 'V1', value: V1 },
            undefined,
        ]) {
            const info = read(odd);
            expect(
                info.limitOrder,
                JSON.stringify(odd, (_, v) => (typeof v === 'bigint' ? `${v}` : v)),
            ).toBeUndefined();
        }
        const { args } = read(authorized({ type: 'V1', value: { ...V1, referral_rate: 5 } }));
        expect(args[0].parts).toContain('terms.referral_rate: 5');
    });
});

describe('what the chain says of an order', () => {
    const sale = authorize('V1', V1).limitOrder!;
    let node = '';
    const factsOf = (...orders: LimitOrderTerms[]) => readOrderFacts(node, orders);
    const held = (netuid: number, hotkey: string, alphaAmountRao: string) => ({ netuid, hotkey, alphaAmountRao });

    beforeEach(({ task }) => {
        node = `wss://${task.id}`;
        vi.clearAllMocks();
        names.subnets.mockResolvedValue([
            { netuid: 1, name: 'Apex' },
            { netuid: 118, name: 'HODL' },
        ]);
        names.validator.mockImplementation(async (hotkey: string) => (hotkey === VALIDATOR ? 'Kusanagi' : ''));
        positions.mockResolvedValue([held(118, VALIDATOR, '2028355366532')]);
    });

    it('is its subnet, its validator, and that it sells the whole position', async () => {
        expect(await factsOf(sale)).toEqual([
            { subnetName: 'HODL', validatorName: 'Kusanagi', sellsWholePosition: true },
        ]);
        expect(positions).toHaveBeenCalledWith(US, node);
    });

    it.each([
        ['more than it', '1000', true],
        ['a rest under a hundredth of it', '2048000000000', true],
        ['half of it', '4056710733064', false],
        ['a validator that holds nothing yet', undefined, true],
    ])('tells a sale of the whole position from another: %s', async (_, alphaAmountRao, expected) => {
        positions.mockResolvedValue(
            alphaAmountRao ? [held(1, VALIDATOR, '1'), held(118, VALIDATOR, alphaAmountRao)] : [held(118, PAID, '5')],
        );
        expect(await factsOf(sale)).toMatchObject([{ sellsWholePosition: expected }]);
    });

    it('tells it by the validator of the order, whatever another one holds', async () => {
        positions.mockResolvedValue([held(118, PAID, '9000000000000'), held(118, VALIDATOR, '2028355366532')]);
        expect(await factsOf(sale)).toMatchObject([{ sellsWholePosition: true }]);
    });

    it('asks nothing of a position for a purchase or for what another order brings', async () => {
        const purchase = { ...sale, type: 'LimitBuy' as const };
        const facts = await factsOf(purchase, authorize('V2', V2).limitOrder!);
        expect(facts.map(({ sellsWholePosition }) => sellsWholePosition)).toEqual([false, false]);
        expect(positions).not.toHaveBeenCalled();
    });

    it('is not told at all while the position is unread, whatever keeps it so', async () => {
        positions.mockResolvedValueOnce(null);
        await expect(factsOf(sale)).rejects.toThrow('The stake positions could not be read.');
        positions.mockRejectedValueOnce(new Error('offline'));
        await expect(factsOf(sale)).rejects.toThrow('offline');
        expect(names.validator).not.toHaveBeenCalled();
        expect(await factsOf(sale)).toMatchObject([{ sellsWholePosition: true }]);
    });

    it('does without the names that the node leaves unsaid', async () => {
        names.subnets.mockRejectedValue(new Error('offline'));
        names.validator.mockRejectedValue(new Error('offline'));
        expect(await factsOf(sale)).toEqual([{ sellsWholePosition: true }]);
    });

    it('does not wait for a node that stays silent, neither for a name nor for the position', async () => {
        vi.useFakeTimers();
        try {
            names.subnets.mockReturnValue(new Promise(() => {}));
            names.validator.mockReturnValue(new Promise(() => {}));
            const nameless = factsOf(sale);
            await vi.advanceTimersByTimeAsync(APPROVAL_PREFLIGHT_TIMEOUT_MS);
            expect(await nameless).toEqual([{ sellsWholePosition: true }]);
            positions.mockReturnValue(new Promise(() => {}));
            const unread = expect(factsOf(sale)).rejects.toThrow('timed out');
            await vi.advanceTimersByTimeAsync(APPROVAL_PREFLIGHT_TIMEOUT_MS);
            await unread;
        } finally {
            vi.useRealTimers();
        }
    });

    it.each([
        ['comes between two tries', 3_000, 1],
        ['comes while the next one waits', 0, 1],
        ['is thirty seconds old', RPC_TIMEOUT_MS, 2],
    ])('is told by a node that takes ten seconds, unless its answer %s', async (_, wait, reads) => {
        vi.useFakeTimers();
        try {
            const answer = [held(118, VALIDATOR, '2028355366532')];
            positions.mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 10_000, answer)));
            const first = expect(factsOf(sale)).rejects.toThrow('timed out');
            await vi.advanceTimersByTimeAsync(APPROVAL_PREFLIGHT_TIMEOUT_MS);
            await first;
            await vi.advanceTimersByTimeAsync(wait);
            const second = factsOf(sale).catch(() => 'unread');
            await vi.advanceTimersByTimeAsync(APPROVAL_PREFLIGHT_TIMEOUT_MS);
            expect(await second).toEqual(
                reads === 1 ? [expect.objectContaining({ sellsWholePosition: true })] : 'unread',
            );
            expect(positions).toHaveBeenCalledTimes(reads);
        } finally {
            vi.useRealTimers();
        }
    });

    it('counts the stake as the chain has it, not as an order may have found it', async () => {
        invalidate.mockImplementationOnce(() => void positions.mockResolvedValue([held(118, VALIDATOR, '9')]));
        positions.mockResolvedValue([held(118, VALIDATOR, '9000000000000')]);
        expect(await factsOf(sale)).toMatchObject([{ sellsWholePosition: true }]);
        expect(invalidate).toHaveBeenCalledExactlyOnceWith(US, node);
        positions.mockResolvedValue([held(118, VALIDATOR, '9000000000000')]);
        expect(await factsOf(sale)).toMatchObject([{ sellsWholePosition: false }]);
    });

    it('is asked once for all the orders of a call, and once for each validator of each account', async () => {
        const OTHER = '5DZmXqC4kvbHyRbcHYPu3fhkWqpjQZ2BCLgVsAjG6dfYsFqp';
        positions.mockResolvedValue([held(3, OTHER, '7'), held(118, VALIDATOR, '2028355366532')]);
        const facts = await factsOf(sale, { ...sale, netuid: 1 }, { ...sale, hotkey: PAID });
        const asked = names.validator.mock.calls;
        expect(facts.map(({ subnetName }) => subnetName)).toEqual(['HODL', 'Apex', 'HODL']);
        expect(facts.map(({ validatorName }) => validatorName)).toEqual(['Kusanagi', 'Kusanagi', undefined]);
        expect(asked).toEqual([VALIDATOR, PAID].map((hotkey) => [hotkey, US, node]));
        for (const read of [names.subnets, positions]) expect(read).toHaveBeenCalledTimes(1);
    });

    it('is asked of nobody for a call without an order', async () => {
        expect(await factsOf()).toEqual([]);
        for (const read of [names.subnets, names.validator, positions]) expect(read).not.toHaveBeenCalled();
    });

    it('never asks the node for the validator of an order alone', async () => {
        const purchase = { ...sale, type: 'LimitBuy' as const };
        expect(await factsOf(purchase, sale)).toMatchObject([{ validatorName: 'Kusanagi' }, { subnetName: 'HODL' }]);
        expect(names.alone).not.toHaveBeenCalled();
    });
});
