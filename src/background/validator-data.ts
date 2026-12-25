/**
 * Service worker module: subnet validator data via SubnetInfoRuntimeApi.getSelectiveMechagraph.
 * Provides validator hotkeys for a given subnet and resolves display names via Owner → identitiesV2.
 */
import { getChainHandle } from './chain';
import { PALLETS, STORAGE, RUNTIME_APIS, RUNTIME_API_METHODS } from './chain/pallets';
import { VALIDATOR_CACHE_TTL_MS, VALIDATOR_NAME_CACHE_TTL_MS } from '../shared/constants';
import { decodeHex, decodeCompactU8Array } from '../shared/codec';
import { safeIdentityName } from '../shared/identity-links';
import { debug, errDetail } from '../shared/logger';
import { canonicalizeAccountAddress } from '../shared/identity';

const METAGRAPH_INDEX_HOTKEYS = 52;
const METAGRAPH_INDEX_VALIDATORS = 72;

interface SubnetValidatorCache {
    validators: string[];
    fetchedAt: number;
}

const validatorCache = new Map<string, SubnetValidatorCache>();
const nameCache = new Map<string, string>();
const coldkeyNameCache = new Map<string, { name: string; fetchedAt: number }>();
let nameCacheFetchedAt = 0;

function isNameCacheValid(): boolean {
    return Date.now() - nameCacheFetchedAt < VALIDATOR_NAME_CACHE_TTL_MS;
}

function cacheKey(endpoint: string, netuid: number): string {
    return `${endpoint}:${netuid}`;
}

/** Extract a string value from a PAPI-decoded SS58 address field. */
function extractAddress(val: unknown): string {
    if (typeof val === 'string') return val;
    if (val && typeof val === 'object' && 'address' in (val as Record<string, unknown>)) {
        return String((val as Record<string, unknown>).address);
    }
    return val != null ? String(val) : '';
}

/**
 * Fetches validator hotkeys for a subnet via SubnetInfoRuntimeApi.getSelectiveMechagraph.
 * Returns SS58 addresses of active validators (filtered by permit + stake threshold on-chain).
 */
export async function fetchSubnetValidators(netuid: number, rpcEndpoint: string): Promise<string[]> {
    const key = cacheKey(rpcEndpoint, netuid);
    const cached = validatorCache.get(key);
    if (cached && Date.now() - cached.fetchedAt < VALIDATOR_CACHE_TTL_MS) {
        return cached.validators;
    }

    const chain = await getChainHandle(rpcEndpoint);

    let result: any;
    try {
        result = await chain.runtimeCall(
            RUNTIME_APIS.SubnetInfoRuntimeApi,
            RUNTIME_API_METHODS.SubnetInfoRuntimeApi.getSelectiveMechagraph,
            [netuid, 0, [METAGRAPH_INDEX_HOTKEYS, METAGRAPH_INDEX_VALIDATORS]],
        );
    } catch (err) {
        debug('[validator-data]', 'getSelectiveMechagraph call failed', errDetail(err));
        throw new Error('SubnetInfoRuntimeApi.getSelectiveMechagraph unavailable');
    }

    if (!result) return [];

    const hotkeys: string[] = (result.hotkeys ?? []).map((v: unknown) => extractAddress(v));
    const validatorUids: number[] = (result.validators ?? []).map((v: any) => (typeof v === 'number' ? v : Number(v)));

    const validators = validatorUids.filter((uid) => uid >= 0 && uid < hotkeys.length).map((uid) => hotkeys[uid]);

    validatorCache.set(key, { validators, fetchedAt: Date.now() });
    return validators;
}

/**
 * Fetches Owner storage for multiple hotkeys in parallel.
 * Returns an array of coldkey SS58 strings in the same order as `keys`.
 */
async function getOwnerBatch(
    chain: { getStorage(pallet: string, entry: string, keys?: unknown[]): Promise<unknown> },
    keys: string[],
): Promise<string[]> {
    const results = await Promise.all(
        keys.map((hk) => chain.getStorage(PALLETS.SubtensorModule, STORAGE.SubtensorModule.Owner, [hk])),
    );
    return results.map((v) => extractAddress(v));
}

/** Resolves identities for the coldkeys themselves, sharing the validator owner cache. */
export async function getColdkeyNames(coldkeys: string[], rpcEndpoint: string): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    if (coldkeys.length === 0) return result;

    const addressesByKey = new Map<string, string[]>();
    for (const coldkey of coldkeys) {
        const key = `${rpcEndpoint}:${canonicalizeAccountAddress(coldkey) ?? coldkey}`;
        const addresses = addressesByKey.get(key) ?? [];
        addresses.push(coldkey);
        addressesByKey.set(key, addresses);
    }
    const missing = [...addressesByKey].filter(([key, addresses]) => {
        const cached = coldkeyNameCache.get(key);
        if (!cached || Date.now() - cached.fetchedAt >= VALIDATOR_NAME_CACHE_TTL_MS) return true;
        for (const address of addresses) result[address] = cached.name;
        return false;
    });
    if (missing.length === 0) return result;

    const chain = await getChainHandle(rpcEndpoint);
    await Promise.all(
        missing.map(async ([key, addresses]) => {
            const identity = (await chain.getStorage(PALLETS.SubtensorModule, STORAGE.SubtensorModule.IdentitiesV2, [
                addresses[0],
            ])) as Record<string, unknown> | null | undefined;
            const rawName = identity?.name;
            const name = safeIdentityName(
                rawName == null
                    ? ''
                    : typeof rawName === 'string'
                      ? rawName.startsWith('0x')
                          ? decodeHex(rawName)
                          : rawName
                      : decodeCompactU8Array(rawName),
            );
            coldkeyNameCache.set(key, { name, fetchedAt: Date.now() });
            for (const address of addresses) result[address] = name;
        }),
    );
    return result;
}

/**
 * Resolves display names for validator hotkeys.
 * Flow: hotkey → Owner storage (coldkey) → IdentitiesV2 (name).
 */
export async function getValidatorNames(hotkeys: string[], rpcEndpoint: string): Promise<Record<string, string>> {
    if (hotkeys.length === 0) return {};

    if (isNameCacheValid()) {
        const allCached = hotkeys.every((hk) => nameCache.has(hk));
        if (allCached) {
            const result: Record<string, string> = {};
            for (const hk of hotkeys) result[hk] = nameCache.get(hk) || '';
            return result;
        }
    }

    const chain = await getChainHandle(rpcEndpoint);
    const toResolve = isNameCacheValid() ? hotkeys.filter((hk) => !nameCache.has(hk)) : hotkeys;

    if (toResolve.length > 0) {
        try {
            const coldkeys = await getOwnerBatch(chain, toResolve);

            const coldkeyNames = await getColdkeyNames(coldkeys.filter(Boolean), rpcEndpoint);

            for (let i = 0; i < toResolve.length; i++) {
                const ck = coldkeys[i];
                const name = ck ? coldkeyNames[ck] || '' : '';
                nameCache.set(toResolve[i], name);
            }
            nameCacheFetchedAt = Date.now();
        } catch (err) {
            debug('[validator-data]', 'name resolution failed', errDetail(err));
            for (const hk of toResolve) nameCache.set(hk, '');
        }
    }

    const result: Record<string, string> = {};
    for (const hk of hotkeys) result[hk] = nameCache.get(hk) || '';
    return result;
}

/**
 * Resolves the owning coldkey (SS58) for each hotkey via the `Owner` storage map.
 * Used to detect conviction reset on `move_lock`: when a lock is moved to a hotkey
 * owned by a different coldkey, the chain resets the lock's accumulated conviction.
 */
export async function getHotkeyOwners(hotkeys: string[], rpcEndpoint: string): Promise<Record<string, string>> {
    const unique = [...new Set(hotkeys.filter(Boolean))];
    if (unique.length === 0) return {};

    const chain = await getChainHandle(rpcEndpoint);
    const result: Record<string, string> = {};
    try {
        const owners = await getOwnerBatch(chain, unique);
        for (let i = 0; i < unique.length; i++) {
            result[unique[i]] = owners[i];
        }
    } catch (err) {
        debug('[validator-data]', 'hotkey owner resolution failed', errDetail(err));
        for (const hk of unique) result[hk] = '';
    }
    return result;
}

export function clearValidatorCache(): void {
    validatorCache.clear();
    nameCache.clear();
    coldkeyNameCache.clear();
    nameCacheFetchedAt = 0;
}
