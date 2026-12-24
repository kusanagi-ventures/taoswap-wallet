import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { encodeAddress } from '@polkadot/util-crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseMetadataHex } from '../chain/metadata';

const RPC = 'wss://node';
const BLOCK = `0x${'ab'.repeat(32)}`;
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const HOTKEY = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const TAO = 1_000_000_000n;

const mocks = vi.hoisted(() => ({
    chain: { getPalletIndex: vi.fn(), request: vi.fn(), batchGetStorage: vi.fn(), runtimeCall: vi.fn() },
    prices: vi.fn(),
}));
vi.mock('../chain', async () => ({
    getChainHandle: vi.fn(async () => mocks.chain),
    RPC_METHODS: (await vi.importActual<typeof import('../chain/consts')>('../chain/consts')).RPC_METHODS,
}));
vi.mock('../balance', () => ({ fetchAlphaPrices: mocks.prices }));

import { fetchLendingPositions } from '../lending';

const { builder } = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-602.scale.gz', import.meta.url)))),
);

/** What the chain holds, by the keys it is asked with; every answer goes through the runtime's own encoding. */
interface Chain {
    held?: Record<string, Array<[side: string, netuid: number]>>;
    locks?: Record<string, bigint>;
    runtime?: Record<string, Record<string, unknown[]>>;
}

function answer({ held = {}, locks = {}, runtime = {} }: Chain) {
    mocks.chain.batchGetStorage.mockImplementation(async (pallet: string, entry: string, keys: unknown[][]) => {
        const codec = builder.buildStorage(pallet, entry);
        return keys.map((key) => {
            codec.keys.enc(...key);
            const id = key.join();
            const value =
                entry === 'HolderPositions'
                    ? held[id]?.map(([type, netuid]) => [{ type, value: undefined }, netuid])
                    : id in locks
                      ? { hotkey: HOTKEY, locked: locks[id] }
                      : undefined;
            return value && codec.value.dec(codec.value.enc(value));
        });
    });
    mocks.chain.runtimeCall.mockImplementation(async (api: string, method: string, args: unknown[]) => {
        const codec = builder.buildRuntimeCall(api, method);
        codec.args.enc(args);
        const value = runtime[method]?.[String(args[0])];
        if (!value) throw new Error(`${method} failed`);
        return codec.value.dec(codec.value.enc(value));
    });
}

/** A position of zeros as the runtime encodes it, for a test to fill in. */
function blank(method: string) {
    const one = new Uint8Array(512);
    one[0] = 1 << 2;
    const codec = builder.buildRuntimeCall('LendingRuntimeApi', method);
    return (codec.value.dec(one) as Array<{ position: object }>)[0];
}

function short(netuid: number, collateral: bigint, proceeds: bigint, notional: bigint) {
    const view = blank('positions_of');
    return { ...view, netuid, position: { ...view.position, collateral, proceeds }, notional };
}

function long(netuid: number, collateral: bigint, lifted_tao: bigint) {
    const view = blank('longs_of');
    return { ...view, netuid, position: { ...view.position, collateral, lifted_tao } };
}

describe('fetchLendingPositions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.chain.getPalletIndex.mockImplementation((name: string) => (name === 'Lending' ? 35 : -1));
        mocks.chain.request.mockImplementation(async (method: string) => method === 'chain_getBlockHash' && BLOCK);
        mocks.prices.mockResolvedValue({ '7': 0.02 });
    });

    it('reads nothing on a runtime without the pallet', async () => {
        mocks.chain.getPalletIndex.mockReturnValue(-1);
        expect(await fetchLendingPositions([ALICE, BOB], RPC)).toEqual({ [ALICE]: [], [BOB]: [] });
        expect(mocks.chain.batchGetStorage).not.toHaveBeenCalled();
    });

    it('asks one storage read for accounts that hold none', async () => {
        answer({ held: { [BOB]: [] } });
        expect(await fetchLendingPositions([ALICE, BOB], RPC)).toEqual({ [ALICE]: [], [BOB]: [] });
        expect(mocks.chain.batchGetStorage).toHaveBeenCalledTimes(1);
        expect(mocks.chain.request).not.toHaveBeenCalled();
        expect(mocks.chain.runtimeCall).not.toHaveBeenCalled();
    });

    it('counts a short as its collateral and sale less the alpha it owes', async () => {
        answer({
            held: { [ALICE]: [['Short', 66]] },
            runtime: { positions_of: { [ALICE]: [short(66, 64n * TAO, 20n * TAO, 24n * TAO)] } },
        });
        expect(await fetchLendingPositions([ALICE], RPC)).toEqual({
            [ALICE]: [{ side: 'short', netuid: 66, taoValue: 60, rootBacked: false }],
        });
    });

    it('takes no more than the collateral from a short under water', async () => {
        answer({
            held: { [ALICE]: [['Short', 66]] },
            runtime: { positions_of: { [ALICE]: [short(66, 64n * TAO, 20n * TAO, 90n * TAO)] } },
        });
        expect((await fetchLendingPositions([ALICE], RPC))[ALICE]?.[0].taoValue).toBe(0);
    });

    it('leaves out the root stake behind each short, which the staked balance counts', async () => {
        answer({
            held: {
                [ALICE]: [
                    ['Short', 1],
                    ['Short', 2],
                    ['Short', 3],
                    ['Short', 4],
                ],
            },
            locks: { [`1,${ALICE}`]: 64n * TAO, [`2,${ALICE}`]: 50n * TAO, [`4,${ALICE}`]: 30n * TAO },
            runtime: {
                positions_of: {
                    [ALICE]: [
                        short(1, 64n * TAO, 20n * TAO, 18n * TAO),
                        short(2, 50n * TAO, 20n * TAO, 25n * TAO),
                        short(3, 40n * TAO, 20n * TAO, 20n * TAO),
                        short(4, 30n * TAO, 20n * TAO, 90n * TAO),
                    ],
                },
            },
        });
        const positions = (await fetchLendingPositions([ALICE], RPC))[ALICE];
        expect(positions?.map(({ taoValue, rootBacked }) => [taoValue, rootBacked])).toEqual([
            [2, true],
            [-5, true],
            [40, false],
            [-30, true],
        ]);
    });

    it('counts a long as its alpha at the spot price less the TAO it owes', async () => {
        answer({
            held: {
                [ALICE]: [
                    ['Long', 7],
                    ['BuyLong', 7],
                ],
            },
            runtime: {
                buy_longs_of: { [ALICE]: [long(7, 1_000n * TAO, 5n * TAO)] },
                longs_of: { [ALICE]: [long(7, 1_000n * TAO, 30n * TAO)] },
            },
        });
        expect((await fetchLendingPositions([ALICE], RPC))[ALICE]).toEqual([
            { side: 'borrow', netuid: 7, taoValue: 0, rootBacked: false },
            { side: 'long', netuid: 7, taoValue: 15, rootBacked: false },
        ]);
    });

    it('keeps a long whose subnet has no price, without a value', async () => {
        answer({
            held: { [ALICE]: [['BuyLong', 8]] },
            runtime: { buy_longs_of: { [ALICE]: [long(8, TAO, TAO)] } },
        });
        expect((await fetchLendingPositions([ALICE], RPC))[ALICE]?.[0]).toMatchObject({ netuid: 8, taoValue: null });
    });

    it('reads every account at one block, over one list of prices', async () => {
        answer({
            held: {
                [ALICE]: [
                    ['Short', 66],
                    ['BuyLong', 7],
                    ['Long', 7],
                ],
                [BOB]: [['BuyLong', 7]],
            },
            runtime: {
                positions_of: { [ALICE]: [short(66, TAO, 0n, 0n)] },
                buy_longs_of: { [ALICE]: [long(7, 100n * TAO, 0n)], [BOB]: [long(7, 200n * TAO, 0n)] },
                longs_of: { [ALICE]: [long(7, 300n * TAO, 0n)] },
            },
        });
        const positions = await fetchLendingPositions([ALICE, BOB], RPC);
        expect(positions[ALICE]?.map(({ taoValue }) => taoValue)).toEqual([2, 6, 1]);
        expect(positions[BOB]?.map(({ taoValue }) => taoValue)).toEqual([4]);
        expect(mocks.prices).toHaveBeenCalledTimes(1);
        expect(new Set(mocks.chain.runtimeCall.mock.calls.map((args) => args[3]))).toEqual(new Set([BLOCK]));
        expect(mocks.chain.batchGetStorage).toHaveBeenLastCalledWith(
            'Lending',
            'ShortRootCollateral',
            [[66, ALICE]],
            BLOCK,
        );
    });

    it('reads three accounts at a time', async () => {
        const all = [1, 2, 3, 4, 5].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
        answer({
            held: Object.fromEntries(all.map((address) => [address, [['BuyLong', 7]]])),
            runtime: { buy_longs_of: Object.fromEntries(all.map((address) => [address, [long(7, TAO, 0n)]])) },
        });
        const read = mocks.chain.runtimeCall.getMockImplementation()!;
        let running = 0;
        let most = 0;
        mocks.chain.runtimeCall.mockImplementation(async (...args: unknown[]) => {
            most = Math.max(most, ++running);
            await new Promise((resolve) => setTimeout(resolve, 1));
            running -= 1;
            return read(...args);
        });
        const positions = await fetchLendingPositions(all, RPC);
        expect(all.every((address) => positions[address]?.length === 1)).toBe(true);
        expect(most).toBe(3);
    });

    it('reports the account whose positions could not be read, and only it', async () => {
        answer({ held: { [ALICE]: [['BuyLong', 8]] } });
        expect(await fetchLendingPositions([ALICE, BOB], RPC)).toEqual({ [ALICE]: null, [BOB]: [] });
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
