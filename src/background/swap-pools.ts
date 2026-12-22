/**
 * What a swap returns, computed in the wallet. Asked to simulate it, the node would learn the subnet and the amount of an
 * order that MEV Shield hides from it: it hands over every pool instead, and the maths of its `sim_swap` run here.
 */
import { ROOT_SUBNET } from '../shared/constants';
import type { SimulateSwapPayload } from '../shared/messages';
import { type ChainHandle, getChainHandle, PALLETS, STORAGE } from './chain';
import { RPC_METHODS } from './chain/consts';
import { getSubnetMetadataAll } from './subnet-metadata';

export interface Pool {
    taoRao: bigint;
    alphaRao: bigint;
    /** The weight of the TAO side, the alpha side holding the rest. */
    taoWeight: number;
    /** The share of what comes in, out of 65,535. */
    feeRate: number;
    /** Trading has started on the subnet. */
    open: boolean;
}

const FEE_SCALE = 65_535n;
const WEIGHT_SCALE = 1e18;
const DEFAULT_WEIGHT = 5e17;
/** `Swap::DefaultFeeRate`, which every runtime before 601 charged a subnet without a rate of its own. */
const DEFAULT_FEE_RATE = 33;
/** The runtime refuses a swap from a side under `SwapMinimumReserve`, or past `MAX_SWAP_INPUT_RESERVE_MULTIPLIER` times the
 *  reserve it adds to. */
const MINIMUM_RESERVE_RAO = 1_000_000n;
const MAX_INPUT_PER_RESERVE = 1_000n;

/** What `amountRao` returns from the pool, its fee taken first; zero where the runtime refuses the swap. The floor it stops
 *  a sale at, 0.000001 TAO per alpha, is left out: no subnet has enough alpha to sell a live pool down to it. */
export function swapOutput(pool: Pool, amountRao: bigint, direction: SimulateSwapPayload['direction']): bigint {
    const { taoRao, alphaRao, taoWeight } = pool;
    const [reserveIn, reserveOut, weightIn] =
        direction === 'tao_to_alpha' ? [taoRao, alphaRao, taoWeight] : [alphaRao, taoRao, 1 - taoWeight];
    const net = amountRao - (amountRao * BigInt(pool.feeRate)) / FEE_SCALE;
    if (reserveOut < MINIMUM_RESERVE_RAO || net > reserveIn * MAX_INPUT_PER_RESERVE) return 0n;
    // 1 - (in / (in + net)) ^ (weightIn / weightOut), written so that a small swap keeps its digits.
    const share = -Math.expm1((-weightIn / (1 - weightIn)) * Math.log1p(Number(net) / Number(reserveIn)));
    return BigInt(Math.floor(Number(reserveOut) * share));
}

let latest: { endpoint: string; blockHash: string; pools: Promise<Map<number, Pool>> } | null = null;

/** The pool of every subnet at the head of the chain, read once per block. */
export async function fetchPools(endpoint: string): Promise<Map<number, Pool>> {
    const chain = await getChainHandle(endpoint);
    const blockHash = (await chain.request(RPC_METHODS.chain_getBlockHash, [])) as string;
    if (latest?.endpoint === endpoint && latest.blockHash === blockHash) return latest.pools;
    const read = { endpoint, blockHash, pools: readPools(chain, endpoint, blockHash) };
    latest = read;
    try {
        return await read.pools;
    } catch (err) {
        if (latest === read) latest = null;
        throw err;
    }
}

async function readPools(chain: ChainHandle, endpoint: string, blockHash: string): Promise<Map<number, Pool>> {
    const netuids = (await getSubnetMetadataAll(endpoint))
        .map(({ netuid }) => netuid)
        .filter((netuid) => netuid !== ROOT_SUBNET.netuid);
    const read = (pallet: string, entry: string) =>
        chain.batchGetStorage(
            pallet,
            entry,
            netuids.map((netuid) => [netuid]),
            blockHash,
        );
    const [tao, alpha, weights, feeRates, open, defaultFeeRate] = await Promise.all([
        read(PALLETS.SubtensorModule, STORAGE.SubtensorModule.SubnetTAO) as Promise<(bigint | undefined)[]>,
        read(PALLETS.SubtensorModule, STORAGE.SubtensorModule.SubnetAlphaIn) as Promise<(bigint | undefined)[]>,
        read(PALLETS.Swap, STORAGE.Swap.SwapBalancer) as Promise<(bigint | undefined)[]>,
        read(PALLETS.Swap, STORAGE.Swap.FeeRate) as Promise<(number | undefined)[]>,
        read(PALLETS.SubtensorModule, STORAGE.SubtensorModule.SubtokenEnabled),
        chain
            .getStorage(PALLETS.Swap, STORAGE.Swap.DefaultFeeRateStore, undefined, blockHash)
            .catch(() => DEFAULT_FEE_RATE) as Promise<number>,
    ]);
    return new Map(
        netuids.map((netuid, i) => [
            netuid,
            {
                taoRao: tao[i] ?? 0n,
                alphaRao: alpha[i] ?? 0n,
                taoWeight: Number(weights[i] ?? DEFAULT_WEIGHT) / WEIGHT_SCALE,
                feeRate: feeRates[i] ?? defaultFeeRate,
                open: open[i] === true,
            },
        ]),
    );
}
