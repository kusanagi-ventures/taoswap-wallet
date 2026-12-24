/**
 * Service worker module: proxy filter data from ProxyFilterRuntimeApi.
 * Caches proxy type names, indices, deprecated flags, and filters by genesisHash + specVersion.
 */
import { stringCamelCase } from '@polkadot/util';
import { PROXY_FILTER_CACHE_TTL_MS, KNOWN_GENESIS_HASHES } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';
import { decodeHex, decodeCompactU8Array } from '../shared/codec';
import type { ChainHandle } from './chain';
import { parseMetadataHex } from './chain/metadata';
import { PALLETS, STORAGE, RUNTIME_APIS, RUNTIME_API_METHODS } from './chain/pallets';
export {
    ANY_PROXY_TYPE,
    assertApprovalProxyForAllowed,
    canProxyPerform,
    createProxyCapabilityChecker,
    EMPTY_PROXY_FILTERS,
    evaluateProxyCallCapability,
    evaluateProxyCondition,
    hasProxyPermissionData,
    proxyCallContext,
    PROXY_CALL_CAPABILITY,
    PROXY_CONDITION_KIND,
    PROXY_CONDITION_RUNTIME_KEY,
    PROXY_FILTER_MODE_KEY,
    type CachedProxyFilterData,
    type ProxyFilterCall,
    type ProxyFilterCallContext,
    type ProxyFilterCondition,
    type ProxyFilterInfo,
    type ProxyFilterMode as FilterMode,
} from '../shared/proxy-filter';
import type {
    CachedProxyFilterData,
    ProxyFilterCall,
    ProxyFilterCondition,
    ProxyFilterInfo,
} from '../shared/proxy-filter';
import { PROXY_CONDITION_KIND, PROXY_CONDITION_RUNTIME_KEY, PROXY_FILTER_MODE_KEY } from '../shared/proxy-filter';

/* ── Cache ──────────────────────────────────────────────────────────── */

const STORAGE_KEY_PREFIX = 'tao_wallet_proxy_filter_cache_v2';

export interface ProxyFilterCacheRecord {
    genesisHash: string;
    specVersion: number;
    fetchedAt: number;
    data: CachedProxyFilterData;
}

let cache: ProxyFilterCacheRecord | null = null;

function getGenesisHash(source: ChainHandle): string {
    return source.genesisHash;
}

function getSpecVersion(source: ChainHandle): number {
    return source.specVersion;
}

function getStorageKey(genesisHash: string, specVersion: number): string {
    return `${STORAGE_KEY_PREFIX}:${genesisHash}:${specVersion}`;
}

function isCacheRecordValid(record: ProxyFilterCacheRecord, genesisHash: string, specVersion: number): boolean {
    return (
        record.genesisHash === genesisHash &&
        record.specVersion === specVersion &&
        record.data.specVersion === specVersion &&
        Date.now() - record.fetchedAt < PROXY_FILTER_CACHE_TTL_MS
    );
}

export function isProxyFilterCacheValid(
    record: ProxyFilterCacheRecord | null,
    genesisHash: string,
    specVersion?: number,
): boolean {
    return Boolean(
        record &&
        record.genesisHash === genesisHash &&
        (specVersion === undefined || record.specVersion === specVersion) &&
        (specVersion === undefined || record.data.specVersion === specVersion) &&
        Date.now() - record.fetchedAt < PROXY_FILTER_CACHE_TTL_MS,
    );
}

function isProxyFilterCacheRecord(value: unknown): value is ProxyFilterCacheRecord {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as ProxyFilterCacheRecord;
    return (
        typeof candidate.genesisHash === 'string' &&
        typeof candidate.specVersion === 'number' &&
        typeof candidate.fetchedAt === 'number' &&
        Boolean(candidate.data) &&
        typeof candidate.data.specVersion === 'number' &&
        Array.isArray(candidate.data.types) &&
        Array.isArray(candidate.data.filters)
    );
}

function normalizeRuntimeName(value: unknown): string {
    if (typeof value === 'string') return decodeHex(value) || value;
    const decoded = decodeCompactU8Array(value);
    if (decoded) return decoded;
    return String(value ?? '');
}

function normalizeProxyTypeName(name: string): string {
    return normalizeRuntimeName(name);
}

function canonicalizeProxyCallName(name: string): string {
    if (name === '*') return name;
    return stringCamelCase(name);
}

function canonicalizeProxyPalletName(name: string): string {
    return stringCamelCase(name);
}

function parseProxyTypeInfo(item: any): CachedProxyFilterData['types'][number] | null {
    if (!item || typeof item !== 'object') return null;
    const name = normalizeRuntimeName(item.name);
    if (!name) return null;
    const index = typeof item.index === 'number' ? item.index : Number(item.index);
    if (!Number.isInteger(index) || index < 0 || index > 255) return null;
    return {
        name,
        index,
        deprecated: Boolean(item.deprecated),
    };
}

function parseProxyTypeFromFilterItem(item: any): CachedProxyFilterData['types'][number] | null {
    if (!item || typeof item !== 'object') return null;
    const name = normalizeRuntimeName(item.name);
    if (!name) return null;
    const rawIndex = item.proxyType ?? item.proxy_type;
    const index = typeof rawIndex === 'number' ? rawIndex : Number(rawIndex);
    if (!Number.isInteger(index) || index < 0 || index > 255) return null;
    return {
        name,
        index,
        deprecated: Boolean(item.deprecated),
    };
}

function parseProxyFilterCondition(raw: unknown): ProxyFilterCondition | undefined {
    if (raw === null || raw === undefined) return undefined;
    if (typeof raw !== 'object') {
        return { kind: PROXY_CONDITION_KIND.unsupported, raw };
    }
    const obj = raw as Record<string, unknown>;

    // PAPI returns enums as {type: "VariantName", value: {...}}
    const variantType = obj.type as string | undefined;
    const variantValue = (obj.value as Record<string, unknown>) ?? obj;

    const isParamLessThan = variantType === 'ParamLessThan' || PROXY_CONDITION_RUNTIME_KEY.paramLessThan in obj;
    if (isParamLessThan) {
        const entry =
            variantType === 'ParamLessThan'
                ? variantValue
                : (obj[PROXY_CONDITION_RUNTIME_KEY.paramLessThan] as Record<string, unknown>);
        if (!entry || typeof entry !== 'object') return { kind: PROXY_CONDITION_KIND.unsupported, raw };
        const paramNameRaw = normalizeRuntimeName(
            (entry as Record<string, unknown>).paramName ?? (entry as Record<string, unknown>).param_name,
        );
        if (!paramNameRaw) {
            return { kind: PROXY_CONDITION_KIND.unsupported, raw };
        }
        try {
            return {
                kind: PROXY_CONDITION_KIND.paramLessThan,
                paramName: canonicalizeProxyCallName(paramNameRaw),
                limitRao: BigInt((entry as Record<string, unknown>).limit as string | number | bigint).toString(),
            };
        } catch (err) {
            debug('[proxy-filter]', 'parse ParamLessThan condition failed', errDetail(err));
            return { kind: PROXY_CONDITION_KIND.unsupported, raw };
        }
    }

    const isNestedCallMustBe =
        variantType === 'NestedCallMustBe' || PROXY_CONDITION_RUNTIME_KEY.nestedCallMustBe in obj;
    if (isNestedCallMustBe) {
        const entry =
            variantType === 'NestedCallMustBe'
                ? variantValue
                : (obj[PROXY_CONDITION_RUNTIME_KEY.nestedCallMustBe] as Record<string, unknown>);
        if (!entry || typeof entry !== 'object') return { kind: PROXY_CONDITION_KIND.unsupported, raw };
        const palletRaw = normalizeRuntimeName(
            (entry as Record<string, unknown>).palletName ?? (entry as Record<string, unknown>).pallet_name,
        );
        const callRaw = normalizeRuntimeName(
            (entry as Record<string, unknown>).callName ?? (entry as Record<string, unknown>).call_name,
        );
        if (!palletRaw || !callRaw) {
            return { kind: PROXY_CONDITION_KIND.unsupported, raw };
        }
        return {
            kind: PROXY_CONDITION_KIND.nestedCallMustBe,
            palletName: canonicalizeProxyPalletName(palletRaw),
            callName: canonicalizeProxyCallName(callRaw),
        };
    }

    if (Object.keys(obj).length === 0) return undefined;
    return { kind: PROXY_CONDITION_KIND.unsupported, raw };
}

function parseProxyFilterCall(item: any): ProxyFilterCall | null {
    if (!item || typeof item !== 'object') return null;
    const rawPalletName = normalizeRuntimeName(item.palletName ?? item.pallet_name);
    if (!rawPalletName) return null;
    const palletName = canonicalizeProxyPalletName(rawPalletName);
    const rawCallName = item.callName ?? item.call_name;
    const callName = rawCallName === null || rawCallName === undefined ? '*' : normalizeRuntimeName(rawCallName);
    const parsed: ProxyFilterCall = {
        palletName,
        callName: callName ? canonicalizeProxyCallName(callName) : '*',
    };
    const condition = parseProxyFilterCondition(item.constraint);
    if (condition) {
        parsed.condition = condition;
    }
    return parsed;
}

function parseProxyFilterInfo(
    item: any,
    typesByIndex: Map<number, CachedProxyFilterData['types'][number]>,
): ProxyFilterInfo | null {
    if (!item || typeof item !== 'object') return null;
    const rawIndex = item.proxyType ?? item.proxy_type;
    const index = typeof rawIndex === 'number' ? rawIndex : Number(rawIndex);
    if (!Number.isInteger(index) || index < 0 || index > 255) return null;
    const proxyType = typesByIndex.get(index)?.name ?? normalizeRuntimeName(item.name);
    const filterMode = item.filterMode ?? item.filter_mode;
    if (!filterMode || typeof filterMode !== 'object') return null;

    // PAPI returns enums as {type: "AllowAll"} / {type: "Allow", value: [...]}
    const modeType = filterMode.type as string | undefined;
    if (modeType === 'AllowAll' || PROXY_FILTER_MODE_KEY.allowAll in filterMode) {
        return { proxyType, mode: 'AllowAll', calls: [] };
    }
    if (modeType === 'Allow' || PROXY_FILTER_MODE_KEY.allow in filterMode) {
        const rawCalls = modeType === 'Allow' ? filterMode.value : filterMode[PROXY_FILTER_MODE_KEY.allow];
        return {
            proxyType,
            mode: 'Allow',
            calls: Array.isArray(rawCalls)
                ? rawCalls.map(parseProxyFilterCall).filter((c: ProxyFilterCall | null): c is ProxyFilterCall => !!c)
                : [],
        };
    }
    return null;
}

function normalizeProxyFilterCondition(condition: ProxyFilterCondition | undefined): ProxyFilterCondition | undefined {
    if (!condition) return undefined;
    if (condition.kind !== PROXY_CONDITION_KIND.paramLessThan) return condition;
    const rawLimit = condition.limitRao as string | bigint | number;
    const limitRao = typeof rawLimit === 'bigint' ? rawLimit.toString() : String(rawLimit);
    if (limitRao === condition.limitRao) return condition;
    return { ...condition, limitRao };
}

function normalizeProxyFilterCallEntry(call: ProxyFilterCall): ProxyFilterCall {
    const condition = normalizeProxyFilterCondition(call.condition);
    if (condition === call.condition) {
        return {
            ...call,
            palletName: canonicalizeProxyPalletName(call.palletName),
            callName: canonicalizeProxyCallName(call.callName),
        };
    }
    return {
        ...call,
        palletName: canonicalizeProxyPalletName(call.palletName),
        callName: canonicalizeProxyCallName(call.callName),
        ...(condition ? { condition } : {}),
    };
}

function normalizeProxyFilterData(
    data: CachedProxyFilterData,
    nestedProxyRules?: ProxyFilterInfo['nestedProxyRules'],
): CachedProxyFilterData {
    let changed = false;
    const types = data.types.map((type) => {
        const name = normalizeProxyTypeName(type.name);
        if (name === type.name) return type;
        changed = true;
        return { ...type, name };
    });
    const filters = data.filters.map((filter) => {
        const proxyType = normalizeProxyTypeName(filter.proxyType);
        const calls = filter.calls.map(normalizeProxyFilterCallEntry);
        if (
            filter.nestedProxyRules === nestedProxyRules &&
            proxyType === filter.proxyType &&
            calls.every((call, index) => {
                const original = filter.calls[index];
                if (!original) return false;
                return (
                    call.palletName === canonicalizeProxyPalletName(original.palletName) &&
                    call.callName === canonicalizeProxyCallName(original.callName) &&
                    call.condition === normalizeProxyFilterCondition(original.condition)
                );
            })
        ) {
            return filter;
        }
        changed = true;
        return { ...filter, proxyType, calls, nestedProxyRules };
    });
    return changed
        ? {
              ...data,
              types,
              filters,
          }
        : data;
}

/* ── Public API ─────────────────────────────────────────────────────── */

/**
 * Fetches and caches proxy type metadata (names, indices, deprecated flags, filters).
 * Uses ProxyFilterRuntimeApi when available; falls back to metadata-derived enum.
 */
export async function getProxyFilterData(source: ChainHandle, _rpcEndpoint: string): Promise<CachedProxyFilterData> {
    let nestedProxyRules: ProxyFilterInfo['nestedProxyRules'];
    try {
        const metadata = parseMetadataHex(source.getMetadataHex());
        const proxy = metadata.unified.pallets.find((pallet) => pallet.name === PALLETS.Proxy);
        if (proxy?.storage) {
            nestedProxyRules = proxy.storage?.items.some((entry) => entry.name === STORAGE.Proxy.AnnouncementValidFrom)
                ? 'release487'
                : 'legacy';
        }
    } catch (err) {
        debug('[proxy-filter]', 'nested proxy runtime metadata unavailable', errDetail(err));
    }
    const genesisHash = getGenesisHash(source);
    const specVersion = getSpecVersion(source);
    const storageKey = getStorageKey(genesisHash, specVersion);

    if (cache && isCacheRecordValid(cache, genesisHash, specVersion)) {
        cache = { ...cache, data: normalizeProxyFilterData(cache.data, nestedProxyRules) };
        return cache.data;
    }

    try {
        const stored = await chrome.storage.local.get(storageKey);
        const parsed = stored[storageKey] as unknown;
        if (isProxyFilterCacheRecord(parsed) && isCacheRecordValid(parsed, genesisHash, specVersion)) {
            const normalized = normalizeProxyFilterData(parsed.data, nestedProxyRules);
            cache = { ...parsed, data: normalized };
            return normalized;
        }
    } catch (err) {
        debug('[proxy-filter]', 'storage read failed', errDetail(err));
    }

    const data = normalizeProxyFilterData(
        await fetchProxyFilterDataFromChainHandle(source, specVersion),
        nestedProxyRules,
    );

    try {
        cache = { genesisHash, specVersion, fetchedAt: Date.now(), data };
        await chrome.storage.local.set({ [storageKey]: cache });
    } catch (err) {
        debug('[proxy-filter]', 'storage write failed', errDetail(err));
    }

    cache = { genesisHash, specVersion, fetchedAt: Date.now(), data };
    return data;
}

async function fetchProxyFilterDataFromChainHandle(
    chain: ChainHandle,
    specVersion: number,
): Promise<CachedProxyFilterData> {
    try {
        const filtersResult = (await chain.runtimeCall(
            RUNTIME_APIS.ProxyFilterRuntimeApi,
            RUNTIME_API_METHODS.ProxyFilterRuntimeApi.getProxyFilters,
            [undefined],
        )) as any[] | null;

        if (filtersResult && Array.isArray(filtersResult) && filtersResult.length > 0) {
            const types: CachedProxyFilterData['types'] = [];
            const filters: ProxyFilterInfo[] = [];
            const typesByIndex = new Map<number, CachedProxyFilterData['types'][number]>();

            for (const item of filtersResult) {
                const typeEntry = parseProxyTypeFromFilterItem(item);
                if (typeEntry) {
                    types.push(typeEntry);
                    typesByIndex.set(typeEntry.index, typeEntry);
                }
                const parsedFilter = parseProxyFilterInfo(item, typesByIndex);
                if (parsedFilter) filters.push(parsedFilter);
            }

            if (types.length > 0) {
                return { specVersion, types, filters };
            }
        }
    } catch (err) {
        debug('[proxy-filter]', 'ChainHandle getProxyFilters failed, trying getProxyTypes', errDetail(err));
    }

    try {
        const typesResult = (await chain.runtimeCall(
            RUNTIME_APIS.ProxyFilterRuntimeApi,
            RUNTIME_API_METHODS.ProxyFilterRuntimeApi.getProxyTypes,
        )) as any[] | null;

        if (typesResult && Array.isArray(typesResult)) {
            const types: CachedProxyFilterData['types'] = [];
            for (const item of typesResult) {
                const parsed = parseProxyTypeInfo(item);
                if (parsed) types.push(parsed);
            }
            if (types.length > 0) {
                return { specVersion, types, filters: [] };
            }
        }
    } catch (err) {
        debug('[proxy-filter]', 'ChainHandle getProxyTypes failed', errDetail(err));
    }

    if (KNOWN_GENESIS_HASHES.has(chain.genesisHash)) {
        debug('[proxy-filter]', 'runtime API unavailable, using hardcoded Bittensor proxy types', null);
        return { specVersion, types: BITTENSOR_FALLBACK_PROXY_TYPES, filters: [] };
    }

    return { specVersion, types: [], filters: [] };
}

const BITTENSOR_FALLBACK_PROXY_TYPES: CachedProxyFilterData['types'] = [
    { name: 'Any', index: 0, deprecated: false },
    { name: 'Owner', index: 1, deprecated: false },
    { name: 'NonCritical', index: 2, deprecated: false },
    { name: 'NonTransfer', index: 3, deprecated: false },
    { name: 'Senate', index: 4, deprecated: true },
    { name: 'NonFungible', index: 5, deprecated: false },
    { name: 'Triumvirate', index: 6, deprecated: true },
    { name: 'Governance', index: 7, deprecated: true },
    { name: 'Staking', index: 8, deprecated: false },
];

/** Returns the proxy type name for a given SCALE variant index, or `Unknown(N)` if cache is empty. */
export function getProxyTypeName(index: number): string {
    const entry = cache?.data.types.find((t) => t.index === index);
    return entry?.name ?? `Unknown(${index})`;
}

/** Returns the SCALE variant index for a proxy type name. Throws if not found (fail-fast). */
export function getProxyTypeIndex(name: string): number {
    if (!cache) throw new Error(`Proxy filter cache not populated — cannot resolve "${name}"`);
    const entry = cache.data.types.find((t) => t.name === name);
    if (entry === undefined) throw new Error(`Unknown ProxyType "${name}"`);
    return entry.index;
}

/* ── Filter logic ──────────────────────────────────────────────────── */

/* ── Testing helpers ───────────────────────────────────────────────── */

/** @internal — only for tests */
export function _setCache(data: CachedProxyFilterData | null, genesisHash = '0xtest', fetchedAt = Date.now()): void {
    cache = data ? { genesisHash, specVersion: data.specVersion, fetchedAt, data } : null;
}

/** @internal — only for tests */
export function _getCache(): ProxyFilterCacheRecord | null {
    return cache;
}

/** @internal — only for tests */
export function _parseProxyFilterCallForTest(item: unknown): ProxyFilterCall | null {
    return parseProxyFilterCall(item);
}
