/**
 * Service worker module: open positions on the chain's Lending pallet.
 */
import type { LendingSide } from '../shared/lending';
import { RAO_PER_TAO } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';
import type { LendingPosition } from '../shared/types';
import { fetchAlphaPrices } from './balance';
import { getChainHandle, RPC_METHODS, type ChainHandle } from './chain';
import { PALLETS, RUNTIME_APIS, RUNTIME_API_METHODS, STORAGE } from './chain/pallets';
import { mapWithConcurrency } from './concurrency';

/** The node limits the storage work of a connection, which the balances and stakes are read on too. */
const ACCOUNT_READ_CONCURRENCY = 3;

const METHODS = RUNTIME_API_METHODS.LendingRuntimeApi;

interface RawShort {
    netuid: number;
    position: { collateral: bigint; proceeds: bigint };
    /** The alpha it owes, at the spot price. */
    notional: bigint;
}

interface RawLong {
    netuid: number;
    /** `collateral` holds the alpha a buying long bought too, all of it taken out of the holder's stake. */
    position: { collateral: bigint; lifted_tao: bigint };
}

interface Reads {
    chain: ChainHandle;
    /** One block for every read: a short and the root stake locked behind it are two of them. */
    blockHash: string;
    prices: () => Promise<Record<string, number>>;
}

/** The runtime's name of each side, with what reads its positions. */
const READERS: Record<string, (reads: Reads, address: string) => Promise<LendingPosition[]>> = {
    Short: readShorts,
    BuyLong: (reads, address) => readLongs(reads, address, 'long', METHODS.buyLongsOf),
    Long: (reads, address) => readLongs(reads, address, 'borrow', METHODS.longsOf),
};

async function readShorts({ chain, blockHash }: Reads, address: string): Promise<LendingPosition[]> {
    const shorts = (await chain.runtimeCall(
        RUNTIME_APIS.LendingRuntimeApi,
        METHODS.positionsOf,
        [address],
        blockHash,
    )) as RawShort[];
    if (shorts.length === 0) return [];
    const locks = (await chain.batchGetStorage(
        PALLETS.Lending,
        STORAGE.Lending.ShortRootCollateral,
        shorts.map(({ netuid }) => [netuid, address]),
        blockHash,
    )) as Array<{ locked: bigint } | undefined>;
    return shorts.map(({ netuid, position, notional }, i) => {
        // The chain never asks more than the collateral.
        const equity = position.collateral + position.proceeds - notional;
        const locked = locks[i]?.locked ?? 0n;
        return {
            side: 'short',
            netuid,
            taoValue: Number((equity > 0n ? equity : 0n) - locked) / RAO_PER_TAO,
            rootBacked: locked > 0n,
        };
    });
}

async function readLongs(
    { chain, blockHash, prices }: Reads,
    address: string,
    side: LendingSide,
    method: string,
): Promise<LendingPosition[]> {
    const longs = (await chain.runtimeCall(RUNTIME_APIS.LendingRuntimeApi, method, [address], blockHash)) as RawLong[];
    const priceOf = await prices();
    return longs.map(({ netuid, position }) => {
        const price = priceOf[String(netuid)];
        const equity = Number(position.collateral) * price - Number(position.lifted_tao);
        return {
            side,
            netuid,
            taoValue: price === undefined ? null : Math.max(equity, 0) / RAO_PER_TAO,
            rootBacked: false,
        };
    });
}

async function readPositions(reads: Reads, address: string, sides: Set<string>): Promise<LendingPosition[]> {
    const read = await Promise.all(
        [...sides].map((side) => {
            const reader = READERS[side];
            if (!reader) throw new Error(`Unknown lending side: ${side}`);
            return reader(reads, address);
        }),
    );
    return read.flat().sort((a, b) => a.netuid - b.netuid);
}

/** Every open lending position of each address, null where they could not be read. */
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
        const holders = addresses
            .map((address, i) => ({ address, sides: new Set((held[i] ?? []).map(([side]) => side.type)) }))
            .filter(({ sides }) => sides.size > 0);
        if (holders.length === 0) return positions;

        const blockHash = (await chain.request(RPC_METHODS.chain_getBlockHash, [])) as string;
        let prices: Promise<Record<string, number>> | undefined;
        const reads: Reads = { chain, blockHash, prices: () => (prices ??= fetchAlphaPrices(rpcEndpoint)) };
        const read = await mapWithConcurrency(holders, ACCOUNT_READ_CONCURRENCY, ({ address, sides }) =>
            readPositions(reads, address, sides),
        );
        read.forEach((result, i) => {
            positions[holders[i].address] = result.status === 'fulfilled' ? result.value : null;
        });
        return positions;
    } catch (err) {
        debug('[lending]', 'fetch lending positions failed', errDetail(err));
        return Object.fromEntries(addresses.map((a) => [a, null]));
    }
}
