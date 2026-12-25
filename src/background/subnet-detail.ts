import type { SubnetDetailData } from '../shared/messages';
import { SUBNET_DETAIL_CACHE_TTL_MS, SUBNET_DETAIL_CACHE_KEY, ROOT_SUBNET, RAO_PER_TAO } from '../shared/constants';
import type { SubnetPricePeriod } from '../shared/subnet-discover';
import { computeSubnetMarketCapTao } from '../shared/subnet-discover';
import { getChainHandle, RUNTIME_APIS, RUNTIME_API_METHODS, STORAGE, PALLETS } from './chain';
import type { ChainHandle } from './chain';
import { getSubnetMetadataAll } from './subnet-metadata';
import { decodeHex, decodeCompactU8Array } from '../shared/codec';
import { safeDiscordContact, safeIdentityName, safeIdentityUrl, safeSubnetName } from '../shared/identity-links';
import { debug, errDetail } from '../shared/logger';

interface CachedSubnetDetail {
    data: SubnetDetailBaseData;
    fetchedAt: number;
}

type SubnetMarketFields = Pick<
    SubnetDetailData,
    'priceTao' | 'marketCapTao' | 'selectedChangePeriod' | 'selectedChangePct' | 'emissionPct'
>;

type SubnetDetailBaseData = Omit<SubnetDetailData, keyof SubnetMarketFields>;

export async function getSubnetDetail(
    netuid: number,
    rpcEndpoint: string,
    genesisHash: string,
    currentPriceTao: number | null,
    selectedChangePeriod: SubnetPricePeriod,
    selectedChangePct: number | null,
    emissionPct: number | null,
): Promise<SubnetDetailData> {
    const [base, marketCapTao] = await Promise.all([
        readBaseData(netuid, rpcEndpoint, genesisHash),
        readMarketCap(netuid, rpcEndpoint, currentPriceTao),
    ]);
    return {
        ...withCheckedIdentity(base),
        priceTao: currentPriceTao,
        marketCapTao,
        selectedChangePeriod,
        selectedChangePct,
        emissionPct,
    };
}

/** The names and links written on chain, checked on the way out so that a copy on disk is too. */
function withCheckedIdentity(data: SubnetDetailBaseData): SubnetDetailBaseData {
    const { github, discord, website } = data.links;
    return {
        ...data,
        name: safeSubnetName(data.name, data.netuid),
        links: {
            github: safeIdentityUrl('github', github),
            discord: safeIdentityUrl('discord', discord),
            website: safeIdentityUrl('website', website),
        },
        ownerName: safeIdentityName(data.ownerName) || null,
        ownerGithub: safeIdentityUrl('github', data.ownerGithub),
        ownerDiscord: safeDiscordContact(data.ownerDiscord),
        ownerUrl: safeIdentityUrl('website', data.ownerUrl),
    };
}

/** Computed from the reading Discover takes its own from, so that both screens show one figure. */
async function readMarketCap(netuid: number, rpcEndpoint: string, spotPriceTao: number | null): Promise<number | null> {
    try {
        const subnets = await getSubnetMetadataAll(rpcEndpoint, { figures: true });
        const subnet = subnets.find((s) => s.netuid === netuid);
        return subnet ? computeSubnetMarketCapTao(subnet, spotPriceTao) : null;
    } catch (err) {
        debug('[subnet-detail]', 'market cap read failed', errDetail(err));
        return null;
    }
}

async function readBaseData(netuid: number, rpcEndpoint: string, genesisHash: string): Promise<SubnetDetailBaseData> {
    const cacheKey = SUBNET_DETAIL_CACHE_KEY(genesisHash, netuid);

    try {
        const stored = await chrome.storage.local.get(cacheKey);
        const cached = stored[cacheKey] as CachedSubnetDetail | undefined;
        if (cached && Date.now() - cached.fetchedAt < SUBNET_DETAIL_CACHE_TTL_MS) return cached.data;
    } catch (err) {
        debug('[subnet-detail]', 'cache read failed', errDetail(err));
    }

    const chain = await getChainHandle(rpcEndpoint);
    const baseData = await fetchSubnetDetailFromChain(chain, netuid);
    if (baseData.validatorCount === null) return baseData;

    try {
        const entry: CachedSubnetDetail = { data: baseData, fetchedAt: Date.now() };
        await chrome.storage.local.set({ [cacheKey]: entry });
    } catch (err) {
        debug('[subnet-detail]', 'cache write failed', errDetail(err));
    }
    return baseData;
}

async function fetchSubnetDetailFromChain(chain: ChainHandle, netuid: number): Promise<SubnetDetailBaseData> {
    const raw = (await chain.runtimeCall(
        RUNTIME_APIS.SubnetInfoRuntimeApi,
        RUNTIME_API_METHODS.SubnetInfoRuntimeApi.getDynamicInfo,
        [netuid],
    )) as Record<string, unknown> | null;
    if (!raw) throw new Error(`No DynamicInfo for netuid ${netuid}`);

    const name = decodeCompactU8Array(raw.subnetName ?? raw.subnet_name);
    const tokenSymbol = decodeCompactU8Array(raw.tokenSymbol ?? raw.token_symbol) || 'α';

    const identity = (raw.subnetIdentity ?? raw.subnet_identity ?? {}) as Record<string, unknown>;
    const logoUrl = decodeHex(identity.logo_url ?? identity.logoUrl ?? identity.logo) || null;
    const description = decodeHex(identity.description) || null;
    const github = decodeHex(identity.github_repo ?? identity.githubRepo) || null;
    const discord = decodeHex(identity.discord) || null;
    const website = decodeHex(identity.subnet_url ?? identity.subnetUrl) || null;

    const taoInRao = BigInt((raw.taoIn ?? raw.tao_in ?? 0) as string | number);
    const volumeRao = BigInt((raw.subnetVolume ?? raw.subnet_volume ?? 0) as string | number);

    const taoInPool = Number(taoInRao) / RAO_PER_TAO;
    const subnetVolume = Number(volumeRao) / RAO_PER_TAO;

    const tempo = Number(raw.tempo ?? 0);

    const ownerHotkey = String(raw.ownerHotkey ?? raw.owner_hotkey ?? '');
    const ownerColdkey = String(raw.ownerColdkey ?? raw.owner_coldkey ?? '');

    let extras = UNKNOWN_EXTRAS;
    try {
        extras = await fetchMetagraphExtras(chain, netuid);
    } catch (err) {
        debug('[subnet-detail]', 'metagraph extras fetch failed', errDetail(err));
    }

    let ownerIdentity = EMPTY_OWNER_IDENTITY;
    if (ownerColdkey) {
        try {
            ownerIdentity = await resolveOwnerIdentity(chain, ownerColdkey);
        } catch (err) {
            debug('[subnet-detail]', 'owner identity resolution failed', errDetail(err));
        }
    }

    return {
        netuid,
        name: netuid === ROOT_SUBNET.netuid ? ROOT_SUBNET.name : name,
        tokenSymbol: netuid === ROOT_SUBNET.netuid ? ROOT_SUBNET.tokenSymbol : tokenSymbol,
        logoUrl,
        description,
        taoInPool,
        subnetVolume,
        tempo,
        ...extras,
        ownerColdkey,
        ownerHotkey,
        ...ownerIdentity,
        links: { github, discord, website },
    };
}

type MetagraphExtras = Pick<SubnetDetailData, 'numUids' | 'maxUids' | 'maxValidators' | 'validatorCount'>;

const UNKNOWN_EXTRAS: MetagraphExtras = { numUids: null, maxUids: null, maxValidators: null, validatorCount: null };

const SELECTIVE_INDEXES = {
    NUM_UIDS: 30,
    MAX_UIDS: 31,
    MAX_VALIDATORS: 29,
    VALIDATOR_PERMIT: 57,
};

async function fetchMetagraphExtras(chain: ChainHandle, netuid: number): Promise<MetagraphExtras> {
    const indexes = [
        SELECTIVE_INDEXES.NUM_UIDS,
        SELECTIVE_INDEXES.MAX_UIDS,
        SELECTIVE_INDEXES.MAX_VALIDATORS,
        SELECTIVE_INDEXES.VALIDATOR_PERMIT,
    ];

    const json = (await chain.runtimeCall(
        RUNTIME_APIS.SubnetInfoRuntimeApi,
        RUNTIME_API_METHODS.SubnetInfoRuntimeApi.getSelectiveMechagraph,
        [netuid, 0, indexes],
    )) as Record<string, unknown> | null;
    if (!json) return UNKNOWN_EXTRAS;

    const validatorPermit: boolean[] = (json.validatorPermit ?? json.validator_permit ?? []) as boolean[];

    return {
        numUids: Number(json.numUids ?? json.num_uids ?? 0),
        maxUids: Number(json.maxUids ?? json.max_uids ?? 0),
        maxValidators: Number(json.maxValidators ?? json.max_validators ?? 0),
        validatorCount: validatorPermit.filter(Boolean).length,
    };
}

interface OwnerIdentity {
    ownerName: string | null;
    ownerUrl: string | null;
    ownerGithub: string | null;
    ownerImage: string | null;
    ownerDiscord: string | null;
    ownerDescription: string | null;
}

const EMPTY_OWNER_IDENTITY: OwnerIdentity = {
    ownerName: null,
    ownerUrl: null,
    ownerGithub: null,
    ownerImage: null,
    ownerDiscord: null,
    ownerDescription: null,
};

function decodeIdentityField(raw: unknown): string | null {
    if (!raw) return null;
    let value: string | undefined;
    if (typeof raw === 'string') {
        value = raw.startsWith('0x') ? decodeHex(raw) : raw;
    } else {
        value = decodeCompactU8Array(raw);
    }
    if (!value) return null;
    const trimmed = value.trim();
    return trimmed || null;
}

async function resolveOwnerIdentity(chain: ChainHandle, coldkey: string): Promise<OwnerIdentity> {
    const decoded = (await chain.getStorage(PALLETS.SubtensorModule, STORAGE.SubtensorModule.IdentitiesV2, [
        coldkey,
    ])) as Record<string, unknown> | undefined;
    if (!decoded) return EMPTY_OWNER_IDENTITY;

    return {
        ownerName: decodeIdentityField(decoded.name),
        ownerUrl: decodeIdentityField(decoded.url),
        ownerGithub: decodeIdentityField(decoded.github_repo ?? decoded.githubRepo),
        ownerImage: decodeIdentityField(decoded.image),
        ownerDiscord: decodeIdentityField(decoded.discord),
        ownerDescription: decodeIdentityField(decoded.description),
    };
}
