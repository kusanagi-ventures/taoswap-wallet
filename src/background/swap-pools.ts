/**
 * What a swap returns, computed in the wallet. Asked to simulate it, the node would learn the subnet and the amount of an
 * order that MEV Shield hides from it: it hands over every pool instead, and the maths of its `sim_swap` run here.
 */
import { POOL_FEE_SCALE, ROOT_SUBNET } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';
import type { SimulateSwapPayload, SimulateSwapResult } from '../shared/messages';
import { type ChainHandle, getChainHandle, PALLETS, RUNTIME_API_METHODS, RUNTIME_APIS, STORAGE } from './chain';
import { RPC_METHODS } from './chain/consts';

export interface Pool {
    taoRao: bigint;
    alphaRao: bigint;
    /** The weight of the TAO side, the alpha side holding the rest. */
    taoWeight: number;
    /** The share of what comes in, out of `POOL_FEE_SCALE`. */
    feeRate: number;
    /** Trading has started on the subnet. */
    open: boolean;
}

const WEIGHT_SCALE = 1e18;
const DEFAULT_WEIGHT = 5e17;
const DEFAULT_FEE_RATE = 33;
/** The runtime refuses a swap from a side under `SwapMinimumReserve`, or past `MAX_SWAP_INPUT_RESERVE_MULTIPLIER` times the
 *  reserve it adds to. */
const MINIMUM_RESERVE_RAO = 1_000_000n;
const MAX_INPUT_PER_RESERVE = 1_000n;

/** What `amountRao` returns from the pool, its fee taken first; zero where the runtime refuses the swap. The `min_price`
 *  where the runtime stops a sale is left out: a Finney pool is only sold down to it by over twenty times its alpha. */
export function swapOutput(pool: Pool, amountRao: bigint, direction: SimulateSwapPayload['direction']): bigint {
    const { taoRao, alphaRao, taoWeight } = pool;
    const [reserveIn, reserveOut, weightIn] =
        direction === 'tao_to_alpha' ? [taoRao, alphaRao, taoWeight] : [alphaRao, taoRao, 1 - taoWeight];
    const net = amountRao - (amountRao * BigInt(pool.feeRate)) / POOL_FEE_SCALE;
    if (net <= 0n || net > reserveIn * MAX_INPUT_PER_RESERVE || reserveOut < MINIMUM_RESERVE_RAO) return 0n;
    // 1 - (in / (in + net)) ^ (weightIn / weightOut), written so that a small swap keeps its digits.
    const share = -Math.expm1((-weightIn / (1 - weightIn)) * Math.log1p(Number(net) / Number(reserveIn)));
    return BigInt(Math.floor(Number(reserveOut) * share));
}

/** The least amount that returns `outputRao`, searched with `swapOutput` so that both round alike. */
function swapInput(pool: Pool, outputRao: bigint, direction: SimulateSwapPayload['direction']): bigint {
    const reserveIn = direction === 'tao_to_alpha' ? pool.taoRao : pool.alphaRao;
    let [short, enough] = [0n, reserveIn * MAX_INPUT_PER_RESERVE];
    if (outputRao <= 0n || swapOutput(pool, enough, direction) < outputRao) return 0n;
    while (enough - short > 1n) {
        const middle = (short + enough) / 2n;
        if (swapOutput(pool, middle, direction) < outputRao) short = middle;
        else enough = middle;
    }
    return enough;
}

/** A swap as the runtime runs it: what goes in, what comes out, and the pool's price on either side of it. */
export function quoteSwap(
    pool: Pool,
    { amountRao, direction, feePaid, exactOutput }: Omit<SimulateSwapPayload, 'netuid'>,
): SimulateSwapResult {
    const charged = feePaid ? { ...pool, feeRate: 0 } : pool;
    const input = exactOutput ? swapInput(charged, BigInt(amountRao), direction) : BigInt(amountRao);
    const output = swapOutput(charged, input, direction);
    const net = input - (input * BigInt(charged.feeRate)) / POOL_FEE_SCALE;
    const buys = direction === 'tao_to_alpha';
    const priceOf = (taoRao: bigint, alphaRao: bigint) =>
        ((1 - pool.taoWeight) / pool.taoWeight) * (Number(taoRao) / Number(alphaRao));
    const priceAfter = buys
        ? priceOf(pool.taoRao + net, pool.alphaRao - output)
        : priceOf(pool.taoRao - output, pool.alphaRao + net);
    return {
        taoAmountRao: (buys ? input : output).toString(),
        alphaAmountRao: (buys ? output : input).toString(),
        price: priceOf(pool.taoRao, pool.alphaRao),
        priceAfter: output > 0n ? priceAfter : null,
        feeRate: charged.feeRate,
        taoReserveRao: pool.taoRao.toString(),
        alphaReserveRao: pool.alphaRao.toString(),
    };
}

let latest: { endpoint: string; blockHash: string; pools: Promise<Map<number, Pool>> } | null = null;

/** The pool of every subnet at the head of the chain, read once per block. */
export async function fetchPools(endpoint: string): Promise<Map<number, Pool>> {
    const chain = await getChainHandle(endpoint);
    const blockHash = (await chain.request(RPC_METHODS.chain_getBlockHash, [])) as string;
    if (latest?.endpoint === endpoint && latest.blockHash === blockHash) return latest.pools;
    const read = { endpoint, blockHash, pools: readPools(chain, blockHash) };
    latest = read;
    try {
        return await read.pools;
    } catch (err) {
        if (latest === read) latest = null;
        throw err;
    }
}

async function readPools(chain: ChainHandle, blockHash: string): Promise<Map<number, Pool>> {
    const prices = (await chain.runtimeCall(
        RUNTIME_APIS.SwapRuntimeApi,
        RUNTIME_API_METHODS.SwapRuntimeApi.currentAlphaPriceAll,
        [],
        blockHash,
    )) as { netuid: number }[];
    const netuids = prices.map(({ netuid }) => netuid).filter((netuid) => netuid !== ROOT_SUBNET.netuid);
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
        readDefaultFeeRate(chain, blockHash),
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

/** What a subnet without a rate of its own pays: a store since runtime 601, a constant before. */
async function readDefaultFeeRate(chain: ChainHandle, blockHash: string): Promise<number> {
    const entry = [PALLETS.Swap, STORAGE.Swap.DefaultFeeRateStore] as const;
    try {
        chain.buildStorageKey(...entry);
    } catch (err) {
        debug('[swap-pools]', 'this runtime has no default fee store', errDetail(err));
        return DEFAULT_FEE_RATE;
    }
    return (await chain.getStorage(...entry, undefined, blockHash)) as number;
}
