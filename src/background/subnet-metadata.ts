/**
 * Service worker module: subnet metadata fetching via SubnetInfoRuntimeApi.getAllDynamicInfo().
 * Single source of truth for subnet display data (name, logo, token symbol).
 *
 * Caching tiers:
 * 1. In-memory (SUBNET_METADATA_TTL_MS = 5 min) — fastest path.
 * 2. Disk (SUBNET_METADATA_DISK_TTL_MS = 1 h, SWR) — survives service worker restarts.
 * 3. Network — single-flight via bgRefreshPromises to avoid thundering herd.
 */
import { xxhashAsU8a } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import { SUBNET_METADATA_TTL_MS, SUBNET_METADATA_DISK_TTL_MS, STORAGE_KEYS, ROOT_SUBNET } from '../shared/constants';
import { getLocalStorageValue, setLocalStorageValue } from '../platform/storage';
import type { SubnetMeta } from '../shared/types';
import { decodeHex, decodeCompactU8Array } from '../shared/codec';
import { debug, errDetail } from '../shared/logger';
import { getChainHandle, RUNTIME_APIS, RUNTIME_API_METHODS, PALLETS, STORAGE } from './chain';
import { RPC_METHODS } from './chain/consts';

interface SubnetMetadataDiskEntry {
    endpoint: string;
    data: SubnetMeta[];
    fetchedAt: number;
}

let cache: { data: SubnetMeta[]; fetchedAt: number; endpoint: string } | null = null;

/** Tracks in-flight background refresh promises per endpoint — single-flight guard. */
const bgRefreshPromises = new Map<string, Promise<void>>();

const STORAGE_ENTRIES_PAGE_SIZE = 1000;

function subnetExcessTaoPrefix(): string {
    const a = xxhashAsU8a(PALLETS.SubtensorModule, 128);
    const b = xxhashAsU8a(STORAGE.SubtensorModule.SubnetExcessTao, 128);
    const combined = new Uint8Array(a.length + b.length);
    combined.set(a);
    combined.set(b, a.length);
    return u8aToHex(combined);
}

function parseNetuidFromKey(keyHex: string, prefixHexLen: number): number | null {
    const suffix = keyHex.slice(prefixHexLen);
    if (suffix.length === 4) {
        return parseInt(suffix.slice(0, 2), 16) | (parseInt(suffix.slice(2, 4), 16) << 8);
    }
    if (suffix.length >= 20) {
        const netuidHex = suffix.slice(16, 20);
        return parseInt(netuidHex.slice(0, 2), 16) | (parseInt(netuidHex.slice(2, 4), 16) << 8);
    }
    return null;
}

function decodeLeHexValue(hex: string | null): string {
    if (!hex || hex === '0x' || hex.length < 4) return '0';
    const bytes = hex.slice(2);
    let value = 0n;
    for (let i = 0; i < bytes.length && i < 32; i += 2) {
        value |= BigInt(parseInt(bytes.slice(i, i + 2), 16)) << BigInt((i / 2) * 8);
    }
    return value.toString();
}

function decodeDynamicInfoItem(item: any): SubnetMeta | null {
    if (!item || typeof item.netuid !== 'number') return null;

    const netuid: number = item.netuid;

    let name = decodeCompactU8Array(item.subnetName ?? item.subnet_name);
    const tokenSymbol = decodeCompactU8Array(item.tokenSymbol ?? item.token_symbol);

    const identity = item.subnetIdentity ?? item.subnet_identity ?? {};
    const logoUrl = decodeHex(identity.logo ?? identity.logoUrl ?? identity.logo_url);
    const description = decodeHex(identity.description);

    if (!name) {
        name = decodeHex(identity.subnetName ?? identity.subnet_name) || `Subnet ${netuid}`;
    }

    const tempo = typeof item.tempo === 'number' ? item.tempo : 0;
    const taoIn = String(item.taoIn ?? item.tao_in ?? '0');
    const alphaIn = String(item.alphaIn ?? item.alpha_in ?? '0');
    const alphaOut = String(item.alphaOut ?? item.alpha_out ?? '0');
    const taoInEmission = String(item.taoInEmission ?? item.tao_in_emission ?? '0');
    const subnetVolume = String(item.subnetVolume ?? item.subnet_volume ?? '0');
    const isActive = netuid === 0 || (tempo > 0 && (taoIn !== '0' || alphaIn !== '0'));

    return {
        netuid,
        name,
        description,
        logoUrl,
        tokenSymbol,
        tempo,
        taoIn,
        alphaIn,
        alphaOut,
        taoInEmission,
        subnetVolume,
        isActive,
    };
}

/** Fetches subnet metadata from the network, updates memory + disk caches. */
async function fetchFromNetwork(rpcEndpoint: string): Promise<SubnetMeta[]> {
    const chain = await getChainHandle(rpcEndpoint);

    let items: any[];
    try {
        const result = await chain.runtimeCall(
            RUNTIME_APIS.SubnetInfoRuntimeApi,
            RUNTIME_API_METHODS.SubnetInfoRuntimeApi.getAllDynamicInfo,
        );
        items = (result as any[]) ?? [];
    } catch (err) {
        debug('[subnet-metadata]', 'getAllDynamicInfo runtime call failed', errDetail(err));
        throw err;
    }

    const subnets: SubnetMeta[] = [];
    for (const item of items) {
        const parsed = decodeDynamicInfoItem(item);
        if (parsed) subnets.push(parsed);
    }

    const rootEntry = subnets.find((s) => s.netuid === ROOT_SUBNET.netuid);
    if (rootEntry) {
        rootEntry.name = ROOT_SUBNET.name;
        rootEntry.tokenSymbol = ROOT_SUBNET.tokenSymbol;
    } else {
        subnets.push({
            netuid: ROOT_SUBNET.netuid,
            name: ROOT_SUBNET.name,
            description: '',
            logoUrl: '',
            tokenSymbol: ROOT_SUBNET.tokenSymbol,
            tempo: 0,
            taoIn: '0',
            alphaIn: '0',
            alphaOut: '0',
            taoInEmission: '0',
            subnetVolume: '0',
            isActive: true,
        });
    }

    subnets.sort((a, b) => a.netuid - b.netuid);

    const fetchedAt = Date.now();
    cache = { data: subnets, fetchedAt, endpoint: rpcEndpoint };

    const diskEntry: SubnetMetadataDiskEntry = { endpoint: rpcEndpoint, data: subnets, fetchedAt };
    setLocalStorageValue<SubnetMetadataDiskEntry>(STORAGE_KEYS.subnetMetadataCache, diskEntry).catch((err) => {
        debug('[subnet-metadata]', 'disk cache write failed', errDetail(err));
    });

    return subnets;
}

export async function getSubnetMetadataAll(rpcEndpoint: string): Promise<SubnetMeta[]> {
    // 1. Memory cache — fastest path
    if (cache && cache.endpoint === rpcEndpoint && Date.now() - cache.fetchedAt < SUBNET_METADATA_TTL_MS) {
        return cache.data;
    }

    // 2. Disk cache read
    let diskEntry: SubnetMetadataDiskEntry | null = null;
    try {
        const stored = await getLocalStorageValue<SubnetMetadataDiskEntry>(STORAGE_KEYS.subnetMetadataCache);
        if (stored?.endpoint === rpcEndpoint && Array.isArray(stored.data)) {
            diskEntry = stored;
        }
    } catch (err) {
        debug('[subnet-metadata]', 'disk cache read failed', errDetail(err));
    }

    const now = Date.now();
    if (diskEntry && now - diskEntry.fetchedAt < SUBNET_METADATA_DISK_TTL_MS) {
        // Serve stale-while-revalidate from disk and kick off a background refresh
        cache = { data: diskEntry.data, fetchedAt: diskEntry.fetchedAt, endpoint: rpcEndpoint };
        if (!bgRefreshPromises.has(rpcEndpoint)) {
            const bg = fetchFromNetwork(rpcEndpoint)
                .catch((err) => {
                    debug('[subnet-metadata]', 'background refresh failed', errDetail(err));
                })
                .finally(() => {
                    bgRefreshPromises.delete(rpcEndpoint);
                }) as Promise<void>;
            bgRefreshPromises.set(rpcEndpoint, bg);
        }
        return diskEntry.data;
    }

    // 3. Disk absent or stale — fetch from network; on failure serve stale disk as last resort
    try {
        return await fetchFromNetwork(rpcEndpoint);
    } catch (err) {
        if (diskEntry) {
            debug('[subnet-metadata]', 'network fetch failed, serving stale disk data', errDetail(err));
            cache = { data: diskEntry.data, fetchedAt: diskEntry.fetchedAt, endpoint: rpcEndpoint };
            return diskEntry.data;
        }
        debug('[subnet-metadata]', 'network fetch failed, no disk fallback available', errDetail(err));
        throw err;
    }
}

export function clearSubnetMetadataCache(): void {
    cache = null;
    bgRefreshPromises.clear();
}

export async function fetchSubnetExcessTaoMap(rpcEndpoint: string): Promise<Map<number, string>> {
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const prefix = subnetExcessTaoPrefix();
        const keys = (await chain.request(RPC_METHODS.state_getKeysPaged, [
            prefix,
            STORAGE_ENTRIES_PAGE_SIZE,
            null,
        ])) as string[] | null;
        if (!keys || keys.length === 0) return new Map();

        const rawResult = (await chain.request(RPC_METHODS.state_queryStorageAt, [keys])) as Array<{
            changes: Array<[string, string | null]>;
        }> | null;
        if (!rawResult || rawResult.length === 0) return new Map();

        const result = new Map<number, string>();
        const prefixHexLen = prefix.length;
        for (const [key, value] of rawResult[0].changes) {
            const netuid = parseNetuidFromKey(key, prefixHexLen);
            if (netuid === null || !Number.isInteger(netuid)) continue;
            result.set(netuid, decodeLeHexValue(value));
        }
        return result;
    } catch (err) {
        debug('[subnet-metadata]', 'fetchSubnetExcessTaoMap failed', errDetail(err));
        return new Map();
    }
}
