import { RAO_PER_TAO, ROOT_SUBNET } from './constants';
import type { SubnetMeta } from './types';

export const SUBNET_PRICE_PERIODS = ['1h', '24h', '7d', '30d', '90d'] as const;
export type SubnetPricePeriod = (typeof SUBNET_PRICE_PERIODS)[number];

export const DEFAULT_SUBNET_PRICE_PERIOD: SubnetPricePeriod = '24h';

export const SUBNET_PRICE_PERIOD_BLOCKS: Record<SubnetPricePeriod, number> = {
    '1h': 300,
    '24h': 7200,
    '7d': 50400,
    '30d': 216000,
    '90d': 648000,
};

export const SUBNET_PRICE_PERIOD_TTL_MS: Record<SubnetPricePeriod, number> = {
    '1h': 5 * 60 * 1000,
    '24h': 60 * 60 * 1000,
    '7d': 6 * 60 * 60 * 1000,
    '30d': 12 * 60 * 60 * 1000,
    '90d': 24 * 60 * 60 * 1000,
};

export type SubnetChangeMap = Record<SubnetPricePeriod, number | null>;

export const EMPTY_SUBNET_CHANGE_MAP: SubnetChangeMap = {
    '1h': null,
    '24h': null,
    '7d': null,
    '30d': null,
    '90d': null,
};

export interface SubnetActivityInput {
    netuid: number;
    tempo: number;
    taoIn: string | bigint | number | null | undefined;
    alphaIn: string | bigint | number | null | undefined;
}

type SubnetEmissionInput = Pick<SubnetMeta, 'netuid' | 'taoInEmission' | 'excessTao'>;

export function isSubnetPricePeriod(value: unknown): value is SubnetPricePeriod {
    return typeof value === 'string' && (SUBNET_PRICE_PERIODS as readonly string[]).includes(value);
}

export function createEmptySubnetChangeMap(): SubnetChangeMap {
    return { ...EMPTY_SUBNET_CHANGE_MAP };
}

export function parseRao(value: string | bigint | number | null | undefined): bigint | null {
    if (typeof value === 'bigint') return value >= 0n ? value : null;
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return null;
        return BigInt(value);
    }
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    return BigInt(trimmed);
}

export function raoToTaoNumber(value: bigint): number {
    return Number(value) / RAO_PER_TAO;
}

type SubnetMarketCapInput = Pick<
    SubnetMeta,
    'netuid' | 'alphaIn' | 'alphaOut' | 'alphaBurned' | 'protocolAlpha' | 'movingPrice'
>;

/**
 * The alpha in circulation, so without what was burned or what the chain holds, at the chain's moving price, or at the
 * spot price until the subnet has one. Root's alpha is TAO. Null when a part is unread.
 */
export function computeSubnetMarketCapTao(subnet: SubnetMarketCapInput, spotPriceTao: number | null): number | null {
    const alphaOut = parseRao(subnet.alphaOut);
    if (alphaOut === null) return null;
    if (subnet.netuid === ROOT_SUBNET.netuid) return raoToTaoNumber(alphaOut);

    const [alphaIn, burned, protocol] = [subnet.alphaIn, subnet.alphaBurned, subnet.protocolAlpha].map(parseRao);
    const price = subnet.movingPrice > 0 ? subnet.movingPrice : spotPriceTao;
    if (alphaIn === null || burned === null || protocol === null || price === null) return null;
    return raoToTaoNumber(alphaIn + alphaOut - burned - protocol) * price;
}

export function computeTaoInPool(taoIn: string | bigint | number | null | undefined): number | null {
    const taoInRao = parseRao(taoIn);
    if (taoInRao === null || taoInRao === 0n) return null;
    return raoToTaoNumber(taoInRao);
}

export function computeSubnetVolume(subnetVolume: string | bigint | number | null | undefined): number | null {
    const volumeRao = parseRao(subnetVolume);
    if (volumeRao === null) return null;
    return raoToTaoNumber(volumeRao);
}

export function computePriceChangePct(
    currentPrice: number | null | undefined,
    historicalPrice: number | null | undefined,
): number | null {
    if (typeof currentPrice !== 'number' || typeof historicalPrice !== 'number') return null;
    if (!Number.isFinite(currentPrice) || !Number.isFinite(historicalPrice) || historicalPrice === 0) return null;
    return ((currentPrice - historicalPrice) / historicalPrice) * 100;
}

export function isActiveDiscoverSubnet(input: SubnetActivityInput): boolean {
    if (input.netuid === ROOT_SUBNET.netuid) return false;
    if (input.tempo <= 0) return false;
    const taoIn = parseRao(input.taoIn) ?? 0n;
    const alphaIn = parseRao(input.alphaIn) ?? 0n;
    return taoIn > 0n || alphaIn > 0n;
}

/** Each subnet's share of the TAO emitted, injected and bought with, in percent; unknown when either part is. */
export function computeSubnetEmissionPct(subnets: readonly SubnetEmissionInput[]): Map<number, number | null> {
    const emissions = new Map<number, bigint>();
    let total: bigint | null = 0n;

    for (const { netuid, taoInEmission, excessTao } of subnets) {
        if (netuid === ROOT_SUBNET.netuid) continue;
        const injected = parseRao(taoInEmission);
        const bought = parseRao(excessTao);
        const emission = injected === null || bought === null ? null : injected + bought;
        emissions.set(netuid, emission ?? 0n);
        total = total === null || emission === null ? null : total + emission;
    }

    return new Map(
        [...emissions].map(([netuid, emission]) => [netuid, total ? (Number(emission) / Number(total)) * 100 : null]),
    );
}
