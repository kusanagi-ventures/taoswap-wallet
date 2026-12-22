/**
 * Service worker module: stake lock state queries.
 *
 * fetchLocksWithHotkeys RPC strategy (per coldkey):
 *   Call 0: fetchStakePositions (30 s in-memory cache) — resolves unique netuids.
 *           Eliminates state_getKeys trie-scan: the primary rate-limit trigger.
 *   Call 1: chain.batchGetStorage — batch-reads all DecayingLock[coldkey][netuid] in one call.
 *   Calls 2..N+1: chain.runtimeCall get_coldkey_lock — one per unique netuid, concurrency=3.
 *           Runtime API does iter_prefix internally — hotkey is NOT required.
 *           Returns conviction rolled-forward to the current block.
 *
 * All key construction and value encoding/decoding delegated to PAPI via
 * ChainHandle (getStorage, batchGetStorage, runtimeCall).
 */
import { PALLETS, STORAGE, RUNTIME_APIS, RUNTIME_API_METHODS } from './chain/pallets';
import { getChainHandle } from './chain';
import { STORAGE_RATE_LIMIT_DETAIL } from './chain/errors';
import { fetchStakePositions } from './balance';
import { mapWithConcurrency } from './concurrency';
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

/**
 * Fetches all locks for a coldkey with resolved hotkeys.
 *
 * RPC calls:
 *   1 × state_queryStorageAt  — batch-reads DecayingLock[coldkey][netuid] for all unique netuids.
 *   N × chain.runtimeCall     — get_coldkey_lock(coldkey, netuid) per unique netuid (concurrency=3).
 *                               Runtime API uses iter_prefix internally — hotkey is NOT required.
 *                               Returns conviction rolled-forward to the current block.
 *
 * Hotkey is resolved from fetchStakePositions (display only, not used for key construction).
 * Wrapped in withRateLimitRetry as a safety net for transient concurrent-load spikes.
 */
export async function fetchLocksWithHotkeys(
    rpcEndpoint: string,
    coldkey: string,
): Promise<Array<{ netuid: number; lock: LockInfo }>> {
    const positions = await fetchStakePositions(coldkey, rpcEndpoint);
    if (!positions || positions.length === 0) return [];

    const uniqueNetuids = [...new Set(positions.map((p) => p.netuid))];

    // First hotkey per netuid from positions — for display only, not for key construction.
    const hotkeyByNetuid = new Map<number, string>();
    for (const p of positions) {
        if (!hotkeyByNetuid.has(p.netuid)) {
            hotkeyByNetuid.set(p.netuid, p.hotkey);
        }
    }

    return withRateLimitRetry(async () => {
        const chain = await getChainHandle(rpcEndpoint);

        // Batch-read all DecayingLock[coldkey][netuid] in ONE state_queryStorageAt call via PAPI.
        const decayValues = await chain.batchGetStorage(
            PALLETS.SubtensorModule,
            STORAGE.SubtensorModule.DecayingLock,
            uniqueNetuids.map((n) => [coldkey, n]),
        );

        // DecayingLock stores bool: false (0x00) = perpetual, true (0x01) = decaying.
        // Absent key (undefined) is treated as decaying.
        const decayMap = new Map<number, boolean>();
        uniqueNetuids.forEach((netuid, i) => {
            const v = decayValues[i];
            decayMap.set(netuid, typeof v === 'boolean' ? !v : false);
        });

        // Fetch get_coldkey_lock for each unique netuid via PAPI runtimeCall (concurrency=LOCK_FETCH_CONCURRENCY).
        const settled = await mapWithConcurrency(uniqueNetuids, LOCK_FETCH_CONCURRENCY, async (netuid) => {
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
                    hotkey: hotkeyByNetuid.get(netuid),
                },
            });
        }
        return result;
    }, '[lock-state]');
}
