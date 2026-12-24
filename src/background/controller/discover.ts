import type { ControllerContext } from './context';
import type { SubnetDiscoverEntry } from '../../shared/messages';
import type { SubnetMeta } from '../../shared/types';
import type { SubnetChangeMap } from '../../shared/subnet-discover';
import { fetchAlphaPrices } from '../balance';
import { getSubnetMetadataAll } from '../subnet-metadata';
import { getHistoricalPricesByPeriodWithCache, type PriceBase } from '../subnet-price-history';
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

/** A subnet's change since each base, unknown for a base older than the subnet itself. */
function changesSince(
    { netuid, registeredAt }: SubnetMeta,
    priceTao: number | null,
    bases: Record<SubnetPricePeriod, PriceBase | null>,
): SubnetChangeMap {
    const changePct = createEmptySubnetChangeMap();
    for (const period of SUBNET_PRICE_PERIODS) {
        const base = bases[period];
        if (!base || registeredAt > base.blockNumber) continue;
        changePct[period] = computePriceChangePct(priceTao, base.prices[String(netuid)]);
    }
    return changePct;
}

export async function getSubnetDiscover(
    ctx: ControllerContext,
    priorityPeriods?: readonly SubnetPricePeriod[],
): Promise<SubnetDiscoverEntry[]> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const rpcEndpoint = state.settings.network.rpcEndpoint;
    const genesisHash = state.settings.network.genesisHash;

    const periods = priorityPeriods ?? SUBNET_PRICE_PERIODS;

    const [metadata, currentPrices, bases] = await Promise.all([
        getSubnetMetadataAll(rpcEndpoint, { figures: true }),
        fetchAlphaPrices(rpcEndpoint).catch((err): Record<string, number> => {
            debug('[discover]', 'fetchAlphaPrices failed', errDetail(err));
            return {};
        }),
        getHistoricalPricesByPeriodWithCache(rpcEndpoint, genesisHash, periods),
    ]);

    const active = metadata.filter((s) =>
        isActiveDiscoverSubnet({ netuid: s.netuid, tempo: s.tempo, taoIn: s.taoIn, alphaIn: s.alphaIn }),
    );
    const emissionPctByNetuid = computeSubnetEmissionPct(active);

    const entries: SubnetDiscoverEntry[] = active.map((s) => {
        const priceTao = currentPrices[String(s.netuid)] ?? null;
        return {
            netuid: s.netuid,
            name: s.name,
            logoUrl: s.logoUrl || null,
            tokenSymbol: s.tokenSymbol,
            priceTao,
            changePct: changesSince(s, priceTao, bases),
            marketCapTao: computeSubnetMarketCapTao(s, priceTao),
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

    const [metadata, currentPrices, bases] = await Promise.all([
        getSubnetMetadataAll(rpcEndpoint),
        fetchAlphaPrices(rpcEndpoint).catch((err): Record<string, number> => {
            debug('[discover]', 'fetchAlphaPrices failed (remaining)', errDetail(err));
            return {};
        }),
        getHistoricalPricesByPeriodWithCache(rpcEndpoint, genesisHash),
    ]);

    const result: Record<number, SubnetChangeMap> = {};
    for (const subnet of metadata) {
        const priceTao = currentPrices[String(subnet.netuid)];
        if (priceTao !== undefined) result[subnet.netuid] = changesSince(subnet, priceTao, bases);
    }

    return result;
}
