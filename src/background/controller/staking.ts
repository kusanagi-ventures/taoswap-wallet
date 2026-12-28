import { getFeeAuthorizationProfile, withFeeAuthorization } from './context';
/**
 * Background controller: staking operations (stake, unstake, swap).
 */
import { u8aToHex } from '@polkadot/util';
import type { WrapperRetryData, ControllerContext } from './context';
import { assertString } from '../../shared/guards';
import type { NetworkConfig, RootClaim, SweptRest } from '../../shared/types';
import { signerBehavior, signerBehaviorByKind } from '../../shared/signer-behavior';
import { getChainHandle, type ChainHandle, type InclusionEvent, PALLETS, CALLS, STORAGE } from '../chain';
import { RPC_METHODS } from '../chain/consts';
import type { SentOrder } from '../chain/open-orders';
import type { SignerAdapter } from '../signing';
import { QrSignerAdapter } from '../signing';
import {
    prepareEncryptedFeeQuote,
    signAndSendExtrinsic,
    signAndSubmitEncrypted,
    signEncryptAndSubmitViaRelay,
    signAndSubmitWrapperOnly,
} from '../signing/engine-papi';
import { assertInnerExecutable } from '../signing/inner-order';
import { OrderTime } from '../signing/order-time';
import { toLedgerUserError } from '../../shared/ledger-errors';
import { buildProgressCallback } from './tx-ops';
import type { TxProgressRoute } from './tx-ops';
import { buildTxMessages } from '../../shared/tx-messages';
import type { TxProgressMessages } from '../../shared/tx-messages';
import {
    assertColdkey,
    fetchAlphaPrices,
    fetchBalances,
    fetchStakePositions,
    invalidateStakePositions,
} from '../balance';
import type {
    EstimateStakeFeePayload,
    EstimateStakeFeeResult,
    EstimateFeeResult,
    GetStakingExecutionModelPayload,
    GetStakingExecutionModelResult,
    StartStakePayload,
    StartUnstakePayload,
    StartSwapStakePayload,
    ReviewedOrder,
    StartTransferStakePayload,
    TransferStakePayload,
    StartStakeResult,
    ClaimRootPayload,
    GetRootClaimsPayload,
    StartClaimRootPayload,
    StartLockStakePayload,
    StartMoveLockPayload,
    StartSetPerpetualLockPayload,
    EstimateLockStakeFeePayload,
    GetAlphaPricesResult,
    SimulateSwapPayload,
    SimulateSwapResult,
    CheckSubtokenEnabledPayload,
    CheckSubtokenEnabledResult,
    GetSweptRestsPayload,
} from '../../shared/messages';
import { inTao, stakeMoved, subnetRoute, throughProxy, type OrderSummary } from '../../shared/order-summary';
import { raoToTaoString } from '../../shared/utils';
import { debug, errDetail } from '../../shared/logger';
import { CLAIM_TOLERANCE_PERCENT, SUBTENSOR_MODULE_PALLET } from '../../shared/constants';
import {
    EMPTY_PROXY_FILTERS,
    evaluateProxyCallCapability,
    getProxyFilterData,
    PROXY_CALL_CAPABILITY,
    type CachedProxyFilterData,
    type ProxyFilterInfo,
} from '../proxy-filter';
import { buildStakingExecutionModel, findStakingProxyRouteById } from '../../domain/staking-proxy-routes';
import { assertNoDuplicateAnnouncement } from '../../domain/vault';
import { normalizeStakingMevRelayFields } from '../../domain/relay-policy';
import type { StakingRoute } from '../../shared/staking-transaction-routes';
import { accountAddressesEqual, isValidSS58Address } from '../../shared/identity';
import { fetchStakeAvailability } from '../lock-state';
import { fetchPools, quoteSwap } from '../swap-pools';
import { readSweptRests } from '../swept-rest';
import {
    EXTERNAL_RELAY,
    MIN_RELAY_BALANCE_RAO,
    INNER_ERA_PERIOD,
    ROOT_SUBNET,
    ALPHA_SYMBOL,
} from '../../shared/constants';
import { TRANSFER_ANNOUNCED_MESSAGE, WRAPPER_RETRY_SESSION_EXPIRED } from '../../shared/tx-messages';
import { verifyInnerTx } from './mev-utils';
import { verifyInnerTransaction } from '../mev-verify';
import {
    buildBatchMoveStakeCalls,
    buildBatchSwapStakeCalls,
    buildBatchUnstakeCalls,
    buildProxyBatchStakeCallData,
    buildProxyAnnouncementCallData,
    buildProxyStakeCallData,
    buildMoveStakeCallData,
    buildTransferStakeCallData,
    buildStakeCallData,
    buildSwapStakeCallData,
    buildUnstakeCallData,
    shouldUseMoveStakeForSwap,
    shouldUseMoveStakeForSwapBatch,
    buildLockStakeBatchCallData,
    buildClaimRootCallData,
    buildMoveLockCallData,
    buildSetPerpetualLockCallData,
    callDataHash,
    type BatchEntry,
} from './staking-tx';
import type { AnnounceMetadata } from '../proxy-chain';
import { fetchRootClaims } from '../root-rewards';
import { getValidatorNames } from '../validator-data';
import { persistAnnouncementFromApproval, prepareAnnouncementReserve } from './extrinsic';
import { serializeArgValue } from '../call-args';

export async function getStakingExecutionModel(
    ctx: ControllerContext,
    payload: GetStakingExecutionModelPayload,
): Promise<GetStakingExecutionModelResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    let proxyFilter: CachedProxyFilterData | undefined;
    try {
        const chain = await getChainHandle(state.settings.network.rpcEndpoint);
        proxyFilter = await getProxyFilterData(chain, state.settings.network.rpcEndpoint);
    } catch (err) {
        debug('[staking]', 'staking execution model proxy filter refresh failed', errDetail(err));
    }
    return buildStakingExecutionModel({
        input: payload,
        accounts: state.accounts,
        proxyRelationships: ctx.vault.getCachedProxyRelationships(),
        pureProxyChainStatuses: ctx.vault.getPureProxyChainStatuses(state.settings.network.genesisHash),
        proxyFilter,
    });
}

interface StakingExecution {
    operationId: string;
    time: OrderTime;
    fromAddress: string;
    stakingAccountAddress: string;
    proxyFor?: { realAddress: string; proxyType: string; delay: number };
    adapter: SignerAdapter;
    network: NetworkConfig;
    buildCallData: (chain: ChainHandle) => Uint8Array;
    mevShield: boolean;
    useRelay: boolean;
    relayAdapter?: SignerAdapter;
    relayAddress?: string;
    compensateRelayFee?: boolean;
    pendingAnnouncements: AnnounceMetadata[];
    announcementMevShield?: boolean;
    isStakeTransfer?: boolean;
    isRootClaim?: boolean;
    msgs: TxProgressMessages;
}

interface NormalizedStakingExecutionPayload {
    stakingAccountAddress: string;
    executionSignerAddress: string;
    proxyFor?: { realAddress: string; proxyType: string; delay: number };
}

function getStakingExecutionValidationState(
    ctx: ControllerContext,
    state: { accounts: any[]; proxyRelationships: any[] },
) {
    const proxyRelationships =
        typeof ctx.vault.getCachedProxyRelationships === 'function'
            ? ctx.vault.getCachedProxyRelationships()
            : state.proxyRelationships;
    return {
        accounts: state.accounts,
        proxyRelationships,
    };
}

function normalizeStakingExecutionPayload(
    payload: {
        fromAddress: string;
        stakingAccountAddress?: string;
        executionSignerAddress?: string;
        selectedExecutionRouteId?: string;
        proxyFor?: { realAddress: string; proxyType: string; delay: number };
    },
    state: { accounts: any[]; proxyRelationships: any[] },
): NormalizedStakingExecutionPayload {
    if (payload.selectedExecutionRouteId) {
        if (payload.proxyFor) {
            throw new Error('Frontend-provided proxyFor is not accepted for staking proxy execution.');
        }
        const route = findStakingProxyRouteById(
            payload.selectedExecutionRouteId,
            state.accounts,
            state.proxyRelationships,
        );
        if (!route) throw new Error('Selected staking proxy route was not found.');
        if (route.executionSignerAddress !== payload.fromAddress) {
            throw new Error('Proxy route signer must match transaction sender.');
        }
        if (payload.stakingAccountAddress && payload.stakingAccountAddress !== route.stakingAccountAddress) {
            throw new Error('Proxy route staking account mismatch.');
        }
        if (payload.executionSignerAddress && payload.executionSignerAddress !== route.executionSignerAddress) {
            throw new Error('Proxy route signer mismatch.');
        }
        if (!route.proxyFor.proxyType.trim()) {
            throw new Error('Proxy type is required for staking via proxy.');
        }
        if (!Number.isInteger(route.proxyFor.delay) || route.proxyFor.delay < 0) {
            throw new Error('Proxy delay must be a non-negative integer.');
        }
        return {
            stakingAccountAddress: route.stakingAccountAddress,
            executionSignerAddress: route.executionSignerAddress,
            proxyFor: route.proxyFor,
        };
    }

    const stakingAccountAddress = payload.stakingAccountAddress ?? payload.fromAddress;
    const executionSignerAddress = payload.executionSignerAddress ?? payload.fromAddress;
    if (
        payload.proxyFor ||
        stakingAccountAddress !== payload.fromAddress ||
        executionSignerAddress !== payload.fromAddress
    ) {
        throw new Error('Selected staking proxy route is required for proxy staking.');
    }

    return { stakingAccountAddress: payload.fromAddress, executionSignerAddress: payload.fromAddress };
}

function resolveEffectiveMevRelayFields(
    fields: {
        mevShield?: boolean;
        useRelay?: boolean;
        relayAddress?: string;
        compensateRelayFee?: boolean;
    },
    route: StakingRoute,
    context: string,
) {
    const applied = normalizeStakingMevRelayFields(fields, route);
    if (fields.mevShield !== applied.mevShield || fields.useRelay !== applied.useRelay) {
        debug('[staking]', `${context}: normalized mev/relay flags for route`, {
            route,
            requested: {
                mevShield: fields.mevShield,
                useRelay: fields.useRelay,
                relayAddress: fields.relayAddress,
                compensateRelayFee: fields.compensateRelayFee,
            },
            applied,
        });
    }
    return applied;
}

async function assertProxyCanPerformStakingCall(
    rpcEndpoint: string,
    proxyFor: { proxyType: string; delay: number } | undefined,
    callName: string,
    batchSize = 1,
): Promise<void> {
    if (!proxyFor) return;
    let filters: readonly ProxyFilterInfo[] = EMPTY_PROXY_FILTERS;
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const data = await getProxyFilterData(chain, rpcEndpoint);
        filters = data.filters;
    } catch (err) {
        debug('[staking]', 'proxy filter fetch failed; treating capability as unverified', errDetail(err));
    }
    const calls: { palletName: string; callName: string }[] = [{ palletName: SUBTENSOR_MODULE_PALLET, callName }];
    if (batchSize > 1 && !proxyFor.delay) calls.push({ palletName: 'utility', callName: 'batchAll' });
    const denied = calls.find(
        (call) => evaluateProxyCallCapability(filters, proxyFor.proxyType, call) === PROXY_CALL_CAPABILITY.denied,
    );
    if (denied) throw new Error(`Proxy type "${proxyFor.proxyType}" cannot execute ${denied.callName}.`);
}

function swapCallName(
    { originNetuid, destinationNetuid }: Pick<StartSwapStakePayload, 'originNetuid' | 'destinationNetuid'>,
    useMoveStake: boolean,
): string {
    if (!useMoveStake) return 'swapStakeLimit';
    return originNetuid === destinationNetuid ? 'moveStake' : 'moveStakeLimit';
}

function buildMaybeProxyCallData(
    chain: ChainHandle,
    innerCallData: Uint8Array,
    proxyFor: { realAddress: string; proxyType: string; delay: number } | undefined,
    delegateAddress?: string,
    collectAnnouncement?: (metadata: AnnounceMetadata) => void,
): Uint8Array {
    if (!proxyFor) return innerCallData;
    if (proxyFor.delay > 0) {
        if (!delegateAddress) throw new Error('Proxy delegate address is required for delayed proxy staking.');
        const announcement = buildProxyAnnouncementCallData(chain, innerCallData, proxyFor);
        collectAnnouncement?.({
            callHash: announcement.callHash,
            callDataHex: announcement.callDataHex,
            delay: proxyFor.delay,
            realAddress: proxyFor.realAddress,
            delegateAddress,
            proxyType: proxyFor.proxyType,
        });
        return announcement.callData;
    }
    return buildProxyStakeCallData(chain, innerCallData, proxyFor);
}

function buildMaybeProxyBatchCallData(
    chain: ChainHandle,
    innerCalls: Uint8Array[],
    proxyFor: { realAddress: string; proxyType: string; delay: number } | undefined,
    delegateAddress?: string,
    collectAnnouncement?: (metadata: AnnounceMetadata) => void,
): Uint8Array {
    if (proxyFor?.delay && proxyFor.delay > 0) {
        if (!delegateAddress) throw new Error('Proxy delegate address is required for delayed proxy staking.');
        const announcementCalls = innerCalls.map((call) => {
            const announcement = buildProxyAnnouncementCallData(chain, call, proxyFor);
            collectAnnouncement?.({
                callHash: announcement.callHash,
                callDataHex: announcement.callDataHex,
                delay: proxyFor.delay,
                realAddress: proxyFor.realAddress,
                delegateAddress,
                proxyType: proxyFor.proxyType,
            });
            return announcement.callData;
        });
        return announcementCalls.length === 1 ? announcementCalls[0] : chain.buildBatchAll(announcementCalls);
    }
    if (proxyFor) return buildProxyBatchStakeCallData(chain, innerCalls, proxyFor);
    return innerCalls.length === 1 ? innerCalls[0] : chain.buildBatchAll(innerCalls);
}

const STAKE_UNVERIFIED = 'Unable to verify stake availability. Try again.';

/** What the chain lets leave `netuid`. Every subnet of the account is read: that one alone would tell the node of the order. */
async function requireStakeAvailability(
    rpcEndpoint: string,
    address: string,
    netuid: number,
): Promise<{ total: bigint; locked: bigint; available: bigint }> {
    let availability: Awaited<ReturnType<typeof fetchStakeAvailability>>;
    try {
        availability = await fetchStakeAvailability(rpcEndpoint, address);
    } catch (error) {
        debug('[staking]', 'stake availability check failed', errDetail(error));
        throw new Error(STAKE_UNVERIFIED);
    }
    const subnet = availability[netuid];
    if (!subnet) throw new Error(STAKE_UNVERIFIED);
    return {
        total: BigInt(subnet.totalRao),
        locked: BigInt(subnet.lockedRao),
        available: BigInt(subnet.availableRao),
    };
}

async function assertCanUnstake(
    ctx: ControllerContext,
    params: {
        fromAddress: string;
        netuid: number;
        hotkey?: string;
        amountRao?: string;
        batchEntries?: BatchEntry[];
        /** The validators whose whole stake leaves, as it stands when the call runs. */
        emptiedHotkeys?: string[];
        /** The stake only changes validator, which a lock does not forbid. */
        staysOnSubnet?: boolean;
    },
): Promise<void> {
    const rpcEndpoint = ctx.vault.requireUnlockedState().settings.network.rpcEndpoint;
    // The stakes read for the form are up to 30 s old, and an order may have changed them since.
    invalidateStakePositions(params.fromAddress, rpcEndpoint);
    const positions = await fetchStakePositions(params.fromAddress, rpcEndpoint);
    if (!positions) throw new Error(STAKE_UNVERIFIED);

    const isRoot = params.netuid === ROOT_SUBNET.netuid;
    const unit = isRoot ? ROOT_SUBNET.tokenSymbol : ALPHA_SYMBOL;
    const { total, locked, available } = await requireStakeAvailability(rpcEndpoint, params.fromAddress, params.netuid);

    // An emptied validator's stake is taken as it stands: all the chain counts now, less what the others keep.
    const requested = params.emptiedHotkeys
        ? positions
              .filter((p) => p.netuid === params.netuid && !params.emptiedHotkeys?.includes(p.hotkey))
              .reduce((rest, p) => rest - BigInt(p.alphaAmountRao), total)
        : params.batchEntries?.length
          ? params.batchEntries.reduce((sum, entry) => sum + BigInt(entry.amountRao), 0n)
          : BigInt(params.amountRao ?? '0');

    if (requested > available && !params.staysOnSubnet) {
        const reasons = [`Only ${raoToTaoString(available)} ${unit} is available for unstaking.`];
        if (locked > 0n) reasons.push(`${raoToTaoString(locked)} ${unit} is locked.`);
        const held = total - locked - available;
        if (held > 0n) {
            const holder = isRoot ? 'backs an open short' : 'is held as miner collateral, or the subnet is closing';
            reasons.push(`${raoToTaoString(held)} ${unit} ${holder}.`);
        }
        throw new Error(reasons.join(' '));
    }

    const hotkeyAmounts = new Map<string, bigint>();
    if (params.batchEntries?.length) {
        for (const entry of params.batchEntries) {
            hotkeyAmounts.set(entry.hotkey, (hotkeyAmounts.get(entry.hotkey) ?? 0n) + BigInt(entry.amountRao));
        }
    } else if (params.hotkey && !params.emptiedHotkeys) {
        hotkeyAmounts.set(params.hotkey, BigInt(params.amountRao ?? '0'));
    }

    for (const [hotkey, amount] of hotkeyAmounts) {
        const positionAlpha = positions
            .filter((p) => p.netuid === params.netuid && p.hotkey === hotkey)
            .reduce((sum, p) => sum + BigInt(p.alphaAmountRao), 0n);
        if (amount > positionAlpha) {
            throw new Error(
                `Requested amount exceeds the ${raoToTaoString(positionAlpha)} ${unit} staked on this validator.`,
            );
        }
    }
}

async function assertCanTransferStake(
    ctx: ControllerContext,
    params: {
        fromAddress: string;
        hotkey: string;
        originNetuid: number;
        destinationNetuid: number;
        amountRao: string;
    },
): Promise<void> {
    const rpcEndpoint = ctx.vault.requireUnlockedState().settings.network.rpcEndpoint;
    const positions = await fetchStakePositions(params.fromAddress, rpcEndpoint);
    if (!positions) throw new Error(STAKE_UNVERIFIED);

    const requested = BigInt(params.amountRao);
    const positionAlpha = positions
        .filter((position) => position.netuid === params.originNetuid && position.hotkey === params.hotkey)
        .reduce((sum, position) => sum + BigInt(position.alphaAmountRao), 0n);
    const unit = params.originNetuid === ROOT_SUBNET.netuid ? ROOT_SUBNET.tokenSymbol : ALPHA_SYMBOL;
    if (requested > positionAlpha) {
        throw new Error(
            `Requested amount exceeds the ${raoToTaoString(positionAlpha)} ${unit} staked on this validator.`,
        );
    }

    const chain = await getChainHandle(rpcEndpoint);
    const transferToggleNetuids =
        params.originNetuid === params.destinationNetuid
            ? [params.originNetuid]
            : [params.originNetuid, params.destinationNetuid];
    const transferToggles = await Promise.all(
        transferToggleNetuids.map((netuid) =>
            chain.getStorage(PALLETS.SubtensorModule, STORAGE.SubtensorModule.TransferToggle, [netuid]),
        ),
    );
    const disabledTransferNetuid = transferToggleNetuids.find((_netuid, index) => transferToggles[index] !== true);
    if (disabledTransferNetuid !== undefined) {
        throw new Error(`Stake transfers are disabled on subnet ${disabledTransferNetuid}.`);
    }
    const hotkeyCollateralState = (await chain.getStorage(
        PALLETS.SubtensorModule,
        STORAGE.SubtensorModule.MinerCollateral,
        [params.originNetuid, params.hotkey, params.fromAddress],
    )) as { locked?: bigint } | undefined;
    const hotkeyCollateral = hotkeyCollateralState?.locked ?? 0n;
    const hotkeyAvailable = positionAlpha > hotkeyCollateral ? positionAlpha - hotkeyCollateral : 0n;
    if (requested > hotkeyAvailable) {
        throw new Error(
            `Only ${raoToTaoString(hotkeyAvailable)} ${unit} is available on this validator. ` +
                'The remaining stake is reserved for miner collateral.',
        );
    }

    if (params.originNetuid === params.destinationNetuid) {
        const aggregateCollateral = BigInt(
            String(
                (await chain.getStorage(PALLETS.SubtensorModule, STORAGE.SubtensorModule.ColdkeyMinerCollateral, [
                    params.originNetuid,
                    params.fromAddress,
                ])) ?? 0n,
            ),
        );
        const subnetTotal = positions
            .filter((position) => position.netuid === params.originNetuid)
            .reduce((sum, position) => sum + BigInt(position.alphaAmountRao), 0n);
        const aggregateAvailable = subnetTotal > aggregateCollateral ? subnetTotal - aggregateCollateral : 0n;
        if (requested > aggregateAvailable) {
            throw new Error(
                `Only ${raoToTaoString(aggregateAvailable)} ${unit} is available for transfer. ` +
                    'The remaining stake is reserved for miner collateral.',
            );
        }
        return;
    }

    const { available } = await requireStakeAvailability(rpcEndpoint, params.fromAddress, params.originNetuid);
    if (requested > available) {
        throw new Error(
            `Only ${raoToTaoString(available)} ${unit} is available for cross-subnet transfer. ` +
                'The remaining stake is locked or reserved for miner collateral.',
        );
    }
}

async function estimateStakingCallFee(
    ctx: ControllerContext,
    chain: ChainHandle,
    rpcEndpoint: string,
    callData: Uint8Array,
    normalized: NormalizedStakingExecutionPayload,
    mevRelay: ReturnType<typeof normalizeStakingMevRelayFields>,
    batchSize = 1,
): Promise<EstimateStakeFeeResult> {
    const fromAddress = normalized.executionSignerAddress;
    const { payload } = await chain.getSignerPayload(callData, fromAddress);
    let fee = await chain.getFeeEstimate(withFeeAuthorization(ctx, payload));
    let estimatedWrapperFeeRao: string | undefined;
    let announcementDepositRao: string | undefined;
    const isDelayedProxy = Boolean(normalized.proxyFor?.delay && normalized.proxyFor.delay > 0);
    if (isDelayedProxy) {
        const head = (await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
        announcementDepositRao = String(await prepareAnnouncementReserve(chain, fromAddress, head, false, batchSize));
    }
    if (mevRelay.mevShield && !isDelayedProxy) {
        try {
            if (mevRelay.useRelay && !mevRelay.relayAddress) {
                const relay = EXTERNAL_RELAY;
                if (!relay) throw new Error('No relay service is available.');
                const servicePayment = chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_keep_alive, [
                    relay.feeRecipient,
                    relay.feeRao,
                ]);
                const { payload: innerPayload } = await chain.getSignerPayload(
                    chain.flattenBatch(callData, servicePayment, true),
                    fromAddress,
                    { era: INNER_ERA_PERIOD },
                );
                fee = await chain.getFeeEstimate(withFeeAuthorization(ctx, innerPayload));
            } else {
                const relayAddress = mevRelay.useRelay ? mevRelay.relayAddress : undefined;
                const quote = await prepareEncryptedFeeQuote(chain, rpcEndpoint, fromAddress, callData, {
                    authorizationProfile: getFeeAuthorizationProfile(ctx, fromAddress),
                    relayAddress,
                    wrapperAuthorizationProfile: relayAddress
                        ? getFeeAuthorizationProfile(ctx, relayAddress)
                        : undefined,
                    feeBatchAddress:
                        relayAddress && (mevRelay.compensateRelayFee ?? true) && !normalized.proxyFor
                            ? relayAddress
                            : undefined,
                });
                fee = await chain.getFeeEstimate(quote.innerPayload);
                estimatedWrapperFeeRao = quote.wrapperFee.toString();
            }
        } catch (err) {
            debug('[staking]', 'mevShield fee estimate unavailable', errDetail(err));
        }
    }
    return { estimatedFeeRao: fee.toString(), estimatedWrapperFeeRao, announcementDepositRao };
}

/** The call the estimate priced, as its JSON tab shows it; undefined when it does not decode. */
function callJsonOf(chain: ChainHandle, callData: Uint8Array): Record<string, unknown> | undefined {
    try {
        const { palletName, methodName, args } = chain.decodeCall('0x' + Buffer.from(callData).toString('hex'));
        return {
            section: palletName,
            method: methodName,
            args: Object.fromEntries(Object.entries(args).map(([name, value]) => [name, serializeArgValue(value)])),
        };
    } catch (err) {
        debug('[staking]', 'decode of the estimated call failed', errDetail(err));
        return undefined;
    }
}

export async function estimateStakeFee(
    ctx: ControllerContext,
    payload: EstimateStakeFeePayload,
): Promise<EstimateStakeFeeResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const rpcEndpoint = state.settings.network.rpcEndpoint;

    const mevRelay = resolveEffectiveMevRelayFields(
        payload,
        { operation: payload.operation, selectedNetuid: payload.netuid },
        'estimateStakeFee',
    );

    const normalized = normalizeStakingExecutionPayload(payload, getStakingExecutionValidationState(ctx, state));
    const limitPrice = payload.limitPrice ?? '0';
    const allowPartial = payload.allowPartial ?? false;
    const chain = await getChainHandle(rpcEndpoint);

    let callData: Uint8Array;
    if (payload.batchEntries?.length) {
        if (payload.operation !== 'unstake') {
            throw new Error('Batch entries are only supported for unstake operations.');
        }
        await assertProxyCanPerformStakingCall(
            rpcEndpoint,
            normalized.proxyFor,
            payload.netuid === ROOT_SUBNET.netuid ? 'removeStake' : 'removeStakeFullLimit',
            payload.batchEntries.length,
        );
        const calls = buildBatchUnstakeCalls(chain, payload.batchEntries, payload.netuid, limitPrice);
        callData = buildMaybeProxyBatchCallData(chain, calls, normalized.proxyFor, normalized.executionSignerAddress);
    } else {
        const hotkey = assertString(payload.hotkey, 'Hotkey');
        const amountRao = assertString(payload.amountRao, 'Amount');
        if (payload.operation === 'stake') {
            await assertProxyCanPerformStakingCall(
                rpcEndpoint,
                normalized.proxyFor,
                payload.netuid === ROOT_SUBNET.netuid ? 'addStake' : 'addStakeLimit',
            );
            callData = buildMaybeProxyCallData(
                chain,
                buildStakeCallData(chain, hotkey, payload.netuid, amountRao, limitPrice, allowPartial),
                normalized.proxyFor,
                normalized.executionSignerAddress,
            );
        } else {
            await assertProxyCanPerformStakingCall(
                rpcEndpoint,
                normalized.proxyFor,
                payload.netuid === ROOT_SUBNET.netuid
                    ? 'removeStake'
                    : payload.unstakeAll
                      ? 'removeStakeFullLimit'
                      : 'removeStakeLimit',
            );
            callData = buildMaybeProxyCallData(
                chain,
                buildUnstakeCallData(
                    chain,
                    hotkey,
                    payload.netuid,
                    amountRao,
                    limitPrice,
                    Boolean(payload.unstakeAll),
                    allowPartial,
                ),
                normalized.proxyFor,
                normalized.executionSignerAddress,
            );
        }
    }

    const batchSize = payload.batchEntries?.length || 1;
    const fees = await estimateStakingCallFee(ctx, chain, rpcEndpoint, callData, normalized, mevRelay, batchSize);
    return { ...fees, callJson: callJsonOf(chain, callData) };
}

export async function estimateSwapStakeFee(
    ctx: ControllerContext,
    payload: Omit<StartSwapStakePayload, keyof ReviewedOrder>,
): Promise<EstimateStakeFeeResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const rpcEndpoint = state.settings.network.rpcEndpoint;

    const mevRelay = resolveEffectiveMevRelayFields(
        payload,
        {
            operation: 'swap',
            selectedNetuid: payload.originNetuid,
            destinationNetuid: payload.destinationNetuid,
        },
        'estimateSwapStakeFee',
    );

    const normalized = normalizeStakingExecutionPayload(payload, getStakingExecutionValidationState(ctx, state));
    const chain = await getChainHandle(rpcEndpoint);

    let callData: Uint8Array;
    if (payload.batchEntries?.length) {
        const useMoveStake = shouldUseMoveStakeForSwapBatch(
            payload.originNetuid,
            payload.destinationNetuid,
            payload.destinationHotkey,
        );
        await assertProxyCanPerformStakingCall(
            rpcEndpoint,
            normalized.proxyFor,
            swapCallName(payload, useMoveStake),
            payload.batchEntries.length,
        );
        const calls = useMoveStake
            ? buildBatchMoveStakeCalls(
                  chain,
                  payload.batchEntries,
                  payload.destinationHotkey!,
                  payload.originNetuid,
                  payload.destinationNetuid,
                  payload.limitPrice ?? '0',
                  payload.allowPartial ?? false,
              )
            : buildBatchSwapStakeCalls(
                  chain,
                  payload.batchEntries,
                  payload.originNetuid,
                  payload.destinationNetuid,
                  payload.limitPrice ?? '0',
                  payload.allowPartial ?? false,
              );
        callData = buildMaybeProxyBatchCallData(chain, calls, normalized.proxyFor, normalized.executionSignerAddress);
    } else {
        const hotkey = assertString(payload.hotkey, 'Hotkey');
        const amountRao = assertString(payload.amountRao, 'Amount');
        const useMoveStake = shouldUseMoveStakeForSwap(
            payload.originNetuid,
            payload.destinationNetuid,
            hotkey,
            payload.destinationHotkey,
        );
        await assertProxyCanPerformStakingCall(rpcEndpoint, normalized.proxyFor, swapCallName(payload, useMoveStake));
        callData = buildMaybeProxyCallData(
            chain,
            useMoveStake
                ? buildMoveStakeCallData(
                      chain,
                      hotkey,
                      payload.destinationHotkey!,
                      payload.originNetuid,
                      payload.destinationNetuid,
                      amountRao,
                      payload.limitPrice ?? '0',
                      payload.allowPartial ?? false,
                  )
                : buildSwapStakeCallData(
                      chain,
                      hotkey,
                      payload.originNetuid,
                      payload.destinationNetuid,
                      amountRao,
                      payload.limitPrice ?? '0',
                      payload.allowPartial ?? false,
                  ),
            normalized.proxyFor,
            normalized.executionSignerAddress,
        );
    }

    const batchSize = payload.batchEntries?.length || 1;
    const fees = await estimateStakingCallFee(ctx, chain, rpcEndpoint, callData, normalized, mevRelay, batchSize);
    return { ...fees, callJson: callJsonOf(chain, callData) };
}

export async function estimateTransferStakeFee(
    ctx: ControllerContext,
    payload: TransferStakePayload,
): Promise<EstimateStakeFeeResult> {
    ctx.requireInitialized();
    assertString(payload.fromAddress, 'Sender address');
    const state = ctx.vault.requireUnlockedState();
    const rpcEndpoint = state.settings.network.rpcEndpoint;
    const normalized = normalizeStakingExecutionPayload(payload, getStakingExecutionValidationState(ctx, state));
    const destinationColdkey = assertString(payload.destinationColdkey, 'Destination coldkey');
    const hotkey = assertString(payload.hotkey, 'Hotkey');
    const amountRao = assertString(payload.amountRao, 'Amount');
    if (BigInt(amountRao) <= 0n) throw new Error('Amount must be greater than zero.');
    if (!isValidSS58Address(destinationColdkey)) throw new Error('Invalid destination coldkey address format.');
    if (!isValidSS58Address(hotkey)) throw new Error('Invalid validator address format.');
    if (accountAddressesEqual(destinationColdkey, normalized.stakingAccountAddress)) {
        throw new Error('Destination coldkey must differ from the staking account.');
    }

    const mevRelay = resolveEffectiveMevRelayFields(
        payload,
        {
            operation: 'transfer',
            selectedNetuid: payload.originNetuid,
            destinationNetuid: payload.destinationNetuid,
        },
        'estimateTransferStakeFee',
    );
    await assertProxyCanPerformStakingCall(rpcEndpoint, normalized.proxyFor, 'transferStake');
    const chain = await getChainHandle(rpcEndpoint);
    const callData = buildMaybeProxyCallData(
        chain,
        buildTransferStakeCallData(
            chain,
            destinationColdkey,
            hotkey,
            payload.originNetuid,
            payload.destinationNetuid,
            amountRao,
        ),
        normalized.proxyFor,
        normalized.executionSignerAddress,
    );
    const fees = await estimateStakingCallFee(ctx, chain, rpcEndpoint, callData, normalized, mevRelay);
    let callJson: Record<string, unknown> | undefined;
    try {
        const decoded = chain.decodeCall('0x' + Buffer.from(callData).toString('hex'));
        const args = Object.fromEntries(Object.entries(decoded.args).map(([key, value]) => [key, String(value)]));
        callJson = { section: decoded.palletName, method: decoded.methodName, args };
    } catch (err) {
        debug('[staking]', 'estimateTransferStakeFee decode failed', errDetail(err));
    }
    return { ...fees, callJson };
}

/** What the review shows of an order that moves every position of a subnet. */
function everyPosition(action: string, entries: { amountRao: string }[], ...netuids: number[]): OrderSummary {
    const amountRao = entries.reduce((sum, entry) => sum + BigInt(entry.amountRao), 0n);
    return { words: [action, ...stakeMoved(amountRao, ...netuids), 'staking:form.allPositionsLabel'] };
}

async function prepareStakingExecution(
    ctx: ControllerContext,
    time: OrderTime,
    summary: OrderSummary,
    fromAddress: string,
    stakingAccountAddress: string,
    proxyFor: { realAddress: string; proxyType: string; delay: number } | undefined,
    { genesisHash, password, passkeyPrfOutput }: ReviewedOrder & { password?: string; passkeyPrfOutput?: string },
    buildCallData: (chain: ChainHandle, collectAnnouncement: (metadata: AnnounceMetadata) => void) => Uint8Array,
    progressMessages?: TxProgressMessages,
): Promise<StakingExecution> {
    ctx.requireInitialized();
    let state = ctx.vault.requireUnlockedState();

    const account = ctx.resolveAccount(state, fromAddress);
    if (!account) throw new Error('Sender account not found.');

    if (signerBehavior(account).needsAuth) {
        await ctx.verifyAuthForTransaction(password, passkeyPrfOutput);
        state = ctx.vault.requireUnlockedState();
    }
    if (state.settings.network.genesisHash !== genesisHash) throw new Error('accounts:messageAuthority.changed');

    const adapter = ctx.createAdapterFromUnlockedState(state, fromAddress);
    const signerKind = adapter.signerKind;
    const behavior = signerBehaviorByKind(signerKind);
    const msgs = progressMessages ?? buildTxMessages('staking');
    const operation = await ctx.createTxOperation({
        kind: 'stake',
        signerKind,
        phase: behavior.initialPhase,
        ...time.opened(throughProxy(summary, proxyFor?.delay)),
        message: behavior.initialMessage(msgs.initialDevice) ?? msgs.initial!,
    });
    const pendingAnnouncements: AnnounceMetadata[] = [];
    const buildCallDataWithCapture = (chain: ChainHandle) => {
        pendingAnnouncements.length = 0;
        return buildCallData(chain, (metadata) => pendingAnnouncements.push(metadata));
    };

    return {
        operationId: operation.operationId,
        time,
        fromAddress,
        stakingAccountAddress,
        proxyFor,
        adapter,
        network: state.settings.network,
        buildCallData: buildCallDataWithCapture,
        mevShield: false,
        useRelay: false,
        pendingAnnouncements,
        msgs,
    };
}

async function persistPendingProxyAnnouncements(ctx: ControllerContext, exec: StakingExecution): Promise<void> {
    if (exec.pendingAnnouncements.length === 0) return;
    for (const metadata of exec.pendingAnnouncements) {
        metadata.mevShield = exec.announcementMevShield || undefined;
        await persistAnnouncementFromApproval(ctx, exec.network.rpcEndpoint, metadata);
    }
}

function mapTransferStakeError(message: string): string {
    if (message.includes('TransferDisallowed')) return 'staking:error.transferDisallowed';
    if (message.includes('SubtokenDisabled')) return 'staking:error.transferSubtokenDisabled';
    if (message.includes('AmountTooLow')) return 'staking:error.transferAmountTooLow';
    if (message.includes('RootStakeLocked')) return 'staking:error.transferRootStakeLocked';
    if (message.includes('StakeUnavailable')) return 'staking:error.transferStakeUnavailable';
    if (message.includes('AccountRejectsLockedAlpha')) return 'staking:error.transferAccountRejectsLockedAlpha';
    if (message.includes('LockHotkeyMismatch')) return 'staking:error.transferLockHotkeyMismatch';
    return message;
}

function mapRootClaimError(message: string): string {
    if (message.includes('RootClaimTooHeavy')) return 'staking:claim.tooHeavy';
    if (message.includes('BasketDepositPending')) return 'staking:claim.settling';
    return message;
}

/** A claim with nothing left to take succeeds and is charged: only its event tells. */
function claimTookNothing(events: InclusionEvent[] = []): boolean {
    const claimed = events.find(({ event }) => event.section === 'subtensorModule' && event.method === 'RootClaimed');
    return claimed !== undefined && String(claimed.event.data['tao']) === '0';
}

async function runStakingExecution(ctx: ControllerContext, exec: StakingExecution): Promise<void> {
    const { operationId, time, fromAddress, adapter, network, buildCallData, mevShield, useRelay } = exec;
    const wrapperAdapter = exec.relayAdapter ?? (mevShield ? adapter : undefined);
    // Route mirrors the branch selection below: Path 1 = standard,
    // Path 4 (HTTP relay, no relay adapter) = mevRelay, Paths 2/3 = mevOnchain.
    const route: TxProgressRoute = !mevShield ? 'standard' : useRelay && !exec.relayAdapter ? 'mevRelay' : 'mevOnchain';
    const progressCb = buildProgressCallback(
        ctx,
        operationId,
        exec.msgs,
        wrapperAdapter?.signerKind,
        wrapperAdapter ? signerBehaviorByKind(wrapperAdapter.signerKind).signingTimeoutMs : undefined,
        route,
    );

    const saveCiphertextForRetry = (
        ciphertextHex: string,
        meta: {
            fromAddress: string;
            wrapperAddress: string;
            wrapperNonce: number | undefined;
            innerSignedAt: number;
            sourceNonce: number;
            sourcePayload: WrapperRetryData['sourcePayload'];
            innerOrder: SentOrder;
            innerSigner: SignerAdapter;
        },
    ) => {
        if (meta.wrapperNonce === undefined) return;
        ctx.saveWrapperRetryData?.(operationId, {
            ciphertextHex,
            fromAddress: meta.fromAddress,
            wrapperAddress: meta.wrapperAddress,
            wrapperNonce: meta.wrapperNonce,
            innerSignedAt: meta.innerSignedAt,
            sourceNonce: meta.sourceNonce,
            sourcePayload: meta.sourcePayload,
            innerOrder: meta.innerOrder,
            verificationContext: { genesisHash: network.genesisHash, rpcEndpoint: network.rpcEndpoint },
            innerSigner: meta.innerSigner,
        });
    };

    try {
        const chain = await getChainHandle(network.rpcEndpoint);
        const callData = buildCallData(chain);

        if (!mevShield) {
            const result = await signAndSendExtrinsic(
                network.rpcEndpoint,
                fromAddress,
                callData,
                adapter,
                network,
                progressCb,
                { time },
            );
            if (exec.isStakeTransfer) {
                const verification = result.blockHash
                    ? await verifyInnerTransaction(chain, result.blockHash, result.txHash)
                    : { found: false, success: false };
                if (!verification.found || !verification.success) {
                    const verifiedFailure = verification.found && Boolean(verification.error);
                    if (!verifiedFailure) {
                        try {
                            await persistPendingProxyAnnouncements(ctx, exec);
                        } catch (error) {
                            debug('[staking]', 'persist uncertain transfer announcement failed', errDetail(error));
                        }
                    }
                    await ctx.updateTxOperation(operationId, {
                        phase: 'error',
                        deadlineAt: undefined,
                        txHash: result.txHash,
                        blockHash: result.blockHash,
                        blockNumber: result.blockNumber,
                        finalizationStatus: verifiedFailure ? 'failed' : verification.found ? 'in_block' : 'submitted',
                        dispatchOutcome: verifiedFailure ? 'failure' : 'unknown',
                        error: verifiedFailure
                            ? mapTransferStakeError(verification.error!)
                            : 'staking:error.transferVerificationUnknown',
                    });
                    return;
                }
                if (exec.pendingAnnouncements.length === 0) {
                    invalidateStakePositions(exec.stakingAccountAddress, network.rpcEndpoint);
                }
            }
            if (exec.isRootClaim && claimTookNothing(result.events)) {
                await ctx.updateTxOperation(operationId, {
                    phase: 'error',
                    deadlineAt: undefined,
                    txHash: result.txHash,
                    blockHash: result.blockHash,
                    blockNumber: result.blockNumber,
                    finalizationStatus: 'in_block',
                    error: 'staking:claim.tookNothing',
                });
                return;
            }
            await persistPendingProxyAnnouncements(ctx, exec);
            await ctx.vault.touchActivity();
            await ctx.updateTxOperation(operationId, {
                phase: 'done',
                deadlineAt: undefined,
                txHash: result.txHash,
                blockHash: result.blockHash,
                blockNumber: result.blockNumber,
                message: exec.pendingAnnouncements.length > 0 ? TRANSFER_ANNOUNCED_MESSAGE : exec.msgs.done!,
                finalizationStatus: 'in_block',
                error: undefined,
            });
        } else if (useRelay && exec.relayAdapter) {
            // Path 3: On-chain MEV Shield with personal relay
            if (exec.compensateRelayFee && exec.relayAddress) {
                const balances = await fetchBalances([exec.relayAddress], network.rpcEndpoint);
                const relayBalance = balances[exec.relayAddress];
                if (relayBalance === null) {
                    debug('[staking]', 'relay balance check failed, skipping validation', undefined);
                } else if (relayBalance < BigInt(MIN_RELAY_BALANCE_RAO)) {
                    throw new Error(
                        `Relay account balance (${relayBalance.toString()} rao) is insufficient ` +
                            `to cover the wrapper transaction fee. Fund the relay account or disable fee compensation.`,
                    );
                }
            }
            const feeBatchAddr = exec.compensateRelayFee ? exec.relayAddress : undefined;
            const isLedgerRelay = exec.relayAdapter.signerKind === 'ledger';
            const isQrRelay = exec.relayAdapter.signerKind === 'qr_signer';
            const result = await signAndSubmitEncrypted(
                network.rpcEndpoint,
                fromAddress,
                callData,
                adapter,
                network,
                {
                    time,
                    relayAdapter: exec.relayAdapter,
                    relayAddress: exec.relayAddress,
                    feeBatchAddress: feeBatchAddr,
                    onBeforeWrapperSign: isQrRelay
                        ? () => ctx.registerQrSigningSession?.(operationId, exec.relayAdapter!)
                        : undefined,
                    waitForRelayReady: isLedgerRelay ? ctx.createRelaySigningGate?.(operationId) : undefined,
                    onCiphertextReady: saveCiphertextForRetry,
                },
                progressCb,
            );
            try {
                await verifyInnerTx(network.rpcEndpoint, result.innerTxHash, result.innerWindow, progressCb);
            } catch (innerErr) {
                debug('[staking]', 'inner tx verification failed (wrapper succeeded)', errDetail(innerErr));
                let innerMessage = innerErr instanceof Error ? innerErr.message : 'Inner transaction failed.';
                if (exec.isStakeTransfer) innerMessage = mapTransferStakeError(innerMessage);
                await ctx.updateTxOperation(operationId, {
                    phase: 'error',
                    deadlineAt: undefined,
                    txHash: result.txHash,
                    blockHash: result.blockHash,
                    innerTxHash: result.innerTxHash,
                    viaMevShield: true,
                    innerError: innerMessage,
                    finalizationStatus: 'in_block',
                    error: innerMessage,
                });
                return;
            }
            await persistPendingProxyAnnouncements(ctx, exec);
            await ctx.vault.touchActivity();
            await ctx.updateTxOperation(operationId, {
                phase: 'done',
                deadlineAt: undefined,
                txHash: result.txHash,
                blockHash: result.blockHash,
                innerTxHash: result.innerTxHash,
                viaMevShield: true,
                message: exec.msgs.done!,
                finalizationStatus: 'in_block',
                error: undefined,
            });
        } else if (useRelay) {
            // Path 4: External HTTP relay (EXTERNAL_RELAY)
            if (exec.proxyFor) {
                throw new Error('External relay is unavailable for staking via proxy.');
            }
            const relay = EXTERNAL_RELAY;
            if (!relay) throw new Error('No relay service is available.');

            const feeTransferCallData = chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_keep_alive, [
                relay.feeRecipient,
                relay.feeRao,
            ]);
            const batchedCallData = chain.flattenBatch(callData, feeTransferCallData, true);

            const { innerTxHash, innerWindow, relayResult } = await signEncryptAndSubmitViaRelay(
                network.rpcEndpoint,
                fromAddress,
                batchedCallData,
                adapter,
                network,
                time,
                progressCb,
            );
            if (!relayResult.success) {
                throw new Error(relayResult.error ?? 'Relay submission failed.');
            }

            try {
                await verifyInnerTx(network.rpcEndpoint, innerTxHash, innerWindow, progressCb);
            } catch (innerErr) {
                debug('[staking]', 'inner tx verification failed (relay wrapper succeeded)', errDetail(innerErr));
                let innerMessage = innerErr instanceof Error ? innerErr.message : 'Inner transaction failed.';
                if (exec.isStakeTransfer) innerMessage = mapTransferStakeError(innerMessage);
                await ctx.updateTxOperation(operationId, {
                    phase: 'error',
                    deadlineAt: undefined,
                    txHash: relayResult.submissionId ?? '',
                    blockHash: relayResult.blockHash,
                    innerTxHash,
                    viaMevShield: true,
                    innerError: innerMessage,
                    finalizationStatus: 'in_block',
                    error: innerMessage,
                });
                return;
            }
            await persistPendingProxyAnnouncements(ctx, exec);
            await ctx.vault.touchActivity();
            await ctx.updateTxOperation(operationId, {
                phase: 'done',
                deadlineAt: undefined,
                txHash: relayResult.submissionId ?? '',
                blockHash: relayResult.blockHash,
                innerTxHash,
                viaMevShield: true,
                message: exec.msgs.done!,
                finalizationStatus: 'in_block',
                error: undefined,
            });
        } else {
            // Path 2: On-chain MEV Shield, same signer (no relay)
            const isLedgerSigner = adapter.signerKind === 'ledger';
            const isQrSigner = adapter.signerKind === 'qr_signer';
            const result = await signAndSubmitEncrypted(
                network.rpcEndpoint,
                fromAddress,
                callData,
                adapter,
                network,
                {
                    time,
                    onBeforeWrapperSign: isQrSigner
                        ? () => ctx.registerQrSigningSession?.(operationId, adapter)
                        : undefined,
                    waitForRelayReady: isLedgerSigner ? ctx.createRelaySigningGate?.(operationId) : undefined,
                    onCiphertextReady: saveCiphertextForRetry,
                },
                progressCb,
            );
            try {
                await verifyInnerTx(network.rpcEndpoint, result.innerTxHash, result.innerWindow, progressCb);
            } catch (innerErr) {
                debug('[staking]', 'inner tx verification failed (same-signer wrapper succeeded)', errDetail(innerErr));
                let innerMessage = innerErr instanceof Error ? innerErr.message : 'Inner transaction failed.';
                if (exec.isStakeTransfer) innerMessage = mapTransferStakeError(innerMessage);
                await ctx.updateTxOperation(operationId, {
                    phase: 'error',
                    deadlineAt: undefined,
                    txHash: result.txHash,
                    blockHash: result.blockHash,
                    innerTxHash: result.innerTxHash,
                    viaMevShield: true,
                    innerError: innerMessage,
                    finalizationStatus: 'in_block',
                    error: innerMessage,
                });
                return;
            }
            await persistPendingProxyAnnouncements(ctx, exec);
            await ctx.vault.touchActivity();
            await ctx.updateTxOperation(operationId, {
                phase: 'done',
                deadlineAt: undefined,
                txHash: result.txHash,
                blockHash: result.blockHash,
                innerTxHash: result.innerTxHash,
                viaMevShield: true,
                message: exec.msgs.done!,
                finalizationStatus: 'in_block',
                error: undefined,
            });
        }
    } catch (error) {
        debug('[staking]', 'execution failed', errDetail(error));
        const isLedgerInvolved = adapter.signerKind === 'ledger' || exec.relayAdapter?.signerKind === 'ledger';
        const mapped = isLedgerInvolved ? toLedgerUserError(error) : error;
        let message =
            mapped instanceof Error
                ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                : 'Staking failed.';
        if (exec.isStakeTransfer) {
            message = mapTransferStakeError(message);
        } else if (exec.isRootClaim) {
            message = mapRootClaimError(message);
        } else if (message.includes('StakeUnavailable')) {
            message = 'Stake is locked and cannot be unstaked. Check lock details on the position.';
        }
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            deadlineAt: undefined,
            finalizationStatus: 'failed',
            error: message,
        });
    }
}

export async function startStake(ctx: ControllerContext, payload: StartStakePayload): Promise<StartStakeResult> {
    const time = new OrderTime(ctx.vault);
    assertString(payload.fromAddress, 'Sender address');
    const state = ctx.vault.requireUnlockedState();
    const normalized = normalizeStakingExecutionPayload(payload, getStakingExecutionValidationState(ctx, state));
    const hotkey = assertString(payload.hotkey, 'Hotkey');
    const amountRao = assertString(payload.amountRao, 'Amount');
    if (BigInt(amountRao) <= 0n) throw new Error('Amount must be greater than zero.');
    if (!isValidSS58Address(hotkey)) throw new Error('Invalid validator address format.');
    const limitPrice = payload.limitPrice ?? '0';
    const allowPartial = payload.allowPartial ?? false;

    const exec = await prepareStakingExecution(
        ctx,
        time,
        { words: ['staking:tab.buy', inTao(amountRao), subnetRoute(payload.netuid)], party: hotkey },
        normalized.executionSignerAddress,
        normalized.stakingAccountAddress,
        normalized.proxyFor,
        payload,
        (chain, collectAnnouncement) => {
            return buildMaybeProxyCallData(
                chain,
                buildStakeCallData(chain, hotkey, payload.netuid, amountRao, limitPrice, allowPartial),
                normalized.proxyFor,
                normalized.executionSignerAddress,
                collectAnnouncement,
            );
        },
    );
    const mevRelay = resolveEffectiveMevRelayFields(
        payload,
        { operation: 'stake', selectedNetuid: payload.netuid },
        'startStake',
    );
    applyDelayedProxyMevFields(exec, normalized, mevRelay);
    assignRelayFromPayload(ctx, exec, mevRelay);
    void runStakingExecution(ctx, exec);
    return { operationId: exec.operationId };
}

export async function startUnstake(ctx: ControllerContext, payload: StartUnstakePayload): Promise<StartStakeResult> {
    const time = new OrderTime(ctx.vault);
    assertString(payload.fromAddress, 'Sender address');
    const state = ctx.vault.requireUnlockedState();
    const normalized = normalizeStakingExecutionPayload(payload, getStakingExecutionValidationState(ctx, state));
    const limitPrice = payload.limitPrice ?? '0';
    const allowPartial = payload.allowPartial ?? false;

    await assertCanUnstake(ctx, {
        fromAddress: normalized.stakingAccountAddress,
        netuid: payload.netuid,
        hotkey: payload.hotkey,
        amountRao: payload.amountRao,
        batchEntries: payload.batchEntries,
        emptiedHotkeys: payload.batchEntries?.length
            ? payload.batchEntries.map((entry) => entry.hotkey)
            : payload.unstakeAll && payload.hotkey
              ? [payload.hotkey]
              : undefined,
    });

    let exec: StakingExecution;
    if (payload.batchEntries?.length) {
        exec = await prepareStakingExecution(
            ctx,
            time,
            everyPosition('staking:tab.sell', payload.batchEntries, payload.netuid),
            normalized.executionSignerAddress,
            normalized.stakingAccountAddress,
            normalized.proxyFor,
            payload,
            (chain, collectAnnouncement) => {
                return buildMaybeProxyBatchCallData(
                    chain,
                    buildBatchUnstakeCalls(chain, payload.batchEntries!, payload.netuid, limitPrice),
                    normalized.proxyFor,
                    normalized.executionSignerAddress,
                    collectAnnouncement,
                );
            },
        );
    } else {
        const hotkey = assertString(payload.hotkey, 'Hotkey');
        const amountRao = assertString(payload.amountRao, 'Amount');
        const unstakeAll = Boolean(payload.unstakeAll);
        if (BigInt(amountRao) <= 0n && !unstakeAll) throw new Error('Amount must be greater than zero.');
        if (!isValidSS58Address(hotkey)) throw new Error('Invalid validator address format.');
        exec = await prepareStakingExecution(
            ctx,
            time,
            { words: ['staking:tab.sell', ...stakeMoved(amountRao, payload.netuid)], party: hotkey },
            normalized.executionSignerAddress,
            normalized.stakingAccountAddress,
            normalized.proxyFor,
            payload,
            (chain, collectAnnouncement) => {
                return buildMaybeProxyCallData(
                    chain,
                    buildUnstakeCallData(
                        chain,
                        hotkey,
                        payload.netuid,
                        amountRao,
                        limitPrice,
                        unstakeAll,
                        allowPartial,
                    ),
                    normalized.proxyFor,
                    normalized.executionSignerAddress,
                    collectAnnouncement,
                );
            },
        );
    }
    const mevRelay = resolveEffectiveMevRelayFields(
        payload,
        { operation: 'unstake', selectedNetuid: payload.netuid },
        'startUnstake',
    );
    applyDelayedProxyMevFields(exec, normalized, mevRelay);
    assignRelayFromPayload(ctx, exec, mevRelay);
    void runStakingExecution(ctx, exec);
    return { operationId: exec.operationId };
}

export async function startSwapStake(
    ctx: ControllerContext,
    payload: StartSwapStakePayload,
): Promise<StartStakeResult> {
    const time = new OrderTime(ctx.vault);
    assertString(payload.fromAddress, 'Sender address');
    const state = ctx.vault.requireUnlockedState();
    const normalized = normalizeStakingExecutionPayload(payload, getStakingExecutionValidationState(ctx, state));
    const limitPrice = payload.limitPrice ?? '0';
    const allowPartial = payload.allowPartial ?? false;

    await assertCanUnstake(ctx, {
        fromAddress: normalized.stakingAccountAddress,
        netuid: payload.originNetuid,
        hotkey: payload.hotkey,
        amountRao: payload.amountRao,
        batchEntries: payload.batchEntries,
        staysOnSubnet: payload.originNetuid === payload.destinationNetuid,
    });

    let exec: StakingExecution;
    if (payload.batchEntries?.length) {
        const useMoveStake = shouldUseMoveStakeForSwapBatch(
            payload.originNetuid,
            payload.destinationNetuid,
            payload.destinationHotkey,
        );
        exec = await prepareStakingExecution(
            ctx,
            time,
            {
                ...everyPosition(
                    'staking:tab.swap',
                    payload.batchEntries,
                    payload.originNetuid,
                    payload.destinationNetuid,
                ),
                party: payload.destinationHotkey,
            },
            normalized.executionSignerAddress,
            normalized.stakingAccountAddress,
            normalized.proxyFor,
            payload,
            (chain, collectAnnouncement) => {
                const calls = useMoveStake
                    ? buildBatchMoveStakeCalls(
                          chain,
                          payload.batchEntries!,
                          payload.destinationHotkey!,
                          payload.originNetuid,
                          payload.destinationNetuid,
                          limitPrice,
                          allowPartial,
                      )
                    : buildBatchSwapStakeCalls(
                          chain,
                          payload.batchEntries!,
                          payload.originNetuid,
                          payload.destinationNetuid,
                          limitPrice,
                          allowPartial,
                      );
                return buildMaybeProxyBatchCallData(
                    chain,
                    calls,
                    normalized.proxyFor,
                    normalized.executionSignerAddress,
                    collectAnnouncement,
                );
            },
        );
    } else {
        const hotkey = assertString(payload.hotkey, 'Hotkey');
        const amountRao = assertString(payload.amountRao, 'Amount');
        if (BigInt(amountRao) <= 0n) throw new Error('Amount must be greater than zero.');
        if (!isValidSS58Address(hotkey)) throw new Error('Invalid validator address format.');
        if (payload.destinationHotkey && !isValidSS58Address(payload.destinationHotkey)) {
            throw new Error('Invalid destination validator address format.');
        }
        const useMoveStake = shouldUseMoveStakeForSwap(
            payload.originNetuid,
            payload.destinationNetuid,
            hotkey,
            payload.destinationHotkey,
        );
        exec = await prepareStakingExecution(
            ctx,
            time,
            {
                words: ['staking:tab.swap', ...stakeMoved(amountRao, payload.originNetuid, payload.destinationNetuid)],
                party: payload.destinationHotkey ?? hotkey,
            },
            normalized.executionSignerAddress,
            normalized.stakingAccountAddress,
            normalized.proxyFor,
            payload,
            (chain, collectAnnouncement) => {
                return buildMaybeProxyCallData(
                    chain,
                    useMoveStake
                        ? buildMoveStakeCallData(
                              chain,
                              hotkey,
                              payload.destinationHotkey!,
                              payload.originNetuid,
                              payload.destinationNetuid,
                              amountRao,
                              limitPrice,
                              allowPartial,
                          )
                        : buildSwapStakeCallData(
                              chain,
                              hotkey,
                              payload.originNetuid,
                              payload.destinationNetuid,
                              amountRao,
                              limitPrice,
                              allowPartial,
                          ),
                    normalized.proxyFor,
                    normalized.executionSignerAddress,
                    collectAnnouncement,
                );
            },
        );
    }
    const mevRelay = resolveEffectiveMevRelayFields(
        payload,
        {
            operation: 'swap',
            selectedNetuid: payload.originNetuid,
            destinationNetuid: payload.destinationNetuid,
        },
        'startSwapStake',
    );
    applyDelayedProxyMevFields(exec, normalized, mevRelay);
    assignRelayFromPayload(ctx, exec, mevRelay);
    void runStakingExecution(ctx, exec);
    return { operationId: exec.operationId };
}

export async function startTransferStake(
    ctx: ControllerContext,
    payload: StartTransferStakePayload,
): Promise<StartStakeResult> {
    const time = new OrderTime(ctx.vault);
    assertString(payload.fromAddress, 'Sender address');
    const state = ctx.vault.requireUnlockedState();
    const normalized = normalizeStakingExecutionPayload(payload, getStakingExecutionValidationState(ctx, state));
    const destinationColdkey = assertString(payload.destinationColdkey, 'Destination coldkey');
    const hotkey = assertString(payload.hotkey, 'Hotkey');
    const amountRao = assertString(payload.amountRao, 'Amount');
    if (BigInt(amountRao) <= 0n) throw new Error('Amount must be greater than zero.');
    if (!isValidSS58Address(destinationColdkey)) throw new Error('Invalid destination coldkey address format.');
    if (!isValidSS58Address(hotkey)) throw new Error('Invalid validator address format.');
    if (accountAddressesEqual(destinationColdkey, normalized.stakingAccountAddress)) {
        throw new Error('Destination coldkey must differ from the staking account.');
    }

    const { rpcEndpoint } = state.settings.network;
    await assertProxyCanPerformStakingCall(rpcEndpoint, normalized.proxyFor, 'transferStake');
    await assertCanTransferStake(ctx, {
        fromAddress: normalized.stakingAccountAddress,
        hotkey,
        originNetuid: payload.originNetuid,
        destinationNetuid: payload.destinationNetuid,
        amountRao,
    });

    const exec = await prepareStakingExecution(
        ctx,
        time,
        {
            words: ['staking:tab.transfer', ...stakeMoved(amountRao, payload.originNetuid, payload.destinationNetuid)],
            party: destinationColdkey,
        },
        normalized.executionSignerAddress,
        normalized.stakingAccountAddress,
        normalized.proxyFor,
        payload,
        (chain, collectAnnouncement) =>
            buildMaybeProxyCallData(
                chain,
                buildTransferStakeCallData(
                    chain,
                    destinationColdkey,
                    hotkey,
                    payload.originNetuid,
                    payload.destinationNetuid,
                    amountRao,
                ),
                normalized.proxyFor,
                normalized.executionSignerAddress,
                collectAnnouncement,
            ),
    );
    const mevRelay = resolveEffectiveMevRelayFields(
        payload,
        {
            operation: 'transfer',
            selectedNetuid: payload.originNetuid,
            destinationNetuid: payload.destinationNetuid,
        },
        'startTransferStake',
    );
    exec.isStakeTransfer = true;
    applyDelayedProxyMevFields(exec, normalized, mevRelay);
    assignRelayFromPayload(ctx, exec, mevRelay);
    void runStakingExecution(ctx, exec);
    return { operationId: exec.operationId };
}

function applyDelayedProxyMevFields(
    exec: StakingExecution,
    normalized: NormalizedStakingExecutionPayload,
    mevRelay: { mevShield: boolean; useRelay: boolean },
): void {
    const isDelayedProxy = Boolean(normalized.proxyFor?.delay && normalized.proxyFor.delay > 0);
    exec.mevShield = isDelayedProxy ? false : mevRelay.mevShield;
    exec.useRelay = isDelayedProxy ? false : mevRelay.useRelay;
    exec.announcementMevShield = isDelayedProxy ? mevRelay.mevShield : undefined;
}

function assignRelayFromPayload(
    ctx: ControllerContext,
    exec: StakingExecution,
    payload: { relayAddress?: string; compensateRelayFee?: boolean },
): void {
    if (!exec.mevShield || !exec.useRelay) return;
    const relayAddress = payload.relayAddress;
    if (!relayAddress) return;
    if (relayAddress === exec.fromAddress) {
        throw new Error('Relay account cannot be the same as the transaction signer (nonce collision risk).');
    }
    const state = ctx.vault.requireUnlockedState();
    exec.relayAdapter = ctx.createAdapterFromUnlockedState(state, relayAddress);
    exec.relayAddress = relayAddress;
    exec.compensateRelayFee = exec.proxyFor ? false : (payload.compensateRelayFee ?? true);
}

export async function retryWrapperSigning(
    ctx: ControllerContext,
    operationId: string,
): Promise<{ ok: boolean; fallbackToConfirm?: boolean }> {
    const time = new OrderTime(ctx.vault);
    const data = ctx.getWrapperRetryData?.(operationId);
    if (!data) {
        throw new Error(WRAPPER_RETRY_SESSION_EXPIRED);
    }

    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const network = state.settings.network;
    const { rpcEndpoint } = network;

    if (
        data.verificationContext?.genesisHash !== network.genesisHash ||
        data.verificationContext.rpcEndpoint !== rpcEndpoint
    ) {
        ctx.clearWrapperRetryData?.(operationId);
        throw new Error(WRAPPER_RETRY_SESSION_EXPIRED);
    }
    const operation = await ctx.getTxOperationStatus({ operationId });
    if (operation?.txHash && operation.dispatchOutcome !== 'failure') {
        // A timeout does not authorize another submission. Only a proven failure may reach validity checks.
        const verified = await ctx.getTxOperationStatus({ operationId, refresh: true });
        if (verified?.dispatchOutcome !== 'failure') {
            if (verified?.dispatchOutcome === 'success') ctx.clearWrapperRetryData?.(operationId);
            return { ok: verified?.dispatchOutcome === 'success' };
        }
    }
    const { innerSigner } = data;
    await innerSigner.recheck?.();
    time.assertAwaited(innerSigner);
    const chain = await getChainHandle(rpcEndpoint);
    const assertOriginalPayload = () => assertInnerExecutable(chain, data.sourcePayload);
    await assertOriginalPayload();
    const sameSigner = accountAddressesEqual(data.wrapperAddress, data.fromAddress);
    const currentNonce = await chain.getNonce(data.wrapperAddress, { isEnvelope: sameSigner });
    const retryNonce = sameSigner ? data.wrapperNonce : currentNonce;
    if (
        (await chain.getNonce(data.fromAddress)) !== data.sourceNonce ||
        (sameSigner && currentNonce !== data.wrapperNonce)
    ) {
        ctx.clearWrapperRetryData?.(operationId);
        throw new Error(WRAPPER_RETRY_SESSION_EXPIRED);
    }

    const elapsed = Date.now() - data.innerSignedAt;
    const innerEraMs = INNER_ERA_PERIOD * ctx.blockTimeSeconds * 1000;
    if (elapsed > innerEraMs * 0.8) {
        ctx.clearWrapperRetryData?.(operationId);
        throw new Error(WRAPPER_RETRY_SESSION_EXPIRED);
    }

    const wrapperAdapter = ctx.createAdapterFromUnlockedState(state, data.wrapperAddress);

    ctx.cancelRelaySigningGate?.(operationId);
    if (wrapperAdapter.signerKind === 'qr_signer') {
        (wrapperAdapter as QrSignerAdapter).cancel();
        ctx.registerQrSigningSession?.(operationId, wrapperAdapter);
    }

    const progressCb = buildProgressCallback(
        ctx,
        operationId,
        buildTxMessages('staking'),
        wrapperAdapter.signerKind,
        signerBehaviorByKind(wrapperAdapter.signerKind).signingTimeoutMs,
        'wrapperRetry',
    );

    await ctx.updateTxOperation(operationId, {
        phase: 'signing',
        message: buildTxMessages('staking').signingWrapper!,
        error: undefined,
        isSeen: false,
    });

    try {
        const result = await signAndSubmitWrapperOnly(
            rpcEndpoint,
            data.ciphertextHex,
            wrapperAdapter,
            data.wrapperAddress,
            retryNonce,
            network,
            {
                time,
                innerOrder: data.innerOrder,
                innerSigner,
                preSubmitCheck: async () => {
                    const active = ctx.vault.requireUnlockedState().settings.network;
                    if (
                        active.genesisHash !== network.genesisHash ||
                        active.rpcEndpoint !== rpcEndpoint ||
                        (await chain.getNonce(data.wrapperAddress)) !== retryNonce ||
                        (await chain.getNonce(data.fromAddress)) !== data.sourceNonce ||
                        Date.now() - data.innerSignedAt > innerEraMs * 0.8
                    )
                        throw new Error(WRAPPER_RETRY_SESSION_EXPIRED);
                    await assertOriginalPayload();
                },
                waitForRelayReady:
                    wrapperAdapter.signerKind === 'ledger' ? ctx.createRelaySigningGate?.(operationId) : undefined,
                onBeforeWrapperSign: wrapperAdapter.signerKind === 'qr_signer' ? () => Promise.resolve() : undefined,
            },
            progressCb,
        );
        try {
            await verifyInnerTx(rpcEndpoint, data.innerOrder.hash, result.innerWindow, progressCb);
        } catch (innerErr) {
            debug('[staking]', 'inner tx verification failed (retry wrapper succeeded)', errDetail(innerErr));
            const innerMessage = innerErr instanceof Error ? innerErr.message : 'Inner transaction failed.';
            await ctx.updateTxOperation(operationId, {
                phase: 'error',
                deadlineAt: undefined,
                txHash: result.txHash,
                blockHash: result.blockHash,
                innerTxHash: data.innerOrder.hash,
                viaMevShield: true,
                innerError: innerMessage,
                finalizationStatus: 'in_block',
                error: innerMessage,
            });
            return { ok: false };
        }
        ctx.clearWrapperRetryData?.(operationId);
        await ctx.vault.touchActivity();
        await ctx.updateTxOperation(operationId, {
            phase: 'done',
            txHash: result.txHash,
            blockHash: result.blockHash,
            innerTxHash: data.innerOrder.hash,
            viaMevShield: true,
            message: buildTxMessages('staking').done!,
            finalizationStatus: 'in_block',
            deadlineAt: undefined,
            error: undefined,
        });
        return { ok: true };
    } catch (error) {
        debug('[staking]', 'retryWrapperSigning failed', errDetail(error));
        const isLedger = wrapperAdapter.signerKind === 'ledger';
        const mapped = isLedger ? toLedgerUserError(error) : error;
        const message =
            mapped instanceof Error
                ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                : 'Wrapper signing failed.';
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            error: message,
            deadlineAt: undefined,
            finalizationStatus: 'failed',
        });
        return { ok: false };
    }
}

export async function getAlphaPrices(ctx: ControllerContext): Promise<GetAlphaPricesResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const prices = await fetchAlphaPrices(state.settings.network.rpcEndpoint);
    return { prices };
}

export async function simulateSwap(ctx: ControllerContext, payload: SimulateSwapPayload): Promise<SimulateSwapResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const pool = (await fetchPools(state.settings.network.rpcEndpoint)).get(payload.netuid);
    if (!pool) throw new Error(`Subnet ${payload.netuid} has no pool.`);
    return quoteSwap(pool, payload);
}

/** What partial sales leave for the chain to sell too, asked before they are signed. */
export async function getSweptRests(ctx: ControllerContext, payload: GetSweptRestsPayload): Promise<SweptRest[]> {
    ctx.requireInitialized();
    const { rpcEndpoint } = ctx.vault.requireUnlockedState().settings.network;
    return readSweptRests(rpcEndpoint, payload.address, payload);
}

export async function checkSubtokenEnabled(
    ctx: ControllerContext,
    payload: CheckSubtokenEnabledPayload,
): Promise<CheckSubtokenEnabledResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    try {
        const pools = await fetchPools(state.settings.network.rpcEndpoint);
        return { enabled: pools.get(payload.netuid)?.open === true };
    } catch (err) {
        debug('[staking]', 'SubtokenEnabled query failed', errDetail(err));
        return { enabled: false };
    }
}

// --- Root dividends ---

/** What each validator's basket owes an account, with the call that claims it. */
export async function getRootClaims(ctx: ControllerContext, payload: GetRootClaimsPayload): Promise<RootClaim[]> {
    ctx.requireInitialized();
    const { rpcEndpoint } = ctx.vault.requireUnlockedState().settings.network;
    const address = assertString(payload.address, 'Address');
    assertColdkey(address);
    const claims = await fetchRootClaims(address, rpcEndpoint);
    const chain = await getChainHandle(rpcEndpoint);
    const names = await getValidatorNames(
        claims.map(({ hotkey }) => hotkey),
        rpcEndpoint,
    );
    return claims.map((claim) => ({
        ...claim,
        name: names[claim.hotkey],
        callDataHex: u8aToHex(buildClaimRootCallData(chain, claim.hotkey)),
    }));
}

function claimRootOf(ctx: ControllerContext, payload: ClaimRootPayload) {
    assertString(payload.fromAddress, 'Sender address');
    const hotkey = assertString(payload.hotkey, 'Hotkey');
    if (!isValidSS58Address(hotkey)) throw new Error('Invalid validator address format.');
    const state = ctx.vault.requireUnlockedState();
    const normalized = normalizeStakingExecutionPayload(payload, getStakingExecutionValidationState(ctx, state));
    return { hotkey, normalized, state, rpcEndpoint: state.settings.network.rpcEndpoint };
}

export async function estimateClaimRootFee(
    ctx: ControllerContext,
    payload: ClaimRootPayload,
): Promise<EstimateStakeFeeResult> {
    ctx.requireInitialized();
    const { hotkey, normalized, rpcEndpoint } = claimRootOf(ctx, payload);
    const { proxyFor, executionSignerAddress } = normalized;
    await assertProxyCanPerformStakingCall(rpcEndpoint, proxyFor, 'claimRootWithHotkey');
    const chain = await getChainHandle(rpcEndpoint);
    const claim = buildClaimRootCallData(chain, hotkey);
    const callData = buildMaybeProxyCallData(chain, claim, proxyFor, executionSignerAddress);
    const unshielded = { mevShield: false, useRelay: false };
    const fees = await estimateStakingCallFee(ctx, chain, rpcEndpoint, callData, normalized, unshielded);
    if (proxyFor && proxyFor.delay > 0) {
        const execution = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy_announced, {
            delegate: { Id: executionSignerAddress },
            real: { Id: proxyFor.realAddress },
            force_proxy_type: proxyFor.proxyType,
            call: claim,
        });
        const { payload: signed } = await chain.getSignerPayload(execution, executionSignerAddress);
        fees.executionFeeRao = String(await chain.getFeeEstimate(withFeeAuthorization(ctx, signed)));
    }
    return { ...fees, callJson: callJsonOf(chain, callData) };
}

export async function startClaimRoot(
    ctx: ControllerContext,
    payload: StartClaimRootPayload,
): Promise<StartStakeResult> {
    const time = new OrderTime(ctx.vault);
    const { hotkey, normalized, state, rpcEndpoint } = claimRootOf(ctx, payload);
    const { proxyFor, executionSignerAddress } = normalized;
    // The chain charges a claim that takes nothing, and says it succeeded.
    const claims = await fetchRootClaims(normalized.stakingAccountAddress, rpcEndpoint);
    const claim = claims.find((candidate) => candidate.hotkey === hotkey);
    if (!claim || claim.claimableRao === '0') throw new Error('staking:claim.nothing');
    const least = BigInt(payload.reviewedRao) * BigInt(100 - CLAIM_TOLERANCE_PERCENT);
    if (BigInt(claim.claimableRao) * 100n < least) throw new Error('staking:claim.fell');
    if (proxyFor && proxyFor.delay > 0) {
        const chain = await getChainHandle(rpcEndpoint);
        assertNoDuplicateAnnouncement(
            state.pendingAnnouncements,
            proxyFor.realAddress,
            executionSignerAddress,
            callDataHash(buildClaimRootCallData(chain, hotkey)),
        );
    }

    const exec = await prepareStakingExecution(
        ctx,
        time,
        {
            words: ['staking:claim.action', 'home:tokenRewards', `≈ ${inTao(payload.reviewedRao)}`],
            party: hotkey,
        },
        executionSignerAddress,
        normalized.stakingAccountAddress,
        proxyFor,
        payload,
        (chain, collectAnnouncement) =>
            buildMaybeProxyCallData(
                chain,
                buildClaimRootCallData(chain, hotkey),
                proxyFor,
                executionSignerAddress,
                collectAnnouncement,
            ),
    );
    exec.isRootClaim = true;
    void runStakingExecution(ctx, exec);
    return { operationId: exec.operationId };
}

// --- Lock operations ---

export async function startLockStake(
    ctx: ControllerContext,
    payload: StartLockStakePayload,
): Promise<StartStakeResult> {
    const time = new OrderTime(ctx.vault);
    const fromAddress = assertString(payload.fromAddress, 'Sender address');
    const hotkey = assertString(payload.hotkey, 'Hotkey');
    const amountRao = assertString(payload.amountRao, 'Amount');
    if (!isValidSS58Address(hotkey)) throw new Error('Invalid hotkey address.');
    if (BigInt(amountRao) <= 0n) throw new Error('Amount must be greater than zero.');

    const buildCallData = (chain: ChainHandle) =>
        buildLockStakeBatchCallData(chain, {
            hotkey,
            netuid: payload.netuid,
            amountRao,
            moveExistingLock: payload.moveExistingLock,
            setPerpetual: payload.setPerpetual,
        });

    const exec = await prepareStakingExecution(
        ctx,
        time,
        { words: ['lock:lockTitle', ...stakeMoved(amountRao, payload.netuid)], party: hotkey },
        fromAddress,
        fromAddress,
        undefined,
        payload,
        buildCallData,
        buildTxMessages('lock'),
    );

    void runStakingExecution(ctx, exec);
    return { operationId: exec.operationId };
}

export async function startMoveLock(ctx: ControllerContext, payload: StartMoveLockPayload): Promise<StartStakeResult> {
    const time = new OrderTime(ctx.vault);
    const fromAddress = assertString(payload.fromAddress, 'Sender address');
    const destinationHotkey = assertString(payload.destinationHotkey, 'Destination hotkey');
    if (!isValidSS58Address(destinationHotkey)) throw new Error('Invalid destination hotkey address.');

    const buildCallData = (chain: ChainHandle) => buildMoveLockCallData(chain, destinationHotkey, payload.netuid);

    const exec = await prepareStakingExecution(
        ctx,
        time,
        { words: ['lock:moveTitle', subnetRoute(payload.netuid)], party: destinationHotkey },
        fromAddress,
        fromAddress,
        undefined,
        payload,
        buildCallData,
        buildTxMessages('lock'),
    );

    void runStakingExecution(ctx, exec);
    return { operationId: exec.operationId };
}

export async function startSetPerpetualLock(
    ctx: ControllerContext,
    payload: StartSetPerpetualLockPayload,
): Promise<StartStakeResult> {
    const time = new OrderTime(ctx.vault);
    const fromAddress = assertString(payload.fromAddress, 'Sender address');

    const buildCallData = (chain: ChainHandle) => buildSetPerpetualLockCallData(chain, payload.netuid, payload.enabled);
    const mode = payload.enabled ? 'lock:modePerpetual' : 'lock:modeDecaying';

    const exec = await prepareStakingExecution(
        ctx,
        time,
        { words: ['lock:togglePerpetualTitle', mode, subnetRoute(payload.netuid)] },
        fromAddress,
        fromAddress,
        undefined,
        payload,
        buildCallData,
        buildTxMessages('lock'),
    );

    void runStakingExecution(ctx, exec);
    return { operationId: exec.operationId };
}

export async function estimateLockStakeFee(
    ctx: ControllerContext,
    payload: EstimateLockStakeFeePayload,
): Promise<EstimateFeeResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const rpcEndpoint = state.settings.network.rpcEndpoint;
    const chain = await getChainHandle(rpcEndpoint);

    const callData = buildLockStakeBatchCallData(chain, {
        hotkey: payload.hotkey,
        netuid: payload.netuid,
        amountRao: payload.amountRao,
        moveExistingLock: payload.moveExistingLock,
        setPerpetual: payload.setPerpetual,
    });

    const { payload: signerPayload } = await chain.getSignerPayload(callData, payload.fromAddress);
    const fee = await chain.getFeeEstimate(withFeeAuthorization(ctx, signerPayload));
    return { estimatedFeeRao: fee.toString() };
}

export async function estimateMoveLockFee(
    ctx: ControllerContext,
    payload: { fromAddress: string; destinationHotkey: string; netuid: number },
): Promise<EstimateFeeResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const chain = await getChainHandle(state.settings.network.rpcEndpoint);

    const callData = buildMoveLockCallData(chain, payload.destinationHotkey, payload.netuid);
    const { payload: signerPayload } = await chain.getSignerPayload(callData, payload.fromAddress);
    const fee = await chain.getFeeEstimate(withFeeAuthorization(ctx, signerPayload));
    return { estimatedFeeRao: fee.toString() };
}

export async function estimateSetPerpetualLockFee(
    ctx: ControllerContext,
    payload: { fromAddress: string; netuid: number; enabled: boolean },
): Promise<EstimateFeeResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const chain = await getChainHandle(state.settings.network.rpcEndpoint);

    const callData = buildSetPerpetualLockCallData(chain, payload.netuid, payload.enabled);
    const { payload: signerPayload } = await chain.getSignerPayload(callData, payload.fromAddress);
    const fee = await chain.getFeeEstimate(withFeeAuthorization(ctx, signerPayload));
    return { estimatedFeeRao: fee.toString() };
}
