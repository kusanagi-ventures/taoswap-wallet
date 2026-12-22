/**
 * Service worker module: balance.
 */
import { decodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import { PRICE_SCALE_FACTOR } from './chain-utils';
import type { StakePositionEntry, SubnetMeta } from '../shared/types';
import { RAO_PER_TAO, SESSION_KEYS, STORAGE_KEYS, DEFAULT_FIAT_CURRENCY } from '../shared/constants';
import { coingeckoPriceUrl, COINGECKO_SUPPORTED_CURRENCIES_URL } from '../shared/links';
import { debug, errDetail } from '../shared/logger';
import {
    getSessionStorageValue,
    setSessionStorageValue,
    getLocalStorageValue,
    setLocalStorageValue,
} from '../platform/storage';
import { getCurrencyDisplayName } from '../shared/utils';
import { getChainHandle } from './chain';
import { PALLETS, STORAGE, RUNTIME_APIS, RUNTIME_API_METHODS } from './chain/pallets';
import { getSubnetMetadataAll } from './subnet-metadata';

const COLDKEY_REGEX = /^5[1-9A-HJ-NP-Za-km-z]{47}$/;

let selectedFiatCurrency: string = DEFAULT_FIAT_CURRENCY;
let cachedTaoPrice: { price: number; currency: string; fetchedAt: number } | null = null;
const PRICE_CACHE_TTL = 60_000;
const SUPPORTED_CURRENCIES_TTL = 24 * 60 * 60 * 1000;

const POSITIONS_CACHE_TTL_MS = 30_000;

interface PositionsCacheEntry {
    data: StakePositionEntry[] | null;
    fetchedAt: number;
    inflight: Promise<StakePositionEntry[] | null> | null;
}

const positionsCache = new Map<string, PositionsCacheEntry>();

function positionsCacheKey(address: string, rpcEndpoint: string): string {
    return `${rpcEndpoint}::${address}`;
}

export function getSelectedFiatCurrency(): string {
    return selectedFiatCurrency;
}

export async function loadSelectedFiatCurrency(): Promise<void> {
    try {
        const stored = await getLocalStorageValue<string>(STORAGE_KEYS.fiatCurrency);
        if (stored && typeof stored === 'string' && /^[a-z]{3}$/i.test(stored)) {
            selectedFiatCurrency = stored.toLowerCase();
        } else {
            selectedFiatCurrency = DEFAULT_FIAT_CURRENCY;
        }
    } catch (err) {
        debug('[balance]', 'load selected fiat currency from storage failed', errDetail(err));
        selectedFiatCurrency = DEFAULT_FIAT_CURRENCY;
    }
}

export async function setSelectedFiatCurrency(currency: string): Promise<void> {
    const normalized = currency.toLowerCase();
    selectedFiatCurrency = normalized;
    await setLocalStorageValue(STORAGE_KEYS.fiatCurrency, normalized);
    cachedTaoPrice = null;
    void setSessionStorageValue(SESSION_KEYS.taoPrice, null);
}

/** Synchronous access to in-memory cached price (null if not yet fetched or currency mismatch). */
export function getCachedTaoPrice(): number | null {
    if (cachedTaoPrice && cachedTaoPrice.currency === selectedFiatCurrency) {
        return cachedTaoPrice.price;
    }
    return null;
}

interface TaoPriceJsonBody {
    bittensor?: Record<string, number>;
}

const priceReads = new Map<string, Promise<number | null>>();

/**
 * Fiat price per TAO from CoinGecko in selected currency (cached in memory + session), read once for the callers of a same
 * moment. It takes up to 8 s when the site is silent: what the user waits for calls `WalletController.refreshTaoPrice`.
 */
export function fetchTaoPrice(): Promise<number | null> {
    const currency = selectedFiatCurrency;
    const pending = priceReads.get(currency);
    if (pending) return pending;
    const read = readTaoPrice(currency).finally(() => priceReads.delete(currency));
    priceReads.set(currency, read);
    return read;
}

async function readTaoPrice(currency: string): Promise<number | null> {
    if (
        cachedTaoPrice &&
        cachedTaoPrice.currency === currency &&
        Date.now() - cachedTaoPrice.fetchedAt < PRICE_CACHE_TTL
    ) {
        return cachedTaoPrice.price;
    }

    try {
        const sessionCached = await getSessionStorageValue<{
            price: number;
            currency: string;
            fetchedAt: number;
        }>(SESSION_KEYS.taoPrice);
        if (
            sessionCached &&
            sessionCached.currency === currency &&
            Date.now() - sessionCached.fetchedAt < PRICE_CACHE_TTL
        ) {
            cachedTaoPrice = sessionCached;
            return sessionCached.price;
        }
    } catch (err) {
        debug('[balance]', 'read TAO price session cache failed', errDetail(err));
        /* graceful degradation */
    }

    try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 8_000);
        const res = await fetch(coingeckoPriceUrl(currency), { signal: ctrl.signal });
        clearTimeout(tid);

        if (!res.ok) return cachedTaoPrice?.price ?? null;

        const json = (await res.json()) as TaoPriceJsonBody;
        const price = json?.bittensor?.[currency];

        if (typeof price === 'number' && price > 0) {
            cachedTaoPrice = { price, currency, fetchedAt: Date.now() };
            void setSessionStorageValue(SESSION_KEYS.taoPrice, cachedTaoPrice);
            return price;
        }

        if (currency !== DEFAULT_FIAT_CURRENCY) {
            await setSelectedFiatCurrency(DEFAULT_FIAT_CURRENCY);
            return fetchTaoPrice();
        }
    } catch (err) {
        debug('[balance]', 'coingecko TAO price fetch failed', errDetail(err));
        // Network error — don't reset currency, could be temporary
    }

    return cachedTaoPrice?.price ?? null;
}

async function validateSelectedCurrencyAgainstList(list: string[]): Promise<void> {
    if (!list.includes(selectedFiatCurrency)) {
        await setSelectedFiatCurrency(DEFAULT_FIAT_CURRENCY);
    }
}

/** Fetch CoinGecko supported fiat currencies, filtered by ISO 4217 via Intl API. */
export async function fetchSupportedFiatCurrencies(): Promise<string[]> {
    try {
        const cached = await getSessionStorageValue<{
            list: string[];
            fetchedAt: number;
        }>(SESSION_KEYS.supportedCurrencies);
        if (cached && Date.now() - cached.fetchedAt < SUPPORTED_CURRENCIES_TTL) {
            await validateSelectedCurrencyAgainstList(cached.list);
            return cached.list;
        }
    } catch (err) {
        debug('[balance]', 'read supported currencies session cache failed', errDetail(err));
        /* continue to fetch */
    }

    try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 8_000);
        const res = await fetch(COINGECKO_SUPPORTED_CURRENCIES_URL, { signal: ctrl.signal });
        clearTimeout(tid);

        if (!res.ok) return [DEFAULT_FIAT_CURRENCY];

        const raw = (await res.json()) as string[];
        if (!Array.isArray(raw)) return [DEFAULT_FIAT_CURRENCY];

        let isoCodes: Set<string>;
        try {
            isoCodes = new Set(Intl.supportedValuesOf('currency').map((c) => c.toLowerCase()));
        } catch (err) {
            debug('[balance]', 'Intl supportedValuesOf currency failed', errDetail(err));
            isoCodes = new Set<string>();
            for (const code of raw) {
                try {
                    new Intl.NumberFormat('en', { style: 'currency', currency: code });
                    isoCodes.add(code.toLowerCase());
                } catch (err) {
                    debug('[balance]', 'validate currency code with Intl failed', errDetail(err));
                    /* not valid ISO 4217 */
                }
            }
        }

        const fiatList = raw
            .map((c) => c.toLowerCase())
            .filter((c) => isoCodes.has(c))
            .sort((a, b) => getCurrencyDisplayName(a).localeCompare(getCurrencyDisplayName(b)));

        if (fiatList.length === 0) return [DEFAULT_FIAT_CURRENCY];

        if (!fiatList.includes(DEFAULT_FIAT_CURRENCY)) {
            fiatList.unshift(DEFAULT_FIAT_CURRENCY);
        }

        void setSessionStorageValue(SESSION_KEYS.supportedCurrencies, {
            list: fiatList,
            fetchedAt: Date.now(),
        });

        await validateSelectedCurrencyAgainstList(fiatList);
        return fiatList;
    } catch (err) {
        debug('[balance]', 'coingecko supported currencies fetch failed', errDetail(err));
        return [DEFAULT_FIAT_CURRENCY];
    }
}

/** Throws if `address` is not a valid SS58 coldkey (watch-only / send targets). */
export function assertColdkey(address: string): void {
    if (!COLDKEY_REGEX.test(address)) {
        throw new Error('Address must be a valid SS58 coldkey.');
    }
}

/** Free TAO balance for one account via `system.Account` storage read. */
export async function fetchBalance(address: string, rpcEndpoint: string): Promise<number | null> {
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const decoded = (await chain.getStorage(PALLETS.System, STORAGE.System.Account, [address])) as
            { data: { free: bigint } } | undefined;
        if (!decoded) return null;
        return Number(decoded.data.free) / RAO_PER_TAO;
    } catch (err) {
        debug('[balance]', 'single account balance query failed', errDetail(err));
        return null;
    }
}

/** Batch `batchGetStorage` for free balances (rao as bigint per address). */
export async function fetchBalances(addresses: string[], rpcEndpoint: string): Promise<Record<string, bigint | null>> {
    if (addresses.length === 0) return {};

    try {
        const chain = await getChainHandle(rpcEndpoint);
        const decoded = await chain.batchGetStorage(
            PALLETS.System,
            STORAGE.System.Account,
            addresses.map((a) => [a]),
        );
        const result: Record<string, bigint | null> = {};
        for (let i = 0; i < addresses.length; i++) {
            const entry = decoded[i] as { data: { free: bigint } } | undefined;
            result[addresses[i]] = entry?.data.free ?? 0n;
        }
        return result;
    } catch (err) {
        debug('[balance]', 'batch balance query failed', errDetail(err));
        return Object.fromEntries(addresses.map((a) => [a, null]));
    }
}

async function fetchAllSubnetPrices(rpcEndpoint: string): Promise<Map<number, number>> {
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const raw = (await chain.runtimeCall(
            RUNTIME_APIS.SwapRuntimeApi,
            RUNTIME_API_METHODS.SwapRuntimeApi.currentAlphaPriceAll,
            [],
        )) as Array<{ netuid: number; price: bigint }> | undefined;
        if (!raw || raw.length === 0) return new Map();
        return new Map(raw.map((p) => [p.netuid, Number(p.price) / PRICE_SCALE_FACTOR]));
    } catch (err) {
        debug('[balance]', 'subnet alpha price runtime call failed', errDetail(err));
        return new Map();
    }
}

async function fetchRawStakeData(
    address: string,
    rpcEndpoint: string,
): Promise<{
    positions: Array<{ hotkey: string; netuid: number; stake: bigint }>;
    priceMap: Map<number, number>;
} | null> {
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const raw = (await chain.runtimeCall(
            RUNTIME_APIS.StakeInfoRuntimeApi,
            RUNTIME_API_METHODS.StakeInfoRuntimeApi.getStakeInfoForColdkey,
            [address],
        )) as Array<{ hotkey: string; netuid: number; stake: bigint }> | undefined;

        if (!raw || raw.length === 0) return { positions: [], priceMap: new Map() };

        const priceMap = await fetchAllSubnetPrices(rpcEndpoint);
        return { positions: raw, priceMap };
    } catch (err) {
        debug('[balance]', 'fetch raw stake data failed', errDetail(err));
        return null;
    }
}

/** Total staked TAO via runtime API + subnet alpha→TAO prices (null on RPC failure). */
export async function fetchStakedTao(address: string, rpcEndpoint: string): Promise<number | null> {
    const data = await fetchRawStakeData(address, rpcEndpoint);
    if (!data) return null;
    if (data.positions.length === 0) return 0;
    let totalTaoRao = 0n;
    for (const pos of data.positions) {
        if (pos.netuid === 0) {
            totalTaoRao += pos.stake;
        } else {
            const price = data.priceMap.get(pos.netuid);
            if (price !== undefined) {
                totalTaoRao += BigInt(Math.round(Number(pos.stake) * price));
            }
        }
    }
    return Number(totalTaoRao) / RAO_PER_TAO;
}

/** Per-subnet stake positions with TAO values (null on RPC failure, [] on no stakes). */
async function _fetchStakePositionsUncached(
    address: string,
    rpcEndpoint: string,
): Promise<StakePositionEntry[] | null> {
    const data = await fetchRawStakeData(address, rpcEndpoint);
    if (!data) return null;
    if (data.positions.length === 0) return [];

    const grouped = new Map<string, { netuid: number; hotkey: string; alphaRao: bigint }>();
    for (const pos of data.positions) {
        const key = `${pos.netuid}:${pos.hotkey}`;
        const existing = grouped.get(key);
        if (existing) existing.alphaRao += pos.stake;
        else grouped.set(key, { netuid: pos.netuid, hotkey: pos.hotkey, alphaRao: pos.stake });
    }

    const result: StakePositionEntry[] = [];
    for (const [, entry] of grouped) {
        const alphaAmount = Number(entry.alphaRao) / RAO_PER_TAO;
        let taoValue: number | null;
        if (entry.netuid === 0) {
            taoValue = alphaAmount;
        } else {
            const price = data.priceMap.get(entry.netuid);
            taoValue = price !== undefined ? Math.round(Number(entry.alphaRao) * price) / RAO_PER_TAO : null;
        }
        result.push({
            netuid: entry.netuid,
            hotkey: entry.hotkey,
            alphaAmount,
            taoValue,
            alphaAmountRao: entry.alphaRao.toString(),
        });
    }
    return result;
}

export function invalidateStakePositions(address: string, rpcEndpoint: string): void {
    positionsCache.delete(positionsCacheKey(address, rpcEndpoint));
}

/**
 * Per-subnet stake positions with TAO values (null on RPC failure, [] on no stakes).
 *
 * Results are cached in memory for POSITIONS_CACHE_TTL_MS (30 s) with single-flight
 * deduplication: concurrent callers for the same address+endpoint share one in-flight
 * promise and receive the same result without issuing duplicate RPC calls.
 */
export async function fetchStakePositions(address: string, rpcEndpoint: string): Promise<StakePositionEntry[] | null> {
    const key = positionsCacheKey(address, rpcEndpoint);
    const entry = positionsCache.get(key);

    if (entry?.inflight) return entry.inflight;

    if (entry && Date.now() - entry.fetchedAt < POSITIONS_CACHE_TTL_MS) return entry.data;

    const pendingEntry: PositionsCacheEntry = { data: null, fetchedAt: 0, inflight: null };
    pendingEntry.inflight = (async () => {
        try {
            const data = await _fetchStakePositionsUncached(address, rpcEndpoint);
            // All readers of an invalidated request must join the current read.
            if (positionsCache.get(key) !== pendingEntry) return fetchStakePositions(address, rpcEndpoint);
            if (data === null) {
                positionsCache.delete(key);
            } else {
                positionsCache.set(key, { data, fetchedAt: Date.now(), inflight: null });
            }
            return data;
        } catch (err) {
            debug('[balance]', 'fetch stake positions failed', errDetail(err));
            if (positionsCache.get(key) !== pendingEntry) return fetchStakePositions(address, rpcEndpoint);
            positionsCache.delete(key);
            throw err;
        }
    })();
    positionsCache.set(key, pendingEntry);
    return pendingEntry.inflight;
}

/**
 * Batch staked TAO via runtime API get_stake_info_for_coldkeys.
 * Single RPC call for all addresses + shared subnet price lookups.
 */
export async function fetchStakedTaoBatch(
    addresses: string[],
    rpcEndpoint: string,
): Promise<Record<string, number | null>> {
    if (addresses.length === 0) return {};

    try {
        const chain = await getChainHandle(rpcEndpoint);
        const raw = (await chain.runtimeCall(
            RUNTIME_APIS.StakeInfoRuntimeApi,
            RUNTIME_API_METHODS.StakeInfoRuntimeApi.getStakeInfoForColdkeys,
            [addresses],
        )) as Array<[string, Array<{ netuid: number; stake: bigint }>]> | undefined;

        if (!raw || raw.length === 0) {
            return Object.fromEntries(addresses.map((a) => [a, 0]));
        }

        const priceMap = await fetchAllSubnetPrices(rpcEndpoint);

        const hexToAddr = new Map(addresses.map((a) => [u8aToHex(decodeAddress(a)), a]));

        const result: Record<string, number | null> = {};
        for (const [coldkeySS58, positions] of raw) {
            const pubHex = u8aToHex(decodeAddress(coldkeySS58));
            const addr = hexToAddr.get(pubHex);
            if (!addr) continue;
            if (!positions || positions.length === 0) {
                result[addr] = 0;
                continue;
            }
            let totalTaoRao = 0n;
            for (const pos of positions) {
                if (pos.netuid === 0) {
                    totalTaoRao += pos.stake;
                } else {
                    const price = priceMap.get(pos.netuid);
                    if (price !== undefined) {
                        totalTaoRao += BigInt(Math.round(Number(pos.stake) * price));
                    }
                }
            }
            result[addr] = Number(totalTaoRao) / RAO_PER_TAO;
        }
        for (const addr of addresses) {
            if (!(addr in result)) result[addr] = 0;
        }
        return result;
    } catch (err) {
        debug('[balance]', 'fetch staked TAO batch failed', errDetail(err));
        return Object.fromEntries(addresses.map((a) => [a, null]));
    }
}

/** Fetches subnet metadata; rethrows on failure. */
export async function fetchSubnetMetadata(rpcEndpoint: string): Promise<SubnetMeta[]> {
    try {
        return await getSubnetMetadataAll(rpcEndpoint);
    } catch (err) {
        debug('[balance]', 'fetch subnet metadata failed', errDetail(err));
        throw err;
    }
}

/** Fetches all subnet alpha prices as float (TAO per alpha). Reuses proven fetchAllSubnetPrices. */
export async function fetchAlphaPrices(rpcEndpoint: string): Promise<Record<string, number>> {
    const priceMap = await fetchAllSubnetPrices(rpcEndpoint);
    const result: Record<string, number> = {};
    for (const [netuid, price] of priceMap) {
        result[String(netuid)] = price;
    }
    return result;
}

/** Exported for unit testing only. Do NOT import in production code. */
export const _testing = {
    clearPositionsCache: () => positionsCache.clear(),
};

/** Runtime fee Preserve/Polite withdrawal followed by Currency::reserve. */
export function canAffordFeeAndReserve(
    balance: { data: { free: bigint; reserved: bigint; frozen: bigint }; providers: number | bigint },
    fee: bigint,
    reserve: bigint,
    ed: bigint,
): boolean {
    const free = BigInt(balance.data.free),
        reserved = BigInt(balance.data.reserved),
        frozen = BigInt(balance.data.frozen);
    const feeFloor = frozen > reserved ? frozen - reserved : 0n;
    const afterFee = free - fee,
        afterReserve = afterFee - reserve;
    return !(
        (fee > 0n && afterFee < (feeFloor > ed ? feeFloor : ed)) ||
        afterReserve < 0n ||
        (reserve > 0n && (afterReserve < frozen || (afterReserve < ed && balance.providers <= 1)))
    );
}
