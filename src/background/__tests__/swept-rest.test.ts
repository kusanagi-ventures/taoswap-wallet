/** What a partial sale leaves under the chain's minimum goes with it: `clear_small_nomination_if_required`, runtime 602. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_U64 } from '../../shared/constants';
import recorded from '../__fixtures__/runtime-swaps.json';
import type { ChainHandle } from '../chain';
import { buildCall } from '../chain/call';
import { decodeCallRecursive } from '../chain/call-decoder';
import { parseMetadataHex } from '../chain/metadata';
import type { Pool } from '../swap-pools';

const reads = vi.hoisted(() => ({
    getChainHandle: vi.fn(),
    fetchStakePositions: vi.fn(),
    fetchStakeAvailability: vi.fn(),
    getHotkeyOwners: vi.fn(),
    fetchPools: vi.fn(),
}));
vi.mock('../chain', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getChainHandle: reads.getChainHandle,
}));
vi.mock('../balance', () => ({ fetchStakePositions: reads.fetchStakePositions }));
vi.mock('../lock-state', () => ({ fetchStakeAvailability: reads.fetchStakeAvailability }));
vi.mock('../validator-data', () => ({ getHotkeyOwners: reads.getHotkeyOwners }));
vi.mock('../swap-pools', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    fetchPools: reads.fetchPools,
}));

const { readSweptRests, sweptRest } = await import('../swept-rest');

const RPC = 'wss://node';
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const VALIDATOR = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const OTHER_VALIDATOR = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
/** Of Alice and Bob, by the pallet's formula: blake2_256 of `modlpy/utilisuba`, the sorted signatories, the threshold. */
const MULTISIG: Record<string, string> = {
    as_multi_threshold_1: '5DnowFkXHuvv5PwXAedoneD7SKmci7WRkfpS2izURzCrBCxj',
    as_multi: '5F3QVbS78a4aTYLiRAD8N3czjqVoNyV42L19CXyhqUMCh4Ch',
};
const MINIMUM = 20_000_000n;

describe('the rest of a stake after a sale', () => {
    const sale = {
        stakeRao: 5_000_000_000n,
        soldRao: 4_500_000_000n,
        priceAfter: 0.04,
        minimumRao: MINIMUM,
        ownsValidator: false,
    };

    it.each([
        ['under the minimum goes with it', { priceAfter: 0.0399 }, 500_000_000n],
        ['at the minimum stays', { priceAfter: 0.04 }, 0n],
        ['over the minimum stays', { priceAfter: 0.0401 }, 0n],
        ['stays with a validator of its owner', { priceAfter: 0.0399, ownsValidator: true }, 0n],
        ['is nothing once all of it is sold', { priceAfter: 0.0399, soldRao: 5_000_000_000n }, 0n],
        ['is nothing when more than all of it is sold', { priceAfter: 0.0399, soldRao: BigInt(MAX_U64) }, 0n],
        ['stays when it would not sell for a rao', { priceAfter: 0.0399, soldRao: 4_999_999_975n }, 0n],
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
const LEAVES_ENOUGH = sells(4_500_000_000n);
const batch = (...calls: Call[]) => call('Utility', 'batch_all', { calls });
const proxied = (inner: Call, real = id(BOB)) =>
    call('Proxy', 'proxy', { real, force_proxy_type: undefined, call: inner });
const pays = call('Balances', 'transfer_keep_alive', { dest: id(BOB), value: 1n });
const hex = ({ type, value }: Call) => toHex(buildCall(runtime, type, value.type, value.value));
const read = (signed: Call, account = ALICE) => readSweptRests(RPC, account, { callDataHex: hex(signed) });

const rest = (amountRao: string, netuid = 64) => ({ netuid, amountRao, minimumRao: String(MINIMUM) });

let chain: ChainHandle;
beforeEach(() => {
    vi.clearAllMocks();
    chain = {
        decodeCallRecursive: (callDataHex: string) => decodeCallRecursive(runtime, callDataHex),
        getConstant: vi.fn(() => 2_000_000n),
        getStorage: vi.fn(async () => 10_000_000n),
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
    reads.getHotkeyOwners.mockResolvedValue({ [VALIDATOR]: BOB, [OTHER_VALIDATOR]: BOB });
});

describe('what a call sells with a partial sale', () => {
    it.each<[string, Call, string]>([
        ['alone', LEAVES_LITTLE, ALICE],
        ['without a limit', staking('remove_stake', { amount_unstaked: 4_700_000_000n }), ALICE],
        ['through a proxy, out of the stake of the account it acts for', proxied(LEAVES_LITTLE, id(ALICE)), BOB],
        ['beside a payment', batch(pays, LEAVES_LITTLE), ALICE],
        ['after a trade on another subnet', batch(sells(1n, { netuid: 104 }), LEAVES_LITTLE), ALICE],
    ])('is the rest under the minimum: %s', async (_, signed, account) => {
        reads.getHotkeyOwners.mockResolvedValue({ [VALIDATOR]: OTHER_VALIDATOR, [OTHER_VALIDATOR]: OTHER_VALIDATOR });
        await expect(read(signed, account)).resolves.toEqual([rest('300000000')]);
        expect(reads.fetchStakePositions.mock.calls).toEqual([[ALICE, RPC]]);
    });

    it.each([
        ['as_multi', { threshold: 2, maybe_timepoint: undefined, max_weight: { ref_time: 0n, proof_size: 0n } }],
        ['as_multi_threshold_1', {}],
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

    it('follows the minimum the chain sets', async () => {
        vi.mocked(chain.getStorage).mockResolvedValue(50_000_000n);
        await expect(read(LEAVES_ENOUGH)).resolves.toEqual([{ ...rest('500000000'), minimumRao: '100000000' }]);
    });

    it('names every rest of a batch', async () => {
        const both = batch(LEAVES_LITTLE, sells(4_999_000_000n, { netuid: 104 }));
        await expect(read(both)).resolves.toEqual([rest('300000000'), rest('1000000', 104)]);
    });

    it.each<[string, Call]>([
        ['enough stays', LEAVES_ENOUGH],
        ['all of it is sold', sells(5_000_000_000n)],
        ['all of it is sold, whatever it is', sells(BigInt(MAX_U64))],
        ['the call names the whole stake', staking('remove_stake_full_limit', { limit_price: undefined })],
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
            'the multisig is of the derivation this wallet does not know',
            call('Multisig', 'as_multi_threshold_1_safe', { other_signatories: [BOB], call: LEAVES_LITTLE }),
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

    it('is nothing with a validator the account owns, or one whose owner was not read', async () => {
        reads.getHotkeyOwners.mockResolvedValue({ [VALIDATOR]: ALICE, [OTHER_VALIDATOR]: BOB });
        await expect(read(LEAVES_LITTLE)).resolves.toEqual([]);
        reads.getHotkeyOwners.mockResolvedValue({ [VALIDATOR]: '', [OTHER_VALIDATOR]: '' });
        await expect(read(LEAVES_LITTLE)).resolves.toEqual([]);
    });

    it('is nothing when a lock holds a part of the stake', async () => {
        reads.fetchStakeAvailability.mockResolvedValue({
            64: { totalRao: '10000000000', lockedRao: '5000000001', availableRao: '4999999999' },
        });
        await expect(read(LEAVES_LITTLE)).resolves.toEqual([]);
    });

    it.each(['fetchPools', 'fetchStakePositions', 'fetchStakeAvailability'] as const)(
        'is unknown when %s fails',
        async (name) => {
            reads[name].mockRejectedValue(new Error('node away'));
            await expect(read(LEAVES_LITTLE)).rejects.toThrow('node away');
        },
    );

    it('is unknown when the positions are', async () => {
        reads.fetchStakePositions.mockResolvedValue(null);
        await expect(read(LEAVES_LITTLE)).rejects.toThrow();
    });

    it('is read without telling the node which stake is sold', async () => {
        await read(LEAVES_LITTLE);
        await read(sells(1n, { netuid: 104 }));
        for (const asked of [
            reads.fetchStakePositions,
            reads.fetchStakeAvailability,
            reads.getHotkeyOwners,
            vi.mocked(chain.getStorage),
        ]) {
            expect(asked.mock.calls).toHaveLength(2);
            expect(asked.mock.calls[1]).toEqual(asked.mock.calls[0]);
        }
    });

    it('is told from any other call without a read', async () => {
        await expect(read(pays)).resolves.toEqual([]);
        expect(reads.fetchPools).not.toHaveBeenCalled();
        expect(reads.fetchStakePositions).not.toHaveBeenCalled();
    });
});
