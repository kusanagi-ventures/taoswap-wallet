/**
 * Service worker module: what the chain says of every subnet, read at one block: its display data (name, logo, token
 * symbol) and the figures of Discover.
 *
 * Caching tiers:
 * 1. In-memory (SUBNET_METADATA_TTL_MS = 5 min) — fastest path.
 * 2. Disk (SUBNET_METADATA_DISK_TTL_MS = 1 h, SWR) — survives service worker restarts; not for figures.
 * 3. Network — single-flight per endpoint, to avoid a thundering herd.
 */
import { SUBNET_METADATA_TTL_MS, SUBNET_METADATA_DISK_TTL_MS, STORAGE_KEYS, ROOT_SUBNET } from '../shared/constants';
import { getLocalStorageValue, setLocalStorageValue } from '../platform/storage';
import type { SubnetMeta } from '../shared/types';
import { decodeHex, decodeCompactU8Array } from '../shared/codec';
import { safeSubnetName } from '../shared/identity-links';
import { debug, errDetail } from '../shared/logger';
import { getChainHandle, RUNTIME_APIS, RUNTIME_API_METHODS, PALLETS, STORAGE, type ChainHandle } from './chain';
import { RPC_METHODS } from './chain/consts';

/** The chain's I96F32 holds 32 bits of fraction. */
const FIXED_POINT_ONE = 2 ** 32;

interface SubnetMetadataDiskEntry {
    endpoint: string;
    data: SubnetMeta[];
    fetchedAt: number;
}

let cache: { data: SubnetMeta[]; fetchedAt: number; endpoint: string } | null = null;

/** The read under way for each endpoint, shared by whoever asks meanwhile. */
const refreshes = new Map<string, Promise<SubnetMeta[]>>();

type SubnetStorageFigures = Pick<SubnetMeta, 'alphaBurned' | 'protocolAlpha' | 'excessTao'>;

function decodeDynamicInfoItem(item: any): Omit<SubnetMeta, keyof SubnetStorageFigures> | null {
    if (!item || typeof item.netuid !== 'number') return null;

    const netuid: number = item.netuid;

    const tokenSymbol = decodeCompactU8Array(item.tokenSymbol ?? item.token_symbol);

    const identity = item.subnetIdentity ?? item.subnet_identity ?? {};
    const logoUrl = decodeHex(identity.logo ?? identity.logoUrl ?? identity.logo_url);
    const description = decodeHex(identity.description);
    const name =
        decodeCompactU8Array(item.subnetName ?? item.subnet_name) ||
        decodeHex(identity.subnetName ?? identity.subnet_name);

    const tempo = typeof item.tempo === 'number' ? item.tempo : 0;
    const taoIn = String(item.taoIn ?? item.tao_in ?? '0');
    const alphaIn = String(item.alphaIn ?? item.alpha_in ?? '0');
    const alphaOut = String(item.alphaOut ?? item.alpha_out ?? '0');
    const taoInEmission = String(item.taoInEmission ?? item.tao_in_emission ?? '0');
    const subnetVolume = String(item.subnetVolume ?? item.subnet_volume ?? '0');
    const isActive = netuid === 0 || (tempo > 0 && (taoIn !== '0' || alphaIn !== '0'));

    return {
        netuid,
        name: safeSubnetName(name, netuid),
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
        movingPrice: Number(item.movingPrice ?? item.moving_price ?? 0) / FIXED_POINT_ONE,
        registeredAt: Number(item.networkRegisteredAt ?? item.network_registered_at ?? 0),
    };
}

/** One figure of each subnet, in rao, null for all when it could not be read. */
async function readFigure(
    chain: ChainHandle,
    [pallet, entry]: readonly [string, string],
    netuids: number[],
    blockHash: string,
): Promise<Array<string | null>> {
    try {
        const values = (await chain.batchGetStorage(
            pallet,
            entry,
            netuids.map((netuid) => [netuid]),
            blockHash,
        )) as Array<bigint | undefined>;
        return values.map((value) => String(value ?? 0n));
    } catch (err) {
        debug('[subnet-metadata]', `${pallet}.${entry} read failed`, errDetail(err));
        return netuids.map(() => null);
    }
}

const lacksFigure = ({ alphaBurned, protocolAlpha, excessTao }: SubnetMeta): boolean =>
    alphaBurned == null || protocolAlpha == null || excessTao == null;

/** Fetches subnet metadata from the network, updates memory + disk caches. */
async function fetchFromNetwork(rpcEndpoint: string): Promise<SubnetMeta[]> {
    const chain = await getChainHandle(rpcEndpoint);
    const blockHash = (await chain.request(RPC_METHODS.chain_getBlockHash, [])) as string;
    const items = (await chain.runtimeCall(
        RUNTIME_APIS.SubnetInfoRuntimeApi,
        RUNTIME_API_METHODS.SubnetInfoRuntimeApi.getAllDynamicInfo,
        [],
        blockHash,
    )) as any[] | null;
    const infos = (items ?? []).flatMap((item) => decodeDynamicInfoItem(item) ?? []);

    const netuids = infos.map(({ netuid }) => netuid);
    const [burned, protocol, excess] = await Promise.all(
        (
            [
                [PALLETS.AlphaAssets, STORAGE.AlphaAssets.AlphaBurned],
                [PALLETS.SubtensorModule, STORAGE.SubtensorModule.SubnetProtocolAlpha],
                [PALLETS.SubtensorModule, STORAGE.SubtensorModule.SubnetExcessTao],
            ] as const
        ).map((source) => readFigure(chain, source, netuids, blockHash)),
    );
    const subnets: SubnetMeta[] = infos.map((info, i) => ({
        ...info,
        alphaBurned: burned[i],
        protocolAlpha: protocol[i],
        excessTao: excess[i],
    }));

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
            movingPrice: 0,
            registeredAt: 0,
            alphaBurned: '0',
            protocolAlpha: '0',
            excessTao: '0',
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

function refresh(rpcEndpoint: string): Promise<SubnetMeta[]> {
    const underWay = refreshes.get(rpcEndpoint);
    if (underWay) return underWay;
    const read = fetchFromNetwork(rpcEndpoint).finally(() => refreshes.delete(rpcEndpoint));
    refreshes.set(rpcEndpoint, read);
    return read;
}

/**
 * The copy on disk, unless it is another endpoint's or was written before a field this version reads.
 * Its names are checked again, since the version that wrote them may not have done it.
 */
async function readDiskEntry(rpcEndpoint: string): Promise<SubnetMetadataDiskEntry | null> {
    try {
        const stored = await getLocalStorageValue<SubnetMetadataDiskEntry>(STORAGE_KEYS.subnetMetadataCache);
        if (stored?.endpoint !== rpcEndpoint || !Array.isArray(stored.data)) return null;
        if (stored.data.some(({ registeredAt }) => registeredAt === undefined)) return null;
        const data = stored.data.map((subnet) => ({ ...subnet, name: safeSubnetName(subnet.name, subnet.netuid) }));
        return { ...stored, data };
    } catch (err) {
        debug('[subnet-metadata]', 'disk cache read failed', errDetail(err));
        return null;
    }
}

/** Every subnet. With `figures`, a copy older than the memory's is only for a node that does not answer. */
export async function getSubnetMetadataAll(
    rpcEndpoint: string,
    { figures = false }: { figures?: boolean } = {},
): Promise<SubnetMeta[]> {
    // 1. Memory cache — fastest path, unless a figure asked for could not be read
    if (cache && cache.endpoint === rpcEndpoint && Date.now() - cache.fetchedAt < SUBNET_METADATA_TTL_MS) {
        if (!figures || !cache.data.some(lacksFigure)) return cache.data;
    }

    // 2. Disk cache read
    const diskEntry = await readDiskEntry(rpcEndpoint);
    if (!figures && diskEntry && Date.now() - diskEntry.fetchedAt < SUBNET_METADATA_DISK_TTL_MS) {
        // Serve stale-while-revalidate from disk and kick off a background refresh
        cache = { data: diskEntry.data, fetchedAt: diskEntry.fetchedAt, endpoint: rpcEndpoint };
        refresh(rpcEndpoint).catch((err) => {
            debug('[subnet-metadata]', 'background refresh failed', errDetail(err));
        });
        return diskEntry.data;
    }

    // 3. Disk absent, stale or not enough — fetch from network; on failure serve the disk as last resort
    try {
        return await refresh(rpcEndpoint);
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
    refreshes.clear();
}
