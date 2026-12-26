import { getFeeAuthorizationProfile } from './context';
/**
 * Background controller: proxy RPC handlers and helpers.
 */
import { requirePermissionCoordinator, type ControllerContext } from './context';
import { assertString } from '../../shared/guards';
import type { NetworkConfig, PopupState } from '../../shared/types';
import type { PureProxyHoldings, PureProxyMeta } from '../../shared/types';
import {
    getPureProxyMeta,
    isMultisig as isMultisigHelper,
    isPureProxy,
    isWatchOnly as isWatchOnlyHelper,
    KIND,
    resolveSignerKind,
} from '../../shared/types';
import type { SignerAdapter } from '../signing';
import { signAndSendExtrinsic } from '../signing/engine-papi';
import { OrderTime } from '../signing/order-time';
import { buildProgressCallback } from './tx-ops';
import { APPROVAL_ERROR_MESSAGES, buildTxMessages } from '../../shared/tx-messages';
import type { TxProgressMessages } from '../../shared/tx-messages';
import { signerBehaviorByKind } from '../../shared/signer-behavior';
import { toLedgerUserError } from '../../shared/ledger-errors';
import {
    queryChainProxies,
    queryRealPaysFee,
    estimateProxyTransferFee,
    estimateCreateProxyFee,
    estimateRevokeProxyFee,
    estimateBatchRevokeProxyFee as estimateBatchRevokeProxyFeeRpc,
    estimateCreatePureProxyFee,
    assertPureCreationQuote,
    assertPureProxyEmpty,
    holdsMoreThan,
    readDestroyedHoldings,
    readPureProxyHoldings,
    estimateAddPureProxyTypeFee,
    estimateRevokePureProxyTypesFee,
    estimateKillPureProxyFee,
    parsePureCreatedEvent,
    fetchPureCreatedEventAtBlock,
    derivePureProxyAddress,
    isPureProxyOf,
    buildProxyCallDataOrAnnounce,
    buildRealPaysFeeOptInCallData,
} from '../proxy-chain';
import { getChainHandle, type InclusionEvent, PALLETS, CALLS, RPC_METHODS } from '../chain';
import { toHex, fromHex } from '@polkadot-api/utils';
import { getProxyFilterData } from '../proxy-filter';
import { debug, errDetail, catchDebug } from '../../shared/logger';
import { persistAnnouncementAfterSend, prepareAnnouncementReserve } from './extrinsic';
import { findPureProxyManager } from '../../domain/proxy-signing-plan';
import {
    addPureProxyAccount,
    removeAccountFromVault,
    updatePureProxyMeta,
    withNetworkData,
    assertNoDuplicateAnnouncement,
} from '../../domain/vault';
import {
    addProxyRelationship as domainAddProxyRelationship,
    removeProxyRelationship as domainRemoveProxyRelationship,
    getAllProxyRelationships,
    assertWalletManagedPureProxyType,
} from '../../domain/proxy';
import { hasCapability } from '../../domain/capabilities';
import type {
    AddProxyRelationshipPayload,
    RemoveProxyRelationshipPayload,
    QueryChainProxiesPayload,
    QueryChainProxiesResult,
    VerifyProxyRelationshipsPayload,
    CreateProxyOnChainPayload,
    RevokeProxyOnChainPayload,
    BatchRevokeProxiesPayload,
    EstimateBatchRevokeProxyFeePayload,
    EstimateProxyFeePayload,
    CreatePureProxyPayload,
    GetDestroyedHoldingsPayload,
    KillPureProxyPayload,
    EstimatePureProxyFeePayload,
    ImportPureProxyPayload,
    VerifyPureProxyMetaPayload,
    VerifyPureProxyMetaResult,
    RevokePureProxyTypesPayload,
    AddProxyTypeToPureProxyPayload,
} from '../../shared/messages';
import type { EstimateFeeResult, StartSendTaoResult } from '../../shared/messages';
import { WALLET_MANAGED_PURE_PROXY_TYPE } from '../../domain/proxy';

export interface ProxyControllerContext extends ControllerContext {
    verifyingRelationshipIds: Set<string>;
}

async function runProxyChainExecution(
    ctx: ProxyControllerContext,
    operationId: string,
    params: {
        time: OrderTime;
        signerAddress: string;
        adapter: SignerAdapter;
        network: NetworkConfig;
        callData: Uint8Array;
        msgs: TxProgressMessages;
        recheck?: () => Promise<void>;
    },
    onSuccess?: (result: {
        txHash: string;
        events?: InclusionEvent[];
        blockNumber?: string;
    }) => Promise<boolean | void>,
): Promise<void> {
    const { time, signerAddress, adapter, network, callData, msgs } = params;
    try {
        const progress = buildProgressCallback(ctx, operationId, msgs);
        const result = await signAndSendExtrinsic(
            network.rpcEndpoint,
            signerAddress,
            callData,
            adapter,
            network,
            async (event) => {
                if (event.phase === 'submitting') await params.recheck?.();
                await progress(event);
            },
            { time, preSignCheck: params.recheck },
        );
        await ctx.vault.touchActivity();
        let skipFinalDone = false;
        if (onSuccess) {
            try {
                const handled = await onSuccess(result);
                if (handled === true) skipFinalDone = true;
            } catch (err) {
                debug('[proxy]', 'onSuccess handler failed', errDetail(err));
            }
        }
        if (!skipFinalDone) {
            await ctx.updateTxOperation(operationId, {
                phase: 'done',
                deadlineAt: undefined,
                txHash: result.txHash,
                blockHash: result.blockHash,
                blockNumber: result.blockNumber,
                message: msgs.done!,
                finalizationStatus: 'in_block',
                error: undefined,
            });
        }
    } catch (error: unknown) {
        debug('[proxy]', 'proxy chain execution failed', errDetail(error));
        const mapped = adapter.signerKind === 'ledger' ? toLedgerUserError(error) : error;
        const msg =
            mapped instanceof Error
                ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                : String(mapped);
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            error: msg,
            deadlineAt: undefined,
        });
    }
}

/** Adds a proxy row to the vault (off-chain metadata). */
export async function addProxyRelationship(
    ctx: ProxyControllerContext,
    payload: AddProxyRelationshipPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const delegateAddress = assertString(payload.delegateAddress, 'Delegate address');
    const realAddress = assertString(payload.realAddress, 'Real account address');
    const proxyType = assertString(payload.proxyType, 'Proxy type');
    const delay = payload.delay ?? 0;
    const realPaysFee = payload.realPaysFee ?? false;

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = domainAddProxyRelationship(vault, {
            kind: KIND.proxy,
            delegateAddress,
            realAddress,
            proxyType,
            delay,
            realPaysFee,
        });

        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Removes a stored proxy relationship by id. */
export async function removeProxyRelationship(
    ctx: ProxyControllerContext,
    payload: RemoveProxyRelationshipPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const relationshipId = assertString(payload.relationshipId, 'Relationship ID');

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = domainRemoveProxyRelationship(vault, relationshipId);

        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Reads on-chain proxies for the import flow. */
export async function queryChainProxiesForImport(
    ctx: ProxyControllerContext,
    payload: QueryChainProxiesPayload,
): Promise<QueryChainProxiesResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const realAddress = assertString(payload.realAddress, 'Real address');

    const rpcEndpoint = state.settings.network.rpcEndpoint;
    const proxies = await queryChainProxies(rpcEndpoint, realAddress);

    if (payload.delegateAddress) {
        const delegateAddress = payload.delegateAddress.trim();
        return { proxies: proxies.filter((p) => p.delegate === delegateAddress) };
    }
    return { proxies };
}

/** Checks chain state against stored proxy rows. */
export async function verifyProxyRelationships(
    ctx: ProxyControllerContext,
    payload?: VerifyProxyRelationshipsPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const allRels = getAllProxyRelationships(state.proxyRelationships).filter((r) => r.kind !== KIND.pure_proxy);
    const relationships = payload?.relationshipIds?.length
        ? allRels.filter((r) => payload.relationshipIds!.includes(r.id))
        : allRels;
    if (!relationships.length) return ctx.getPopupState();

    const rpcEndpoint = state.settings.network.rpcEndpoint;
    const uniqueReals = [...new Set(relationships.map((r) => r.realAddress))];

    for (const relationship of relationships) {
        ctx.verifyingRelationshipIds.add(relationship.id);
    }

    try {
        const proxyResults = await Promise.all(uniqueReals.map((realAddr) => queryChainProxies(rpcEndpoint, realAddr)));
        const chainResults = new Map(uniqueReals.map((realAddr, i) => [realAddr, proxyResults[i]] as const));

        const matchResults = relationships.map((relationship) => {
            const chainProxies = chainResults.get(relationship.realAddress) ?? [];
            const matched = !!chainProxies.find(
                (p) =>
                    p.delegate === relationship.delegateAddress &&
                    p.proxyType === relationship.proxyType &&
                    p.delay === relationship.delay,
            );
            return { relationship, matched };
        });

        const feeResults = await Promise.all(
            matchResults.map(({ relationship, matched }) =>
                matched
                    ? queryRealPaysFee(rpcEndpoint, relationship.realAddress, relationship.delegateAddress).catch(
                          (err) => {
                              debug('[proxy]', 'query real-pays-fee failed', errDetail(err));
                              return false;
                          },
                      )
                    : Promise.resolve(false),
            ),
        );

        const updates = matchResults.map(({ relationship, matched }, i) => ({
            relationshipId: relationship.id,
            verified: matched,
            realPaysFee: feeResults[i],
        }));

        await ctx.vault.patchAndPersistVault((vault) => {
            const updatesById = new Map<string, { verified: boolean; realPaysFee: boolean }>();
            for (const u of updates) {
                updatesById.set(u.relationshipId, {
                    verified: u.verified,
                    realPaysFee: u.realPaysFee,
                });
            }

            const patched = withNetworkData(vault, (nd) => ({
                ...nd,
                proxyRelationships: nd.proxyRelationships.map((r) => {
                    const u = updatesById.get(r.id);
                    if (!u) return r;
                    return {
                        ...r,
                        verified: u.verified,
                        verifiedAt: u.verified ? Date.now() : undefined,
                        realPaysFee: u.realPaysFee,
                    };
                }),
            }));
            return { patched, result: undefined };
        });
    } finally {
        for (const relationship of relationships) {
            ctx.verifyingRelationshipIds.delete(relationship.id);
        }
    }

    return ctx.getPopupState();
}

/** Submits `proxy.addProxy` (or similar) extrinsic. */
export async function createProxyOnChain(
    ctx: ProxyControllerContext,
    payload: CreateProxyOnChainPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const realAddress = assertString(payload.realAddress, 'Real address');
    const delegateAddress = assertString(payload.delegateAddress, 'Delegate address');
    const proxyType = assertString(payload.proxyType, 'Proxy type');
    const delay = payload.delay ?? 0;

    const account = state.accounts.find((a) => a.address === realAddress);
    if (!account) throw new Error('Real account not found in wallet.');
    if (isWatchOnlyHelper(account)) throw new Error(APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign);
    if (isMultisigHelper(account)) throw new Error('Multisig accounts cannot sign directly.');

    const signerKind = resolveSignerKind(account);
    const behavior = signerBehaviorByKind(signerKind);

    if (behavior.needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
    }

    const withRealPaysFee = payload.withRealPaysFee;
    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    const addProxyCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.add_proxy, {
        delegate: { Id: delegateAddress },
        proxy_type: proxyType,
        delay,
    });
    let callData: Uint8Array;
    if (withRealPaysFee) {
        const setFeeCallData = buildRealPaysFeeOptInCallData(chain, delegateAddress);
        callData = chain.buildBatchAll([addProxyCallData, setFeeCallData]);
    } else {
        callData = addProxyCallData;
    }
    const adapter = ctx.createAdapterFromUnlockedState(state, realAddress);
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        deadlineAt: time.opened(),
        message: behavior.initialMessage() ?? 'Creating proxy on-chain.',
    });
    void runProxyChainExecution(
        ctx,
        operation.operationId,
        {
            time,
            signerAddress: realAddress,
            adapter,
            network: state.settings.network,
            callData,
            msgs: buildTxMessages('proxyCreate'),
        },
        async () => {
            const delegateAcct = state.accounts.find((a) => a.address === delegateAddress);
            if (delegateAcct) {
                try {
                    await ctx.vault.patchAndPersistVault((vault) => {
                        const patched = domainAddProxyRelationship(vault, {
                            kind: KIND.proxy,
                            delegateAddress: payload.delegateAddress,
                            realAddress,
                            proxyType,
                            delay,
                            realPaysFee: payload.withRealPaysFee ?? false,
                        });
                        return { patched, result: undefined };
                    });
                } catch (err) {
                    debug('[proxy]', 'best-effort auto-add relationship after create proxy failed', errDetail(err));
                }
            }
            ctx.scheduleChainSyncAfterWalletChange({
                invalidateRegularProxyForReal: realAddress,
                invalidateDelegateDiscovery: true,
            });
        },
    );

    return { operationId: operation.operationId };
}

/** Submits `proxy.removeProxy` for one definition. */
export async function revokeProxyOnChain(
    ctx: ProxyControllerContext,
    payload: RevokeProxyOnChainPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const definitionId = assertString(payload.definitionId, 'Definition ID');

    const allRels = getAllProxyRelationships(state.proxyRelationships);
    const def = allRels.find((r) => r.id === definitionId);
    if (!def) throw new Error('Proxy definition not found.');
    const delegateAddress = def.delegateAddress;

    const realAccount = state.accounts.find((a) => a.address === def.realAddress);
    if (!realAccount) throw new Error('Real account must be in wallet to revoke proxy on-chain.');
    if (isWatchOnlyHelper(realAccount)) throw new Error(APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign);
    if (isMultisigHelper(realAccount)) throw new Error('Multisig accounts cannot sign directly.');

    const signerKind = resolveSignerKind(realAccount);
    const behavior = signerBehaviorByKind(signerKind);

    if (behavior.needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
    }

    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    const callData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, {
        delegate: { Id: delegateAddress },
        proxy_type: def.proxyType,
        delay: def.delay,
    });
    const adapter = ctx.createAdapterFromUnlockedState(state, def.realAddress);
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        deadlineAt: time.opened(),
        message: behavior.initialMessage() ?? 'Revoking proxy on-chain.',
    });
    void runProxyChainExecution(
        ctx,
        operation.operationId,
        {
            time,
            signerAddress: def.realAddress,
            adapter,
            network: state.settings.network,
            callData,
            msgs: buildTxMessages('proxyRevoke'),
        },
        async () => {
            try {
                await ctx.vault.patchAndPersistVault((vault) => {
                    const patched = domainRemoveProxyRelationship(vault, definitionId);
                    return { patched, result: undefined };
                });
            } catch (err) {
                debug('[proxy]', 'best-effort remove relationship after revoke failed', errDetail(err));
            }
            ctx.scheduleChainSyncAfterWalletChange({
                invalidateRegularProxyForReal: def.realAddress,
                invalidateDelegateDiscovery: true,
            });
        },
    );

    return { operationId: operation.operationId };
}

/** Submits multiple proxy removals in one batch. */
export async function batchRevokeProxiesOnChain(
    ctx: ProxyControllerContext,
    payload: BatchRevokeProxiesPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const ids = payload.definitionIds;
    if (!ids || ids.length === 0) throw new Error('No definition IDs provided.');

    const allRels = getAllProxyRelationships(state.proxyRelationships);
    const defs = ids.map((id) => {
        const d = allRels.find((r) => r.id === id);
        if (!d) throw new Error(`Proxy definition ${id} not found.`);
        return d;
    });

    const realAddress = defs[0].realAddress;
    if (!defs.every((d) => d.realAddress === realAddress)) {
        throw new Error('All definitions must share the same Real Account for batch revoke.');
    }

    const realAccount = state.accounts.find((a) => a.address === realAddress);
    if (!realAccount) throw new Error('Real account must be in wallet to revoke proxy on-chain.');
    if (isWatchOnlyHelper(realAccount)) throw new Error(APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign);
    if (isMultisigHelper(realAccount)) throw new Error('Multisig accounts cannot sign directly.');

    const signerKind = resolveSignerKind(realAccount);
    const behavior = signerBehaviorByKind(signerKind);

    if (behavior.needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
    }

    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    let callData: Uint8Array;
    if (defs.length === 1) {
        const d = defs[0];
        callData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, {
            delegate: { Id: d.delegateAddress },
            proxy_type: d.proxyType,
            delay: d.delay,
        });
    } else {
        const calls = defs.map((d) =>
            chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, {
                delegate: { Id: d.delegateAddress },
                proxy_type: d.proxyType,
                delay: d.delay,
            }),
        );
        callData = chain.buildBatchAll(calls);
    }
    const adapter = ctx.createAdapterFromUnlockedState(state, realAddress);
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        deadlineAt: time.opened(),
        message: behavior.initialMessage() ?? `Revoking ${defs.length} proxy(ies) on-chain.`,
    });
    void runProxyChainExecution(
        ctx,
        operation.operationId,
        {
            time,
            signerAddress: realAddress,
            adapter,
            network: state.settings.network,
            callData,
            msgs: buildTxMessages('proxyRevokeMultiple', { count: defs.length }),
        },
        async () => {
            try {
                await ctx.vault.patchAndPersistVault((vault) => {
                    let patched = vault;
                    for (const d of defs) {
                        patched = domainRemoveProxyRelationship(patched, d.id);
                    }
                    return { patched, result: undefined };
                });
            } catch (err) {
                debug('[proxy]', 'best-effort remove relationships after batch revoke failed', errDetail(err));
            }
            ctx.scheduleChainSyncAfterWalletChange({
                invalidateRegularProxyForReal: realAddress,
                invalidateDelegateDiscovery: true,
            });
        },
    );

    return { operationId: operation.operationId };
}

/** What the controller of a pure proxy reserves to announce a change of it, when it waits a delay to make one. */
async function estimateControllerAnnouncement(
    ctx: ProxyControllerContext,
    pureAddress: string,
): Promise<{ announcementDepositRao?: string }> {
    const state = ctx.vault.requireUnlockedState();
    const manager = findPureProxyManager(pureAddress, state.accounts, state.proxyRelationships);
    if (!manager?.delay) return {};
    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    const head = (await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
    const reserve = await prepareAnnouncementReserve(chain, manager.controllerAddress, head, false);
    return { announcementDepositRao: reserve.toString() };
}

/** Fee preview for proxy create/revoke/transfer flows. */
export async function estimateProxyFee(
    ctx: ProxyControllerContext,
    payload: EstimateProxyFeePayload,
): Promise<EstimateFeeResult & { announcementDepositRao?: string }> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const kind = assertString(payload.kind, 'Fee estimation kind');
    const rpcEndpoint = state.settings.network.rpcEndpoint;

    if (kind === 'create') {
        const proxyType = assertString(payload.proxyType, 'Proxy type');
        const result = await estimateCreateProxyFee(
            rpcEndpoint,
            payload.realAddress,
            payload.delegateAddress,
            proxyType,
            payload.delay ?? 0,
            payload.withRealPaysFee ?? false,
            getFeeAuthorizationProfile(ctx, payload.realAddress),
        );
        return {
            estimatedFeeRao: result.partialFeeRao,
            depositRao: result.depositRao,
            ...(result.realPaysFeeEstimateRao ? { realPaysFeeEstimateRao: result.realPaysFeeEstimateRao } : {}),
        };
    } else if (kind === 'revoke') {
        const proxyType = assertString(payload.proxyType, 'Proxy type');
        const result = await estimateRevokeProxyFee(
            rpcEndpoint,
            payload.realAddress,
            payload.delegateAddress,
            proxyType,
            payload.delay ?? 0,
            getFeeAuthorizationProfile(ctx, payload.realAddress),
        );
        return { estimatedFeeRao: result.partialFeeRao };
    } else if (kind === 'transfer') {
        const proxyType = assertString(payload.proxyType, 'Proxy type');
        const toAddress = assertString(payload.toAddress, 'Destination address');
        const amountRao = BigInt(assertString(payload.amountRao, 'Amount'));
        const result = await estimateProxyTransferFee(
            rpcEndpoint,
            payload.delegateAddress,
            payload.realAddress,
            proxyType,
            toAddress,
            amountRao,
            undefined,
            getFeeAuthorizationProfile(ctx, payload.delegateAddress),
        );
        return { estimatedFeeRao: result.partialFeeRao };
    } else if (kind === 'add-pure-type') {
        const proxyType = assertString(payload.proxyType, 'Proxy type');
        const result = await estimateAddPureProxyTypeFee(
            rpcEndpoint,
            payload.realAddress,
            payload.delegateAddress,
            WALLET_MANAGED_PURE_PROXY_TYPE,
            proxyType,
            payload.delay ?? 0,
            getFeeAuthorizationProfile(ctx, payload.delegateAddress),
        );
        return {
            estimatedFeeRao: result.partialFeeRao,
            depositRao: result.depositRao,
            ...(await estimateControllerAnnouncement(ctx, payload.realAddress)),
        };
    } else if (kind === 'revoke-pure-types') {
        const definitions = payload.definitions;
        if (!definitions?.length) throw new Error('No definitions to revoke.');
        const result = await estimateRevokePureProxyTypesFee(
            rpcEndpoint,
            payload.realAddress,
            payload.delegateAddress,
            WALLET_MANAGED_PURE_PROXY_TYPE,
            definitions,
            getFeeAuthorizationProfile(ctx, payload.delegateAddress),
        );
        return {
            estimatedFeeRao: result.partialFeeRao,
            depositRefundRao: result.depositRefundRao,
            ...(await estimateControllerAnnouncement(ctx, payload.realAddress)),
        };
    } else if (kind === 'kill-pure') {
        const spawner = assertString(payload.spawner, 'Spawner');
        const spawnerIndex = payload.spawnerIndex ?? 0;
        const creationHeight = payload.creationHeight ?? 0;
        const creationExtrinsicIndex = payload.creationExtrinsicIndex ?? 0;
        const result = await estimateKillPureProxyFee(
            rpcEndpoint,
            payload.realAddress,
            payload.delegateAddress,
            WALLET_MANAGED_PURE_PROXY_TYPE,
            spawner,
            payload.proxyType ?? WALLET_MANAGED_PURE_PROXY_TYPE,
            spawnerIndex,
            creationHeight,
            creationExtrinsicIndex,
            getFeeAuthorizationProfile(ctx, payload.delegateAddress),
        );
        return {
            estimatedFeeRao: result.partialFeeRao,
            depositRefundRao: result.depositRefundRao,
            ...(await estimateControllerAnnouncement(ctx, payload.realAddress)),
        };
    }

    throw new Error(`Unknown proxy fee estimation kind: ${kind}`);
}

export async function estimateBatchRevokeProxyFee(
    ctx: ProxyControllerContext,
    payload: EstimateBatchRevokeProxyFeePayload,
): Promise<EstimateFeeResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const ids = payload.definitionIds;
    if (!ids || ids.length === 0) throw new Error('No definition IDs provided.');

    const allRels = getAllProxyRelationships(state.proxyRelationships);
    const defs = ids.map((id) => {
        const d = allRels.find((r) => r.id === id);
        if (!d) throw new Error(`Proxy definition ${id} not found.`);
        return d;
    });

    const realAddress = defs[0].realAddress;
    const result = await estimateBatchRevokeProxyFeeRpc(
        state.settings.network.rpcEndpoint,
        realAddress,
        defs.map((d) => ({ delegateAddress: d.delegateAddress, proxyType: d.proxyType, delay: d.delay })),
        getFeeAuthorizationProfile(ctx, realAddress),
    );
    return { estimatedFeeRao: result.partialFeeRao };
}

/** Creates an anonymous proxy controlled by the caller. */
export async function createPureProxyOnChain(
    ctx: ProxyControllerContext,
    payload: CreatePureProxyPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const controllerAddress = assertString(payload.controllerAddress, 'Controller address');
    const proxyType = assertString(payload.proxyType, 'Proxy type');
    assertWalletManagedPureProxyType(proxyType);
    const delay = payload.delay ?? 0;
    const label = payload.label?.trim() || undefined;

    const account = state.accounts.find((a) => a.address === controllerAddress);
    if (!account) throw new Error('Controller account not found in wallet.');
    if (!hasCapability(account, 'can_be_pure_controller')) throw new Error('This account cannot create Pure Proxies.');

    const signerKind = resolveSignerKind(account);
    const behavior = signerBehaviorByKind(signerKind);
    if (behavior.needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
    }

    const network = state.settings.network;

    const chain = await getChainHandle(network.rpcEndpoint);
    const prepare = () =>
        estimateCreatePureProxyFee(
            network.rpcEndpoint,
            controllerAddress,
            proxyType,
            delay,
            payload.realPaysFee,
            getFeeAuthorizationProfile(ctx, controllerAddress),
        );
    const prepared = await prepare();
    assertPureCreationQuote(prepared.pureCreationQuote, payload.pureCreationQuote);
    const recheck = async () =>
        assertPureCreationQuote((await prepare()).pureCreationQuote, prepared.pureCreationQuote);
    const createPureCallData = fromHex(prepared.pureCreationQuote.callDataHex);

    const adapter = ctx.createAdapterFromUnlockedState(state, controllerAddress);
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        deadlineAt: time.opened(),
        message: behavior.initialMessage() ?? 'Creating Pure Proxy on-chain.',
    });

    void runProxyChainExecution(
        ctx,
        operation.operationId,
        {
            time,
            signerAddress: controllerAddress,
            adapter,
            network,
            callData: createPureCallData,
            recheck,
            msgs: buildTxMessages('pureProxyCreate'),
        },
        async (result) => {
            const pureEvent = parsePureCreatedEvent(result.events, controllerAddress);
            if (!pureEvent) return;

            const blockNumber = result.blockNumber ? parseInt(result.blockNumber, 10) : 0;
            const meta: PureProxyMeta = {
                spawner: controllerAddress,
                proxyType: pureEvent.proxyType,
                spawnerIndex: pureEvent.disambiguationIndex,
                creationHeight: blockNumber,
                creationExtrinsicIndex: pureEvent.extrinsicIndex ?? 0,
            };
            try {
                await requirePermissionCoordinator(ctx).patchVaultAndRefreshProjection((vault) => {
                    const { vault: withPure } = addPureProxyAccount(vault, pureEvent.pure, meta, label);
                    return { patched: withPure, result: undefined };
                });
                void ctx.vault
                    .updatePureProxyCacheForAddress(pureEvent.pure, network.rpcEndpoint)
                    .catch(catchDebug('[proxy]', 'best-effort vault sync failed'));
            } catch (err) {
                debug('[proxy]', 'best-effort persist Pure Proxy after creation failed', errDetail(err));
            }

            if (payload.realPaysFee) {
                try {
                    time.restart();
                    await ctx.updateTxOperation(operation.operationId, {
                        phase: 'signing',
                        message: 'Setting fee payment (step 2)…',
                    });
                    const setFeeInner = buildRealPaysFeeOptInCallData(chain, controllerAddress);
                    const proxyWrapCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, {
                        real: { Id: pureEvent.pure },
                        force_proxy_type: proxyType,
                        call: setFeeInner,
                    });
                    await signAndSendExtrinsic(
                        network.rpcEndpoint,
                        controllerAddress,
                        proxyWrapCallData,
                        adapter,
                        network,
                        undefined,
                        { time },
                    );
                    await ctx.updateTxOperation(operation.operationId, {
                        phase: 'done',
                        message: 'Pure Proxy created with real-pays-fee configured.',
                    });
                } catch (err) {
                    debug('[proxy]', 'set real-pays-fee after Pure Proxy creation failed', errDetail(err));
                    await ctx.updateTxOperation(operation.operationId, {
                        phase: 'done',
                        message: 'Pure Proxy created, but fee payment setting failed. You can set it later.',
                    });
                }
                return true;
            }
        },
    );

    return { operationId: operation.operationId };
}

/**
 * True when stored pure-proxy creation metadata is usable for kill_pure encoding.
 * Records written by the pre-PAPI event parser were corrupted (spawnerIndex NaN,
 * serialized to null; proxyType stringified from undefined); both fields were
 * always corrupted together, so a non-finite spawnerIndex identifies them.
 *
 * @internal Exported for unit testing only.
 */
export function isPureProxyMetaUsable(meta: PureProxyMeta): boolean {
    return Number.isFinite(meta.spawnerIndex) && typeof meta.proxyType === 'string' && meta.proxyType.length > 0;
}

/**
 * Return usable pure-proxy metadata, healing corrupted records from the chain.
 * The PureCreated event is re-read from the creation block (height and extrinsic
 * index were stored correctly even for corrupted records) and the vault entry is
 * updated best-effort. Throws when the metadata cannot be recovered.
 *
 * @internal Exported for unit testing only.
 */
export async function ensureUsablePureProxyMeta(
    ctx: ProxyControllerContext,
    pureAddress: string,
    meta: PureProxyMeta,
    rpcEndpoint: string,
): Promise<PureProxyMeta> {
    if (isPureProxyMetaUsable(meta)) return meta;

    if (!Number.isInteger(meta.creationHeight) || meta.creationHeight <= 0) {
        throw new Error('Pure Proxy creation metadata is corrupted and the creation block is unknown.');
    }
    const event = await fetchPureCreatedEventAtBlock(rpcEndpoint, meta.creationHeight, pureAddress);
    if (!event) {
        throw new Error('Pure Proxy creation metadata is corrupted and could not be recovered from the chain.');
    }

    const healed: PureProxyMeta = {
        spawner: event.who,
        proxyType: event.proxyType,
        spawnerIndex: event.disambiguationIndex,
        creationHeight: meta.creationHeight,
        creationExtrinsicIndex: event.extrinsicIndex ?? meta.creationExtrinsicIndex,
    };
    try {
        await ctx.vault.patchAndPersistVault((vault) => {
            const patched = updatePureProxyMeta(vault, pureAddress, healed);
            return { patched, result: undefined };
        });
    } catch (err) {
        debug('[proxy]', 'persist healed Pure Proxy metadata failed', errDetail(err));
    }
    return healed;
}

/** What destroying a pure proxy would lose, asked before its signature; an account that holds nothing is left out. */
export async function getDestroyedHoldings(
    ctx: ProxyControllerContext,
    payload: GetDestroyedHoldingsPayload,
): Promise<PureProxyHoldings[]> {
    ctx.requireInitialized();
    const { rpcEndpoint } = ctx.vault.requireUnlockedState().settings.network;
    if ('callDataHex' in payload) return readDestroyedHoldings(rpcEndpoint, payload.callDataHex);
    const holdings = await readPureProxyHoldings(await getChainHandle(rpcEndpoint), payload.pureProxyAddress);
    return holdsMoreThan(holdings) ? [holdings] : [];
}

/** Destroys a pure proxy on-chain. */
export async function killPureProxyOnChain(
    ctx: ProxyControllerContext,
    payload: KillPureProxyPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const pureProxyAddress = assertString(payload.pureProxyAddress, 'Pure Proxy address');
    const pureAccount = state.accounts.find((a) => a.address === pureProxyAddress && isPureProxy(a));
    if (!pureAccount) throw new Error('Pure Proxy account not found.');

    const storedMeta = getPureProxyMeta(pureAccount, state.pureProxyMetas);
    if (!storedMeta) throw new Error('Cannot destroy: missing creation metadata.');
    const meta = await ensureUsablePureProxyMeta(ctx, pureProxyAddress, storedMeta, state.settings.network.rpcEndpoint);

    await ctx.vault.ensurePureProxyCached(pureProxyAddress, state.settings.network.rpcEndpoint);
    const freshState = ctx.vault.requireUnlockedState();
    const controllerRes = findPureProxyManager(pureProxyAddress, freshState.accounts, freshState.proxyRelationships);
    if (!controllerRes) throw new Error('Cannot destroy: no controller found for this Pure Proxy.');
    const controllerAddress = controllerRes.controllerAddress;

    const controllerAcct = state.accounts.find((a) => a.address === controllerAddress);
    if (!controllerAcct) throw new Error('Controller account not found in wallet.');
    if (isMultisigHelper(controllerAcct)) throw new Error('Multisig controllers cannot sign directly.');

    const signerKind = resolveSignerKind(controllerAcct);
    const behavior = signerBehaviorByKind(signerKind);
    if (behavior.needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
    }

    const network = state.settings.network;
    const chain = await getChainHandle(network.rpcEndpoint);
    await assertPureProxyEmpty(chain, pureProxyAddress, payload.givenUp);

    const controllerDelay = controllerRes.delay;
    let capturedCallHash = '';
    let capturedCallDataHex = '';

    const killCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.kill_pure, {
        spawner: { Id: meta.spawner },
        proxy_type: meta.proxyType,
        index: meta.spawnerIndex,
        height: meta.creationHeight,
        ext_index: meta.creationExtrinsicIndex,
    });
    const {
        tx: callData,
        isAnnounce,
        callHash,
    } = buildProxyCallDataOrAnnounce(
        chain,
        killCallData,
        pureProxyAddress,
        controllerRes.proxyFor.proxyType,
        controllerDelay,
    );
    if (isAnnounce && callHash) {
        assertNoDuplicateAnnouncement(
            ctx.vault.requireUnlockedState().pendingAnnouncements,
            pureProxyAddress,
            controllerAddress,
            callHash,
        );
        capturedCallHash = callHash;
        capturedCallDataHex = toHex(killCallData);
    }
    const adapter = ctx.createAdapterFromUnlockedState(state, controllerAddress);
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        deadlineAt: time.opened(),
        message: behavior.initialMessage() ?? 'Destroying Pure Proxy on-chain.',
    });
    void runProxyChainExecution(
        ctx,
        operation.operationId,
        {
            time,
            signerAddress: controllerAddress,
            adapter,
            network,
            callData,
            msgs: buildTxMessages(controllerDelay > 0 ? 'pureProxyDestroyAnnounce' : 'pureProxyDestroy'),
        },
        async () => {
            if (capturedCallHash) {
                await persistAnnouncementAfterSend(ctx, network.rpcEndpoint, {
                    callHash: capturedCallHash,
                    callDataHex: capturedCallDataHex,
                    delay: controllerDelay,
                    realAddress: pureProxyAddress,
                    delegateAddress: controllerAddress,
                    proxyType: controllerRes.proxyFor.proxyType,
                });
            } else {
                try {
                    await requirePermissionCoordinator(ctx).mutate((vault) => {
                        const patched = removeAccountFromVault(vault, pureProxyAddress, true);
                        return { patched, result: undefined };
                    });
                } catch (err) {
                    debug('[proxy]', 'best-effort remove account after Pure Proxy kill failed', errDetail(err));
                }
            }
        },
    );

    return { operationId: operation.operationId };
}

/** Fee preview for pure-proxy create. */
export async function estimatePureProxyFee(
    ctx: ProxyControllerContext,
    payload: EstimatePureProxyFeePayload,
): Promise<EstimateFeeResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    assertWalletManagedPureProxyType(assertString(payload.proxyType, 'Proxy type'));
    const rpcEndpoint = state.settings.network.rpcEndpoint;
    const result = await estimateCreatePureProxyFee(
        rpcEndpoint,
        payload.controllerAddress,
        payload.proxyType,
        payload.delay,
        payload.withRealPaysFee ?? false,
        getFeeAuthorizationProfile(ctx, payload.controllerAddress),
    );
    return {
        estimatedFeeRao: result.partialFeeRao,
        depositRao: result.depositRao,
        pureCreationQuote: result.pureCreationQuote,
        ...(result.realPaysFeeEstimateRao !== undefined
            ? { realPaysFeeEstimateRao: result.realPaysFeeEstimateRao }
            : {}),
    };
}

/** Verifies pure proxy metadata by deriving the address and comparing. */
export async function verifyPureProxyMeta(
    ctx: ProxyControllerContext,
    payload: VerifyPureProxyMetaPayload,
): Promise<VerifyPureProxyMetaResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const pureAddr = assertString(payload.pureProxyAddress, 'Pure Proxy address');
    const spawner = assertString(payload.spawner, 'Spawner address');
    const proxyType = assertString(payload.proxyType, 'Proxy type');
    const spawnerIndex = payload.spawnerIndex ?? 0;
    const creationHeight = payload.creationHeight ?? 0;
    const extrinsicIndex = payload.creationExtrinsicIndex ?? 0;

    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    await getProxyFilterData(chain, state.settings.network.rpcEndpoint);

    const derivedAddress = derivePureProxyAddress(spawner, proxyType, spawnerIndex, creationHeight, extrinsicIndex);
    return {
        valid: derivedAddress === pureAddr,
        derivedAddress,
    };
}

/** Imports an existing pure proxy into the vault. */
export async function importPureProxy(
    ctx: ProxyControllerContext,
    payload: ImportPureProxyPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const pureAddr = assertString(payload.pureProxyAddress, 'Pure Proxy address');
    if (!payload.controllers || payload.controllers.length === 0) {
        throw new Error('At least one controller is required.');
    }
    if (!payload.meta) {
        throw new Error('Pure Proxy metadata is required.');
    }

    const hasAnyController = payload.controllers.some((ctrl) => ctrl.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE);
    if (!hasAnyController) {
        throw new Error(
            `At least one controller must have the "${WALLET_MANAGED_PURE_PROXY_TYPE}" proxy type. ` +
                `Without an "${WALLET_MANAGED_PURE_PROXY_TYPE}" controller, the Pure Proxy cannot be managed.`,
        );
    }
    for (const ctrl of payload.controllers) {
        const ctrlAddr = assertString(ctrl.controllerAddress, 'Controller address');
        assertString(ctrl.proxyType, 'Controller proxy type');
        const account = state.accounts.find((a) => a.address === ctrlAddr);
        if (!account) throw new Error(`Controller account ${ctrlAddr} not found in wallet.`);
        if (!hasCapability(account, 'can_be_pure_controller')) {
            throw new Error(`Account ${ctrlAddr} cannot be a Pure Proxy controller.`);
        }
    }

    const metaProxyType = assertString(payload.meta.proxyType, 'Proxy type');
    assertWalletManagedPureProxyType(metaProxyType);

    const meta: PureProxyMeta = {
        spawner: assertString(payload.meta.spawner, 'Spawner address'),
        proxyType: metaProxyType,
        spawnerIndex: payload.meta.spawnerIndex ?? 0,
        creationHeight: payload.meta.creationHeight ?? 0,
        creationExtrinsicIndex: payload.meta.creationExtrinsicIndex ?? 0,
    };
    if (!(await isPureProxyOf(state.settings.network.rpcEndpoint, pureAddr, meta))) {
        throw new Error('Pure Proxy metadata does not match its address.');
    }

    await requirePermissionCoordinator(ctx).patchVaultAndRefreshProjection((vault) => {
        const { vault: withPure } = addPureProxyAccount(vault, pureAddr, meta, payload.label);
        return { patched: withPure, result: undefined };
    });

    void ctx.vault
        .updatePureProxyCacheForAddress(pureAddr, state.settings.network.rpcEndpoint)
        .catch(catchDebug('[proxy]', 'best-effort vault sync failed'));

    return ctx.getPopupState();
}

/** Revokes one or more proxy types from a pure proxy on-chain via the Any controller. */
export async function revokePureProxyTypesOnChain(
    ctx: ProxyControllerContext,
    payload: RevokePureProxyTypesPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const pureAddr = assertString(payload.pureProxyAddress, 'Pure Proxy address');
    const defs = payload.definitions;
    if (!defs?.length) throw new Error('No proxy type definitions provided.');

    const controllerRes = findPureProxyManager(pureAddr, state.accounts, state.proxyRelationships);
    if (!controllerRes) throw new Error('No Any-type controller found for this Pure Proxy.');
    const ctrlAcct = state.accounts.find((a) => a.address === controllerRes.controllerAddress);
    if (!ctrlAcct) throw new Error('Controller account not found in wallet.');
    if (isMultisigHelper(ctrlAcct)) throw new Error('Multisig controllers cannot sign directly.');

    const allAnyRels = state.proxyRelationships.filter(
        (r) =>
            r.realAddress === pureAddr && r.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE && r.kind === KIND.pure_proxy,
    );
    const revokingAnyKeys = new Set(
        defs
            .filter((d) => d.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE)
            .map((d) => `${d.delegate}:${d.proxyType}:${d.delay}`),
    );
    const remainingAny = allAnyRels.filter(
        (r) => !revokingAnyKeys.has(`${r.delegateAddress}:${r.proxyType}:${r.delay}`),
    );
    if (remainingAny.length === 0 && allAnyRels.length > 0) {
        throw new Error(
            `Cannot revoke the last '${WALLET_MANAGED_PURE_PROXY_TYPE}' proxy type. Use Destroy Pure Proxy instead.`,
        );
    }

    const signerKind = resolveSignerKind(ctrlAcct);
    const behavior = signerBehaviorByKind(signerKind);
    if (behavior.needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
    }

    const controllerDelay = controllerRes.delay;
    let capturedCallHash = '';
    let capturedCallDataHex = '';

    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    const removeCalls = defs.map((d) =>
        chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, {
            delegate: { Id: d.delegate },
            proxy_type: d.proxyType,
            delay: d.delay,
        }),
    );
    const innerCallData = removeCalls.length === 1 ? removeCalls[0] : chain.buildBatchAll(removeCalls);
    const {
        tx: callData,
        isAnnounce,
        callHash,
    } = buildProxyCallDataOrAnnounce(chain, innerCallData, pureAddr, controllerRes.proxyFor.proxyType, controllerDelay);
    if (isAnnounce && callHash) {
        const { pendingAnnouncements } = ctx.vault.requireUnlockedState();
        assertNoDuplicateAnnouncement(pendingAnnouncements, pureAddr, controllerRes.controllerAddress, callHash);
        capturedCallHash = callHash;
        capturedCallDataHex = toHex(innerCallData);
    }
    const adapter = ctx.createAdapterFromUnlockedState(state, controllerRes.controllerAddress);
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        deadlineAt: time.opened(),
        message: behavior.initialMessage() ?? `Revoking ${defs.length} proxy type(s) on Pure Proxy.`,
    });
    void runProxyChainExecution(
        ctx,
        operation.operationId,
        {
            time,
            signerAddress: controllerRes.controllerAddress,
            adapter,
            network: state.settings.network,
            callData,
            msgs:
                controllerDelay > 0
                    ? buildTxMessages('pureProxyRevokeMultipleAnnounce', { count: defs.length })
                    : buildTxMessages('pureProxyRevokeMultiple', { count: defs.length }),
        },
        async () => {
            if (capturedCallHash) {
                await persistAnnouncementAfterSend(ctx, state.settings.network.rpcEndpoint, {
                    callHash: capturedCallHash,
                    callDataHex: capturedCallDataHex,
                    delay: controllerDelay,
                    realAddress: pureAddr,
                    delegateAddress: controllerRes.controllerAddress,
                    proxyType: controllerRes.proxyFor.proxyType,
                });
            } else {
                void ctx.vault
                    .updatePureProxyCacheForAddress(pureAddr, state.settings.network.rpcEndpoint)
                    .catch(catchDebug('[proxy]', 'best-effort vault sync failed'));
            }
        },
    );

    return { operationId: operation.operationId };
}

/** Adds a new proxy type to an existing pure proxy via the Any controller. */
export async function addProxyTypeToPureProxy(
    ctx: ProxyControllerContext,
    payload: AddProxyTypeToPureProxyPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const pureAddr = assertString(payload.pureProxyAddress, 'Pure Proxy address');
    const proxyType = assertString(payload.proxyType, 'Proxy type');
    const delay = payload.delay ?? 0;

    const controllerRes = findPureProxyManager(pureAddr, state.accounts, state.proxyRelationships);
    if (!controllerRes) throw new Error('No Any-type controller found for this Pure Proxy.');
    const ctrlAcct = state.accounts.find((a) => a.address === controllerRes.controllerAddress);
    if (!ctrlAcct) throw new Error('Controller account not found in wallet.');
    if (isMultisigHelper(ctrlAcct)) throw new Error('Multisig controllers cannot sign directly.');

    const signerKind = resolveSignerKind(ctrlAcct);
    const behavior = signerBehaviorByKind(signerKind);
    if (behavior.needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
    }

    const controllerDelay = controllerRes.delay;
    let capturedCallHash = '';
    let capturedCallDataHex = '';

    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    const addCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.add_proxy, {
        delegate: { Id: controllerRes.controllerAddress },
        proxy_type: proxyType,
        delay,
    });
    const {
        tx: callData,
        isAnnounce,
        callHash,
    } = buildProxyCallDataOrAnnounce(chain, addCallData, pureAddr, controllerRes.proxyFor.proxyType, controllerDelay);
    if (isAnnounce && callHash) {
        const { pendingAnnouncements } = ctx.vault.requireUnlockedState();
        assertNoDuplicateAnnouncement(pendingAnnouncements, pureAddr, controllerRes.controllerAddress, callHash);
        capturedCallHash = callHash;
        capturedCallDataHex = toHex(addCallData);
    }
    const adapter = ctx.createAdapterFromUnlockedState(state, controllerRes.controllerAddress);
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        deadlineAt: time.opened(),
        message: behavior.initialMessage() ?? `Adding ${proxyType} proxy type.`,
    });
    void runProxyChainExecution(
        ctx,
        operation.operationId,
        {
            time,
            signerAddress: controllerRes.controllerAddress,
            adapter,
            network: state.settings.network,
            callData,
            msgs:
                controllerDelay > 0
                    ? buildTxMessages('proxyAddTypeAnnounce', { proxyType })
                    : buildTxMessages('proxyAddType', { proxyType }),
        },
        async () => {
            if (capturedCallHash) {
                await persistAnnouncementAfterSend(ctx, state.settings.network.rpcEndpoint, {
                    callHash: capturedCallHash,
                    callDataHex: capturedCallDataHex,
                    delay: controllerDelay,
                    realAddress: pureAddr,
                    delegateAddress: controllerRes.controllerAddress,
                    proxyType: controllerRes.proxyFor.proxyType,
                });
            } else {
                try {
                    void ctx.vault
                        .updatePureProxyCacheForAddress(pureAddr, state.settings.network.rpcEndpoint)
                        .catch(catchDebug('[proxy]', 'best-effort vault sync failed'));
                } catch (err) {
                    debug('[proxy]', 'best-effort fire Pure Proxy cache update failed', errDetail(err));
                }
            }
        },
    );

    return { operationId: operation.operationId };
}
