import { withFeeAuthorization } from './context';
import { getFeeAuthorizationProfile } from './context';
/**
 * Background controller: multisig RPC handlers and helpers.
 */
import { blake2AsU8a, decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { accountAddressesEqual } from '../../shared/identity';
import { findOperationCallInBlock } from '../multisig-block-call';
import { getChainHandle, type ChainHandle, RPC_METHODS, type SignerPayloadJSON } from '../chain';
import {
    assertExtrinsicWithinLimits,
    assertSufficientWeight,
    getCallDispatchInfo,
    getWeightQueryBlock,
    TransactionWeightError,
    withWeightCheck,
    type DispatchWeight,
} from '../chain/dispatch-info';
import { SIGNATURE_SIZE_BYTES } from '../chain/consts';
import { buildFeeEstimateExtrinsic } from '../chain/fee-estimate';
import { parseMetadataHex } from '../chain/metadata';
import { PALLETS, CALLS, CONSTANTS, STORAGE } from '../chain/pallets';
import {
    assertVaultWriteContextMatches,
    requirePermissionCoordinator,
    type ControllerContext,
    type DeferredMultisigCallData,
    type VaultWriteContext,
} from './context';
import { assertString } from '../../shared/guards';
import { BITTENSOR_SS58_PREFIX, STORAGE_KEYS, getNetworkChainLabel } from '../../shared/constants';
import { safeIdentityName } from '../../shared/identity-links';
import type {
    MultisigOperationType,
    NetworkConfig,
    NetworkScopedData,
    PendingAnnouncement,
    PendingMultisigOp,
    ProxyRelationship,
    VaultPlaintext,
    VaultUnlockedState,
} from '../../shared/types';
import type { PureProxyMeta } from '../../shared/types';
import { isMultisig as isMultisigHelper, isPureProxy, getPureProxyMeta, KIND } from '../../shared/types';
import { signerBehaviorByKind } from '../../shared/signer-behavior';
import type { SignerAdapter } from '../signing';
import { InnerDispatchError } from '../signing';
import { toLedgerUserError } from '../../shared/ledger-errors';
import { buildProgressCallback } from './tx-ops';
import {
    addNewPureProxy,
    announcedGrant,
    decodeCallInfo,
    persistAnnouncementFromApproval,
    proxyTypesAllowing,
    prepareTransferQuote,
    prepareAnnouncementReserve,
    assertTransferQuote,
    callInWords,
    prepareRecoveredTransferQuote,
} from './extrinsic';
import type { DecodedCallInfo, PreparedTransferQuote } from '../../shared/messages';
import { inTao, rightOf, stakeMoved, subnetRoute, throughProxy, type OrderSummary } from '../../shared/order-summary';
import { buildTxMessages, MULTISIG_FUNDING_ERROR_MESSAGES, TX_WEIGHT_ERROR_MESSAGES } from '../../shared/tx-messages';
import {
    getOtherSignatories,
    getPendingMultisigOps,
    getMultisigDepositInfo,
    calculateMultisigDeposit,
    estimateMultisigFee as estimateMultisigFeeRpc,
    buildAsMultiExtrinsic,
    buildApproveAsMultiExtrinsic,
    hasSufficientMultisigFunding,
    type MultisigFinalApproval,
} from '../multisig-service';
import { decodeProxyProxyCall, decodeProxyAnnounceCall, enrichChainError, getProxyPalletIndex } from '../chain-utils';
import { encryptMultisigSetup, decryptMultisigSetup } from '../multisig-sharing';
import type { MultisigSharePayload } from '../multisig-sharing';
import { keptCall } from '../call-hash';
import { callsOfTheirHash, readSharedPureProxies } from '../shared-setup';
import {
    parsePureCreatedEvent,
    estimateCreatePureProxyFee,
    assertPureCreationQuote,
    assertPureProxySetupCompatible,
    buildPureProxyCalls,
    assertNothingLost,
    estimateControlTransferFee,
    queryChainProxies,
    readProxyDepositConsts,
} from '../proxy-chain';
import {
    addMultisigAccountToVault,
    deriveMultisigAddress,
    removeAccountFromVault,
    addPureProxyAccount,
    removePendingOperation,
    getNetworkData,
    withNetworkData,
    withNetworkDataForHash,
    withGenesisHash,
    assertNoDuplicateAnnouncement,
    removePendingAnnouncement,
} from '../../domain/vault';
import { hasCapability } from '../../domain/capabilities';
import { preferredRelation } from '../../domain/proxy-signing-plan';
import {
    assertWalletManagedPureProxyType,
    getLinkedPureProxies,
    WALLET_MANAGED_PURE_PROXY_TYPE,
    addProxyRelationship as domainAddProxyRelationship,
    removeProxyRelationship as domainRemoveProxyRelationship,
} from '../../domain/proxy';
import { createId, raoToTaoString, truncateMiddle } from '../../shared/utils';
import { catchDebug, debug, errDetail } from '../../shared/logger';
import { fromHex, toHex } from '@polkadot-api/utils';
import { blake2b } from '@noble/hashes/blake2b';
import { signAndSendExtrinsic, type SignAndSendPreSignContext } from '../signing/engine-papi';
import { OrderTime } from '../signing/order-time';
import { fetchBalances } from '../balance';
import { toBase64, fromBase64 } from '../../shared/base64';
import { getLocalStorageValue, setLocalStorageValue, removeLocalStorageValue } from '../../platform/storage';
import { buildTransferStakeCallData } from './staking-tx';
import {
    buildMoveStakeCallData,
    buildStakeCallData,
    buildSwapStakeCallData,
    buildUnstakeCallData,
    shouldUseMoveStakeForSwap,
} from './staking-tx';
import type {
    GetMultisigPendingOpsPayload,
    GetAllMultisigPendingOpsPayload,
    EstimateMultisigFeePayload,
    EstimateMultisigActionFeePayload,
    StartMultisigOperationPayload,
    ApproveMultisigOperationPayload,
    CancelMultisigOperationPayload,
    AddPureProxyToMultisigPayload,
    AttachPureProxyToMultisigPayload,
    EstimatePureProxySetupFeePayload,
    VerifyMultisigPureProxyPayload,
    ExportMultisigSetupPayload,
    ImportMultisigSetupPayload,
    ImportMultisigSetupResult,
    CacheCallDataPayload,
} from '../../shared/messages';
import type { EstimateFeeResult } from '../../shared/messages';
import type { StartSendTaoResult } from '../../shared/messages';
import type { VerifyMultisigPureProxyResult } from '../../shared/messages';
import type { TransferPureProxyOwnershipPayload, MultisigOperationParams } from '../../shared/messages';

export interface MultisigExecutionParams {
    time: OrderTime;
    transferQuote?: PreparedTransferQuote;
    recheckCall?: () => Promise<void>;
    multisigAddress: string;
    rpcEndpoint: string;
    signatoryAddress: string;
    threshold: number;
    allSignatories: string[];
    operationType: MultisigOperationType;
    operationParams: MultisigOperationParams;
    innerCallHex?: string;
    viaPureProxy?: { address: string; proxyType: string; delay: number } | null;
    maybeTimepoint: { height: number; index: number } | null;
    adapter: SignerAdapter;
    network: NetworkConfig;
    announcementIdToRemove?: string;
    callHashToRemoveOnDispatch?: string;
}

class MultisigFundingError extends Error {}

function asNonNegativeBigInt(value: unknown): bigint | undefined {
    if (typeof value === 'bigint') return value >= 0n ? value : undefined;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
    return undefined;
}

function buildMultisigFundingPreSignCheck(
    signatoryAddress: string,
    reserveForChain: (chain: ChainHandle) => bigint | undefined,
): (context: SignAndSendPreSignContext) => Promise<void> {
    return async ({ chain, payload }) => {
        try {
            const [estimatedFee, rawAccount] = await Promise.all([
                chain.getFeeEstimate(payload),
                chain.getStorage(PALLETS.System, STORAGE.System.Account, [signatoryAddress]),
            ]);
            const account = rawAccount as
                { data?: { free?: unknown; reserved?: unknown; frozen?: unknown } } | null | undefined;
            const existentialDeposit = asNonNegativeBigInt(
                chain.getConstant(PALLETS.Balances, CONSTANTS.Balances.ExistentialDeposit),
            );
            const reserveAmount = reserveForChain(chain);
            const free = asNonNegativeBigInt(account?.data?.free);
            const reserved = asNonNegativeBigInt(account?.data?.reserved);
            const frozen = asNonNegativeBigInt(account?.data?.frozen);

            if (
                free == null ||
                reserved == null ||
                frozen == null ||
                existentialDeposit == null ||
                reserveAmount == null
            ) {
                throw new MultisigFundingError(MULTISIG_FUNDING_ERROR_MESSAGES.balanceUnavailable);
            }

            if (
                !hasSufficientMultisigFunding({
                    free,
                    reserved,
                    frozen,
                    existentialDeposit,
                    estimatedFee,
                    reserveAmount,
                })
            ) {
                throw new MultisigFundingError(
                    reserveAmount > 0n
                        ? MULTISIG_FUNDING_ERROR_MESSAGES.insufficientFeeAndDeposit
                        : MULTISIG_FUNDING_ERROR_MESSAGES.insufficientFee,
                );
            }
        } catch (error) {
            debug('[multisig]', 'multisig funding pre-sign check failed', errDetail(error));
            if (error instanceof MultisigFundingError) throw error;
            throw new MultisigFundingError(MULTISIG_FUNDING_ERROR_MESSAGES.balanceUnavailable);
        }
    };
}

/** Fetches ops for a single multisig address and enriches with cached call data. */
async function fetchAndEnrichOps(
    ctx: ControllerContext,
    rpcEndpoint: string,
    multisigAddress: string,
): Promise<PendingMultisigOp[]> {
    // The network this read is for: a call found in its blocks is kept under it, and nowhere
    // else should the network change while it is looked for.
    const writeCtx: VaultWriteContext = {
        genesisHash: ctx.vault.requireUnlockedState().settings.network.genesisHash,
        session: ctx.vault.requireUnlockSession(),
    };
    const account = ctx.vault.requireUnlockedState().accounts.find((item) => item.address === multisigAddress);
    const multisig =
        account && account.signer.kind === KIND.multisig
            ? { threshold: account.signer.threshold, signatories: account.signer.signatories }
            : null;
    const chain = await getChainHandle(rpcEndpoint);
    const operations = await getPendingMultisigOps(rpcEndpoint, multisigAddress);
    for (const op of operations) {
        let hex = op.callDataHex ?? getCachedCallData(ctx, multisigAddress, op.callHash) ?? null;
        if (!hex && multisig !== null) {
            // Opened by another wallet or device: its call is in the block that opened it.
            hex = await findOperationCallInBlock({
                rpcEndpoint,
                genesisHash: writeCtx.genesisHash,
                multisigAddress,
                threshold: multisig.threshold,
                signatories: multisig.signatories,
                op,
            });
            if (hex) {
                try {
                    await cacheMultisigCallData(ctx, multisigAddress, hex, writeCtx);
                } catch (err) {
                    debug('[multisig]', 'call found in its block was not kept', errDetail(err));
                    // Another network's call is not shown here; on this network it stands — it is
                    // proven by its hash, and kept on a later refresh.
                    if (ctx.vault.unlockedState?.settings.network.genesisHash !== writeCtx.genesisHash) hex = null;
                }
            }
        }
        if (!op.callDataHex && hex) {
            op.callDataHex = hex;
        }
        if (!hex) continue;
        try {
            const decoded = chain.decodeCall(hex);
            op.decodedCall = { palletName: decoded.palletName, callName: decoded.methodName };
        } catch (err) {
            debug('[multisig]', 'chain-based decode for multisig op failed', errDetail(err));
        }
        const pw = decodeProxyProxyCall(hex, getProxyPalletIndex());
        if (pw) {
            try {
                const realAddress = encodeAddress(pw.realAddress, BITTENSOR_SS58_PREFIX);
                let innerCall: { palletName: string; callName: string | null } | null = null;
                try {
                    const innerDecoded = chain.decodeCall(pw.innerCallHex);
                    innerCall = { palletName: innerDecoded.palletName, callName: innerDecoded.methodName };
                } catch (err) {
                    debug('[multisig]', 'decode proxy inner call failed', errDetail(err));
                }
                op.decodedProxyWrapper = { realAddress, innerCall };
            } catch (err) {
                debug('[multisig]', 'encode proxy wrapper real address failed', errDetail(err));
            }
        }
        if (!pw) {
            const ann = decodeProxyAnnounceCall(hex, getProxyPalletIndex());
            if (ann) {
                try {
                    const state = ctx.vault.requireUnlockedState();
                    op.decodedAnnounceWrapper = {
                        realAddress: encodeAddress(ann.realAddressRaw, BITTENSOR_SS58_PREFIX),
                        callHash: ann.callHash,
                        callDataHex:
                            keptCall(state.announcementCallDataCache, ann.callHash) ||
                            findMultisigCallData(state.multisigCallDataCache, multisigAddress, ann.callHash),
                    };
                } catch (err) {
                    debug('[multisig]', 'encode announce wrapper real address failed', errDetail(err));
                }
            }
        }
        if (!op.callDataHex) {
            debug('[multisig]', 'call data restored from cache', {
                callHash: op.callHash,
                decodedCall: op.decodedCall?.callName ?? 'unknown',
            });
        }
    }
    return operations;
}

/** Fetches pending multisig calls from chain storage. */
export async function getMultisigPendingOps(
    ctx: ControllerContext,
    payload: GetMultisigPendingOpsPayload,
): Promise<PendingMultisigOp[]> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const account = state.accounts.find((item) => item.address === multisigAddress);
    if (!account || !isMultisigHelper(account)) throw new Error('Multisig account not found.');
    return fetchAndEnrichOps(ctx, state.settings.network.rpcEndpoint, multisigAddress);
}

/** Batch-fetches pending ops for multiple multisig addresses in parallel. */
export async function getAllMultisigPendingOps(
    ctx: ControllerContext,
    payload: GetAllMultisigPendingOpsPayload,
): Promise<Record<string, PendingMultisigOp[]>> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const { rpcEndpoint } = state.settings.network;

    const validAddresses = (payload.multisigAddresses ?? []).filter((addr) => {
        const account = state.accounts.find((a) => a.address === addr);
        return account && isMultisigHelper(account);
    });

    const results = await Promise.allSettled(validAddresses.map((addr) => fetchAndEnrichOps(ctx, rpcEndpoint, addr)));

    const opsMap: Record<string, PendingMultisigOp[]> = {};
    for (let i = 0; i < validAddresses.length; i++) {
        const r = results[i];
        if (r.status === 'fulfilled') {
            opsMap[validAddresses[i]] = r.value;
        } else {
            debug('[multisig]', 'fetchAndEnrichOps failed, omitting address from result', {
                address: validAddresses[i],
                error: errDetail(r.reason),
            });
        }
    }

    void pruneCallDataShadow(opsMap, state.settings.network.genesisHash, ctx.vault.requireUnlockSession().key).catch(
        (err) => {
            debug('[multisig]', 'pruneCallDataShadow failed (non-fatal)', errDetail(err));
        },
    );

    return opsMap;
}

/** What changes a pure proxy itself, which the chain takes from its `Any` controllers alone. */
const PURE_PROXY_MANAGEMENT: ReadonlySet<MultisigOperationType> = new Set([
    'kill_pure_proxy',
    'transfer_pure_proxy_ownership',
    'add_proxy_type',
    'revoke_proxy_type',
]);

/** What a proxy type must allow for a transfer, whose own call waits for a quote that waits for the relation. */
function transferCallInfo(params: MultisigOperationParams): DecodedCallInfo {
    const transfer = {
        section: 'balances',
        method: 'transferKeepAlive',
        args: [{ name: 'value', value: assertString(params.amountRao, 'Amount') }],
    };
    if (!assertString(params.toAddress, 'Recipient address').startsWith('tao_')) return transfer;
    // A rotating recipient is checked and paid in one batch.
    const check = { section: 'hashedAccounts', method: 'checkRegistered', args: [] };
    return { section: 'utility', method: 'batchAll', args: [], innerCalls: [check, transfer] };
}

/** The relation a multisig acts through for another account: of those whose type allows the operation, the preferred one. */
async function relationToActThrough(
    state: VaultUnlockedState,
    multisigAddress: string,
    realAddress: string,
    operationType: MultisigOperationType,
    params: MultisigOperationParams,
): Promise<ProxyRelationship> {
    const held = state.proxyRelationships.filter(
        (r) =>
            (r.kind === KIND.proxy || r.kind === KIND.pure_proxy) &&
            accountAddressesEqual(r.realAddress, realAddress) &&
            accountAddressesEqual(r.delegateAddress, multisigAddress),
    );
    if (held.length === 0) throw new Error('Proxy relationship not found.');

    let allows = (proxyType: string): boolean => proxyType === WALLET_MANAGED_PURE_PROXY_TYPE;
    if (!PURE_PROXY_MANAGEMENT.has(operationType)) {
        const { rpcEndpoint } = state.settings.network;
        const chain = await getChainHandle(rpcEndpoint);
        const call =
            operationType === 'transfer'
                ? transferCallInfo(params)
                : decodeCallInfo(chain, buildInnerCallHex(chain, operationType, params)).info;
        allows = await proxyTypesAllowing(chain, rpcEndpoint, call);
    }
    const relation = preferredRelation(held.filter((r) => allows(r.proxyType)));
    if (!relation) throw new Error(`Proxy type "${held[0].proxyType}" is not allowed for this call.`);
    return relation;
}

async function prepareMultisigTransferQuote(
    ctx: ControllerContext,
    payload: EstimateMultisigFeePayload,
    funding: 'required' | 'preview' = 'required',
) {
    const state = ctx.vault.requireUnlockedState();
    const proxy = payload.viaPureProxy
        ? await relationToActThrough(
              state,
              payload.multisigAddress,
              payload.viaPureProxy,
              payload.operationType,
              payload.params,
          )
        : undefined;
    return prepareTransferQuote(
        ctx,
        {
            fromAddress: payload.signatoryAddress,
            toAddress: assertString(payload.params.toAddress, 'Recipient address'),
            amountRao: assertString(payload.params.amountRao, 'Amount'),
            viaPureProxy: proxy ? { pureAddress: proxy.realAddress, proxyType: proxy.proxyType } : undefined,
        },
        payload.multisigAddress,
        undefined,
        funding,
    );
}

/** Fee preview for a multisig initiate/approve path. */
export async function estimateMultisigFee(
    ctx: ControllerContext,
    payload: EstimateMultisigFeePayload,
): Promise<
    EstimateFeeResult & {
        operationalFreeBalanceRao?: string;
        signatoryFreeBalanceRao?: string;
        multisigFreeBalanceRao?: string;
        operationalAddress?: string;
        multisigDepositRao?: string;
        announcementDepositRao?: string;
    }
> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const signatoryAddress = assertString(payload.signatoryAddress, 'Signatory address');
    const account = state.accounts.find((item) => item.address === multisigAddress);
    if (!account || !isMultisigHelper(account)) throw new Error('Multisig account not found.');
    if (!(account.signer.kind === KIND.multisig ? account.signer.signatories : []).includes(signatoryAddress)) {
        throw new Error('Selected account is not a signatory of this multisig.');
    }
    const threshold = account.signer.kind === KIND.multisig ? account.signer.threshold : 1;

    if (payload.operationType === 'transfer') {
        // Preview exposes costs to the funding UI. Submission and its pre-sign recheck remain strict.
        const transferQuote = await prepareMultisigTransferQuote(ctx, payload, 'preview');
        const balances = await fetchBalances(
            [...new Set([signatoryAddress, transferQuote.fundsOwner, multisigAddress])],
            state.settings.network.rpcEndpoint,
        );
        return {
            estimatedFeeRao: transferQuote.feeRao,
            transferQuote,
            operationalAddress: transferQuote.fundsOwner,
            operationalFreeBalanceRao: balances[transferQuote.fundsOwner]?.toString(),
            signatoryFreeBalanceRao: balances[signatoryAddress]?.toString(),
            multisigFreeBalanceRao: balances[multisigAddress]?.toString(),
            multisigDepositRao: threshold > 1 ? transferQuote.multisigDepositRao : undefined,
            announcementDepositRao: transferQuote.announcementDepositRao,
        };
    }
    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    let innerCallHex = buildInnerCallHex(chain, payload.operationType, payload.params);

    let announcementDepositRao: string | undefined;

    if (payload.viaPureProxy) {
        const relation = await relationToActThrough(
            state,
            multisigAddress,
            payload.viaPureProxy,
            payload.operationType,
            payload.params,
        );
        const innerCallBytes = fromHex(innerCallHex.startsWith('0x') ? innerCallHex.slice(2) : innerCallHex);
        const proxyCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, [
            relation.realAddress,
            relation.proxyType,
            innerCallBytes,
        ]);
        innerCallHex = toHex(proxyCallData);

        if (relation.delay > 0) {
            const head = (await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
            announcementDepositRao = (await prepareAnnouncementReserve(chain, multisigAddress, head, false)).toString();
        }
    }

    const operationalAddress = payload.viaPureProxy ?? multisigAddress;

    const [result, balances, multisigDeposit, proxyDeposits] = await Promise.all([
        estimateMultisigFeeRpc(
            state.settings.network.rpcEndpoint,
            signatoryAddress,
            threshold,
            account.signer.kind === KIND.multisig ? account.signer.signatories : [],
            innerCallHex,
            getFeeAuthorizationProfile(ctx, signatoryAddress),
        ),
        fetchBalances(
            [...new Set([signatoryAddress, operationalAddress, multisigAddress])],
            state.settings.network.rpcEndpoint,
        ),
        threshold > 1 ? getMultisigDepositInfo(state.settings.network.rpcEndpoint) : null,
        estimateProxyDeposits(chain, state.settings.network.rpcEndpoint, payload),
    ]);

    const signatoryFreeBalanceRao =
        balances[signatoryAddress] === null ? undefined : balances[signatoryAddress]!.toString();
    const operationalFreeBalanceRao =
        balances[operationalAddress] === null ? undefined : balances[operationalAddress]!.toString();
    const multisigFreeBalanceRao =
        balances[multisigAddress] === null ? undefined : balances[multisigAddress]!.toString();

    return {
        estimatedFeeRao: result.partialFeeRao,
        operationalFreeBalanceRao,
        signatoryFreeBalanceRao,
        multisigFreeBalanceRao,
        operationalAddress,
        ...proxyDeposits,
        ...(multisigDeposit
            ? {
                  multisigDepositRao: calculateMultisigDeposit(
                      multisigDeposit.depositBase,
                      multisigDeposit.depositFactor,
                      threshold,
                  ).toString(),
              }
            : {}),
        announcementDepositRao,
    };
}

/** What a change of an account's proxies reserves on it, or gives back. Its first proxy also reserves the base. */
async function estimateProxyDeposits(
    chain: ChainHandle,
    rpcEndpoint: string,
    { operationType, params, multisigAddress, viaPureProxy }: EstimateMultisigFeePayload,
): Promise<Pick<EstimateFeeResult, 'depositRao' | 'depositRefundRao'>> {
    if (!PURE_PROXY_MANAGEMENT.has(operationType)) return {};
    const { depositBase, depositFactor } = readProxyDepositConsts(chain);
    if (operationType === 'kill_pure_proxy') return { depositRefundRao: (depositBase + depositFactor).toString() };
    const reserved = (count: number) => (count > 0 ? depositBase + depositFactor * BigInt(count) : 0n);
    const held = (await queryChainProxies(rpcEndpoint, viaPureProxy ?? multisigAddress)).length;
    return operationType === 'revoke_proxy_type'
        ? { depositRefundRao: (reserved(held) - reserved(held - (params.definitions?.length ?? 0))).toString() }
        : { depositRao: (reserved(held + 1) - reserved(held)).toString() };
}

export async function estimateMultisigActionFee(
    ctx: ControllerContext,
    payload: EstimateMultisigActionFeePayload,
): Promise<EstimateFeeResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const signatoryAddress = assertString(payload.signatoryAddress, 'Signatory address');
    const account = state.accounts.find((a) => a.address === multisigAddress);
    if (!account || !isMultisigHelper(account)) throw new Error('Multisig account not found.');
    const threshold = account.signer.kind === KIND.multisig ? account.signer.threshold : 1;
    const allSignatories = account.signer.kind === KIND.multisig ? account.signer.signatories : [];
    const otherSignatories = getOtherSignatories(allSignatories, signatoryAddress);

    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    let callData: Uint8Array;
    let finalApproval: MultisigFinalApproval | undefined;
    let innerCallData: Uint8Array | undefined;

    if (payload.kind === 'cancel') {
        callData = chain.buildCall(PALLETS.Multisig, CALLS.Multisig.cancel_as_multi, [
            threshold,
            otherSignatories,
            payload.timepoint,
            payload.callHash,
        ]);
    } else if (payload.kind === 'approve') {
        callData = buildApproveAsMultiExtrinsic(
            chain,
            threshold,
            allSignatories,
            signatoryAddress,
            payload.timepoint,
            payload.callHash,
        );
    } else {
        const innerCallHex = assertString(payload.innerCallHex, 'Call data required for execute estimate');
        await assertMultisigCallReady(
            chain,
            state.settings.network,
            multisigAddress,
            innerCallHex,
            payload.callHash,
            payload.timepoint,
        );
        innerCallData = fromHex(innerCallHex.startsWith('0x') ? innerCallHex.slice(2) : innerCallHex);
        finalApproval = {
            timepoint: payload.timepoint,
            maxWeight: await estimateInnerMaxWeight(chain, innerCallData),
        };
        callData = buildAsMultiExtrinsic(
            chain,
            threshold,
            allSignatories,
            signatoryAddress,
            innerCallData,
            finalApproval,
        );
    }

    const transferQuote =
        payload.kind === 'execute' && payload.innerCallHex
            ? await prepareRecoveredTransferQuote(
                  ctx,
                  signatoryAddress,
                  multisigAddress,
                  payload.innerCallHex,
                  toHex(callData),
              )
            : undefined;
    const { payload: signerPayload } = await chain.getSignerPayload(callData, signatoryAddress);
    if (finalApproval && innerCallData) {
        await checkMultisigExecutionWeight(
            chain,
            chain,
            innerCallData,
            finalApproval.maxWeight,
            withFeeAuthorization(ctx, signerPayload),
        );
    }
    if (transferQuote) return { estimatedFeeRao: transferQuote.feeRao, transferQuote };
    const fee = await chain.getFeeEstimate(withFeeAuthorization(ctx, signerPayload));
    return { estimatedFeeRao: fee.toString() };
}

/** What the review of each operation shows below its action. */
const OPERATION_TERMS: Record<
    Exclude<MultisigOperationType, 'raw'>,
    (params: MultisigOperationParams, viaPureProxy?: string) => OrderSummary
> = {
    transfer: ({ amountRao = 0n, toAddress }) => ({ words: [inTao(amountRao)], party: toAddress }),
    stake: ({ amountRao = 0n, netuid = 0, hotkey }) => ({
        words: [inTao(amountRao), subnetRoute(netuid)],
        party: hotkey,
    }),
    unstake: ({ amountRao = 0n, netuid = 0, unstakeAll, hotkey }) => ({
        words: unstakeAll
            ? ['accounts:multisig.initiate.amountAll', subnetRoute(netuid)]
            : stakeMoved(amountRao, netuid),
        party: hotkey,
    }),
    transferStake: ({ amountRao = 0n, origNetuid = 0, destNetuid = 0, destColdkey }) => ({
        words: stakeMoved(amountRao, origNetuid, destNetuid),
        party: destColdkey,
    }),
    swapStake: ({ amountRao = 0n, origNetuid = 0, destNetuid = 0, destinationHotkey, hotkey }) => ({
        words: stakeMoved(amountRao, origNetuid, destNetuid),
        party: destinationHotkey || hotkey,
    }),
    kill_pure_proxy: ({ pureAddress }) => ({ words: [], party: pureAddress }),
    transfer_pure_proxy_ownership: ({ pureProxyAddress, newOwnerAddress = '' }) => ({
        words: [truncateMiddle(newOwnerAddress, 8, 6)],
        party: pureProxyAddress,
    }),
    add_proxy_type: ({ delegateAddress = '', proxyType = '', delay = 0 }, viaPureProxy) => ({
        words: [rightOf(delegateAddress, proxyType, delay)],
        party: viaPureProxy,
    }),
    revoke_proxy_type: ({ definitions = [] }, viaPureProxy) => ({
        words: definitions.map((d) => rightOf(d.delegate, d.proxyType, d.delay)),
        party: viaPureProxy,
    }),
};

async function operationSummary(
    { operationType, params, viaPureProxy }: StartMultisigOperationPayload,
    rpcEndpoint: string,
): Promise<OrderSummary> {
    const { callDataHex = '' } = params;
    const { words, party } =
        operationType === 'raw'
            ? {
                  words: callInWords(await getChainHandle(rpcEndpoint), callDataHex),
                  party: truncateMiddle(callDataHex, 8, 6),
              }
            : OPERATION_TERMS[operationType](params, viaPureProxy);
    const action = `accounts:multisig.initiate.operation.${operationType}`;
    return { words: ['common:multisigOperationTitle', action, ...words], party };
}

/** What names a decision on a call that waits: the call, as far as it is known, and its hash. */
export async function decidedOn(
    callHash: string,
    callDataHex: string | null,
    action: string,
    rpcEndpoint: string,
): Promise<OrderSummary> {
    const call = callDataHex ? callInWords(await getChainHandle(rpcEndpoint), callDataHex) : [];
    return { words: [action, ...call], party: callHash };
}

/** Builds and submits a multisig-as-multi or approval extrinsic. */
export async function startMultisigOperation(
    ctx: ControllerContext,
    payload: StartMultisigOperationPayload,
    announcementIdToRemove?: string,
    time = new OrderTime(ctx.vault),
    summary?: OrderSummary,
): Promise<StartSendTaoResult> {
    ctx.requireInitialized();
    let state = ctx.vault.requireUnlockedState();

    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const signatoryAddress = assertString(payload.signatoryAddress, 'Signatory address');
    const multisigAccount = state.accounts.find((item) => item.address === multisigAddress);
    if (!multisigAccount || !isMultisigHelper(multisigAccount)) throw new Error('Multisig account not found.');
    const threshold = multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.threshold : 1;
    if (
        !(multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.signatories : []).includes(
            signatoryAddress,
        )
    ) {
        throw new Error('Selected account is not a signatory of this multisig.');
    }

    const signatoryAccount = state.accounts.find((item) => item.address === signatoryAddress);
    if (!signatoryAccount) throw new Error('Signatory account not found in wallet.');
    if (!hasCapability(signatoryAccount, 'can_be_multisig_signatory'))
        throw new Error('This account cannot be used as a multisig signatory.');

    if (payload.operationType === 'kill_pure_proxy') {
        const pureRel = state.proxyRelationships.find(
            (r) =>
                r.kind === KIND.pure_proxy &&
                r.delegateAddress === multisigAddress &&
                r.realAddress === payload.params?.pureAddress,
        );
        if (!pureRel) throw new Error('Pure Proxy not controlled by this multisig.');
    }
    if (payload.operationType === 'kill_pure_proxy' || payload.operationType === 'raw') {
        const { rpcEndpoint } = state.settings.network;
        const innerCallHex = buildInnerCallHex(
            await getChainHandle(rpcEndpoint),
            payload.operationType,
            payload.params,
        );
        await assertNothingLost(rpcEndpoint, innerCallHex, payload.givenUp);
    }

    let viaPureProxyConfig: { address: string; proxyType: string; delay: number } | null = null;
    if (payload.viaPureProxy) {
        const { realAddress, proxyType, delay } = await relationToActThrough(
            state,
            multisigAddress,
            payload.viaPureProxy,
            payload.operationType,
            payload.params,
        );
        viaPureProxyConfig = { address: realAddress, proxyType, delay };
    }

    const needsAuth = signerBehaviorByKind(signatoryAccount.signer.kind).needsAuth;
    if (needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
        state = ctx.vault.requireUnlockedState();
    }

    const transferQuote =
        payload.operationType === 'transfer' ? await prepareMultisigTransferQuote(ctx, payload) : undefined;
    if (payload.transferQuote && !transferQuote) throw new Error('accounts:messageAuthority.changed');
    if (transferQuote) assertTransferQuote(transferQuote, payload.transferQuote);
    const recheckCall = transferQuote
        ? async () => {
              assertTransferQuote(await prepareMultisigTransferQuote(ctx, payload), payload.transferQuote);
          }
        : undefined;

    if (viaPureProxyConfig && viaPureProxyConfig.delay > 0) {
        const chain = await getChainHandle(state.settings.network.rpcEndpoint);
        if (threshold === 1) {
            const head = (await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
            const deposit = await prepareAnnouncementReserve(chain, multisigAddress, head, false);
            const multisigBalances = await fetchBalances([multisigAddress], state.settings.network.rpcEndpoint);
            const multisigFreeRao = multisigBalances[multisigAddress] ?? 0n;
            if (multisigFreeRao < deposit) {
                throw new Error(
                    `Multisig has insufficient free balance for the announcement deposit (${raoToTaoString(multisigFreeRao)} TAO free, ${raoToTaoString(deposit)} TAO required).`,
                );
            }
        }
        const precomputedHex =
            transferQuote?.innerCallHex ?? buildInnerCallHex(chain, payload.operationType, payload.params);
        const precomputedBytes = fromHex(precomputedHex.startsWith('0x') ? precomputedHex.slice(2) : precomputedHex);
        const callHash = toHex(blake2b(precomputedBytes, { dkLen: 32 }));
        const freshState = ctx.vault.requireUnlockedState();
        assertNoDuplicateAnnouncement(
            freshState.pendingAnnouncements,
            viaPureProxyConfig.address,
            multisigAddress,
            callHash,
        );
    }

    summary ??= await operationSummary(payload, state.settings.network.rpcEndpoint);
    const adapter = ctx.createAdapterFromUnlockedState(state, signatoryAddress);
    const signerKind = adapter.signerKind;
    const behavior = signerBehaviorByKind(signerKind);
    const initMsgs = buildTxMessages('multisig', { isFinalApproval: false });
    const operation = await ctx.createTxOperation({
        kind: 'multisig_initiate',
        signerKind,
        phase: behavior.initialPhase,
        ...time.opened(throughProxy(summary, viaPureProxyConfig?.delay)),
        message: initMsgs.initial!,
    });

    void runMultisigExecution(ctx, operation.operationId, {
        time,
        transferQuote,
        recheckCall,
        innerCallHex: transferQuote?.innerCallHex,
        multisigAddress,
        rpcEndpoint: state.settings.network.rpcEndpoint,
        signatoryAddress,
        threshold,
        allSignatories: multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.signatories : [],
        operationType: payload.operationType,
        operationParams: payload.params,
        viaPureProxy: viaPureProxyConfig,
        maybeTimepoint: null,
        adapter,
        network: state.settings.network,
        announcementIdToRemove,
    });

    return { operationId: operation.operationId };
}

export async function assertMultisigCallReady(
    chain: ChainHandle,
    network: NetworkConfig,
    multisigAddress: string,
    callDataHex: string,
    callHash: string,
    timepoint: { height: number; index: number },
    pinnedBlockHash?: string,
): Promise<{ when: { height: number; index: number }; depositor: string; deposit: bigint }> {
    assertCallDataMatchesHash(callDataHex, callHash);
    if ((await chain.request(RPC_METHODS.chain_getBlockHash, [0])) !== network.genesisHash)
        throw new Error('Network changed during authentication.');
    const blockHash = pinnedBlockHash ?? ((await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string);
    if (!blockHash) throw new Error('Finalized state is unavailable.');
    const stored = (await chain.getStorage(
        PALLETS.Multisig,
        STORAGE.Multisig.Multisigs,
        [multisigAddress, callHash],
        blockHash,
    )) as { when: { height: number; index: number }; depositor: string; deposit: bigint } | undefined;
    if (!stored || stored.when.height !== timepoint.height || stored.when.index !== timepoint.index)
        throw new Error('Multisig operation no longer matches finalized chain state.');
    const decoded = chain.decodeCallRecursive(callDataHex);
    if (decoded.palletName === PALLETS.Proxy && decoded.methodName === CALLS.Proxy.announce)
        await prepareAnnouncementReserve(chain, multisigAddress, blockHash, true);
    return stored;
}

/** Submits approval for an existing multisig call. */
export async function approveMultisigOperation(
    ctx: ControllerContext,
    payload: ApproveMultisigOperationPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    let state = ctx.vault.requireUnlockedState();

    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const signatoryAddress = assertString(payload.signatoryAddress, 'Signatory address');
    const callHash = assertString(payload.callHash, 'Call hash');
    const finalCallHex = payload.isFinalApproval
        ? assertString(payload.innerCallHex, 'Call data required for final approval')
        : null;
    if (finalCallHex !== null) assertCallDataMatchesHash(finalCallHex, callHash);

    const multisigAccount = state.accounts.find((item) => item.address === multisigAddress);
    if (!multisigAccount || !isMultisigHelper(multisigAccount)) throw new Error('Multisig account not found.');
    if (
        !(multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.signatories : []).includes(
            signatoryAddress,
        )
    ) {
        throw new Error('Selected account is not a signatory of this multisig.');
    }

    const signatoryAccount = state.accounts.find((item) => item.address === signatoryAddress);
    if (!signatoryAccount) throw new Error('Signatory account not found.');
    if (!hasCapability(signatoryAccount, 'can_be_multisig_signatory'))
        throw new Error('This account cannot be used as a multisig signatory.');

    const needsAuth = signerBehaviorByKind(signatoryAccount.signer.kind).needsAuth;
    if (needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
        state = ctx.vault.requireUnlockedState();
    }

    const network = state.settings.network;
    const transferQuote =
        finalCallHex === null
            ? undefined
            : (
                  await estimateMultisigActionFee(ctx, {
                      multisigAddress,
                      signatoryAddress,
                      callHash,
                      timepoint: payload.timepoint,
                      kind: 'execute',
                      innerCallHex: finalCallHex,
                  })
              ).transferQuote;
    if (payload.transferQuote && !transferQuote) throw new Error('accounts:messageAuthority.changed');
    if (transferQuote) assertTransferQuote(transferQuote, payload.transferQuote);
    const recheckCall =
        finalCallHex === null
            ? undefined
            : async () => {
                  await assertMultisigCallReady(
                      await getChainHandle(network.rpcEndpoint),
                      network,
                      multisigAddress,
                      finalCallHex,
                      callHash,
                      payload.timepoint,
                  );
                  await assertNothingLost(network.rpcEndpoint, finalCallHex, payload.givenUp);
                  if (transferQuote) {
                      const current = (
                          await estimateMultisigActionFee(ctx, {
                              multisigAddress,
                              signatoryAddress,
                              callHash,
                              timepoint: payload.timepoint,
                              kind: 'execute',
                              innerCallHex: finalCallHex,
                          })
                      ).transferQuote;
                      if (!current) throw new Error('accounts:messageAuthority.changed');
                      assertTransferQuote(current, payload.transferQuote);
                  }
              };
    await recheckCall?.();

    const action = `common:multisigOp.${payload.isFinalApproval ? 'sheetTitleExecute' : 'sheetTitleApprove'}`;
    const knownCallHex = finalCallHex ?? getCachedCallData(ctx, multisigAddress, callHash);
    const summary = await decidedOn(callHash, knownCallHex, action, network.rpcEndpoint);
    const adapter = ctx.createAdapterFromUnlockedState(state, signatoryAddress);
    const signerKind = adapter.signerKind;
    const behavior = signerBehaviorByKind(signerKind);
    const approveMsgs = payload.isFinalApproval
        ? buildTxMessages('multisig', { isFinalApproval: true })
        : buildTxMessages('multisigApprove');
    const operation = await ctx.createTxOperation({
        kind: 'multisig_approve',
        signerKind,
        phase: behavior.initialPhase,
        ...time.opened(summary),
        message: approveMsgs.initial!,
    });

    if (finalCallHex !== null) {
        void runMultisigExecution(ctx, operation.operationId, {
            time,
            multisigAddress,
            rpcEndpoint: state.settings.network.rpcEndpoint,
            signatoryAddress,
            threshold: multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.threshold : 1,
            allSignatories: multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.signatories : [],
            operationType: 'raw',
            operationParams: { callDataHex: finalCallHex },
            innerCallHex: finalCallHex,
            transferQuote,
            recheckCall,
            maybeTimepoint: payload.timepoint,
            adapter,
            network: state.settings.network,
            callHashToRemoveOnDispatch: payload.callHash,
        });
    } else {
        void runMultisigApproveOnly(ctx, operation.operationId, {
            time,
            rpcEndpoint: state.settings.network.rpcEndpoint,
            signatoryAddress,
            threshold: multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.threshold : 1,
            allSignatories: multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.signatories : [],
            callHash,
            timepoint: payload.timepoint,
            adapter,
            network: state.settings.network,
        });
    }

    return { operationId: operation.operationId };
}

/** Submits multisig cancellation. */
export async function cancelMultisigOperation(
    ctx: ControllerContext,
    payload: CancelMultisigOperationPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    let state = ctx.vault.requireUnlockedState();

    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const signatoryAddress = assertString(payload.signatoryAddress, 'Signatory address');
    const callHash = assertString(payload.callHash, 'Call hash');
    const multisigAccount = state.accounts.find((item) => item.address === multisigAddress);
    if (!multisigAccount || !isMultisigHelper(multisigAccount)) throw new Error('Multisig account not found.');
    if (
        !(multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.signatories : []).includes(
            signatoryAddress,
        )
    ) {
        throw new Error('Selected account is not a signatory of this multisig.');
    }

    const signatoryAccount = state.accounts.find((item) => item.address === signatoryAddress);
    if (!signatoryAccount) throw new Error('Signatory account not found.');
    if (!hasCapability(signatoryAccount, 'can_be_multisig_signatory'))
        throw new Error('This account cannot be used as a multisig signatory.');

    const needsAuth = signerBehaviorByKind(signatoryAccount.signer.kind).needsAuth;
    if (needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
        state = ctx.vault.requireUnlockedState();
    }

    const knownCallHex = getCachedCallData(ctx, multisigAddress, callHash);
    const { rpcEndpoint } = state.settings.network;
    const summary = await decidedOn(callHash, knownCallHex, 'common:multisigOp.sheetTitleCancel', rpcEndpoint);
    const adapter = ctx.createAdapterFromUnlockedState(state, signatoryAddress);
    const signerKind = adapter.signerKind;
    const behavior = signerBehaviorByKind(signerKind);
    const cancelMsgs = buildTxMessages('multisigCancel');
    const operation = await ctx.createTxOperation({
        kind: 'multisig_cancel',
        signerKind,
        phase: behavior.initialPhase,
        ...time.opened(summary),
        message: cancelMsgs.initial!,
    });

    void runMultisigCancel(ctx, operation.operationId, {
        time,
        rpcEndpoint: state.settings.network.rpcEndpoint,
        multisigAddress,
        signatoryAddress,
        threshold: multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.threshold : 1,
        allSignatories: multisigAccount.signer.kind === KIND.multisig ? multisigAccount.signer.signatories : [],
        callHash,
        timepoint: payload.timepoint,
        adapter,
        network: state.settings.network,
    });

    return { operationId: operation.operationId };
}

/** @internal Exported for tests */
export async function transferPureProxyOwnership(
    ctx: ControllerContext,
    payload: TransferPureProxyOwnershipPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    const state = ctx.vault.requireUnlockedState();
    const pureAddress = assertString(payload.pureProxyAddress, 'Pure Proxy address');
    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const newOwner = assertString(payload.newOwnerAddress, 'New owner address');
    const signatoryAddress = assertString(payload.signatoryAddress, 'Signatory address');

    const delegates = await queryChainProxies(state.settings.network.rpcEndpoint, pureAddress);

    const transfer: StartMultisigOperationPayload = {
        multisigAddress,
        signatoryAddress,
        operationType: 'transfer_pure_proxy_ownership',
        params: {
            pureProxyAddress: pureAddress,
            newOwnerAddress: newOwner,
            multisigAddress,
            definitions: delegates.map(({ delegate, proxyType, delay }) => ({ delegate, proxyType, delay })),
        },
        viaPureProxy: pureAddress,
        password: payload.password,
        passkeyPrfOutput: payload.passkeyPrfOutput,
    };
    return startMultisigOperation(ctx, transfer, undefined, time);
}

export function buildInnerCallHex(
    chain: ChainHandle,
    operationType: MultisigOperationType,
    params: MultisigOperationParams,
): string {
    const toCallDataHex = (data: Uint8Array): string => '0x' + Buffer.from(data).toString('hex');

    switch (operationType) {
        case 'transfer': {
            const toAddress = assertString(params.toAddress, 'Recipient address');
            if (toAddress.startsWith('tao_')) throw new Error('Recipient-aware transfer preparation is required.');
            const amountRao = BigInt(assertString(params.amountRao, 'Amount'));
            return toCallDataHex(
                chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_keep_alive, [toAddress, amountRao]),
            );
        }
        case 'stake': {
            const hotkey = assertString(params.hotkey, 'Hotkey');
            const netuid = Number(params.netuid);
            const amountRao = BigInt(assertString(params.amountRao, 'Amount'));
            return toCallDataHex(
                buildStakeCallData(
                    chain,
                    hotkey,
                    netuid,
                    amountRao,
                    params.limitPrice ?? '0',
                    params.allowPartial ?? false,
                ),
            );
        }
        case 'unstake': {
            const hotkey = assertString(params.hotkey, 'Hotkey');
            const netuid = Number(params.netuid);
            const amountRao = BigInt(assertString(params.amountRao, 'Amount'));
            return toCallDataHex(
                buildUnstakeCallData(
                    chain,
                    hotkey,
                    netuid,
                    amountRao,
                    params.limitPrice ?? '0',
                    params.unstakeAll ?? false,
                    params.allowPartial ?? false,
                ),
            );
        }
        case 'transferStake': {
            const destColdkey = assertString(params.destColdkey, 'Destination coldkey');
            const hotkey = assertString(params.hotkey, 'Hotkey');
            const origNetuid = Number(params.origNetuid);
            const destNetuid = Number(params.destNetuid);
            const amountRao = BigInt(assertString(params.amountRao, 'Amount'));
            return toCallDataHex(
                buildTransferStakeCallData(chain, destColdkey, hotkey, origNetuid, destNetuid, amountRao),
            );
        }
        case 'swapStake': {
            const hotkey = assertString(params.hotkey, 'Hotkey');
            const origNetuid = Number(params.origNetuid);
            const destNetuid = Number(params.destNetuid);
            const amountRao = BigInt(assertString(params.amountRao, 'Amount'));
            const useMoveStake = shouldUseMoveStakeForSwap(origNetuid, destNetuid, hotkey, params.destinationHotkey);
            return toCallDataHex(
                useMoveStake
                    ? buildMoveStakeCallData(
                          chain,
                          hotkey,
                          assertString(params.destinationHotkey, 'Destination hotkey'),
                          origNetuid,
                          destNetuid,
                          amountRao,
                          params.limitPrice ?? '0',
                          params.allowPartial ?? false,
                      )
                    : buildSwapStakeCallData(
                          chain,
                          hotkey,
                          origNetuid,
                          destNetuid,
                          amountRao,
                          params.limitPrice ?? '0',
                          params.allowPartial ?? false,
                      ),
            );
        }
        case 'raw': {
            const callDataHex = assertString(params.callDataHex, 'Call data');
            return callDataHex;
        }
        case 'kill_pure_proxy': {
            const spawner = assertString(params.spawner, 'Spawner');
            const proxyType = assertString(params.proxyType, 'Proxy type');
            const spawnerIndex = Number(params.spawnerIndex);
            const creationHeight = Number(params.creationHeight);
            const creationExtrinsicIndex = Number(params.creationExtrinsicIndex);
            return toCallDataHex(
                chain.buildCall(PALLETS.Proxy, CALLS.Proxy.kill_pure, [
                    spawner,
                    proxyType,
                    spawnerIndex,
                    creationHeight,
                    creationExtrinsicIndex,
                ]),
            );
        }
        case 'transfer_pure_proxy_ownership': {
            const newOwner = assertString(params.newOwnerAddress, 'New owner address');
            const multisigAddress = assertString(params.multisigAddress, 'Multisig address');
            const delegates = params.definitions ?? [];
            const alreadyHas = ({ proxyType, delay }: { proxyType: string; delay: number }) =>
                delegates.some(
                    (d) =>
                        accountAddressesEqual(d.delegate, newOwner) && d.proxyType === proxyType && d.delay === delay,
                );
            // Each one is granted before it is given up, so the account reserves one deposit more at most.
            const calls = delegates
                .filter((d) => accountAddressesEqual(d.delegate, multisigAddress))
                .flatMap((d) => [
                    ...(alreadyHas(d)
                        ? []
                        : [chain.buildCall(PALLETS.Proxy, CALLS.Proxy.add_proxy, [newOwner, d.proxyType, d.delay])]),
                    chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, [multisigAddress, d.proxyType, d.delay]),
                ]);
            if (calls.length === 0) throw new Error('Multisig is not a controller of this Pure Proxy.');
            return toCallDataHex(chain.buildBatchAll(calls));
        }
        case 'add_proxy_type': {
            const delegateAddress = assertString(params.delegateAddress, 'Delegate address');
            const proxyType = assertString(params.proxyType, 'Proxy type');
            const delay = Number(params.delay ?? 0);
            return toCallDataHex(
                chain.buildCall(PALLETS.Proxy, CALLS.Proxy.add_proxy, [delegateAddress, proxyType, delay]),
            );
        }
        case 'revoke_proxy_type': {
            const definitions = params.definitions as Array<{ delegate: string; proxyType: string; delay: number }>;
            if (!definitions?.length) throw new Error('No proxy definitions to revoke.');
            const calls = definitions.map((d) =>
                chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, [d.delegate, d.proxyType, d.delay]),
            );
            return toCallDataHex(calls.length === 1 ? calls[0] : chain.buildBatchAll(calls));
        }
        default:
            throw new Error(`Unsupported multisig operation type: ${String(operationType)}`);
    }
}

/**
 * Obtain the exact runtime call_weight that final as_multi checks. The call includes
 * any proxy/batch wrapping. Multisig adds its own overhead; no headroom is needed.
 *
 * @internal Exported for unit testing only.
 */
export async function estimateInnerMaxWeight(chain: ChainHandle, innerCallData: Uint8Array): Promise<DispatchWeight> {
    return withWeightCheck(async () => {
        const blockHash = await getWeightQueryBlock(chain);
        return (await getCallDispatchInfo(chain, innerCallData, blockHash)).weight;
    });
}

async function checkMultisigExecutionWeight(
    preparedChain: ChainHandle,
    signingChain: ChainHandle,
    innerCallData: Uint8Array,
    maxWeight: DispatchWeight,
    payload: SignerPayloadJSON,
    signedTxBytes?: Uint8Array,
): Promise<void> {
    await withWeightCheck(async () => {
        if (
            preparedChain.genesisHash !== signingChain.genesisHash ||
            preparedChain.specVersion !== signingChain.specVersion ||
            preparedChain.transactionVersion !== signingChain.transactionVersion
        ) {
            throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.changed);
        }
        const blockHash = await getWeightQueryBlock(signingChain, payload);
        const required = (await getCallDispatchInfo(signingChain, innerCallData, blockHash)).weight;
        assertSufficientWeight(required, maxWeight);
        // No signature is requested for the preview. After signing, validate the actual bytes.
        const bytes =
            signedTxBytes ??
            (payload.authorizationProfile
                ? await buildFeeEstimateExtrinsic(parseMetadataHex(signingChain.getMetadataHex()), payload)
                : (
                      await signingChain.assembleSignedExtrinsic(
                          payload,
                          new Uint8Array(SIGNATURE_SIZE_BYTES - 1),
                          decodeAddress(payload.address),
                      )
                  ).signedTxBytes);
        await assertExtrinsicWithinLimits(signingChain, bytes, blockHash);
    });
}

async function runMultisigExecution(
    ctx: ControllerContext,
    operationId: string,
    params: MultisigExecutionParams,
): Promise<void> {
    const isFinalApproval = params.maybeTimepoint !== null;
    let capturedCallHex: string | undefined;
    let capturedAnnounceMetadata: import('../proxy-chain').AnnounceMetadata | undefined;
    try {
        const chain = await getChainHandle(params.rpcEndpoint);

        const innerCallHex =
            params.innerCallHex ?? buildInnerCallHex(chain, params.operationType, params.operationParams);
        let finalCallHex = innerCallHex;
        if (params.viaPureProxy) {
            const innerCallBytes = fromHex(innerCallHex.startsWith('0x') ? innerCallHex.slice(2) : innerCallHex);
            if (params.viaPureProxy.delay > 0) {
                const callHash = toHex(blake2b(innerCallBytes, { dkLen: 32 }));
                const announceCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.announce, [
                    params.viaPureProxy.address,
                    callHash,
                ]);
                finalCallHex = toHex(announceCallData);
                capturedAnnounceMetadata = {
                    callHash,
                    callDataHex: innerCallHex,
                    delay: params.viaPureProxy.delay,
                    realAddress: params.viaPureProxy.address,
                    delegateAddress: params.multisigAddress,
                    proxyType: params.viaPureProxy.proxyType,
                    multisigAddress: params.multisigAddress,
                };
            } else {
                const proxyCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, [
                    params.viaPureProxy.address,
                    params.viaPureProxy.proxyType,
                    innerCallBytes,
                ]);
                finalCallHex = toHex(proxyCallData);
            }
        }
        capturedCallHex = finalCallHex;

        await cacheMultisigCallData(ctx, params.multisigAddress, finalCallHex);
        if (capturedAnnounceMetadata) {
            await cacheMultisigCallData(ctx, params.multisigAddress, capturedAnnounceMetadata.callDataHex);
        }
        debug('[multisig]', 'call data cached before send', {
            multisigAddress: params.multisigAddress,
            finalCallHexLen: finalCallHex.length,
            hasAnnounceMetadata: !!capturedAnnounceMetadata,
        });

        const finalCallData = fromHex(finalCallHex.startsWith('0x') ? finalCallHex.slice(2) : finalCallHex);

        const finalApproval = params.maybeTimepoint
            ? {
                  timepoint: params.maybeTimepoint,
                  maxWeight: await estimateInnerMaxWeight(chain, finalCallData),
              }
            : undefined;

        const multisigCallData = params.transferQuote
            ? fromHex(params.transferQuote.callDataHex)
            : buildAsMultiExtrinsic(
                  chain,
                  params.threshold,
                  params.allSignatories,
                  params.signatoryAddress,
                  finalCallData,
                  finalApproval,
              );

        const openingDepositForChain = (signingChain: ChainHandle): bigint | undefined => {
            const depositBase = asNonNegativeBigInt(
                signingChain.getConstant(PALLETS.Multisig, CONSTANTS.Multisig.DepositBase),
            );
            const depositFactor = asNonNegativeBigInt(
                signingChain.getConstant(PALLETS.Multisig, CONSTANTS.Multisig.DepositFactor),
            );
            if (depositBase == null || depositFactor == null) return undefined;
            return calculateMultisigDeposit(depositBase, depositFactor, params.threshold);
        };
        const fundingOptions =
            params.threshold > 1
                ? {
                      preSignCheck: finalApproval
                          ? buildMultisigFundingPreSignCheck(params.signatoryAddress, () => 0n)
                          : buildMultisigFundingPreSignCheck(params.signatoryAddress, openingDepositForChain),
                  }
                : undefined;

        if (params.transferQuote && finalCallHex !== params.transferQuote.wrappedCallHex)
            throw new Error('accounts:messageAuthority.changed');
        const progress = buildProgressCallback(ctx, operationId, buildTxMessages('multisig', { isFinalApproval }));
        const signingOptions = finalApproval
            ? {
                  preSignCheck: async (context: SignAndSendPreSignContext) => {
                      await checkMultisigExecutionWeight(
                          chain,
                          context.chain,
                          finalCallData,
                          finalApproval.maxWeight,
                          context.payload,
                      );
                      await fundingOptions?.preSignCheck(context);
                  },
                  preSubmitCheck: async (context: SignAndSendPreSignContext & { signedTxBytes: Uint8Array }) => {
                      await checkMultisigExecutionWeight(
                          chain,
                          context.chain,
                          finalCallData,
                          finalApproval.maxWeight,
                          context.payload,
                          context.signedTxBytes,
                      );
                  },
              }
            : fundingOptions;

        const result = await signAndSendExtrinsic(
            params.rpcEndpoint,
            params.signatoryAddress,
            multisigCallData,
            params.adapter,
            params.network,
            async (event) => {
                if (event.phase === 'submitting') await params.recheckCall?.();
                await progress(event);
            },
            {
                time: params.time,
                ...signingOptions,
                ...(params.recheckCall && {
                    preSignCheck: async (context: SignAndSendPreSignContext) => {
                        await params.recheckCall!();
                        if (
                            params.transferQuote &&
                            (BigInt(context.payload.nonce).toString() !== params.transferQuote.nonce ||
                                context.payload.method !== params.transferQuote.callDataHex)
                        )
                            throw new Error('accounts:messageAuthority.changed');
                        await signingOptions?.preSignCheck(context);
                    },
                }),
            },
        );

        const isDispatched = isFinalApproval || params.threshold === 1;

        if (capturedAnnounceMetadata) {
            if (isDispatched) {
                try {
                    await persistAnnouncementFromApproval(ctx, params.rpcEndpoint, capturedAnnounceMetadata);
                } catch (err) {
                    debug('[multisig]', 'best-effort announcement persistence failed', {
                        error: errDetail(err),
                    });
                }
            }
        } else if (isDispatched && capturedCallHex) {
            try {
                const decoded = decodeProxyAnnounceCall(capturedCallHex, getProxyPalletIndex());
                if (decoded) {
                    const state = ctx.vault.requireUnlockedState();
                    const realAddress = encodeAddress(decoded.realAddressRaw, BITTENSOR_SS58_PREFIX);
                    const cachedInner = getCachedCallData(ctx, params.multisigAddress, decoded.callHash);
                    if (cachedInner) {
                        const rel = await announcedGrant(state, realAddress, params.multisigAddress, cachedInner);
                        if (rel) {
                            await persistAnnouncementFromApproval(ctx, params.rpcEndpoint, {
                                callHash: decoded.callHash,
                                callDataHex: cachedInner,
                                delay: rel.delay,
                                realAddress,
                                delegateAddress: params.multisigAddress,
                                proxyType: rel.proxyType,
                                multisigAddress: params.multisigAddress,
                            });
                            debug('[multisig]', 'announcement persisted from approval path', decoded.callHash);
                        }
                    }
                }
            } catch (err) {
                debug('[multisig]', 'best-effort announcement persistence from proxy path failed', {
                    error: errDetail(err),
                });
            }
        }

        try {
            const events = (result as Record<string, unknown>).events as
                Array<{ event: { section: string; method: string; data: unknown } }> | undefined;
            if (events) {
                for (const record of events) {
                    if (record.event.section === 'proxy' && record.event.method === 'PureKilled') {
                        const pureAddress = String(
                            (record.event.data as Record<string, unknown>)['pure'] ??
                                (record.event.data as unknown[])[0],
                        );
                        if (pureAddress) {
                            await requirePermissionCoordinator(ctx).mutate((vault) => {
                                const patched = removeAccountFromVault(vault, pureAddress, true);
                                return { patched, result: undefined };
                            });
                        }
                        break;
                    }
                }
            }
        } catch (err) {
            debug('[multisig]', 'best-effort PureKilled cleanup failed', {
                error: errDetail(err),
            });
        }

        try {
            const events2 = (result as Record<string, unknown>).events as
                Array<{ event: { section: string; method: string; data: unknown } }> | undefined;
            if (isDispatched && events2) {
                const { added, removed } = extractProxyEventsFromResult(events2);

                if (added.length || removed.length) {
                    await ctx.vault.patchAndPersistVault((vault) => {
                        let patched = vault;
                        for (const evt of added) {
                            const delegateInVault = patched.accounts.some((a) => a.address === evt.delegatee);
                            if (!delegateInVault) continue;
                            const alreadyExists = getNetworkData(patched).proxyRelationships.some(
                                (r) =>
                                    r.realAddress === evt.delegator &&
                                    r.delegateAddress === evt.delegatee &&
                                    r.proxyType === evt.proxyType &&
                                    r.delay === evt.delay,
                            );
                            if (!alreadyExists) {
                                patched = domainAddProxyRelationship(patched, {
                                    kind: KIND.proxy,
                                    delegateAddress: evt.delegatee,
                                    realAddress: evt.delegator,
                                    proxyType: evt.proxyType,
                                    delay: evt.delay,
                                    skipCapabilityCheck: true,
                                });
                            }
                        }
                        for (const evt of removed) {
                            const rel = getNetworkData(patched).proxyRelationships.find(
                                (r) =>
                                    r.realAddress === evt.delegator &&
                                    r.delegateAddress === evt.delegatee &&
                                    r.proxyType === evt.proxyType &&
                                    r.delay === evt.delay,
                            );
                            if (rel) {
                                patched = domainRemoveProxyRelationship(patched, rel.id);
                            }
                        }
                        return { patched, result: undefined };
                    });
                }
            }
        } catch (err) {
            debug('[multisig]', 'best-effort proxy event sync failed', {
                error: errDetail(err),
            });
        }

        if (params.announcementIdToRemove && isDispatched) {
            try {
                await ctx.vault.patchAndPersistVault((vault) => {
                    const patched = removePendingAnnouncement(vault, params.announcementIdToRemove!);
                    return { patched, result: undefined };
                });
            } catch (err) {
                debug('[multisig]', 'remove pending announcement after dispatch failed', errDetail(err));
            }
        }

        const execMsgs = buildTxMessages('multisig', { isFinalApproval });
        const hadProxyWrapper = !!capturedCallHex && !!decodeProxyProxyCall(capturedCallHex, getProxyPalletIndex());
        await ctx.updateTxOperation(operationId, {
            phase: 'done',
            message: execMsgs.done!,
            txHash: result.txHash,
            blockHash: result.blockHash,
            blockNumber: result.blockNumber,
            finalizationStatus: 'in_block',
            deadlineAt: undefined,
            error: undefined,
            viaPureProxy: hadProxyWrapper,
        });
        if (isDispatched && params.callHashToRemoveOnDispatch) {
            ctx.markMultisigOpRemoved(params.multisigAddress, params.callHashToRemoveOnDispatch);
        }
    } catch (error) {
        debug('[multisig]', 'multisig send extrinsic failed', errDetail(error));
        if (error instanceof InnerDispatchError) {
            const hadProxyWrapper = !!capturedCallHex && !!decodeProxyProxyCall(capturedCallHex, getProxyPalletIndex());
            await ctx.updateTxOperation(operationId, {
                phase: 'done',
                message: buildTxMessages('multisig', { isFinalApproval }).inBlock!,
                txHash: error.txHash,
                finalizationStatus: 'in_block',
                deadlineAt: undefined,
                error: undefined,
                innerError: enrichChainError(error.message),
                viaPureProxy: hadProxyWrapper,
            });
            const dispatched = isFinalApproval || params.threshold === 1;
            if (dispatched && params.callHashToRemoveOnDispatch) {
                ctx.markMultisigOpRemoved(params.multisigAddress, params.callHashToRemoveOnDispatch);
            }
        } else {
            const mapped =
                error instanceof MultisigFundingError || error instanceof TransactionWeightError
                    ? error
                    : params.adapter.signerKind === 'ledger'
                      ? toLedgerUserError(error)
                      : error;
            await ctx.updateTxOperation(operationId, {
                phase: 'error',
                finalizationStatus: 'failed',
                deadlineAt: undefined,
                error:
                    mapped instanceof Error
                        ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                        : 'Operation failed.',
            });
        }
    }
}

const SHADOW_MAX_ENTRIES = 1000;

function multisigCacheKey(multisigAddress: string, callHash: string): string {
    return `${multisigAddress}:${callHash}`;
}

const SHADOW_IV_LENGTH = 12;

interface EncryptedShadowBlob {
    iv: string;
    ciphertext: string;
}

function isEncryptedShadowBlob(raw: unknown): raw is EncryptedShadowBlob {
    return typeof raw === 'object' && raw !== null && 'iv' in raw && 'ciphertext' in raw;
}

async function encryptShadowBlob(data: Record<string, string>, sessionKey: CryptoKey): Promise<EncryptedShadowBlob> {
    const iv = crypto.getRandomValues(new Uint8Array(SHADOW_IV_LENGTH));
    const plaintext = new TextEncoder().encode(JSON.stringify(data));
    const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
        sessionKey,
        plaintext.buffer as ArrayBuffer,
    );
    return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) };
}

async function decryptShadowBlob(raw: unknown, sessionKey: CryptoKey): Promise<Record<string, string>> {
    if (isEncryptedShadowBlob(raw)) {
        try {
            const iv = fromBase64(raw.iv);
            const ciphertext = fromBase64(raw.ciphertext);
            const plaintext = await crypto.subtle.decrypt(
                { name: 'AES-GCM', iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer },
                sessionKey,
                ciphertext.buffer.slice(
                    ciphertext.byteOffset,
                    ciphertext.byteOffset + ciphertext.byteLength,
                ) as ArrayBuffer,
            );
            return JSON.parse(new TextDecoder().decode(plaintext)) as Record<string, string>;
        } catch (err) {
            debug('[multisig]', 'shadow decrypt failed, returning empty', errDetail(err));
            return {};
        }
    }

    return {};
}

/** @internal Exported for tests */
export async function cacheMultisigCallData(
    ctx: ControllerContext,
    multisigAddress: string,
    innerCallHex: string,
    writeCtx?: VaultWriteContext,
): Promise<void> {
    const callHash = u8aToHex(blake2AsU8a(hexToU8a(innerCallHex), 256));
    const key = multisigCacheKey(multisigAddress, callHash);

    const genesisHash = writeCtx?.genesisHash ?? ctx.vault.requireUnlockedState().settings.network.genesisHash;
    const sessionKey = (writeCtx?.session ?? ctx.vault.requireUnlockSession()).key;
    const shadowKey = `${genesisHash}:${key}`;
    try {
        const rawShadow = await getLocalStorageValue<unknown>(STORAGE_KEYS.callDataShadow);
        const shadow = await decryptShadowBlob(rawShadow, sessionKey);
        if (Object.keys(shadow).length >= SHADOW_MAX_ENTRIES) {
            debug('[multisig]', 'WAL shadow at capacity, skipping write', { count: Object.keys(shadow).length });
        } else {
            shadow[shadowKey] = innerCallHex;
            const encrypted = await encryptShadowBlob(shadow, sessionKey);
            await setLocalStorageValue(STORAGE_KEYS.callDataShadow, encrypted);
        }
    } catch (err) {
        debug('[multisig]', 'WAL shadow write failed (non-fatal)', errDetail(err));
    }

    const patchFn = (vault: VaultPlaintext) => {
        if (writeCtx) assertVaultWriteContextMatches(vault, writeCtx);
        const patched = withNetworkData(vault, (nd) => withMultisigCallDataEntry(nd, key, innerCallHex));
        return { patched, result: undefined };
    };
    if (writeCtx) {
        await ctx.vault.patchAndPersistVaultWithSession(writeCtx.session, patchFn);
    } else {
        await ctx.vault.patchAndPersistVault(patchFn);
    }
}

function withMultisigCallDataEntry(nd: NetworkScopedData, key: string, innerCallHex: string): NetworkScopedData {
    return { ...nd, multisigCallDataCache: { ...(nd.multisigCallDataCache ?? {}), [key]: innerCallHex } };
}

/**
 * Writes one deferred multisig call-data entry into the network scope it was signed on.
 * Locked device bypass flows (Ledger/QR) cannot write to the vault at signing time, so
 * the entry is queued and flushed here after the next unlock.
 */
export async function persistDeferredMultisigCallData(
    ctx: ControllerContext,
    item: DeferredMultisigCallData,
): Promise<void> {
    const callHash = u8aToHex(blake2AsU8a(hexToU8a(item.innerCallHex), 256));
    const key = multisigCacheKey(item.multisigAddress, callHash);
    await ctx.vault.patchAndPersistVault((vault) => ({
        patched: withNetworkDataForHash(vault, item.genesisHash, (nd) =>
            withMultisigCallDataEntry(nd, key, item.innerCallHex),
        ),
        result: undefined,
    }));
}

/**
 * Call bytes a multisig keeps under its own address for this hash, whatever SS58 spelling the
 * address takes, and only when they hash to it. A multisig that announces through a delayed
 * proxy keeps the announced (inner) call here when the operation is opened
 * (`runMultisigExecution`); that is the only copy when another wallet gives the approval that
 * dispatches the announcement.
 */
export function findMultisigCallData(
    cache: Record<string, string> | undefined,
    multisigAddress: string,
    callHash: string,
    rejectInvalid = false,
): string | null {
    if (!cache) return null;
    const hash = callHash.toLowerCase();
    const matches = (hex: string) => {
        if (rejectInvalid) assertCallDataMatchesHash(hex, callHash);
        return u8aToHex(blake2AsU8a(hexToU8a(hex), 256)).toLowerCase() === hash;
    };
    const exact = cache[multisigCacheKey(multisigAddress, callHash)];
    if (exact && matches(exact)) return exact;
    for (const [key, hex] of Object.entries(cache)) {
        const split = key.lastIndexOf(':');
        if (split <= 0 || key.slice(split + 1).toLowerCase() !== hash) continue;
        if (accountAddressesEqual(key.slice(0, split), multisigAddress) && matches(hex)) return hex;
    }
    return null;
}

/** @internal Exported for tests */
export function getCachedCallData(ctx: ControllerContext, multisigAddress: string, callHash: string): string | null {
    const cache = ctx.vault.requireUnlockedState().multisigCallDataCache;
    return findMultisigCallData(cache, multisigAddress, callHash);
}

/** Restores call data entries from the WAL shadow that are missing from the vault cache. */
export async function reconcileCallDataShadow(ctx: ControllerContext): Promise<void> {
    const rawShadow = await getLocalStorageValue<unknown>(STORAGE_KEYS.callDataShadow);
    if (!rawShadow) return;

    const sessionKey = ctx.vault.requireUnlockSession().key;
    const shadow = await decryptShadowBlob(rawShadow, sessionKey);
    if (Object.keys(shadow).length === 0) return;

    const state = ctx.vault.requireUnlockedState();
    const genesisHash = state.settings.network.genesisHash;
    const prefix = `${genesisHash}:`;
    const currentCache = state.multisigCallDataCache;

    const missing: Record<string, string> = {};
    for (const [shadowKey, callDataHex] of Object.entries(shadow)) {
        if (!shadowKey.startsWith(prefix)) continue;
        const cacheKey = shadowKey.slice(prefix.length);
        if (!currentCache[cacheKey]) {
            missing[cacheKey] = callDataHex;
        }
    }

    if (Object.keys(missing).length === 0) return;

    debug('[multisig]', 'reconciling call data from shadow', { count: Object.keys(missing).length });

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = withNetworkData(vault, (nd) => ({
            ...nd,
            multisigCallDataCache: { ...(nd.multisigCallDataCache ?? {}), ...missing },
        }));
        return { patched, result: undefined };
    });
}

/**
 * Removes shadow entries for operations no longer pending on chain.
 *
 * Only prunes entries belonging to multisig addresses in `activeOpsMap` (i.e. addresses whose
 * on-chain state was successfully fetched this pass). Addresses omitted from the map — because
 * their RPC read failed or they were not queried — keep all their shadow entries, so call data is
 * never lost on a transient network failure.
 */
export async function pruneCallDataShadow(
    activeOpsMap: Record<string, PendingMultisigOp[]>,
    genesisHash: string,
    sessionKey: CryptoKey,
): Promise<void> {
    const rawShadow = await getLocalStorageValue<unknown>(STORAGE_KEYS.callDataShadow);
    if (!rawShadow) return;

    const shadow = await decryptShadowBlob(rawShadow, sessionKey);
    if (Object.keys(shadow).length === 0) return;

    const prefix = `${genesisHash}:`;
    const verifiedPrefixes = Object.keys(activeOpsMap).map((addr) => `${prefix}${addr}:`);
    const activeKeys = new Set<string>();
    for (const [addr, ops] of Object.entries(activeOpsMap)) {
        for (const op of ops) {
            activeKeys.add(`${prefix}${multisigCacheKey(addr, op.callHash)}`);
        }
    }

    let changed = false;
    for (const key of Object.keys(shadow)) {
        const belongsToVerifiedMultisig = verifiedPrefixes.some((p) => key.startsWith(p));
        if (belongsToVerifiedMultisig && !activeKeys.has(key)) {
            delete shadow[key];
            changed = true;
        }
    }

    if (changed) {
        const encrypted = await encryptShadowBlob(shadow, sessionKey);
        await setLocalStorageValue(STORAGE_KEYS.callDataShadow, encrypted);
    }
}

export function assertCallDataMatchesHash(callDataHex: string, callHash: string): void {
    if (!/^0x(?:[0-9a-fA-F]{2}){2,}$/.test(callDataHex) || !/^0x[0-9a-fA-F]{64}$/.test(callHash))
        throw new Error('Call data does not match the operation hash.');
    const computedHash = u8aToHex(blake2AsU8a(hexToU8a(callDataHex), 256));
    if (computedHash !== callHash) {
        throw new Error('Call data does not match the operation hash.');
    }
}

/**
 * Validate and cache user-provided call data for a pending multisig operation.
 * The call data is verified against the operation's callHash via blake2_256.
 */
export async function cacheCallData(
    ctx: ControllerContext,
    payload: CacheCallDataPayload,
): Promise<PendingMultisigOp[]> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();
    assertCallDataMatchesHash(payload.callDataHex, payload.callHash);
    await cacheMultisigCallData(ctx, payload.multisigAddress, payload.callDataHex);
    return getMultisigPendingOps(ctx, { multisigAddress: payload.multisigAddress });
}

/** One-time migration: moves multisig call data from chrome.storage.local into the vault. */
export async function migrateMultisigCallCacheToVault(ctx: ControllerContext): Promise<void> {
    const cache = await getLocalStorageValue<Record<string, string>>(STORAGE_KEYS.multisigCallCache);
    if (!cache || Object.keys(cache).length === 0) return;

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = withNetworkData(vault, (nd) => ({
            ...nd,
            multisigCallDataCache: { ...(nd.multisigCallDataCache ?? {}), ...cache },
        }));
        return { patched, result: undefined };
    });

    await removeLocalStorageValue(STORAGE_KEYS.multisigCallCache);
}

async function runMultisigApproveOnly(
    ctx: ControllerContext,
    operationId: string,
    params: {
        time: OrderTime;
        rpcEndpoint: string;
        signatoryAddress: string;
        threshold: number;
        allSignatories: string[];
        callHash: string;
        timepoint: { height: number; index: number };
        adapter: SignerAdapter;
        network: NetworkConfig;
    },
): Promise<void> {
    try {
        const chain = await getChainHandle(params.rpcEndpoint);
        const callData = buildApproveAsMultiExtrinsic(
            chain,
            params.threshold,
            params.allSignatories,
            params.signatoryAddress,
            params.timepoint,
            params.callHash,
        );
        const result = await signAndSendExtrinsic(
            params.rpcEndpoint,
            params.signatoryAddress,
            callData,
            params.adapter,
            params.network,
            buildProgressCallback(ctx, operationId, buildTxMessages('multisigApprove')),
            {
                time: params.time,
                preSignCheck: buildMultisigFundingPreSignCheck(params.signatoryAddress, () => 0n),
            },
        );
        await ctx.updateTxOperation(operationId, {
            phase: 'done',
            message: buildTxMessages('multisigApprove').done!,
            txHash: result.txHash,
            blockHash: result.blockHash,
            blockNumber: result.blockNumber,
            finalizationStatus: 'in_block',
            deadlineAt: undefined,
        });
    } catch (error) {
        debug('[multisig]', 'multisig approve only failed', errDetail(error));
        const mapped =
            error instanceof MultisigFundingError
                ? error
                : params.adapter.signerKind === 'ledger'
                  ? toLedgerUserError(error)
                  : error;
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            finalizationStatus: 'failed',
            deadlineAt: undefined,
            error:
                mapped instanceof Error
                    ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                    : 'Approval failed.',
        });
    }
}

async function runMultisigCancel(
    ctx: ControllerContext,
    operationId: string,
    params: {
        time: OrderTime;
        rpcEndpoint: string;
        multisigAddress: string;
        signatoryAddress: string;
        threshold: number;
        allSignatories: string[];
        callHash: string;
        timepoint: { height: number; index: number };
        adapter: SignerAdapter;
        network: NetworkConfig;
    },
): Promise<void> {
    try {
        const otherSignatories = getOtherSignatories(params.allSignatories, params.signatoryAddress);
        const chain = await getChainHandle(params.rpcEndpoint);
        const callData = chain.buildCall(PALLETS.Multisig, CALLS.Multisig.cancel_as_multi, [
            params.threshold,
            otherSignatories,
            params.timepoint,
            params.callHash,
        ]);
        const result = await signAndSendExtrinsic(
            params.rpcEndpoint,
            params.signatoryAddress,
            callData,
            params.adapter,
            params.network,
            buildProgressCallback(ctx, operationId, buildTxMessages('multisigCancel')),
            { time: params.time },
        );
        await ctx.updateTxOperation(operationId, {
            phase: 'done',
            message: buildTxMessages('multisigCancel').done!,
            txHash: result.txHash,
            blockHash: result.blockHash,
            blockNumber: result.blockNumber,
            finalizationStatus: 'in_block',
            deadlineAt: undefined,
        });
        ctx.markMultisigOpRemoved(params.multisigAddress, params.callHash);
    } catch (error) {
        debug('[multisig]', 'multisig cancel failed', errDetail(error));
        const mapped = params.adapter.signerKind === 'ledger' ? toLedgerUserError(error) : error;
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            finalizationStatus: 'failed',
            deadlineAt: undefined,
            error:
                mapped instanceof Error
                    ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                    : 'Cancellation failed.',
        });
    }
}

/** Add pure proxy to existing multisig. */
export async function addPureProxyToExistingMultisig(
    ctx: ControllerContext,
    payload: AddPureProxyToMultisigPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    let state = ctx.vault.requireUnlockedState();

    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const controllerAddress = assertString(payload.controllerAddress, 'Controller address');
    assertWalletManagedPureProxyType(assertString(payload.proxyType, 'Proxy type'));
    const multisigAccount = state.accounts.find((item) => item.address === multisigAddress);
    if (!multisigAccount || !isMultisigHelper(multisigAccount)) throw new Error('Multisig account not found.');

    const controllerAccount = state.accounts.find((item) => item.address === controllerAddress);
    if (!controllerAccount) throw new Error('Controller account not found.');
    if (!hasCapability(controllerAccount, 'can_sign')) throw new Error('Controller account cannot sign.');

    if (signerBehaviorByKind(controllerAccount.signer.kind).needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
        state = ctx.vault.requireUnlockedState();
    }

    const adapter = ctx.createAdapterFromUnlockedState(state, controllerAddress);
    const signerKind = adapter.signerKind;
    const behavior = signerBehaviorByKind(signerKind);
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        ...time.opened({ words: ['accounts:pureProxy.create.headerTitle'], party: multisigAddress }),
        message: buildTxMessages('twoStepSetup', { step: 1 }).initial!,
    });

    void runTwoStepPureProxySetup(ctx, operation.operationId, {
        time,
        controllerAddress,
        multisigAddress,
        proxyType: payload.proxyType,
        delay: payload.delay,
        pureProxyLabel: payload.label,
        pureCreationQuote: payload.pureCreationQuote,
        adapter,
        network: state.settings.network,
    });

    return { operationId: operation.operationId };
}

/** Transfers pure-proxy control to the multisig. */
export async function attachPureProxyToMultisig(
    ctx: ControllerContext,
    payload: AttachPureProxyToMultisigPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime(ctx.vault);
    ctx.requireInitialized();
    let state = ctx.vault.requireUnlockedState();

    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const pureProxyAddress = assertString(payload.pureProxyAddress, 'Pure Proxy address');
    const controllerAddress = assertString(payload.controllerAddress, 'Controller address');

    const multisigAccount = state.accounts.find((item) => item.address === multisigAddress);
    if (!multisigAccount || !isMultisigHelper(multisigAccount)) throw new Error('Multisig account not found.');

    const pureProxyAccount = state.accounts.find((item) => item.address === pureProxyAddress);
    if (!pureProxyAccount || !isPureProxy(pureProxyAccount)) throw new Error('Pure Proxy account not found.');

    const controllerAccount = state.accounts.find((item) => item.address === controllerAddress);
    if (!controllerAccount) throw new Error('Controller account not found.');
    if (!hasCapability(controllerAccount, 'can_sign')) throw new Error('Controller account cannot sign.');

    if (!getPureProxyMeta(pureProxyAccount, state.pureProxyMetas))
        throw new Error('Pure Proxy metadata not available.');

    if (signerBehaviorByKind(controllerAccount.signer.kind).needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
        state = ctx.vault.requireUnlockedState();
    }

    const adapter = ctx.createAdapterFromUnlockedState(state, controllerAddress);
    const signerKind = adapter.signerKind;
    const behavior = signerBehaviorByKind(signerKind);
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        ...time.opened({ words: ['accounts:pureProxy.create.msSubmitAttach'], party: pureProxyAddress }),
        message: buildTxMessages('attachProxy').initial!,
    });

    void runAttachPureProxy(ctx, operation.operationId, {
        time,
        controllerAddress,
        multisigAddress,
        pureProxyAddress,
        adapter,
        network: state.settings.network,
    });

    return { operationId: operation.operationId };
}

/** Fee preview for pure-proxy + multisig wiring. */
export async function estimatePureProxySetupFee(
    ctx: ControllerContext,
    payload: EstimatePureProxySetupFeePayload,
): Promise<EstimateFeeResult & { transferDepositRao?: string }> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const controllerAddress = assertString(payload.controllerAddress, 'Controller address');
    assertWalletManagedPureProxyType(assertString(payload.proxyType, 'Proxy type'));
    const rpcEndpoint = state.settings.network.rpcEndpoint;

    const [createResult, transferResult] = await Promise.all([
        estimateCreatePureProxyFee(
            rpcEndpoint,
            controllerAddress,
            payload.proxyType,
            0,
            undefined,
            getFeeAuthorizationProfile(ctx, controllerAddress),
            payload.multisigAddress,
        ),
        payload.multisigAddress
            ? estimateControlTransferFee(
                  rpcEndpoint,
                  controllerAddress,
                  '5C4hrfjw9DjXZTzV3MwzrrAr9P1MJhSrvWGWqi1eSuyUpnhM',
                  payload.proxyType,
                  payload.delay,
                  payload.multisigAddress,
                  getFeeAuthorizationProfile(ctx, controllerAddress),
              )
            : Promise.resolve({ partialFeeRao: '0', transferDepositRao: '0' }),
    ]);

    const totalFee = (BigInt(createResult.partialFeeRao) + BigInt(transferResult.partialFeeRao)).toString();
    return {
        estimatedFeeRao: totalFee,
        depositRao: createResult.depositRao,
        pureCreationQuote: createResult.pureCreationQuote,
        transferDepositRao: transferResult.transferDepositRao,
    };
}

/**
 * The call that hands a pure proxy over to a multisig, in this order (`buildPureProxyCalls`): every type of its controller to the
 * multisig, then the controller's own out, its `Any` without delay last.
 *
 * Throws if the controller has no such `Any`.
 */
export function buildAttachProxyCall(
    chain: ChainHandle,
    controllerTypes: Array<{ proxyType: string; delay: number }>,
    controllerAddress: string,
    pureProxyAddress: string,
    multisigAddress: string,
): Uint8Array {
    const lastOut = controllerTypes.find((e) => e.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE && e.delay === 0);
    if (!lastOut) {
        throw new Error(`Controller must have '${WALLET_MANAGED_PURE_PROXY_TYPE}' proxy type with delay = 0.`);
    }
    const others = controllerTypes.filter((e) => e !== lastOut);
    return buildPureProxyCalls(chain, pureProxyAddress, WALLET_MANAGED_PURE_PROXY_TYPE, [
        ...controllerTypes.map((e) =>
            chain.buildCall(PALLETS.Proxy, CALLS.Proxy.add_proxy, [multisigAddress, e.proxyType, e.delay]),
        ),
        ...[...others, lastOut].map((e) =>
            chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, [controllerAddress, e.proxyType, e.delay]),
        ),
    ]);
}

/** What attaching a pure proxy signs: the handover, after a transfer of the deposit its own balance does not cover. */
async function buildAttachment(
    chain: ChainHandle,
    controllerTypes: Array<{ proxyType: string; delay: number }>,
    controllerAddress: string,
    pureProxyAddress: string,
    multisigAddress: string,
): Promise<{ callData: Uint8Array; transferRao: bigint }> {
    const ed = chain.getConstant(PALLETS.Balances, CONSTANTS.Balances.ExistentialDeposit) as bigint;
    const factor = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositFactor) as bigint;
    const needed = factor * BigInt(controllerTypes.length + 1);
    const deposit = needed > ed ? needed : ed;
    const account = (await chain.getStorage(PALLETS.System, STORAGE.System.Account, [pureProxyAddress])) as {
        data: { free: bigint };
    };
    const transferRao = BigInt(account.data.free.toString()) < deposit ? deposit : 0n;

    await assertPureProxySetupCompatible(chain, pureProxyAddress, multisigAddress);
    const handover = buildAttachProxyCall(chain, controllerTypes, controllerAddress, pureProxyAddress, multisigAddress);
    const transfer = [pureProxyAddress, transferRao];
    const callData = transferRao
        ? chain.buildBatchAll([
              chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_keep_alive, transfer),
              handover,
          ])
        : handover;
    return { callData, transferRao };
}

/** Fee estimate for attaching an existing pure proxy to a multisig (transfer-only, no creation). */
export async function estimateAttachPureProxyFee(
    ctx: ControllerContext,
    payload: { controllerAddress: string; pureProxyAddress: string; multisigAddress: string },
): Promise<EstimateFeeResult & { transferDepositRao?: string; proxyTypes?: Array<{ type: string; delay: number }> }> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const controllerAddress = assertString(payload.controllerAddress, 'Controller address');
    const pureProxyAddress = assertString(payload.pureProxyAddress, 'Pure Proxy address');
    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const pureProxyAccount = state.accounts.find((a) => a.address === pureProxyAddress);
    if (!pureProxyAccount || !isPureProxy(pureProxyAccount)) throw new Error('Pure Proxy account not found.');

    const rpcEndpoint = state.settings.network.rpcEndpoint;
    const chainProxies = await queryChainProxies(rpcEndpoint, pureProxyAddress);
    const controllerTypes = chainProxies.filter((e) => e.delegate === controllerAddress);
    if (controllerTypes.length === 0) throw new Error('No proxy types found for controller.');
    const hasAny = controllerTypes.some((e) => e.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE);
    if (!hasAny)
        throw new Error(`Controller must have '${WALLET_MANAGED_PURE_PROXY_TYPE}' proxy type to transfer ownership.`);
    const hasAnyZeroDelay = controllerTypes.some(
        (e) => e.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE && e.delay === 0,
    );
    if (!hasAnyZeroDelay) {
        throw new Error(`Controller must have '${WALLET_MANAGED_PURE_PROXY_TYPE}' proxy type with delay = 0.`);
    }

    const chain = await getChainHandle(rpcEndpoint);
    const { callData, transferRao } = await buildAttachment(
        chain,
        controllerTypes,
        controllerAddress,
        pureProxyAddress,
        multisigAddress,
    );

    const { payload: signerPayload } = await chain.getSignerPayload(callData, controllerAddress);
    const fee = await chain.getFeeEstimate(withFeeAuthorization(ctx, signerPayload));

    return {
        estimatedFeeRao: fee.toString(),
        transferDepositRao: transferRao.toString(),
        proxyTypes: controllerTypes.map((t) => ({ type: t.proxyType, delay: t.delay })),
    };
}

/** Checks on-chain controllers for a pure proxy. */
export async function verifyMultisigPureProxy(
    ctx: ControllerContext,
    payload: VerifyMultisigPureProxyPayload,
): Promise<VerifyMultisigPureProxyResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const pureProxyAddress = assertString(payload.pureProxyAddress, 'Pure Proxy address');

    const controllers = await queryChainProxies(state.settings.network.rpcEndpoint, pureProxyAddress);
    const isOwnedByMultisig = controllers.some((c) => c.delegate === multisigAddress);

    return {
        exists: controllers.length > 0,
        controllers,
        isOwnedByMultisig,
    };
}

/** Drops pure-proxy metadata from the vault. */
export async function removePureProxyRecord(
    ctx: ControllerContext,
    payload: VerifyMultisigPureProxyPayload,
): Promise<void> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const pureProxyAddress = assertString(payload.pureProxyAddress, 'Pure Proxy address');

    let pendingOps: PendingMultisigOp[];
    try {
        pendingOps = await getPendingMultisigOps(state.settings.network.rpcEndpoint, multisigAddress);
    } catch (err) {
        debug('[multisig]', 'pending operations check before Pure Proxy removal failed', errDetail(err));
        throw new Error('Cannot remove: failed to check pending operations. Try again.');
    }

    for (const op of pendingOps) {
        if (!op.callDataHex) {
            throw new Error(
                `Cannot remove: pending operation ${op.callHash.slice(0, 10)}\u2026 has unknown call data. ` +
                    `Cancel or execute it first.`,
            );
        }
        const proxyWrap = decodeProxyProxyCall(op.callDataHex, getProxyPalletIndex());
        if (proxyWrap) {
            const realSS58 = encodeAddress(proxyWrap.realAddress, BITTENSOR_SS58_PREFIX);
            if (realSS58 === pureProxyAddress) {
                throw new Error(
                    `Cannot remove: pending operation ${op.callHash.slice(0, 10)}\u2026 uses this Pure Proxy. ` +
                        `Cancel or execute the operation first.`,
                );
            }
        }
    }

    await requirePermissionCoordinator(ctx).mutate((vault) => ({
        patched: vault.accounts.some((account) => account.address === pureProxyAddress)
            ? removeAccountFromVault(vault, pureProxyAddress, true)
            : vault,
        result: undefined,
    }));
}

/** Exports encrypted multisig setup for sharing. */
export async function exportMultisigSetup(
    ctx: ControllerContext,
    payload: ExportMultisigSetupPayload,
): Promise<{ encryptedData: string }> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);

    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const passphrase = assertString(payload.passphrase, 'Passphrase');
    const account = state.accounts.find((item) => item.address === multisigAddress);
    if (!account || !isMultisigHelper(account)) throw new Error('Multisig account not found.');
    if (account.signer.kind !== KIND.multisig) throw new Error('Not a multisig account.');

    const prefix = `${multisigAddress}:`;
    const pendingCallData: Record<string, string> = {};
    for (const [key, value] of Object.entries(state.multisigCallDataCache)) {
        if (key.startsWith(prefix)) {
            pendingCallData[key.slice(prefix.length)] = value;
        }
    }

    const pureEntries = getLinkedPureProxies(multisigAddress, state.accounts, state.proxyRelationships);
    const linkedPureProxies = pureEntries
        .filter((e) => getPureProxyMeta(e.account, state.pureProxyMetas))
        .map((e) => ({
            address: e.account.address,
            label: e.account.label,
            meta: getPureProxyMeta(e.account, state.pureProxyMetas)!,
            proxyType: e.relationship.proxyType,
            delay: e.relationship.delay,
        }));

    const announcementMap: Record<string, PendingAnnouncement[]> = {};
    const pureAddresses = new Set(pureEntries.map((e) => e.account.address));
    const collectForAddr = (addr: string): PendingAnnouncement[] => {
        if (addr === multisigAddress) {
            return state.pendingAnnouncements.filter((a) => a.delegateAddress === addr || a.multisigAddress === addr);
        }
        if (pureAddresses.has(addr)) {
            return state.pendingAnnouncements.filter((a) => a.realAddress === addr);
        }
        return [];
    };
    for (const addr of [multisigAddress, ...pureAddresses]) {
        const list = collectForAddr(addr);
        if (list.length > 0) announcementMap[addr] = list;
    }

    const sharePayload: MultisigSharePayload = {
        version: 1,
        genesisHash: state.settings.network.genesisHash,
        networkName: state.settings.network.name,
        signatories: account.signer.signatories,
        threshold: account.signer.threshold,
        label: account.label,
        linkedPureProxies: linkedPureProxies.length > 0 ? linkedPureProxies : undefined,
    };

    if (Object.keys(pendingCallData).length > 0) {
        sharePayload.pendingCallData = pendingCallData;
    }
    if (Object.keys(announcementMap).length > 0) {
        sharePayload.pendingAnnouncements = announcementMap;
    }

    const encryptedData = await encryptMultisigSetup(multisigAddress, sharePayload, passphrase);
    return { encryptedData };
}

const MAX_SHARED_LABEL = 64;

/** The name that someone else gave an account, as far as it can be shown for one. */
const sharedLabel = (label: string | undefined) => safeIdentityName(label, MAX_SHARED_LABEL) || undefined;

/** Takes in what a shared setup says of a multisig, each part once the chain or a hash says the same. */
export async function importMultisigSetup(
    ctx: ControllerContext,
    payload: ImportMultisigSetupPayload,
): Promise<ImportMultisigSetupResult> {
    ctx.requireInitialized();
    const { accounts, settings } = ctx.vault.requireUnlockedState();
    const { network } = settings;

    const encryptedData = assertString(payload.encryptedData, 'Encrypted data');
    const passphrase = assertString(payload.passphrase, 'Passphrase');

    const setup = await decryptMultisigSetup(encryptedData, passphrase);
    const { multisigAddress, signatories, threshold } = setup;
    if (deriveMultisigAddress(signatories, threshold) !== multisigAddress) {
        throw new Error('Invalid share data: the address does not match its signatories.');
    }
    if (!signatories.some((signatory) => accounts.some(({ address }) => address === signatory))) {
        throw new Error('You are not a signatory of this multisig. Import rejected.');
    }

    const genesisHash = setup.genesisHash || network.genesisHash;
    const isOnItsNetwork = genesisHash === network.genesisHash;
    const { controlled, leftOut, otherControllers } = await readSharedPureProxies(
        setup,
        isOnItsNetwork ? network.rpcEndpoint : null,
    );
    const operations = callsOfTheirHash(Object.entries(setup.pendingCallData ?? {}));
    // The chain says the rest of an announcement: whose it is, since when and for how long it waits.
    const announced = callsOfTheirHash(
        Object.values(setup.pendingAnnouncements ?? {}).flatMap((announcements) =>
            announcements.map(({ callHash, callDataHex }) => [callHash, callDataHex] as const),
        ),
    );

    await requirePermissionCoordinator(ctx).patchVaultAndRefreshProjection((vault) => {
        let patched = withGenesisHash(vault, genesisHash);
        const isNew = (address: string) => !patched.accounts.some((account) => account.address === address);
        if (isNew(multisigAddress)) {
            patched = addMultisigAccountToVault(patched, signatories, threshold, sharedLabel(setup.label));
        }
        for (const { address, meta, label } of controlled) {
            if (isNew(address)) patched = addPureProxyAccount(patched, address, meta, sharedLabel(label)).vault;
        }
        const ofTheMultisig = Object.entries(operations).map(([callHash, callDataHex]) => [
            multisigCacheKey(multisigAddress, callHash),
            callDataHex,
        ]);
        patched = withNetworkData(patched, (nd) => ({
            ...nd,
            multisigCallDataCache: { ...nd.multisigCallDataCache, ...Object.fromEntries(ofTheMultisig) },
            announcementCallDataCache: { ...nd.announcementCallDataCache, ...announced },
        }));
        return { patched: withGenesisHash(patched, vault.settings.network.genesisHash), result: undefined };
    });
    ctx.scheduleChainSyncAfterWalletChange();

    return {
        state: ctx.getPopupState(),
        ...(isOnItsNetwork ? {} : { importedForNetwork: getNetworkChainLabel(genesisHash) }),
        ...(leftOut.length > 0 ? { leftOut } : {}),
        ...(otherControllers.length > 0 ? { otherControllers } : {}),
    };
}

async function runTwoStepPureProxySetup(
    ctx: ControllerContext,
    operationId: string,
    params: {
        time: OrderTime;
        controllerAddress: string;
        multisigAddress: string;
        proxyType: string;
        delay: number;
        pureProxyLabel?: string;
        pureCreationQuote?: import('../../shared/messages').PureProxyCreationQuote;
        adapter: SignerAdapter;
        network: NetworkConfig;
    },
): Promise<void> {
    try {
        const twoStepBehavior = signerBehaviorByKind(params.adapter.signerKind);
        await ctx.updateTxOperation(operationId, {
            phase: twoStepBehavior.initialPhase,
            message: buildTxMessages('twoStepSetup', { step: 1 }).initial!,
        });

        const chain = await getChainHandle(params.network.rpcEndpoint);

        const prepare = async () => {
            return estimateCreatePureProxyFee(
                params.network.rpcEndpoint,
                params.controllerAddress,
                params.proxyType,
                0,
                undefined,
                getFeeAuthorizationProfile(ctx, params.controllerAddress),
                params.multisigAddress,
            );
        };
        const prepared = await prepare();
        assertPureCreationQuote(prepared.pureCreationQuote, params.pureCreationQuote);
        const recheck = async () =>
            assertPureCreationQuote(
                (await prepare()).pureCreationQuote,
                params.pureCreationQuote ?? prepared.pureCreationQuote,
            );
        const createPureCallData = fromHex(prepared.pureCreationQuote.callDataHex);
        const step1Progress = buildProgressCallback(ctx, operationId, buildTxMessages('twoStepSetup', { step: 1 }));
        const step1Result = await signAndSendExtrinsic(
            params.network.rpcEndpoint,
            params.controllerAddress,
            createPureCallData,
            params.adapter,
            params.network,
            async (event) => {
                if (event.phase === 'submitting') await recheck();
                await step1Progress(event);
            },
            { time: params.time, preSignCheck: recheck },
        );

        const pureEvent = parsePureCreatedEvent(step1Result.events, params.controllerAddress);
        if (!pureEvent) throw new Error('Pure Proxy creation failed: PureCreated event not found.');
        const pureAddress = pureEvent.pure;
        const blockNumber = step1Result.blockNumber ? parseInt(step1Result.blockNumber, 10) : 0;
        const meta: PureProxyMeta = {
            spawner: params.controllerAddress,
            proxyType: pureEvent.proxyType,
            spawnerIndex: pureEvent.disambiguationIndex,
            creationHeight: blockNumber,
            creationExtrinsicIndex: pureEvent.extrinsicIndex ?? 0,
        };

        // In the wallet as soon as it exists: whatever stops step 2, its controller finds it there to attach or destroy.
        const setupId = createId('op');
        await addNewPureProxy(ctx, {
            address: pureAddress,
            meta,
            genesisHash: params.network.genesisHash,
            label: params.pureProxyLabel,
            setup: {
                id: setupId,
                kind: KIND.pure_proxy_setup,
                data: {
                    multisigAddress: params.multisigAddress,
                    pureAddress,
                    meta,
                    proxyType: params.proxyType,
                    delay: params.delay,
                    controllerAddress: params.controllerAddress,
                },
                createdAt: new Date().toISOString(),
            },
        });

        await ctx.updateTxOperation(operationId, {
            phase: twoStepBehavior.initialPhase,
            message: buildTxMessages('twoStepSetup', { step: 2 }).initial!,
            deadlineAt: params.time.restart(),
            // The outcome so far is that of step 1.
            dispatchOutcome: undefined,
        });

        const ed = chain.getConstant(PALLETS.Balances, CONSTANTS.Balances.ExistentialDeposit) as bigint;
        const factor = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositFactor) as bigint;
        const transferAmount = factor * 2n > ed ? factor * 2n : ed;

        const addProxyCall = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.add_proxy, [
            params.multisigAddress,
            params.proxyType,
            params.delay,
        ]);
        const removeProxyCall = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, [
            params.controllerAddress,
            params.proxyType,
            0,
        ]);
        const step2CallData = chain.buildBatchAll([
            chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_keep_alive, [pureAddress, transferAmount]),
            buildPureProxyCalls(chain, pureAddress, params.proxyType, [addProxyCall, removeProxyCall]),
        ]);

        const step2Result = await signAndSendExtrinsic(
            params.network.rpcEndpoint,
            params.controllerAddress,
            step2CallData,
            params.adapter,
            params.network,
            buildProgressCallback(ctx, operationId, buildTxMessages('twoStepSetup', { step: 2 })),
            { time: params.time, isNextStep: true },
        );

        // Done on chain, where a wallet that has locked since reads it once open (`recoverPureProxySetups`).
        await requirePermissionCoordinator(ctx)
            .patchVaultAndRefreshProjection((v) => {
                return { patched: removePendingOperation(v, setupId), result: undefined };
            })
            .catch(catchDebug('[multisig]', 'end of a Pure Proxy setup not written'));

        await ctx.updateTxOperation(operationId, {
            phase: 'done',
            message: buildTxMessages('twoStepSetup', { step: 2 }).done!,
            txHash: step2Result.txHash,
            blockHash: step2Result.blockHash,
            blockNumber: step2Result.blockNumber,
            finalizationStatus: 'in_block',
            deadlineAt: undefined,
            error: undefined,
        });
    } catch (error) {
        debug('[multisig]', 'two-step Pure Proxy setup failed', errDetail(error));
        const msg =
            error instanceof Error ? ((error as Error & { i18nKey?: string }).i18nKey ?? error.message) : String(error);
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            error: msg,
            deadlineAt: undefined,
        });
    }
}

async function runAttachPureProxy(
    ctx: ControllerContext,
    operationId: string,
    params: {
        time: OrderTime;
        controllerAddress: string;
        multisigAddress: string;
        pureProxyAddress: string;
        adapter: SignerAdapter;
        network: NetworkConfig;
    },
): Promise<void> {
    try {
        const chain = await getChainHandle(params.network.rpcEndpoint);

        const chainProxies = await queryChainProxies(params.network.rpcEndpoint, params.pureProxyAddress);
        const controllerTypes = chainProxies.filter((e) => e.delegate === params.controllerAddress);
        if (controllerTypes.length === 0) throw new Error('No proxy types found on-chain for controller.');

        const { callData } = await buildAttachment(
            chain,
            controllerTypes,
            params.controllerAddress,
            params.pureProxyAddress,
            params.multisigAddress,
        );

        const result = await signAndSendExtrinsic(
            params.network.rpcEndpoint,
            params.controllerAddress,
            callData,
            params.adapter,
            params.network,
            buildProgressCallback(ctx, operationId, buildTxMessages('attachProxy')),
            { time: params.time },
        );

        await ctx.updateTxOperation(operationId, {
            phase: 'done',
            message: buildTxMessages('attachProxy').done!,
            txHash: result.txHash,
            blockHash: result.blockHash,
            blockNumber: result.blockNumber,
            finalizationStatus: 'in_block',
            deadlineAt: undefined,
            error: undefined,
        });
    } catch (error) {
        debug('[multisig]', 'attach Pure Proxy failed', errDetail(error));
        const msg =
            error instanceof Error ? ((error as Error & { i18nKey?: string }).i18nKey ?? error.message) : String(error);
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            error: msg,
            deadlineAt: undefined,
        });
    }
}

export interface ProxyEventEntry {
    delegator: string;
    delegatee: string;
    proxyType: string;
    delay: number;
}

/** Extracts ProxyAdded/ProxyRemoved entries from a transaction's event list. */
export function extractProxyEventsFromResult(
    events: Array<{ event: { section: string; method: string; data: unknown } }>,
): { added: ProxyEventEntry[]; removed: ProxyEventEntry[] } {
    const added: ProxyEventEntry[] = [];
    const removed: ProxyEventEntry[] = [];

    for (const record of events) {
        if (record.event.section !== 'proxy') continue;
        if (record.event.method !== 'ProxyAdded' && record.event.method !== 'ProxyRemoved') continue;

        const data = record.event.data as Record<string, unknown>;
        const delegator = String(data['delegator'] ?? (record.event.data as unknown[])[0]);
        const delegatee = String(data['delegatee'] ?? (record.event.data as unknown[])[1]);
        const rawProxyType = data['proxy_type'] ?? data['proxyType'] ?? (record.event.data as unknown[])[2];
        const proxyType =
            typeof rawProxyType === 'object' && rawProxyType !== null
                ? (rawProxyType as { type?: unknown }).type
                : rawProxyType;
        if (typeof proxyType !== 'string' || !proxyType.trim()) {
            debug('[multisig]', 'ignoring proxy event with invalid proxy type', { method: record.event.method });
            continue;
        }
        const delay = Number(data['delay'] ?? (record.event.data as unknown[])[3]);

        if (!delegator || !delegatee) continue;

        if (record.event.method === 'ProxyAdded') {
            added.push({ delegator, delegatee, proxyType, delay });
        } else {
            removed.push({ delegator, delegatee, proxyType, delay });
        }
    }

    return { added, removed };
}
