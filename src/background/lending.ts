/**
 * Service worker module: what closing each open short and long of the chain's Lending pallet would return now, by the
 * node's own quotes.
 */
import { RAO_PER_TAO } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';
import type { LendingPosition } from '../shared/types';
import { fetchAllSubnetPrices, stakeValueRao } from './balance';
import { getChainHandle, RPC_METHODS, type ChainHandle } from './chain';
import { resolvePapiModuleError } from './chain/errors';
import { PALLETS, RUNTIME_APIS, RUNTIME_API_METHODS, STORAGE } from './chain/pallets';
import { mapWithConcurrency } from './concurrency';

/** The node limits the storage work of a connection, which the balances and stakes are read on too. */
const CLOSE_CONCURRENCY = 3;

const METHODS = RUNTIME_API_METHODS.LendingRuntimeApi;

interface OpenPosition {
    address: string;
    /** The runtime's own name of it. */
    side: string;
    netuid: number;
    /** Of a short, once read: the root stake it locks, and what its sale brought. */
    lockedRao: bigint;
    proceedsRao: bigint;
}

/** What the pallet answers to a close: a refusal keeps the position open. */
type Quote<T> = { success: true; value: T } | { success: false; value: { value?: unknown } };

/** Reads of the pallet about one position, all at one block. */
function readsOf(chain: ChainHandle, blockHash: string, { address, netuid }: OpenPosition) {
    return {
        ask: <T>(method: string, args: unknown[] = [address, netuid]) =>
            chain.runtimeCall(RUNTIME_APIS.LendingRuntimeApi, method, args, blockHash) as Promise<T>,
        stored: <T>(entry: string) =>
            chain.getStorage(PALLETS.Lending, entry, [netuid, address], blockHash) as Promise<T>,
    };
}

type Reads = ReturnType<typeof readsOf>;

const orZero = (rao: bigint) => (rao > 0n ? rao : 0n);

/** The TAO that closing a short adds to its holder's balances. The staked one counts the root stake it locks whole, so a
 *  short on root stake adds its gain or its loss alone. */
async function closeShort({ ask }: Reads, { lockedRao, proceedsRao }: OpenPosition): Promise<bigint> {
    const quote = await ask<Quote<{ interest: bigint; cost: bigint; refund: bigint }>>(METHODS.quoteCloseShort);
    if (!quote.success) return -lockedRao;
    const { interest, cost, refund } = quote.value;
    if (lockedRao === 0n) return refund;
    return refund + orZero(lockedRao - interest - orZero(cost - proceedsRao)) - lockedRao;
}

/** The alpha that closing a long returns. The pallet also calls insolvent a long whose holder has locked its alpha: what the
 *  chain's own end would leave of that one counts, once its loan is repaid out of the pool. */
async function closeLong({ ask, stored }: Reads, netuid: number): Promise<bigint> {
    const quote = await ask<Quote<{ collateral_returned: bigint }>>(METHODS.quoteCloseBuyLong);
    if (quote.success) return quote.value.collateral_returned;
    if (resolvePapiModuleError(quote.value.value) !== 'Lending.CloseInsolvent') return 0n;
    const lock = await stored<[string, { locked_mass: bigint }] | undefined>(STORAGE.Lending.BuyLongLockedCollateral);
    if (!lock?.[1].locked_mass) return 0n;
    const [{ position, sale_value }, { pool_tao, pool_alpha }] = await Promise.all([
        ask<{ position: { collateral: bigint; lifted_tao: bigint }; sale_value: bigint }>(METHODS.buyLongPosition),
        ask<{ pool_tao: bigint; pool_alpha: bigint }>(METHODS.market, [netuid]),
    ]);
    const { collateral, lifted_tao } = position;
    if (sale_value < lifted_tao) return 0n;
    return orZero(collateral - (pool_alpha * lifted_tao) / (pool_tao - lifted_tao) - 1n);
}

async function readPosition(
    reads: Reads,
    position: OpenPosition,
    prices: () => Promise<Map<number, number>>,
): Promise<LendingPosition> {
    const { side, netuid } = position;
    if (side === 'Short') {
        const taoRao = await closeShort(reads, position);
        return { side: 'short', netuid, taoValue: Number(taoRao) / RAO_PER_TAO, rootBacked: position.lockedRao > 0n };
    }
    if (side !== 'BuyLong') throw new Error(`Unknown lending side: ${side}`);
    const stake = await closeLong(reads, netuid);
    const valueRao = stake === 0n ? 0 : stakeValueRao({ netuid, stake }, await prices());
    if (valueRao === null) throw new Error(`No price for subnet ${netuid}`);
    return { side: 'long', netuid, taoValue: valueRao / RAO_PER_TAO, rootBacked: false };
}

/** The open shorts and longs of each address, null where one of them could not be read, since a smaller figure would pass
 *  for the whole. TAO borrowed against alpha, which Finney has switched off, is left out. */
export async function fetchLendingPositions(
    addresses: string[],
    rpcEndpoint: string,
): Promise<Record<string, LendingPosition[] | null>> {
    if (addresses.length === 0) return {};
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const positions: Record<string, LendingPosition[] | null> = Object.fromEntries(addresses.map((a) => [a, []]));
        if (chain.getPalletIndex(PALLETS.Lending) < 0) return positions;

        const held = (await chain.batchGetStorage(
            PALLETS.Lending,
            STORAGE.Lending.HolderPositions,
            addresses.map((a) => [a]),
        )) as Array<Array<[{ type: string }, number]> | undefined>;
        const open: OpenPosition[] = addresses.flatMap((address, i) =>
            (held[i] ?? [])
                .filter(([side]) => side.type !== 'Long')
                .map(([side, netuid]) => ({ address, side: side.type, netuid, lockedRao: 0n, proceedsRao: 0n })),
        );
        if (open.length === 0) return positions;

        const blockHash = (await chain.request(RPC_METHODS.chain_getBlockHash, [])) as string;
        const shorts = open.filter(({ side }) => side === 'Short');
        if (shorts.length > 0) {
            const keys = shorts.map(({ netuid, address }) => [netuid, address]);
            const [roots, sales] = await Promise.all(
                [STORAGE.Lending.ShortRootCollateral, STORAGE.Lending.Positions].map((entry) =>
                    chain.batchGetStorage(PALLETS.Lending, entry, keys, blockHash),
                ),
            );
            shorts.forEach((short, i) => {
                short.lockedRao = (roots[i] as { locked: bigint } | undefined)?.locked ?? 0n;
                short.proceedsRao = (sales[i] as { proceeds: bigint } | undefined)?.proceeds ?? 0n;
            });
        }
        let priceMap: Promise<Map<number, number>> | undefined;
        const prices = () => (priceMap ??= fetchAllSubnetPrices(rpcEndpoint));
        const read = await mapWithConcurrency(open, CLOSE_CONCURRENCY, (position) =>
            readPosition(readsOf(chain, blockHash, position), position, prices),
        );
        read.forEach((result, i) => {
            const { address } = open[i];
            if (result.status === 'fulfilled') positions[address]?.push(result.value);
            else positions[address] = null;
        });
        for (const account of Object.values(positions)) account?.sort((a, b) => a.netuid - b.netuid);
        return positions;
    } catch (err) {
        debug('[lending]', 'fetch lending positions failed', errDetail(err));
        return Object.fromEntries(addresses.map((a) => [a, null]));
    }
}
