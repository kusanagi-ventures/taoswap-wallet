/**
 * Extensible background chain synchronization framework.
 * Tasks are registered once and executed after wallet unlock.
 */
import type { PureProxyChainDelegate, RegularProxyChainDelegate, VaultAccountPublicInfo } from '../shared/types';
import { isPureProxy } from '../shared/types';
import { REGULAR_PROXY_SYNC_CONCURRENCY } from '../shared/constants';
import { computeWalletDelegateSetHash, getWalletDelegateAddresses } from '../domain/proxy';
import { mapWithConcurrency } from './concurrency';
import { queryChainProxies, queryPureProxyDelegatesWithFee, queryRealPaysFee } from './proxy-chain';
import { scanDelegateProxyRelationshipsForWallet } from './delegate-proxy-discovery';
import { debug, errDetail } from '../shared/logger';

export interface ChainSyncContext {
    genesisHash: string;
    rpcEndpoint: string;
    accounts: readonly VaultAccountPublicInfo[];
    updatePureProxyChainCache(
        results: Array<{ pureAddress: string; delegates: PureProxyChainDelegate[] }>,
    ): void | Promise<void>;
    shouldSyncRegularProxy(realAddress: string, genesisHash: string): boolean;
    shouldSyncPureProxy(pureAddress: string, genesisHash: string): boolean;
    updateRegularProxyChainCache(
        genesisHash: string,
        results: Array<{ realAddress: string; delegates: RegularProxyChainDelegate[] }>,
    ): void | Promise<void>;
    recordRegularProxySyncAttempts(genesisHash: string, realAddresses: readonly string[]): void | Promise<void>;
    recordPureProxySyncAttempts(genesisHash: string, pureAddresses: readonly string[]): void | Promise<void>;
    shouldSyncDelegateProxyDiscovery(accounts: readonly VaultAccountPublicInfo[]): boolean;
    updateDelegateProxyDiscoveryCache(
        genesisHash: string,
        results: Array<{ realAddress: string; delegates: RegularProxyChainDelegate[] }>,
        walletDelegateAddresses: readonly string[],
        delegateSetHash: string,
    ): void | Promise<void>;
    recordDelegateProxyDiscoveryAttempt(genesisHash: string): void | Promise<void>;
}

export interface SyncTask {
    name: string;
    execute(ctx: ChainSyncContext): Promise<void>;
}

export class ChainSyncManager {
    private tasks: SyncTask[] = [];
    private running = false;
    private _rerunNeeded = false;
    private runEpoch = 0;

    register(task: SyncTask): void {
        this.tasks.push(task);
    }

    /** True if a sync was requested while another was already in flight. */
    get rerunNeeded(): boolean {
        return this._rerunNeeded;
    }

    clearRerunFlag(): void {
        this._rerunNeeded = false;
    }

    /** Invalidate the current sync run so a new runAll can start for a different network. */
    reset(): void {
        this.running = false;
        this._rerunNeeded = false;
        this.runEpoch++;
    }

    async runAll(ctx: ChainSyncContext): Promise<void> {
        if (this.running) {
            this._rerunNeeded = true;
            return;
        }
        this._rerunNeeded = false;
        this.running = true;
        const epoch = this.runEpoch;
        try {
            for (const task of this.tasks) {
                if (this.runEpoch !== epoch) break;
                try {
                    await task.execute(ctx);
                } catch (err) {
                    debug('[chain-sync]', `task "${task.name}" failed:`, errDetail(err));
                }
            }
        } finally {
            if (this.runEpoch === epoch) {
                this.running = false;
            }
        }
    }
}

export const pureProxySyncTask: SyncTask = {
    name: 'pure-proxy-delegates',
    async execute(ctx) {
        const pureAccounts = ctx.accounts.filter(
            (account) => isPureProxy(account) && ctx.shouldSyncPureProxy(account.address, ctx.genesisHash),
        );
        if (pureAccounts.length === 0) return;

        const settled = await Promise.allSettled(
            pureAccounts.map(async (acc) => ({
                pureAddress: acc.address,
                delegates: await queryPureProxyDelegatesWithFee(ctx.rpcEndpoint, acc.address),
            })),
        );

        const fulfilled: Array<{ pureAddress: string; delegates: PureProxyChainDelegate[] }> = [];
        const failedAddresses: string[] = [];
        for (let i = 0; i < settled.length; i++) {
            const result = settled[i];
            if (result.status === 'fulfilled') {
                fulfilled.push(result.value);
            } else {
                failedAddresses.push(pureAccounts[i].address);
                debug('[chain-sync]', 'Pure Proxy sync query rejected', {
                    pureAddress: pureAccounts[i].address,
                    detail: errDetail(result.reason),
                });
            }
        }

        if (fulfilled.length > 0) {
            await ctx.updatePureProxyChainCache(fulfilled);
        }
        if (failedAddresses.length > 0) {
            await ctx.recordPureProxySyncAttempts(ctx.genesisHash, failedAddresses);
        }
    },
};

async function queryRegularProxyDelegatesWithFee(
    rpcEndpoint: string,
    realAddress: string,
): Promise<RegularProxyChainDelegate[]> {
    const proxies = await queryChainProxies(rpcEndpoint, realAddress);
    const withoutSelf = proxies.filter((proxy) => {
        if (proxy.delegate !== realAddress) return true;
        debug('[chain-sync]', 'discarded self-proxy relationship', { realAddress, proxyType: proxy.proxyType });
        return false;
    });
    if (withoutSelf.length === 0) return [];

    const feeResults = await Promise.allSettled(
        withoutSelf.map((proxy) => queryRealPaysFee(rpcEndpoint, realAddress, proxy.delegate)),
    );

    return withoutSelf.map((proxy, index) => ({
        delegate: proxy.delegate,
        proxyType: proxy.proxyType,
        delay: proxy.delay,
        realPaysFee: feeResults[index].status === 'fulfilled' ? feeResults[index].value : false,
    }));
}

export const regularProxySyncTask: SyncTask = {
    name: 'regular-proxy-relationships',
    async execute(ctx) {
        const scopedAccounts = ctx.accounts.filter(
            (account) => !isPureProxy(account) && ctx.shouldSyncRegularProxy(account.address, ctx.genesisHash),
        );
        if (scopedAccounts.length === 0) return;

        const settled = await mapWithConcurrency(scopedAccounts, REGULAR_PROXY_SYNC_CONCURRENCY, async (account) => ({
            realAddress: account.address,
            delegates: await queryRegularProxyDelegatesWithFee(ctx.rpcEndpoint, account.address),
        }));

        const fulfilled: Array<{ realAddress: string; delegates: RegularProxyChainDelegate[] }> = [];
        const failedAddresses: string[] = [];
        for (let i = 0; i < settled.length; i++) {
            const result = settled[i];
            if (result.status === 'fulfilled') {
                fulfilled.push(result.value);
            } else {
                failedAddresses.push(scopedAccounts[i].address);
                debug('[chain-sync]', 'regular proxy sync query rejected', {
                    realAddress: scopedAccounts[i].address,
                    detail: errDetail(result.reason),
                });
            }
        }

        if (fulfilled.length > 0) {
            await ctx.updateRegularProxyChainCache(ctx.genesisHash, fulfilled);
        }
        if (failedAddresses.length > 0) {
            await ctx.recordRegularProxySyncAttempts(ctx.genesisHash, failedAddresses);
        }
    },
};

export const delegateProxyDiscoveryTask: SyncTask = {
    name: 'delegate-proxy-discovery',
    async execute(ctx) {
        if (!ctx.shouldSyncDelegateProxyDiscovery(ctx.accounts)) return;

        const walletDelegateAddresses = getWalletDelegateAddresses(ctx.accounts);
        if (walletDelegateAddresses.length === 0) return;

        const delegateSetHash = computeWalletDelegateSetHash(walletDelegateAddresses);

        try {
            const results = await scanDelegateProxyRelationshipsForWallet(ctx.rpcEndpoint, walletDelegateAddresses);
            await ctx.updateDelegateProxyDiscoveryCache(
                ctx.genesisHash,
                results,
                walletDelegateAddresses,
                delegateSetHash,
            );
        } catch (err) {
            debug('[chain-sync]', 'delegate proxy discovery failed', errDetail(err));
            await ctx.recordDelegateProxyDiscoveryAttempt(ctx.genesisHash);
        }
    },
};
