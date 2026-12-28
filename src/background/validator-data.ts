/**
 * Service worker module: subnet validator data via SubnetInfoRuntimeApi.getSelectiveMechagraph.
 * Provides validator hotkeys for a given subnet and resolves display names via Owner → identitiesV2.
 */
import { fetchStakePositions } from './balance';
import { getChainHandle } from './chain';
import { PALLETS, STORAGE, RUNTIME_APIS, RUNTIME_API_METHODS } from './chain/pallets';
import { ROOT_SUBNET, VALIDATOR_CACHE_TTL_MS, VALIDATOR_NAME_CACHE_TTL_MS } from '../shared/constants';
import { decodeHex, decodeCompactU8Array } from '../shared/codec';
import { ownIdentityName, safeIdentityName } from '../shared/identity-links';
import { debug, errDetail } from '../shared/logger';
import { accountAddressesEqual, canonicalizeAccountAddress } from '../shared/identity';

const METAGRAPH_INDEX_HOTKEYS = 52;
const METAGRAPH_INDEX_VALIDATORS = 72;

/** The hotkeys registered on a subnet, and those of them that validate it. */
interface SubnetHotkeys {
    hotkeys: string[];
    validators: string[];
}

const validatorCache = new Map<string, SubnetHotkeys & { fetchedAt: number }>();
type NameCache = Map<string, { name: string; fetchedAt: number }>;
const hotkeyNameCache: NameCache = new Map();
const coldkeyNameCache: NameCache = new Map();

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

async function fetchSubnetHotkeys(netuid: number, rpcEndpoint: string): Promise<SubnetHotkeys> {
    const key = cacheKey(rpcEndpoint, netuid);
    const cached = validatorCache.get(key);
    if (cached && Date.now() - cached.fetchedAt < VALIDATOR_CACHE_TTL_MS) return cached;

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

    if (!result) return { hotkeys: [], validators: [] };

    const hotkeys: string[] = (result.hotkeys ?? []).map((v: unknown) => extractAddress(v));
    const validatorUids: number[] = (result.validators ?? []).map((v: any) => (typeof v === 'number' ? v : Number(v)));

    const validators = validatorUids.filter((uid) => uid >= 0 && uid < hotkeys.length).map((uid) => hotkeys[uid]);

    validatorCache.set(key, { hotkeys, validators, fetchedAt: Date.now() });
    return { hotkeys, validators };
}

/**
 * Fetches validator hotkeys for a subnet via SubnetInfoRuntimeApi.getSelectiveMechagraph.
 * Returns SS58 addresses of active validators (filtered by permit + stake threshold on-chain).
 */
export async function fetchSubnetValidators(netuid: number, rpcEndpoint: string): Promise<string[]> {
    return (await fetchSubnetHotkeys(netuid, rpcEndpoint)).validators;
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
    const names = await readColdkeyNames(coldkeys, rpcEndpoint);
    return Object.fromEntries(Object.entries(names).map(([key, name]) => [key, ownIdentityName(name, key)]));
}

async function readColdkeyNames(coldkeys: string[], rpcEndpoint: string): Promise<Record<string, string>> {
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
    const identities = (await chain.batchGetStorage(
        PALLETS.SubtensorModule,
        STORAGE.SubtensorModule.IdentitiesV2,
        missing.map(([, addresses]) => [addresses[0]]),
    )) as (Record<string, unknown> | null | undefined)[];
    missing.forEach(([key, addresses], index) => {
        const rawName = identities[index]?.name;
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
    });
    return result;
}

/**
 * Resolves display names for validator hotkeys.
 * Flow: hotkey → Owner storage (coldkey) → IdentitiesV2 (name).
 */
export async function getValidatorNames(hotkeys: string[], rpcEndpoint: string): Promise<Record<string, string>> {
    const keyOf = (hotkey: string) => `${rpcEndpoint}:${hotkey}`;
    const missing = hotkeys.filter((hotkey) => {
        const cached = hotkeyNameCache.get(keyOf(hotkey));
        return !cached || Date.now() - cached.fetchedAt >= VALIDATOR_NAME_CACHE_TTL_MS;
    });

    if (missing.length > 0) {
        const chain = await getChainHandle(rpcEndpoint);
        try {
            const answers = await chain.batchGetStorage(
                PALLETS.SubtensorModule,
                STORAGE.SubtensorModule.Owner,
                missing.map((hotkey) => [hotkey]),
            );
            // Empty for a hotkey without an owner, where a single read would answer with the account of zeros.
            const owners = answers.map(extractAddress);
            const names = await readColdkeyNames(owners.filter(Boolean), rpcEndpoint);
            missing.forEach((hotkey, index) => {
                const name = ownIdentityName(names[owners[index]] ?? '', hotkey, owners[index]);
                hotkeyNameCache.set(keyOf(hotkey), { name, fetchedAt: Date.now() });
            });
        } catch (err) {
            debug('[validator-data]', 'name resolution failed', errDetail(err));
        }
    }

    return Object.fromEntries(hotkeys.map((hotkey) => [hotkey, hotkeyNameCache.get(keyOf(hotkey))?.name ?? '']));
}

/**
 * The name of the validator of an order that is not signed yet. Asked for alone, it would tell the node which one the order
 * names: whichever is asked, the names read are those of the root network and of the validators that `account` stakes with.
 * Empty for a validator beyond them.
 */
export async function getOrderValidatorName(hotkey: string, account: string, rpcEndpoint: string): Promise<string> {
    const key = `${rpcEndpoint} ${account}`;
    let read = orderNameReads.get(key);
    if (!read) {
        read = readOrderNames(account, rpcEndpoint).finally(() => orderNameReads.delete(key));
        orderNameReads.set(key, read);
    }
    const names = await read;
    const asked = Object.keys(names).find((validator) => accountAddressesEqual(validator, hotkey));
    return asked ? names[asked] : '';
}

/** The reads under way: the orders of a call are named together, and share them. */
const orderNameReads = new Map<string, Promise<Record<string, string>>>();

async function readOrderNames(account: string, rpcEndpoint: string): Promise<Record<string, string>> {
    const [{ hotkeys }, positions] = await Promise.all([
        fetchSubnetHotkeys(ROOT_SUBNET.netuid, rpcEndpoint),
        fetchStakePositions(account, rpcEndpoint),
    ]);
    const validators = [...new Set([...hotkeys, ...(positions ?? []).map((position) => position.hotkey)])];
    return getValidatorNames(validators, rpcEndpoint);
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
    hotkeyNameCache.clear();
    coldkeyNameCache.clear();
}
