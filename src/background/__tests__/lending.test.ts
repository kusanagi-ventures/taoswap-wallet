import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { encodeAddress } from '@polkadot/util-crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import vectors from '../__fixtures__/lending_total_vectors.json';
import { parseMetadataHex } from '../chain/metadata';

const RPC = 'wss://node';
const BLOCK = `0x${'ab'.repeat(32)}`;
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const HOTKEY = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const TAO = 1_000_000_000n;

const mocks = vi.hoisted(() => ({
    chain: {
        getPalletIndex: vi.fn(),
        request: vi.fn(),
        getStorage: vi.fn(),
        batchGetStorage: vi.fn(),
        runtimeCall: vi.fn(),
    },
}));
vi.mock('../chain', async (importActual) => ({
    ...(await importActual<typeof import('../chain')>()),
    getChainHandle: vi.fn(async () => mocks.chain),
}));

import { fetchStakedTaoBatch } from '../balance';
import { fetchLendingPositions } from '../lending';

const { builder } = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-602.scale.gz', import.meta.url)))),
);

/** A close as the shared cases tell it: what the node quotes, or the pallet's refusal. */
type Quote = Record<string, bigint> | string;

interface Position {
    holder?: string;
    netuid: number;
    /** The root stake behind a short, the conviction lock on a long's alpha. */
    locked?: bigint | null;
    quote: Quote;
    proceeds?: bigint;
    collateral?: bigint;
    lifted_tao?: bigint;
    sale_value?: bigint;
    pool_tao?: bigint;
    pool_alpha?: bigint;
}

/** What the chain holds; every answer goes through the runtime's own encoding, and a read it was not given fails. */
interface Chain {
    shorts?: Position[];
    longs?: Position[];
    borrows?: Position[];
    /** TAO per alpha, all at 1 unless given. */
    prices?: Record<number, number>;
    stakes?: Record<string, Array<{ netuid: number; stake: bigint }>>;
}

/** A value of the type `codec` decodes, zero throughout, for a test to fill in. */
const blank = (codec: { dec: (bytes: Uint8Array) => unknown }, first = 0) => {
    const bytes = new Uint8Array(1024);
    bytes[0] = first;
    return codec.dec(bytes) as Record<string, object>;
};
const SOME = 1;

const answerOf = (quote: Quote) =>
    typeof quote === 'string'
        ? { success: false, value: { type: 'Module', value: { type: 'Lending', value: { type: quote } } } }
        : {
              success: true,
              value: { interest_burned: 0n, interest_alpha_sold: 0n, lifted_tao: 0n, lifted_alpha: 0n, ...quote },
          };

function answer({ shorts = [], longs = [], borrows = [], prices, stakes = {} }: Chain) {
    const sides = { Short: shorts, BuyLong: longs, Long: borrows };
    const at = (positions: Position[], address: unknown, netuid: unknown) =>
        positions.find((position) => (position.holder ?? ALICE) === address && position.netuid === netuid);
    const stored = (entry: string, keys: unknown[], codec: { dec: (bytes: Uint8Array) => unknown }) => {
        if (entry === 'HolderPositions')
            return Object.entries(sides).flatMap(([type, positions]) =>
                positions.filter(({ holder = ALICE }) => holder === keys[0]).map(({ netuid }) => [{ type }, netuid]),
            );
        const [netuid, address] = keys;
        const short = at(shorts, address, netuid);
        const long = at(longs, address, netuid);
        if (entry === 'ShortRootCollateral')
            return short?.locked ? { hotkey: HOTKEY, locked: short.locked } : undefined;
        if (entry === 'Positions') return short && { ...blank(codec), proceeds: short.proceeds ?? 0n };
        if (entry === 'BuyLongLockedCollateral')
            return long?.locked ? [HOTKEY, { locked_mass: long.locked, conviction: 0n, last_update: 0n }] : undefined;
        throw new Error(`${entry} is not to be read`);
    };
    const read = (pallet: string, entry: string, keys: unknown[]) => {
        const codec = builder.buildStorage(pallet, entry);
        codec.keys.enc(...keys);
        const value = stored(entry, keys, codec.value);
        return value && codec.value.dec(codec.value.enc(value));
    };
    mocks.chain.getStorage.mockImplementation(async (...args: [string, string, unknown[]]) => read(...args));
    mocks.chain.batchGetStorage.mockImplementation(async (pallet: string, entry: string, keys: unknown[][]) =>
        keys.map((key) => read(pallet, entry, key)),
    );

    const called = (method: string, args: unknown[], codec: { dec: (bytes: Uint8Array) => unknown }) => {
        const [address, netuid] = args;
        const long = at(longs, address, netuid);
        switch (method) {
            case 'quote_close_short':
                return answerOf(at(shorts, address, netuid)!.quote);
            case 'quote_close_buy_long':
                return answerOf(long!.quote);
            case 'buy_long_position': {
                const view = blank(codec, SOME);
                const { collateral, lifted_tao, sale_value } = long!;
                return { ...view, netuid, sale_value, position: { ...view.position, collateral, lifted_tao } };
            }
            case 'market': {
                const { pool_tao, pool_alpha } = longs.find((position) => position.netuid === args[0])!;
                return { ...blank(codec, SOME), pool_tao, pool_alpha };
            }
            case 'current_alpha_price_all':
                return Object.entries(prices ?? Object.fromEntries(longs.map((held) => [held.netuid, 1]))).map(
                    ([id, price]) => ({ netuid: Number(id), price: BigInt(price * 1e9) }),
                );
            case 'get_stake_info_for_coldkeys':
                return (args[0] as string[]).map((coldkey) => {
                    const none = { locked: 0n, emission: 0n, tao_emission: 0n, drain: 0n, is_registered: true };
                    return [
                        coldkey,
                        (stakes[coldkey] ?? []).map((held) => ({ hotkey: HOTKEY, coldkey, ...none, ...held })),
                    ];
                });
            default:
                throw new Error(`${method} is not to be called`);
        }
    };
    mocks.chain.runtimeCall.mockImplementation(async (api: string, method: string, args: unknown[]) => {
        const codec = builder.buildRuntimeCall(api, method);
        codec.args.enc(args);
        return codec.value.dec(codec.value.enc(called(method, args, codec.value)));
    });
}

const refund = (rao: bigint): Quote => ({ interest: 0n, cost: 0n, refund: rao });
const returned = (rao: bigint): Quote => ({ alpha_sold: 0n, collateral_returned: rao });
const raoOf = ({ taoValue }: { taoValue: number }) => BigInt(Math.round(taoValue * Number(TAO)));

beforeEach(() => {
    vi.clearAllMocks();
    mocks.chain.getPalletIndex.mockImplementation((name: string) => (name === 'Lending' ? 35 : -1));
    mocks.chain.request.mockImplementation(async (method: string) => method === 'chain_getBlockHash' && BLOCK);
});

describe('what closing the open positions returns', () => {
    const bigints = (row: object): Position =>
        Object.fromEntries(
            Object.entries(row).map(([name, value]) => {
                if (name === 'quote' && typeof value === 'object') return [name, bigints(value)];
                return [name, name !== 'quote' && typeof value === 'string' ? BigInt(value) : value];
            }),
        ) as unknown as Position;

    it.each(vectors.cases)('$name', async ({ shorts, longs, tao, alpha }) => {
        answer({ shorts: shorts.map(bigints), longs: longs.map(bigints) });
        const positions = (await fetchLendingPositions([ALICE], RPC))[ALICE]!;
        const closed = (side: string) => positions.filter((position) => position.side === side);
        expect(closed('short').reduce((sum, position) => sum + raoOf(position), 0n)).toBe(BigInt(tao));
        // One alpha is priced at 1 TAO.
        expect(Object.fromEntries(closed('long').map((held) => [held.netuid, String(raoOf(held))]))).toEqual(alpha);
        expect(positions).toHaveLength(shorts.length + longs.length);
        expect(positions.filter(({ rootBacked }) => rootBacked)).toHaveLength(
            shorts.filter(({ locked }) => locked).length,
        );
    });
});

describe('fetchLendingPositions', () => {
    it('reads nothing on a runtime without the pallet', async () => {
        mocks.chain.getPalletIndex.mockReturnValue(-1);
        expect(await fetchLendingPositions([ALICE, BOB], RPC)).toEqual({ [ALICE]: [], [BOB]: [] });
        expect(mocks.chain.batchGetStorage).not.toHaveBeenCalled();
    });

    it('asks one storage read for accounts that hold none', async () => {
        answer({});
        expect(await fetchLendingPositions([ALICE, BOB], RPC)).toEqual({ [ALICE]: [], [BOB]: [] });
        expect(mocks.chain.batchGetStorage).toHaveBeenCalledTimes(1);
        expect(mocks.chain.getStorage).not.toHaveBeenCalled();
        expect(mocks.chain.request).not.toHaveBeenCalled();
        expect(mocks.chain.runtimeCall).not.toHaveBeenCalled();
    });

    it("values a long's alpha as the alpha staked on its subnet", async () => {
        const alpha = 62_958_995_678_630n;
        answer({
            longs: [{ netuid: 7, quote: returned(alpha) }],
            stakes: { [ALICE]: [{ netuid: 7, stake: alpha }] },
            prices: { 7: 0.006677723 },
        });
        const staked = (await fetchStakedTaoBatch([ALICE], RPC))[ALICE];
        expect(staked).toBeGreaterThan(420);
        expect(await fetchLendingPositions([ALICE], RPC)).toEqual({
            [ALICE]: [{ side: 'long', netuid: 7, taoValue: staked, rootBacked: false }],
        });
    });

    it('does not read the prices for shorts alone', async () => {
        answer({ shorts: [{ netuid: 66, quote: refund(60n * TAO) }] });
        expect(await fetchLendingPositions([ALICE], RPC)).toEqual({
            [ALICE]: [{ side: 'short', netuid: 66, taoValue: 60, rootBacked: false }],
        });
        expect(mocks.chain.runtimeCall).toHaveBeenCalledTimes(1);
    });

    it('leaves out TAO borrowed against alpha', async () => {
        answer({ borrows: [{ netuid: 7, quote: '' }] });
        expect(await fetchLendingPositions([ALICE], RPC)).toEqual({ [ALICE]: [] });
        expect(mocks.chain.runtimeCall).not.toHaveBeenCalled();
    });

    it('reads every account at one block, over one list of prices', async () => {
        answer({
            shorts: [{ netuid: 66, locked: 2n * TAO, quote: refund(TAO) }],
            longs: [
                { netuid: 7, quote: returned(100n * TAO) },
                { netuid: 7, holder: BOB, quote: returned(200n * TAO) },
            ],
            prices: { 7: 0.02 },
        });
        const positions = await fetchLendingPositions([ALICE, BOB], RPC);
        expect(positions[ALICE]?.map(({ netuid, taoValue }) => [netuid, taoValue])).toEqual([
            [7, 2],
            [66, 1],
        ]);
        expect(positions[BOB]?.map(({ taoValue }) => taoValue)).toEqual([4]);
        const lending = mocks.chain.runtimeCall.mock.calls.filter(([api]) => api === 'LendingRuntimeApi');
        expect(new Set(lending.map((args) => args[3]))).toEqual(new Set([BLOCK]));
        expect(new Set(mocks.chain.batchGetStorage.mock.calls.slice(1).map((args) => args[3]))).toEqual(
            new Set([BLOCK]),
        );
        expect(mocks.chain.runtimeCall).toHaveBeenCalledTimes(lending.length + 1);
    });

    it('asks one read for the root stake behind every short, and one for what they sold', async () => {
        const sold = { quote: { interest: 0n, cost: 3n * TAO, refund: 0n }, proceeds: 4n * TAO };
        answer({
            shorts: [
                { netuid: 3, locked: 2n * TAO, ...sold },
                { netuid: 9, quote: refund(TAO) },
                { netuid: 12, holder: BOB, locked: 5n * TAO, ...sold, proceeds: TAO },
            ],
        });
        const positions = await fetchLendingPositions([ALICE, BOB], RPC);
        expect(positions[ALICE]?.map(({ taoValue }) => taoValue)).toEqual([0, 1]);
        expect(positions[BOB]?.map(({ taoValue }) => taoValue)).toEqual([-2]);
        expect(mocks.chain.batchGetStorage).toHaveBeenCalledTimes(3);
        expect(mocks.chain.getStorage).not.toHaveBeenCalled();
    });

    it('closes three positions at a time', async () => {
        const all = [1, 2, 3, 4, 5].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
        answer({ longs: all.map((holder) => ({ holder, netuid: 7, quote: returned(TAO) })) });
        const read = mocks.chain.runtimeCall.getMockImplementation()!;
        let running = 0;
        let most = 0;
        mocks.chain.runtimeCall.mockImplementation(async (...args: unknown[]) => {
            if (args[1] !== 'quote_close_buy_long') return read(...args);
            most = Math.max(most, ++running);
            await new Promise((resolve) => setTimeout(resolve, 1));
            running -= 1;
            return read(...args);
        });
        const positions = await fetchLendingPositions(all, RPC);
        expect(all.every((address) => positions[address]?.length === 1)).toBe(true);
        expect(most).toBe(3);
    });

    it.each([
        ['a close', 'quote_close_buy_long'],
        ['the prices', 'current_alpha_price_all'],
    ])('reports the account whose %s could not be read, and only it', async (_what, unread) => {
        answer({
            shorts: [{ netuid: 66, holder: BOB, quote: refund(TAO) }],
            longs: [
                { netuid: 7, quote: returned(TAO) },
                { netuid: 8, quote: returned(TAO) },
            ],
        });
        const read = mocks.chain.runtimeCall.getMockImplementation()!;
        mocks.chain.runtimeCall.mockImplementation(async (...args: [string, string, unknown[]]) => {
            if (args[1] === unread && args[2][1] !== 7) throw new Error('down');
            return read(...args);
        });
        const positions = await fetchLendingPositions([ALICE, BOB], RPC);
        expect(positions[ALICE]).toBeNull();
        expect(positions[BOB]).toHaveLength(1);
    });

    it('does not count a long whose subnet has no price for nothing', async () => {
        answer({ longs: [{ netuid: 8, quote: returned(TAO) }], prices: { 7: 1 } });
        expect(await fetchLendingPositions([ALICE], RPC)).toEqual({ [ALICE]: null });
    });

    it('needs no price for a long that returns nothing', async () => {
        answer({ longs: [{ netuid: 8, quote: 'DissolutionInProgress' }], prices: { 7: 1 } });
        expect((await fetchLendingPositions([ALICE], RPC))[ALICE]?.map(({ taoValue }) => taoValue)).toEqual([0]);
    });

    it('does not hide a side it does not know', async () => {
        mocks.chain.batchGetStorage.mockResolvedValue([[[{ type: 'Straddle' }, 8]]]);
        expect(await fetchLendingPositions([ALICE], RPC)).toEqual({ [ALICE]: null });
    });

    it('reports every account when the holders cannot be read', async () => {
        mocks.chain.batchGetStorage.mockRejectedValue(new Error('down'));
        expect(await fetchLendingPositions([ALICE, BOB], RPC)).toEqual({ [ALICE]: null, [BOB]: null });
    });
});
