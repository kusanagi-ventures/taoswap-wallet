/**
 * Service worker module: stake lock state queries.
 *
 * All key construction and value encoding/decoding delegated to PAPI via
 * ChainHandle (getStorage, batchGetStorage, runtimeCall).
 */
import { fromHex } from '@polkadot-api/utils';
import { encodeAddress } from '@polkadot/util-crypto';
import { PALLETS, STORAGE, RUNTIME_APIS, RUNTIME_API_METHODS } from './chain/pallets';
import { type ChainHandle, getChainHandle } from './chain';
import { STORAGE_RATE_LIMIT_DETAIL } from './chain/errors';
import { fetchStakePositions } from './balance';
import { mapWithConcurrency } from './concurrency';
import { BITTENSOR_SS58_PREFIX } from '../shared/constants';
import { accountAddressesEqual } from '../shared/identity';
import { debug, errDetail } from '../shared/logger';
import type { LockInfo, SubnetStakeAvailability } from '../shared/types';

/** Decoded LockState struct as returned by PAPI for Option<LockState>. */
type RawLockState = { locked_mass: bigint; conviction: bigint; last_update: bigint };

/** Maximum concurrent runtimeCall requests when fetching get_coldkey_lock per netuid. */
const LOCK_FETCH_CONCURRENCY = 3;

const RETRY_DELAYS_MS = [500, 1_000, 2_000] as const;

/**
 * Retries `fn` up to RETRY_DELAYS_MS.length times when the node responds with a
 * storage-work rate-limit error. Any other error is re-thrown immediately.
 */
async function withRateLimitRetry<T>(fn: () => Promise<T>, tag: string): Promise<T> {
    for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt++) {
        try {
            return await fn();
        } catch (err) {
            const detail = errDetail(err);
            if (typeof detail === 'string' && detail.includes(STORAGE_RATE_LIMIT_DETAIL)) {
                debug(tag, `rate limit hit, retry ${attempt + 1}/${RETRY_DELAYS_MS.length}`, {
                    delayMs: RETRY_DELAYS_MS[attempt],
                });
                await new Promise<void>((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
                continue;
            }
            debug(tag, 'non-retryable error', errDetail(err));
            throw err;
        }
    }
    // Final attempt — no more retries remain
    try {
        return await fn();
    } catch (err) {
        debug(tag, 'retries exhausted', errDetail(err));
        throw err;
    }
}

/**
 * Fetches the lock state for a single (coldkey, netuid) pair, its `lockedMassRao` counting the alpha a long holds off
 * the stake. What may leave a subnet is `fetchStakeAvailability`'s to say.
 * Encoding/decoding via ChainHandle.runtimeCall (PAPI DynamicBuilder).
 */
export async function fetchLockForSubnet(
    rpcEndpoint: string,
    coldkey: string,
    netuid: number,
): Promise<LockInfo | null> {
    const chain = await getChainHandle(rpcEndpoint);

    const [rawLock, decayRaw] = await Promise.all([
        chain.runtimeCall(RUNTIME_APIS.StakeInfoRuntimeApi, RUNTIME_API_METHODS.StakeInfoRuntimeApi.getColdkeyLock, [
            coldkey,
            netuid,
        ]) as Promise<RawLockState | undefined>,
        chain.getStorage(PALLETS.SubtensorModule, STORAGE.SubtensorModule.DecayingLock, [coldkey, netuid]),
    ]);

    if (!rawLock || (rawLock.locked_mass === 0n && rawLock.conviction === 0n && rawLock.last_update === 0n)) {
        return null;
    }

    // DecayingLock stores a bool where false (0x00) = perpetual, true (0x01) = decaying.
    // Absent key (undefined/fallback) is treated as decaying.
    const perpetual = typeof decayRaw === 'boolean' ? !decayRaw : false;

    return {
        lockedMassRao: rawLock.locked_mass.toString(),
        conviction: rawLock.conviction.toString(),
        lastUpdate: Number(rawLock.last_update),
        perpetual,
    };
}

export async function fetchLocksForPositions(
    rpcEndpoint: string,
    coldkey: string,
    netuids: number[],
): Promise<Record<number, LockInfo>> {
    const uniqueNetuids = [...new Set(netuids)];
    const results = await Promise.all(
        uniqueNetuids.map(async (netuid) => {
            try {
                const lock = await fetchLockForSubnet(rpcEndpoint, coldkey, netuid);
                return { netuid, lock };
            } catch (err) {
                debug('[lock-state]', `fetch lock for subnet ${netuid} failed`, errDetail(err));
                return { netuid, lock: null };
            }
        }),
    );

    const map: Record<number, LockInfo> = {};
    for (const { netuid, lock } of results) {
        if (lock) map[netuid] = lock;
    }
    return map;
}

/**
 * Fetches per-subnet stake availability (total/locked/available) for a coldkey.
 *
 * Uses StakeInfoRuntimeApi.get_stake_availability_for_coldkeys via chain.runtimeCall.
 * PAPI decodes BTreeMap<AccountId32, BTreeMap<NetUid, StakeAvailability>> as
 * Array<[SS58 string, Array<[u16, { total: bigint, locked: bigint, available: bigint }]>]>.
 *
 * Falls back to aggregating stake positions (locked = 0) when the node does not
 * yet expose the runtime API.
 */
export async function fetchStakeAvailability(
    rpcEndpoint: string,
    coldkey: string,
    options?: { requireRuntime?: boolean },
): Promise<Record<number, SubnetStakeAvailability>> {
    const chain = await getChainHandle(rpcEndpoint);

    try {
        const raw = (await chain.runtimeCall(
            RUNTIME_APIS.StakeInfoRuntimeApi,
            RUNTIME_API_METHODS.StakeInfoRuntimeApi.getStakeAvailabilityForColdkeys,
            [[coldkey], undefined],
        )) as Array<[string, Array<[number, { total: bigint; locked: bigint; available: bigint }]>]> | null;

        if (!raw || raw.length === 0) return {};

        const entry = raw.find(([addr]) => accountAddressesEqual(addr, coldkey));
        if (!entry) return {};

        const result: Record<number, SubnetStakeAvailability> = {};
        for (const [netuid, av] of entry[1]) {
            result[netuid] = {
                totalRao: av.total.toString(),
                lockedRao: av.locked.toString(),
                availableRao: av.available.toString(),
            };
        }
        return result;
    } catch (err) {
        if (options?.requireRuntime) throw err;
        debug('[lock-state]', 'get_stake_availability_for_coldkeys unavailable, falling back', errDetail(err));
        try {
            const positions = await fetchStakePositions(coldkey, rpcEndpoint);
            if (!positions || positions.length === 0) return {};

            const perNetuid = new Map<number, bigint>();
            for (const pos of positions) {
                const prev = perNetuid.get(pos.netuid) ?? 0n;
                perNetuid.set(pos.netuid, prev + BigInt(pos.alphaAmountRao));
            }

            const result: Record<number, SubnetStakeAvailability> = {};
            for (const [netuid, totalRao] of perNetuid) {
                const s = totalRao.toString();
                result[netuid] = { totalRao: s, lockedRao: '0', availableRao: s };
            }
            return result;
        } catch (fallbackErr) {
            debug('[lock-state]', 'fallback fetchStakePositions also failed', errDetail(fallbackErr));
            return {};
        }
    }
}

/**
 * Fetches the global UnlockRate parameter from chain storage.
 * Uses ChainHandle.getStorage (PAPI DynamicBuilder) — no manual key construction.
 */
export async function fetchUnlockRate(rpcEndpoint: string): Promise<number> {
    const chain = await getChainHandle(rpcEndpoint);
    const rate = (await chain.getStorage(PALLETS.SubtensorModule, STORAGE.SubtensorModule.UnlockRate)) as
        bigint | undefined;
    return rate !== undefined ? Number(rate) : 0;
}

/** The most keys a node lists at once, over the one lock a coldkey may keep on each subnet. */
const LOCK_KEYS_PAGE = 1000;

/** The subnets where a coldkey keeps a lock, each with the hotkey it is under: the validator that conviction counts for. */
async function fetchLockHotkeys(chain: ChainHandle, coldkey: string): Promise<Map<number, string>> {
    const prefix = chain.buildStorageKey(PALLETS.SubtensorModule, STORAGE.SubtensorModule.Lock, [coldkey]);
    const [keys, behindLongs] = await Promise.all([
        chain.getRawStorageKeys(prefix, LOCK_KEYS_PAGE),
        fetchLocksBehindLongs(chain, coldkey),
    ]);
    const own = keys.map((key): [number, string] => {
        // After the coldkey: the subnet, two bytes with the low one first, then the hotkey behind its 16-byte hash.
        const rest = fromHex(`0x${key.slice(prefix.length)}`);
        return [rest[0] | (rest[1] << 8), encodeAddress(rest.slice(18), BITTENSOR_SS58_PREFIX)];
    });
    return new Map([...behindLongs, ...own].sort(([a], [b]) => a - b));
}

/** The locks a long took as collateral, which the chain keeps beside the stake. */
async function fetchLocksBehindLongs(chain: ChainHandle, coldkey: string): Promise<Array<[number, string]>> {
    if (chain.getPalletIndex(PALLETS.Lending) < 0) return [];
    const { HolderPositions, BuyLongLockedCollateral } = STORAGE.Lending;
    const held = (await chain.getStorage(PALLETS.Lending, HolderPositions, [coldkey])) as
        Array<[{ type: string }, number]> | undefined;
    const netuids = (held ?? []).filter(([side]) => side.type === 'BuyLong').map(([, netuid]) => netuid);
    if (netuids.length === 0) return [];
    const locked = (await chain.batchGetStorage(
        PALLETS.Lending,
        BuyLongLockedCollateral,
        netuids.map((netuid) => [netuid, coldkey]),
    )) as Array<[string, RawLockState] | undefined>;
    return netuids.flatMap((netuid, i) => (locked[i] ? [[netuid, locked[i][0]] as [number, string]] : []));
}

/** Every lock of a coldkey, its conviction rolled forward to the current block. */
export async function fetchLocksWithHotkeys(
    rpcEndpoint: string,
    coldkey: string,
): Promise<Array<{ netuid: number; lock: LockInfo }>> {
    return withRateLimitRetry(async () => {
        const chain = await getChainHandle(rpcEndpoint);
        const hotkeys = await fetchLockHotkeys(chain, coldkey);
        const netuids = [...hotkeys.keys()];
        if (netuids.length === 0) return [];

        const decayValues = await chain.batchGetStorage(
            PALLETS.SubtensorModule,
            STORAGE.SubtensorModule.DecayingLock,
            netuids.map((n) => [coldkey, n]),
        );

        // DecayingLock stores bool: false (0x00) = perpetual, true (0x01) = decaying.
        // Absent key (undefined) is treated as decaying.
        const decayMap = new Map<number, boolean>();
        netuids.forEach((netuid, i) => {
            const v = decayValues[i];
            decayMap.set(netuid, typeof v === 'boolean' ? !v : false);
        });

        // Fetch get_coldkey_lock for each unique netuid via PAPI runtimeCall (concurrency=LOCK_FETCH_CONCURRENCY).
        const settled = await mapWithConcurrency(netuids, LOCK_FETCH_CONCURRENCY, async (netuid) => {
            const rawLock = (await chain.runtimeCall(
                RUNTIME_APIS.StakeInfoRuntimeApi,
                RUNTIME_API_METHODS.StakeInfoRuntimeApi.getColdkeyLock,
                [coldkey, netuid],
            )) as RawLockState | undefined;
            return { netuid, rawLock };
        });

        const result: Array<{ netuid: number; lock: LockInfo }> = [];
        for (const s of settled) {
            if (s.status === 'rejected') {
                const detail = errDetail(s.reason);
                if (typeof detail === 'string' && detail.includes(STORAGE_RATE_LIMIT_DETAIL)) {
                    // Propagate rate-limit errors to trigger withRateLimitRetry.
                    throw s.reason;
                }
                debug('[lock-state]', 'fetch lock for subnet failed', errDetail(s.reason));
                continue;
            }
            const { netuid, rawLock } = s.value;
            if (!rawLock || (rawLock.locked_mass === 0n && rawLock.conviction === 0n && rawLock.last_update === 0n)) {
                continue;
            }
            result.push({
                netuid,
                lock: {
                    lockedMassRao: rawLock.locked_mass.toString(),
                    conviction: rawLock.conviction.toString(),
                    lastUpdate: Number(rawLock.last_update),
                    perpetual: decayMap.get(netuid) ?? false,
                    hotkey: hotkeys.get(netuid),
                },
            });
        }
        return result;
    }, '[lock-state]');
}
