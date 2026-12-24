import {
    SUBNET_PRICES_CURRENT_TTL_MS,
    PRICE_CACHE_KEYS,
    FINNEY_GENESIS_HASH,
    ARCHIVE_ENDPOINTS,
    DEFAULT_ARCHIVE_ENDPOINT,
} from '../shared/constants';
import {
    SUBNET_PRICE_PERIOD_BLOCKS,
    SUBNET_PRICE_PERIODS,
    SUBNET_PRICE_PERIOD_TTL_MS,
    type SubnetPricePeriod,
} from '../shared/subnet-discover';
import { debug, errDetail } from '../shared/logger';
import { PRICE_SCALE_FACTOR } from './chain-utils';
import { getChainHandle, type ChainHandle, RUNTIME_APIS, RUNTIME_API_METHODS } from './chain';
import { withArchiveConnection } from './archive-rpc';

interface CurrentPriceCache {
    fetchedAt: number;
    prices: Record<string, number>;
}

/** Every subnet's price at one block of the past. */
export interface PriceBase {
    blockNumber: number;
    prices: Record<string, number>;
}

interface HistoricalPriceCache extends PriceBase {
    fetchedAt: number;
}

export async function getCachedCurrentPrices(
    genesisHash: string,
): Promise<{ prices: Record<string, number>; stale: boolean } | null> {
    try {
        const key = PRICE_CACHE_KEYS.current(genesisHash);
        const stored = await chrome.storage.local.get(key);
        const entry = stored[key] as CurrentPriceCache | undefined;
        if (!entry) return null;
        const stale = Date.now() - entry.fetchedAt > SUBNET_PRICES_CURRENT_TTL_MS;
        return { prices: entry.prices, stale };
    } catch (err) {
        debug('[subnet-price-history]', 'getCachedCurrentPrices failed', errDetail(err));
        return null;
    }
}

export async function saveCurrentPrices(genesisHash: string, prices: Record<string, number>): Promise<void> {
    try {
        const key = PRICE_CACHE_KEYS.current(genesisHash);
        const entry: CurrentPriceCache = { fetchedAt: Date.now(), prices };
        await chrome.storage.local.set({ [key]: entry });
    } catch (err) {
        debug('[subnet-price-history]', 'saveCurrentPrices failed', errDetail(err));
    }
}

/** The saved base of a period, null once its age would pass for another period's: twice its time to live. */
export async function getCachedHistoricalPrices(
    genesisHash: string,
    period: SubnetPricePeriod,
): Promise<(PriceBase & { stale: boolean }) | null> {
    try {
        const key = PRICE_CACHE_KEYS.historical(genesisHash, period);
        const stored = await chrome.storage.local.get(key);
        const entry = stored[key] as HistoricalPriceCache | undefined;
        if (!entry) return null;
        const age = Date.now() - entry.fetchedAt;
        const ttl = SUBNET_PRICE_PERIOD_TTL_MS[period];
        return age > 2 * ttl ? null : { blockNumber: entry.blockNumber, prices: entry.prices, stale: age > ttl };
    } catch (err) {
        debug('[subnet-price-history]', 'getCachedHistoricalPrices failed', errDetail(err));
        return null;
    }
}

export async function saveHistoricalPrices(
    genesisHash: string,
    period: SubnetPricePeriod,
    prices: Record<string, number>,
    blockNumber: number,
): Promise<void> {
    try {
        const key = PRICE_CACHE_KEYS.historical(genesisHash, period);
        const entry: HistoricalPriceCache = { fetchedAt: Date.now(), blockNumber, prices };
        await chrome.storage.local.set({ [key]: entry });
    } catch (err) {
        debug('[subnet-price-history]', 'saveHistoricalPrices failed', errDetail(err));
    }
}

export async function getHistoricalPricesByPeriodWithCache(
    rpcEndpoint: string,
    genesisHash: string,
    periods: readonly SubnetPricePeriod[] = SUBNET_PRICE_PERIODS,
): Promise<Record<SubnetPricePeriod, PriceBase | null>> {
    const result = emptyBases();
    const refreshPeriods: SubnetPricePeriod[] = [];
    await Promise.all(
        periods.map(async (period) => {
            const cached = await getCachedHistoricalPrices(genesisHash, period);
            if (cached) result[period] = { blockNumber: cached.blockNumber, prices: cached.prices };
            if (!cached || cached.stale) refreshPeriods.push(period);
        }),
    );
    if (refreshPeriods.length === 0) return result;

    const fetched = await fetchHistoricalPricesForPeriods(rpcEndpoint, genesisHash, refreshPeriods);
    await Promise.all(
        refreshPeriods.map(async (period) => {
            const fresh = fetched[period];
            if (!fresh) return;
            result[period] = fresh;
            await saveHistoricalPrices(genesisHash, period, fresh.prices, fresh.blockNumber);
        }),
    );
    return result;
}

async function fetchHistoricalPricesForPeriods(
    rpcEndpoint: string,
    genesisHash: string,
    periods: readonly SubnetPricePeriod[],
): Promise<Record<SubnetPricePeriod, PriceBase | null>> {
    try {
        const isFinney = genesisHash === FINNEY_GENESIS_HASH;
        const isArchive = ARCHIVE_ENDPOINTS.has(rpcEndpoint);

        if (isFinney && !isArchive) {
            return await fetchPeriodsViaArchiveConnection(rpcEndpoint, periods);
        }
        return await fetchPeriodsViaEndpoint(rpcEndpoint, periods);
    } catch (err) {
        debug('[subnet-price-history]', 'fetchHistoricalPricesForPeriods failed', errDetail(err));
        return emptyBases();
    }
}

async function fetchPeriodsViaEndpoint(
    rpcEndpoint: string,
    periods: readonly SubnetPricePeriod[],
): Promise<Record<SubnetPricePeriod, PriceBase | null>> {
    const chain = await getChainHandle(rpcEndpoint);
    const headerResult = (await chain.request('chain_getHeader', [])) as {
        number: string;
    } | null;
    if (!headerResult?.number) return emptyBases();

    const currentBlock = parseInt(headerResult.number, 16);
    const entries = await Promise.all(
        periods.map(async (period) => [period, await fetchPeriodViaEndpoint(chain, currentBlock, period)] as const),
    );
    return { ...emptyBases(), ...Object.fromEntries(entries) };
}

async function fetchPeriodsViaArchiveConnection(
    mainRpcEndpoint: string,
    periods: readonly SubnetPricePeriod[],
): Promise<Record<SubnetPricePeriod, PriceBase | null>> {
    const chain = await getChainHandle(mainRpcEndpoint);
    const headerResult = (await chain.request('chain_getHeader', [])) as {
        number: string;
    } | null;
    if (!headerResult?.number) return emptyBases();

    const currentBlock = parseInt(headerResult.number, 16);
    return withArchiveConnection(DEFAULT_ARCHIVE_ENDPOINT, async (send) => {
        const entries = await Promise.all(
            periods.map(
                async (period) => [period, await fetchPeriodViaArchive(send, chain, currentBlock, period)] as const,
            ),
        );
        return { ...emptyBases(), ...Object.fromEntries(entries) };
    });
}

async function fetchPeriodViaEndpoint(
    chain: ChainHandle,
    currentBlock: number,
    period: SubnetPricePeriod,
): Promise<PriceBase | null> {
    try {
        const targetBlock = getTargetBlock(currentBlock, period);
        if (targetBlock === null) return null;
        const blockHash = (await chain.request('chain_getBlockHash', [targetBlock])) as string | null;
        if (!blockHash) return null;

        const decoded = (await chain.runtimeCall(
            RUNTIME_APIS.SwapRuntimeApi,
            RUNTIME_API_METHODS.SwapRuntimeApi.currentAlphaPriceAll,
            [],
            blockHash,
        )) as Array<{ netuid: number; price: bigint }> | undefined;

        const prices = decodePriceEntries(decoded);
        return prices ? { prices, blockNumber: targetBlock } : null;
    } catch (err) {
        debug('[subnet-price-history]', 'fetchPeriodViaEndpoint failed', { period, error: errDetail(err) });
        return null;
    }
}

async function fetchPeriodViaArchive(
    send: (method: string, params: unknown[]) => Promise<unknown>,
    chain: ChainHandle,
    currentBlock: number,
    period: SubnetPricePeriod,
): Promise<PriceBase | null> {
    try {
        const targetBlock = getTargetBlock(currentBlock, period);
        if (targetBlock === null) return null;
        const blockHash = (await send('chain_getBlockHash', [targetBlock])) as string | null;
        if (!blockHash) return null;

        const raw = (await send('state_call', ['SwapRuntimeApi_current_alpha_price_all', '0x', blockHash])) as
            string | null;
        if (!raw || raw === '0x') return null;

        const decoded = chain.decodeRuntimeCallResult(
            RUNTIME_APIS.SwapRuntimeApi,
            RUNTIME_API_METHODS.SwapRuntimeApi.currentAlphaPriceAll,
            raw,
        ) as Array<{ netuid: number; price: bigint }> | undefined;

        const prices = decodePriceEntries(decoded);
        return prices ? { prices, blockNumber: targetBlock } : null;
    } catch (err) {
        debug('[subnet-price-history]', 'fetchPeriodViaArchive failed', { period, error: errDetail(err) });
        return null;
    }
}

function getTargetBlock(currentBlock: number, period: SubnetPricePeriod): number | null {
    const offset = SUBNET_PRICE_PERIOD_BLOCKS[period];
    if (currentBlock < offset) {
        debug('[subnet-price-history]', 'chain too young, skipping historical', { currentBlock, period });
        return null;
    }
    return currentBlock - offset;
}

function emptyBases(): Record<SubnetPricePeriod, PriceBase | null> {
    return Object.fromEntries(SUBNET_PRICE_PERIODS.map((period) => [period, null])) as Record<
        SubnetPricePeriod,
        PriceBase | null
    >;
}

function decodePriceEntries(
    entries: Array<{ netuid: number; price: bigint }> | undefined | null,
): Record<string, number> | null {
    if (!entries || entries.length === 0) return null;
    const result: Record<string, number> = {};
    for (const { netuid, price } of entries) {
        if (price > 0n) {
            result[String(netuid)] = Number(price) / PRICE_SCALE_FACTOR;
        }
    }
    return Object.keys(result).length > 0 ? result : null;
}
