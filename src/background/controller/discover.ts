import type { ControllerContext } from './context';
import type { SubnetDiscoverEntry } from '../../shared/messages';
import type { SubnetChangeMap } from '../../shared/subnet-discover';
import { fetchAlphaPrices } from '../balance';
import { fetchSubnetExcessTaoMap, getSubnetMetadataAll } from '../subnet-metadata';
import { getHistoricalPricesByPeriodWithCache } from '../subnet-price-history';
import { debug, errDetail } from '../../shared/logger';
import {
    SUBNET_PRICE_PERIODS,
    type SubnetPricePeriod,
    computePriceChangePct,
    computeSubnetEmissionPct,
    computeSubnetMarketCapTao,
    computeSubnetVolume,
    computeTaoInPool,
    createEmptySubnetChangeMap,
    isActiveDiscoverSubnet,
} from '../../shared/subnet-discover';

export async function getSubnetDiscover(
    ctx: ControllerContext,
    priorityPeriods?: readonly SubnetPricePeriod[],
): Promise<SubnetDiscoverEntry[]> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const rpcEndpoint = state.settings.network.rpcEndpoint;
    const genesisHash = state.settings.network.genesisHash;

    const periods = priorityPeriods ?? SUBNET_PRICE_PERIODS;

    const [metadata, excessTaoMap, currentPrices, historicalPricesByPeriod] = await Promise.all([
        getSubnetMetadataAll(rpcEndpoint),
        fetchSubnetExcessTaoMap(rpcEndpoint),
        fetchAlphaPrices(rpcEndpoint).catch((err): Record<string, number> => {
            debug('[discover]', 'fetchAlphaPrices failed', errDetail(err));
            return {};
        }),
        getHistoricalPricesByPeriodWithCache(rpcEndpoint, genesisHash, periods),
    ]);

    const active = metadata.filter((s) =>
        isActiveDiscoverSubnet({ netuid: s.netuid, tempo: s.tempo, taoIn: s.taoIn, alphaIn: s.alphaIn }),
    );
    const emissionPctByNetuid = computeSubnetEmissionPct(
        active.map((s) => ({
            netuid: s.netuid,
            taoInEmission: s.taoInEmission,
            excessTao: excessTaoMap.get(s.netuid) ?? '0',
        })),
    );

    const entries: SubnetDiscoverEntry[] = active.map((s) => {
        const priceTao = currentPrices[String(s.netuid)] ?? null;
        const changePct = createEmptySubnetChangeMap();
        for (const period of SUBNET_PRICE_PERIODS) {
            changePct[period] = computePriceChangePct(
                priceTao,
                historicalPricesByPeriod[period]?.[String(s.netuid)] ?? null,
            );
        }

        return {
            netuid: s.netuid,
            name: s.name,
            logoUrl: s.logoUrl || null,
            tokenSymbol: s.tokenSymbol,
            priceTao,
            changePct,
            marketCapTao: computeSubnetMarketCapTao(s.taoIn, s.alphaIn, s.alphaOut),
            emissionPct: emissionPctByNetuid.get(s.netuid) ?? null,
            taoInPool: computeTaoInPool(s.taoIn),
            subnetVolume: computeSubnetVolume(s.subnetVolume),
        };
    });

    entries.sort((a, b) => a.netuid - b.netuid);
    return entries;
}

export async function getDiscoverRemainingPrices(ctx: ControllerContext): Promise<Record<number, SubnetChangeMap>> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const rpcEndpoint = state.settings.network.rpcEndpoint;
    const genesisHash = state.settings.network.genesisHash;

    const [currentPrices, historicalPricesByPeriod] = await Promise.all([
        fetchAlphaPrices(rpcEndpoint).catch((err): Record<string, number> => {
            debug('[discover]', 'fetchAlphaPrices failed (remaining)', errDetail(err));
            return {};
        }),
        getHistoricalPricesByPeriodWithCache(rpcEndpoint, genesisHash),
    ]);

    const result: Record<number, SubnetChangeMap> = {};
    for (const [netuidStr, currentPrice] of Object.entries(currentPrices)) {
        const netuid = Number(netuidStr);
        const changePct = createEmptySubnetChangeMap();
        for (const period of SUBNET_PRICE_PERIODS) {
            changePct[period] = computePriceChangePct(
                currentPrice,
                historicalPricesByPeriod[period]?.[netuidStr] ?? null,
            );
        }
        result[netuid] = changePct;
    }

    return result;
}
