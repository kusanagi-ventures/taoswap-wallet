/**
 * Full-map Proxy::Proxies scan filtered to wallet signable delegates.
 */
import { encodeAddress } from '@polkadot/util-crypto';
import {
    BITTENSOR_SS58_PREFIX,
    DELEGATE_PROXY_DISCOVERY_PAGE_SIZE,
    DELEGATE_PROXY_DISCOVERY_STORAGE_BATCH,
    REGULAR_PROXY_SYNC_CONCURRENCY,
} from '../shared/constants';
import type { RegularProxyChainDelegate } from '../shared/types';
import { debug, errDetail } from '../shared/logger';
import { getChainHandle, PALLETS, STORAGE, type ChainHandle } from './chain';
import { extractRealPubKeyFromProxiesStorageKey, proxyProxiesPrefix } from './chain-utils';
import { queryRealPaysFee } from './proxy-chain';
import { mapWithConcurrency } from './concurrency';
import { getProxyFilterData } from './proxy-filter';

export interface DelegateProxyDiscoveryResult {
    realAddress: string;
    delegates: RegularProxyChainDelegate[];
}

async function pageAllProxyProxiesKeys(chain: ChainHandle, prefix: string): Promise<string[]> {
    const allKeys: string[] = [];
    let startKey: string | null = null;

    while (true) {
        const params = startKey
            ? [prefix, DELEGATE_PROXY_DISCOVERY_PAGE_SIZE, startKey]
            : [prefix, DELEGATE_PROXY_DISCOVERY_PAGE_SIZE];
        const page = (await chain.request('state_getKeysPaged', params)) as string[] | null;
        if (!page || !Array.isArray(page) || page.length === 0) break;
        allKeys.push(...page);
        if (page.length < DELEGATE_PROXY_DISCOVERY_PAGE_SIZE) break;
        startKey = page[page.length - 1] ?? null;
        if (!startKey) break;
    }

    return allKeys;
}

/**
 * Enumerates Proxy::Proxies on chain and returns only pairs where delegate is in `walletDelegateAddresses`.
 * `realPaysFee` is resolved per unique (real, delegate) pair so discovered rows carry the correct
 * fee payer, matching the eager model of the regular/pure proxy sync tasks.
 */
export async function scanDelegateProxyRelationshipsForWallet(
    rpcEndpoint: string,
    walletDelegateAddresses: readonly string[],
): Promise<DelegateProxyDiscoveryResult[]> {
    if (walletDelegateAddresses.length === 0) return [];

    try {
        const chain = await getChainHandle(rpcEndpoint);

        try {
            await getProxyFilterData(chain, rpcEndpoint);
        } catch (err) {
            debug('[delegate-proxy-discovery]', 'proxy type metadata unavailable', errDetail(err));
        }

        const delegateSet = new Set(walletDelegateAddresses);
        const prefix = proxyProxiesPrefix();
        const keys = await pageAllProxyProxiesKeys(chain, prefix);
        if (keys.length === 0) return [];

        const byReal = new Map<string, Map<string, RegularProxyChainDelegate>>();

        for (let i = 0; i < keys.length; i += DELEGATE_PROXY_DISCOVERY_STORAGE_BATCH) {
            const batch = keys.slice(i, i + DELEGATE_PROXY_DISCOVERY_STORAGE_BATCH);
            const decoded = (await chain.batchDecodeStorage(PALLETS.Proxy, STORAGE.Proxy.Proxies, batch)) as Array<
                [Array<{ delegate: string; proxy_type: { type: string }; delay: number }>, bigint] | undefined
            >;

            for (let j = 0; j < batch.length; j++) {
                const value = decoded[j];
                if (!value) continue;
                const key = batch[j];
                const realPub = extractRealPubKeyFromProxiesStorageKey(key, prefix);
                if (!realPub) continue;
                const realAddress = encodeAddress(realPub, BITTENSOR_SS58_PREFIX);

                for (const entry of value[0]) {
                    if (!delegateSet.has(entry.delegate) || entry.delegate === realAddress) continue;

                    const proxyType = entry.proxy_type.type;
                    const dedupeKey = `${entry.delegate}:${proxyType}:${entry.delay}`;
                    let realDelegates = byReal.get(realAddress);
                    if (!realDelegates) {
                        realDelegates = new Map();
                        byReal.set(realAddress, realDelegates);
                    }
                    realDelegates.set(dedupeKey, {
                        delegate: entry.delegate,
                        proxyType,
                        delay: entry.delay,
                        realPaysFee: false,
                    });
                }
            }
        }

        const results = [...byReal.entries()].map(([realAddress, delegates]) => ({
            realAddress,
            delegates: [...delegates.values()],
        }));

        await resolveRealPaysFee(rpcEndpoint, results);

        return results;
    } catch (err) {
        debug('[delegate-proxy-discovery]', 'scanDelegateProxyRelationshipsForWallet failed', errDetail(err));
        throw err;
    }
}

/**
 * Resolves the on-chain `realPaysFee` flag per unique (real, delegate) pair and applies it in place.
 * Proxy::RealPaysFee is keyed by (real, delegate) only, so entries that differ solely by proxy type
 * or delay share a single lookup. `queryRealPaysFee` already defaults to false on RPC failure.
 */
async function resolveRealPaysFee(rpcEndpoint: string, results: DelegateProxyDiscoveryResult[]): Promise<void> {
    const pairs: Array<{ realAddress: string; delegate: string }> = [];
    for (const result of results) {
        const seen = new Set<string>();
        for (const delegate of result.delegates) {
            if (seen.has(delegate.delegate)) continue;
            seen.add(delegate.delegate);
            pairs.push({ realAddress: result.realAddress, delegate: delegate.delegate });
        }
    }
    if (pairs.length === 0) return;

    const feeResults = await mapWithConcurrency(pairs, REGULAR_PROXY_SYNC_CONCURRENCY, (pair) =>
        queryRealPaysFee(rpcEndpoint, pair.realAddress, pair.delegate),
    );
    const feeByPair = new Map<string, boolean>();
    pairs.forEach((pair, index) => {
        const settled = feeResults[index];
        feeByPair.set(`${pair.realAddress}:${pair.delegate}`, settled.status === 'fulfilled' ? settled.value : false);
    });

    for (const result of results) {
        for (const delegate of result.delegates) {
            delegate.realPaysFee = feeByPair.get(`${result.realAddress}:${delegate.delegate}`) ?? false;
        }
    }
}
