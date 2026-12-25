/** What a partial sale leaves under the chain's minimum goes with it: `clear_small_nomination_if_required`, runtime 602. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_POOL_FEE_RATE, MAX_U64 } from '../../shared/constants';
import recorded from '../__fixtures__/runtime-swaps.json';
import type { ChainHandle } from '../chain';
import { buildCall } from '../chain/call';
import { decodeCallRecursive } from '../chain/call-decoder';
import { parseMetadataHex } from '../chain/metadata';
import type { Pool } from '../swap-pools';

const reads = vi.hoisted(() => ({
    getChainHandle: vi.fn(),
    invalidateStakePositions: vi.fn(),
    fetchStakePositions: vi.fn(),
    fetchStakeAvailability: vi.fn(),
    fetchPools: vi.fn(),
}));
vi.mock('../chain', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getChainHandle: reads.getChainHandle,
}));
vi.mock('../balance', () => ({
    invalidateStakePositions: reads.invalidateStakePositions,
    fetchStakePositions: reads.fetchStakePositions,
}));
vi.mock('../lock-state', () => ({ fetchStakeAvailability: reads.fetchStakeAvailability }));
vi.mock('../swap-pools', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    fetchPools: reads.fetchPools,
}));

const { readLockedSales, readSweptRests, sweptRest } = await import('../swept-rest');

const RPC = 'wss://node';
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const VALIDATOR = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const OTHER_VALIDATOR = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
/**
 * Of Alice and Bob, by the pallet's formulas: blake2_256 of `modlpy/utilisuba`, the sorted signatories, the threshold;
 * the safe ones, the first blake2_256 of `subtensor/safe-multisig/v1`, the same and a count that no public key encodes.
 */
const MULTISIG: Record<string, string> = {
    as_multi_threshold_1: '5DnowFkXHuvv5PwXAedoneD7SKmci7WRkfpS2izURzCrBCxj',
    as_multi: '5F3QVbS78a4aTYLiRAD8N3czjqVoNyV42L19CXyhqUMCh4Ch',
    as_multi_threshold_1_safe: '5CwbCi18v5naaYEimRaCw5rEvpjm2MkZ3tt7FZTmwh36HR6K',
    as_multi_safe: '5C8J5M1L7YUtHQsB7ESTx1Y9oNbSBJ1JS47frxojzQmwiVzz',
};
const MINIMUM = 20_000_000n;
const TAO = 1_000_000_000n;

describe('the rest of a stake after a sale', () => {
    const sale = {
        stakeRao: 5_000_000_000n,
        soldRao: 4_500_000_000n,
        priceAfter: 0.04,
        feeRate: DEFAULT_POOL_FEE_RATE,
        minimumRao: MINIMUM,
        ownsValidator: false,
    };
    const leaves = (rest: bigint) => ({ priceAfter: 0.0399, soldRao: sale.stakeRao - rest });

    it.each([
        ['under the minimum goes with it', { priceAfter: 0.0399 }, 500_000_000n],
        ['at the minimum stays', { priceAfter: 0.04 }, 0n],
        ['over the minimum stays', { priceAfter: 0.0401 }, 0n],
        ['stays with a validator of its owner', { priceAfter: 0.0399, ownsValidator: true }, 0n],
        ['is nothing once all of it is sold', { priceAfter: 0.0399, soldRao: 5_000_000_000n }, 0n],
        ['is nothing when more than all of it is sold', { priceAfter: 0.0399, soldRao: BigInt(MAX_U64) }, 0n],
        ['stays when it would not sell for a rao', leaves(25n), 0n],
        ['goes when too small to pay a fee', leaves(1_985n), 1_985n],
        ['stays when its fee would not sell for a rao', leaves(51_633n), 0n],
        ['goes once its fee sells for a rao', leaves(51_634n), 51_634n],
        [
            'stays as it did in extrinsic 9782277-22 of Finney',
            { stakeRao: 1_228_945_852n, soldRao: 1_228_899_986n, priceAfter: 0.023790618 },
            0n,
        ],
    ])('%s', (_, change, swept) => {
        expect(sweptRest({ ...sale, ...change })).toBe(swept);
    });

    it.each([
        ['a rao under the minimum goes with it', 19_999_999n, 19_999_999n],
        ['at the minimum stays', 20_000_000n, 0n],
        ['a rao over it stays', 20_000_001n, 0n],
    ])('on root %s', (_, rest, swept) => {
        expect(sweptRest({ ...sale, priceAfter: 1, soldRao: sale.stakeRao - rest })).toBe(swept);
    });
});

const runtime = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-602.scale.gz', import.meta.url)))),
);
const pools = new Map<number, Pool>(
    Object.entries(recorded.pools).map(([netuid, { taoRao, alphaRao, quote, feeRate }]) => [
        Number(netuid),
        {
            taoRao: BigInt(taoRao),
            alphaRao: BigInt(alphaRao),
            taoWeight: Number(quote) / 1e18,
            feeRate,
            open: true,
        },
    ]),
);

interface Call {
    type: string;
    value: { type: string; value: unknown };
}
const call = (pallet: string, method: string, args: unknown): Call => ({
    type: pallet,
    value: { type: method, value: args },
});
const id = (value: string) => ({ type: 'Id', value });
const staking = (method: string, args: object) =>
    call('SubtensorModule', method, { hotkey: VALIDATOR, netuid: 64, ...args });
/** Sells of 5 alpha on SN64, near 0.0552 TAO each. */
const sells = (amount_unstaked: bigint, args: object = {}) =>
    staking('remove_stake_limit', { amount_unstaked, limit_price: 1n, allow_partial: false, ...args });
const LEAVES_LITTLE = sells(4_700_000_000n);
const OTHER_LEAVES_LITTLE = sells(4_700_000_000n, { hotkey: OTHER_VALIDATOR });
const SELLS_ALL = staking('remove_stake_full_limit', { limit_price: undefined });
const LEAVES_ENOUGH = sells(4_500_000_000n);
const batch = (...calls: Call[]) => call('Utility', 'batch_all', { calls });
const proxied = (inner: Call, real = id(BOB)) =>
    call('Proxy', 'proxy', { real, force_proxy_type: undefined, call: inner });
const announced = (inner: Call, real = id(BOB)) =>
    call('Proxy', 'proxy_announced', { delegate: id(BOB), real, force_proxy_type: undefined, call: inner });
const pays = call('Balances', 'transfer_keep_alive', { dest: id(BOB), value: 1n });
const hex = ({ type, value }: Call) => toHex(buildCall(runtime, type, value.type, value.value));
const read = (signed: Call, account = ALICE) => readSweptRests(RPC, account, { callDataHex: hex(signed) });

const rest = (amountRao: string, netuid = 64) => ({ netuid, amountRao, minimumRao: String(MINIMUM) });

/** The owner of each validator, absent for one that nobody registered. */
const ownedBy = (owners: Record<string, string>) =>
    vi
        .mocked(chain.batchGetStorage)
        .mockImplementation(async (_pallet, _entry, keys) => keys.map(([hotkey]) => owners[hotkey as string]));
let chain: ChainHandle;
beforeEach(() => {
    vi.clearAllMocks();
    chain = {
        decodeCallRecursive: (callDataHex: string) => decodeCallRecursive(runtime, callDataHex),
        getConstant: vi.fn(() => 2_000_000n),
        getStorage: vi.fn(async () => 10_000_000n),
        batchGetStorage: vi.fn(),
    } as unknown as ChainHandle;
    reads.getChainHandle.mockResolvedValue(chain);
    reads.fetchPools.mockResolvedValue(pools);
    reads.fetchStakePositions.mockResolvedValue([
        { netuid: 64, hotkey: VALIDATOR, alphaAmountRao: '5000000000' },
        { netuid: 64, hotkey: OTHER_VALIDATOR, alphaAmountRao: '5000000000' },
        { netuid: 104, hotkey: VALIDATOR, alphaAmountRao: '5000000000' },
        { netuid: 0, hotkey: VALIDATOR, alphaAmountRao: '5000000000' },
    ]);
    reads.fetchStakeAvailability.mockResolvedValue({
        0: { totalRao: '5000000000', lockedRao: '0', availableRao: '5000000000' },
        64: { totalRao: '10000000000', lockedRao: '0', availableRao: '10000000000' },
        104: { totalRao: '5000000000', lockedRao: '0', availableRao: '5000000000' },
    });
    ownedBy({ [VALIDATOR]: BOB, [OTHER_VALIDATOR]: BOB });
});

describe('the stake a lock holds of a sale', () => {
    const readLocked = (signed: Call) => readLockedSales(RPC, ALICE, hex(signed));
    const locks = (held: Record<number, [locked: string, available: string]>) =>
        reads.fetchStakeAvailability.mockResolvedValue(
            Object.fromEntries(
                Object.entries(held).map(([netuid, [lockedRao, availableRao]]) => [
                    netuid,
                    { totalRao: '10', lockedRao, availableRao },
                ]),
            ),
        );
    const ofMultisig = call('Multisig', 'as_multi_threshold_1', { other_signatories: [BOB], call: LEAVES_LITTLE });

    it.each([
        ['one sale', LEAVES_LITTLE, ALICE],
        ['a whole one', SELLS_ALL, ALICE],
        ['two of a batch', batch(pays, LEAVES_LITTLE, OTHER_LEAVES_LITTLE), ALICE],
        ['one through a proxy', proxied(LEAVES_LITTLE), BOB],
        ['one of a multisig', ofMultisig, MULTISIG.as_multi_threshold_1],
    ])('is read for the account that sells: %s', async (_, signed, account) => {
        locks({ 64: ['4', '6'] });
        await expect(readLocked(signed)).resolves.toEqual([{ netuid: 64, isWhole: false }]);
        locks({ 64: ['10', '0'] });
        await expect(readLocked(signed)).resolves.toEqual([{ netuid: 64, isWhole: true }]);
        locks({ 64: ['0', '10'], 104: ['10', '0'] });
        await expect(readLocked(signed)).resolves.toEqual([]);
        expect(reads.fetchStakeAvailability.mock.calls).toEqual(
            Array(3).fill([RPC, account, { requireRuntime: true }]),
        );
    });

    it.each([
        ['a purchase there', staking('add_stake_limit', { amount_staked: 1n, limit_price: 1n, allow_partial: false })],
        ['a call that may be anything', call('Utility', 'as_derivative', { index: 0, call: pays })],
    ])('is told of a sale that follows %s, which may free some of it', async (_, before) => {
        locks({ 64: ['10', '0'] });
        await expect(readLocked(batch(before, LEAVES_LITTLE))).resolves.toEqual([{ netuid: 64, isWhole: false }]);
    });

    it('is told of each subnet a call sells on', async () => {
        locks({ 64: ['4', '6'], 104: ['10', '0'] });
        await expect(readLocked(batch(LEAVES_LITTLE, sells(1n, { netuid: 104 })))).resolves.toEqual([
            { netuid: 64, isWhole: false },
            { netuid: 104, isWhole: true },
        ]);
    });

    it('is asked of no node for a call that sells nothing, and unknown when none answers', async () => {
        await expect(readLocked(pays)).resolves.toEqual([]);
        expect(reads.fetchStakeAvailability).not.toHaveBeenCalled();
        reads.fetchStakeAvailability.mockRejectedValue(new Error('node away'));
        await expect(readLocked(LEAVES_LITTLE)).rejects.toThrow('node away');
    });
});

describe('what a call sells with a partial sale', () => {
    it.each<[string, Call, string]>([
        ['alone', LEAVES_LITTLE, ALICE],
        ['without a limit', staking('remove_stake', { amount_unstaked: 4_700_000_000n }), ALICE],
        ['through a proxy, out of the stake of the account it acts for', proxied(LEAVES_LITTLE, id(ALICE)), BOB],
        ['through an announced proxy', announced(LEAVES_LITTLE, id(ALICE)), BOB],
        ['beside a payment', batch(pays, LEAVES_LITTLE), ALICE],
        ['after a trade on another subnet', batch(sells(1n, { netuid: 104 }), LEAVES_LITTLE), ALICE],
    ])('is the rest under the minimum: %s', async (_, signed, account) => {
        ownedBy({ [VALIDATOR]: OTHER_VALIDATOR, [OTHER_VALIDATOR]: OTHER_VALIDATOR });
        await expect(read(signed, account)).resolves.toEqual([rest('300000000')]);
        expect(reads.fetchStakePositions.mock.calls).toEqual([[ALICE, RPC]]);
    });

    const opening = { threshold: 2, maybe_timepoint: undefined, max_weight: { ref_time: 0n, proof_size: 0n } };
    it.each([
        ['as_multi', opening],
        ['as_multi_threshold_1', {}],
        ['as_multi_safe', opening],
        ['as_multi_threshold_1_safe', {}],
    ])('is that of the multisig whose operation a signatory signs: %s', async (method, args) => {
        const signed = call('Multisig', method, { other_signatories: [BOB], call: LEAVES_LITTLE, ...args });
        await expect(read(signed)).resolves.toEqual([rest('300000000')]);
        expect(reads.fetchStakePositions.mock.calls).toEqual([[MULTISIG[method], RPC]]);
    });

    it('is told by the sale a form is about to build', async () => {
        const sale = { hotkey: VALIDATOR, netuid: 64, amountRao: '4700000000', limitPriceRao: '50000000' };
        await expect(readSweptRests(RPC, ALICE, sale)).resolves.toEqual([rest('300000000')]);
        await expect(readSweptRests(RPC, ALICE, { ...sale, amountRao: '4500000000' })).resolves.toEqual([]);
    });

    it('is counted in TAO on root, whose stake is worth its amount', async () => {
        const sold = (amount_unstaked: bigint) => staking('remove_stake', { netuid: 0, amount_unstaked });
        await expect(read(sold(4_980_000_001n))).resolves.toEqual([rest('19999999', 0)]);
        await expect(read(sold(4_980_000_000n))).resolves.toEqual([]);
    });

    it.each([
        [DEFAULT_POOL_FEE_RATE, []],
        [2 * DEFAULT_POOL_FEE_RATE, [rest('30000')]],
        [0, [rest('30000')]],
    ])('pays the fee of its subnet: %i', async (feeRate, swept) => {
        reads.fetchPools.mockResolvedValue(new Map([[64, { ...pools.get(64)!, feeRate }]]));
        await expect(read(sells(4_999_970_000n))).resolves.toEqual(swept);
    });

    it('follows the minimum the chain sets', async () => {
        vi.mocked(chain.getStorage).mockResolvedValue(50_000_000n);
        await expect(read(LEAVES_ENOUGH)).resolves.toEqual([{ ...rest('500000000'), minimumRao: '100000000' }]);
    });

    it('names every rest of a batch', async () => {
        const both = batch(LEAVES_LITTLE, sells(4_999_000_000n, { netuid: 104 }));
        await expect(read(both)).resolves.toEqual([rest('300000000'), rest('1000000', 104)]);
    });

    it('is told of several sales on a subnet, each as the former leave the stakes', async () => {
        const said = (...sales: Call[]) => read(batch(...sales)).then((rests) => rests.map((held) => held.amountRao));
        await expect(said(LEAVES_LITTLE, OTHER_LEAVES_LITTLE)).resolves.toEqual(['300000000', '300000000']);
        await expect(said(SELLS_ALL, OTHER_LEAVES_LITTLE)).resolves.toEqual(['300000000']);
        const everything = staking('remove_stake', { amount_unstaked: BigInt(MAX_U64) });
        await expect(said(everything, OTHER_LEAVES_LITTLE)).resolves.toEqual(['300000000']);
        await expect(said(sells(2_000_000_000n), sells(2_700_000_000n))).resolves.toEqual(['300000000']);
        await expect(said(LEAVES_LITTLE, sells(100_000_000n))).resolves.toEqual(['300000000']);
    });

    it('is told at the price that the former sales leave', async () => {
        reads.fetchPools.mockResolvedValue(
            new Map([[64, { taoRao: TAO, alphaRao: 10n * TAO, taoWeight: 0.5, feeRate: 0, open: true }]]),
        );
        // The 0.3 alpha it leaves are worth 0.0219 TAO after it alone, and 0.0172 TAO after the other one too.
        const sale = sells(1_700_000_000n, { hotkey: OTHER_VALIDATOR });
        reads.fetchStakePositions.mockResolvedValue([
            { netuid: 64, hotkey: VALIDATOR, alphaAmountRao: '5000000000' },
            { netuid: 64, hotkey: OTHER_VALIDATOR, alphaAmountRao: '2000000000' },
        ]);
        await expect(read(sale)).resolves.toEqual([]);
        await expect(read(batch(sells(1_500_000_000n), sale))).resolves.toEqual([rest('300000000')]);
    });

    it.each([
        ['past its limit', sells(1_000_000_000n, { limit_price: 60_000_000n })],
        ['of more than the stake with a limit', sells(5_000_000_001n)],
        ['of more than a lock leaves free', proxied(sells(4_000_000_000n))],
    ])('is left unsaid of the sales that follow one %s on their subnet', async (_, refused) => {
        const { 64: free } = await reads.fetchStakeAvailability();
        reads.fetchStakeAvailability.mockImplementation(async (_rpc: string, account: string) => ({
            64: { ...free, availableRao: account === BOB ? '3999999999' : '20000000000' },
            104: free,
        }));
        await expect(read(batch(refused, OTHER_LEAVES_LITTLE))).resolves.toEqual([]);
        const elsewhere = sells(4_999_000_000n, { netuid: 104 });
        await expect(read(batch(refused, elsewhere))).resolves.toEqual([rest('1000000', 104)]);
    });

    it.each<[string, Call]>([
        ['enough stays', LEAVES_ENOUGH],
        ['all of it is sold', sells(5_000_000_000n)],
        ['all of it is sold, whatever it is', sells(BigInt(MAX_U64))],
        ['the call names the whole stake', SELLS_ALL],
        ['the price would pass the limit', sells(4_700_000_000n, { limit_price: 60_000_000n })],
        ['the account holds nothing there', sells(4_700_000_000n, { netuid: 16 })],
        [
            'the stake moves instead of being sold',
            call('SubtensorModule', 'move_stake', {
                origin_hotkey: VALIDATOR,
                destination_hotkey: OTHER_VALIDATOR,
                origin_netuid: 64,
                destination_netuid: 64,
                alpha_amount: 4_700_000_000n,
            }),
        ],
        [
            'the stake is swapped instead of being sold',
            call('SubtensorModule', 'swap_stake', {
                hotkey: VALIDATOR,
                origin_netuid: 64,
                destination_netuid: 104,
                alpha_amount: 4_700_000_000n,
            }),
        ],
        [
            'an earlier call changes the same stake',
            batch(staking('add_stake', { amount_staked: 1_000_000_000n }), LEAVES_LITTLE),
        ],
        [
            'an earlier call may change any stake',
            batch(call('SubtensorModule', 'unstake_all', { hotkey: OTHER_VALIDATOR }), LEAVES_LITTLE),
        ],
    ])('is nothing when %s', async (_, signed) => {
        await expect(read(signed)).resolves.toEqual([]);
    });

    it('is nothing with a validator the account owns, but not with one that nobody does', async () => {
        ownedBy({ [VALIDATOR]: ALICE });
        await expect(read(LEAVES_LITTLE)).resolves.toEqual([]);
        await expect(read(OTHER_LEAVES_LITTLE)).resolves.toEqual([rest('300000000')]);
    });

    it('is nothing when a lock holds a part of the stake', async () => {
        reads.fetchStakeAvailability.mockResolvedValue({
            64: { totalRao: '10000000000', lockedRao: '5000000001', availableRao: '4999999999' },
        });
        await expect(read(LEAVES_LITTLE)).resolves.toEqual([]);
    });

    it.each([
        ['pools', () => reads.fetchPools],
        ['positions', () => reads.fetchStakePositions],
        ['locks', () => reads.fetchStakeAvailability],
        ['owners', () => vi.mocked(chain.batchGetStorage)],
        ['minimum', () => vi.mocked(chain.getStorage)],
    ])('is unknown when the %s cannot be read', async (_, asked) => {
        asked().mockRejectedValue(new Error('node away'));
        await expect(read(LEAVES_LITTLE)).rejects.toThrow('node away');
    });

    it('is unknown when the positions are', async () => {
        reads.fetchStakePositions.mockResolvedValue(null);
        await expect(read(LEAVES_LITTLE)).rejects.toThrow();
    });

    it('is told from the stakes of the moment, not from those kept', async () => {
        await read(LEAVES_LITTLE);
        expect(reads.invalidateStakePositions.mock.calls).toEqual([[ALICE, RPC]]);
        const [dropped] = reads.invalidateStakePositions.mock.invocationCallOrder;
        expect(dropped).toBeLessThan(reads.fetchStakePositions.mock.invocationCallOrder[0]);
    });

    it('is read without telling the node which stake is sold', async () => {
        await read(LEAVES_LITTLE);
        await read(sells(1n, { netuid: 104 }));
        for (const asked of [
            reads.fetchStakePositions,
            reads.fetchStakeAvailability,
            vi.mocked(chain.batchGetStorage),
            vi.mocked(chain.getStorage),
        ]) {
            expect(asked.mock.calls).toHaveLength(2);
            expect(asked.mock.calls[1]).toEqual(asked.mock.calls[0]);
        }
    });

    it.each([
        ['another call', pays],
        ['a whole sale', SELLS_ALL],
    ])('is nothing for %s alone, without a read', async (_, signed) => {
        await expect(read(signed)).resolves.toEqual([]);
        expect(reads.fetchPools).not.toHaveBeenCalled();
        expect(reads.fetchStakePositions).not.toHaveBeenCalled();
    });
});
