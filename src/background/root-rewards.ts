/**
 * Service worker module: the dividends a root stake is owed, held as shares of its validators' baskets.
 */
import { RAO_PER_TAO } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';
import type { RootClaim } from '../shared/types';
import { getChainHandle } from './chain';
import { RUNTIME_APIS, RUNTIME_API_METHODS } from './chain/pallets';
import { mapWithConcurrency } from './concurrency';

/** The node limits the storage work of a connection, which the balances and stakes are read on too. */
const ACCOUNT_READ_CONCURRENCY = 3;

/** What each address would be paid for its shares, null where that could not be read. */
export async function fetchRootRewards(
    addresses: readonly string[],
    rpcEndpoint: string,
): Promise<Record<string, number | null>> {
    if (addresses.length === 0) return {};
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const { BetaBasketRuntimeApi: api } = RUNTIME_APIS;
        if (!chain.hasRuntimeApi(api)) return Object.fromEntries(addresses.map((a) => [a, 0]));

        const read = await mapWithConcurrency(addresses, ACCOUNT_READ_CONCURRENCY, async (address) => {
            const method = RUNTIME_API_METHODS.BetaBasketRuntimeApi.getRootBasketPositions;
            const positions = (await chain.runtimeCall(api, method, [address])) as Array<[string, bigint, bigint]>;
            return Number(positions.reduce((sum, [, , payout]) => sum + payout, 0n)) / RAO_PER_TAO;
        });
        return Object.fromEntries(
            read.map((result, i) => [addresses[i], result.status === 'fulfilled' ? result.value : null]),
        );
    } catch (err) {
        debug('[root-rewards]', 'fetch root rewards failed', errDetail(err));
        return Object.fromEntries(addresses.map((a) => [a, null]));
    }
}

/** As the runtime names its fields: of the shares, worth `accrued_tao`, a claim pays `redeemable_tao`, or nothing. */
interface ClaimPreview {
    hotkey: string;
    accrued_tao: bigint;
    redeemable_tao: bigint;
    forfeited_tao_est: bigint;
}

/** What a claim would pay `address` with each validator, the largest first. The node hears of every one, never of a choice. */
export async function fetchRootClaims(
    address: string,
    rpcEndpoint: string,
): Promise<Omit<RootClaim, 'name' | 'callDataHex'>[]> {
    const chain = await getChainHandle(rpcEndpoint);
    const { BetaBasketRuntimeApi: api } = RUNTIME_APIS;
    if (!chain.hasRuntimeApi(api)) return [];
    const method = RUNTIME_API_METHODS.BetaBasketRuntimeApi.getRootBasketClaimPreviews;
    const previews = (await chain.runtimeCall(api, method, [address])) as ClaimPreview[];
    return previews
        .filter(({ accrued_tao }) => accrued_tao > 0n)
        .sort((a, b) => Number(b.redeemable_tao - a.redeemable_tao || b.accrued_tao - a.accrued_tao))
        .map(({ hotkey, accrued_tao, redeemable_tao, forfeited_tao_est }) => ({
            hotkey,
            accruedRao: accrued_tao.toString(),
            claimableRao: redeemable_tao.toString(),
            forfeitedRao: forfeited_tao_est.toString(),
        }));
}
