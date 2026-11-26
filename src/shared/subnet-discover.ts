import { RAO_PER_TAO, ROOT_SUBNET } from './constants';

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
    '1h': 15 * 60 * 1000,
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

export interface SubnetEmissionInput {
    netuid: number;
    taoInEmission: string | bigint | number | null | undefined;
    excessTao: string | bigint | number | null | undefined;
}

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

export function computeSubnetMarketCapTao(
    taoIn: string | bigint | number | null | undefined,
    alphaIn: string | bigint | number | null | undefined,
    alphaOut: string | bigint | number | null | undefined,
): number | null {
    const taoInRao = parseRao(taoIn);
    const alphaInRao = parseRao(alphaIn);
    const alphaOutRao = parseRao(alphaOut);
    if (taoInRao === null || alphaInRao === null || alphaOutRao === null) return null;
    if (alphaInRao === 0n) return 0;
    const marketCapRao = (taoInRao * (alphaInRao + alphaOutRao)) / alphaInRao;
    return raoToTaoNumber(marketCapRao);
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

export function computeSubnetEmissionPct(subnets: readonly SubnetEmissionInput[]): Map<number, number | null> {
    const emissions = new Map<number, bigint>();
    let total = 0n;

    for (const subnet of subnets) {
        if (subnet.netuid === ROOT_SUBNET.netuid) continue;
        const taoInEmission = parseRao(subnet.taoInEmission) ?? 0n;
        const excessTao = parseRao(subnet.excessTao) ?? 0n;
        const emission = taoInEmission + excessTao;
        emissions.set(subnet.netuid, emission);
        total += emission;
    }

    const result = new Map<number, number | null>();
    for (const [netuid, emission] of emissions) {
        result.set(netuid, total === 0n ? null : (Number(emission) / Number(total)) * 100);
    }
    return result;
}
