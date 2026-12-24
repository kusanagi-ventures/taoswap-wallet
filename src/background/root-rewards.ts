/**
 * Service worker module: the dividends a root stake is owed, held as shares of its validators' baskets.
 */
import { RAO_PER_TAO } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';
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
