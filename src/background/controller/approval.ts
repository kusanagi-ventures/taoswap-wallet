import { isPostQuantumProfile } from '../../domain/subtensor-crypto/types';
import { MessageAuthorityRequiredError } from '../signing/authority';
/**
 * Background controller: approval RPC handlers and helpers.
 */
import type { ControllerContext, VaultWriteContext } from './context';
import { assertString, parseSignPayloadRequest, parseSignRawRequest } from '../../shared/guards';
import {
    SDK_PQ_MESSAGE_UNSUPPORTED,
    PENDING_REQUEST_TTL_MS,
    SESSION_KEYS,
    SIGN_RATE_LIMIT_MAX_REQUESTS,
    SIGN_RATE_LIMIT_WINDOW_MS,
    APPROVAL_INCOMPLETE_PLAN_REFRESH_MIN_MS,
    APPROVAL_PREFLIGHT_TIMEOUT_MS,
    DAPP_REQUEST_EXPIRED_ERROR,
    INVALID_OR_AMBIGUOUS_ACCOUNT_SELECTION_ERROR,
} from '../../shared/constants';
import type {
    ApprovalRequestData,
    ApprovalRequestKind,
    ApprovalRequestRecord,
    ApprovalRequestStatus,
    ConnectRequestData,
    PageRpcEnvelope,
    PageRpcResult,
    PopupState,
    ProxyRelationship,
    SignPayloadRequest,
    SignPayloadRequestData,
    SignRawRequestData,
    TxOperationStatus,
    TxSignerKind,
    VaultUnlockedState,
    WalletAccountPublic,
    NetworkConfig,
} from '../../shared/types';
import { APPROVAL_KIND, isWatchOnly, KIND, resolveSignerKind } from '../../shared/types';
import type { AccountType, LedgerSigner, VaultAccountPublicInfo } from '../../shared/types';
import { CRYPTO_TYPE, getCryptoType } from '../../shared/types';
import { LedgerSignerAdapter, signPayloadUnified, type SignerAdapter } from '../signing';
import { publicRawSignResult } from '../signing/types';
import { QrSignerAdapter } from '../qr-signer/adapter';
import { shouldKeepApprovalPendingOnDeviceError, toLedgerUserError } from '../../shared/ledger-errors';
import { APPROVAL_ERROR_MESSAGES, APPROVAL_SIGN_MESSAGES } from '../../shared/tx-messages';
import {
    allowOriginForAccountIds,
    assertNoDuplicateAnnouncement,
    canOriginAccessAddress,
    getAllowedAccountIdsForOrigin,
    getNetworkData,
    isOriginAllowed,
    revokeOrigin,
} from '../../domain/vault';
import { toPublicAccounts } from '../../domain/accounts';
import { canonicalizeAccountAddress, findAccountByAddress, resolveAccountIdentity } from '../permissions/identity';
import type { PermissionStateStore } from '../permissions/store';
import { PermissionStorageError } from '../permissions/store';
import type { PermissionCoordinator } from '../permissions/coordinator';
import type { ApprovalRequestStore } from '../approval-request-store';
import {
    assertNothingLost,
    maybeWrapForProxy,
    maybeWrapForMultisig,
    readDestroyedHoldings,
    type AnnounceMetadata,
} from '../proxy-chain';
import { decodeCallInfo, persistAnnouncementFromApproval, type DecodeCallInfoResult } from './extrinsic';
import {
    findPureProxyController,
    resolveSignPayloadExecution,
    type MultisigForPayload,
    type ProxyForPayload,
} from '../../domain/proxy-signing-plan';
import {
    preflightUnlockedProxyRelationships,
    preflightLockedProxyRelationships,
    extractPureProxyAddresses,
    assertCurrentRegularProxyRelationship,
    isRegularProxyRevalidationError,
    REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION,
} from '../approval-preflight';
import { cacheMultisigCallData } from './multisig';
import { closeApprovalWindow, focusApprovalWindow, openApprovalWindow } from '../../platform/windows';
import { setSessionStorageValue } from '../../platform/storage';
import { limitOrdersIn } from '../../shared/call-labels';
import { createId } from '../../shared/utils';
import { debug, errDetail } from '../../shared/logger';
import type { GetRequestPayload, ReopenRequestPayload, ResolveRequestPayload } from '../../shared/messages';
import { getChainHandle, invalidateChainHandle, type ChainHandle } from '../chain';
import { computeMetadataHash } from '../../domain/metadata-hash';
import { isProxyWrapperCall } from '../chain/wrapper-calls';
import { CALLS, PALLETS } from '../chain/pallets';
import { stringCamelCase } from '@polkadot/util';
import { initChainUtilsFromMetadata, buildTransactionDescription, getProxyPalletIndex } from '../chain-utils';
import { accountAddressesEqual } from '../../shared/identity';
import { proxyRelationshipsFingerprint } from '../../domain/proxy';
import type { ProxySigningPlan } from '../../domain/proxy-signing-plan';
import {
    buildProxySigningPlan,
    isIncompleteSigningPlan,
    isRecoverableSignerMissingError,
} from '../../domain/proxy-signing-plan';
import {
    assertApprovalProxyForAllowed,
    createProxyCapabilityChecker,
    proxyCallContext,
    EMPTY_PROXY_FILTERS,
    type ProxyFilterCallContext,
    type ProxyFilterInfo,
} from '../../shared/proxy-filter';
import { getProxyFilterData } from '../proxy-filter';
import { isVaultV7Enabled } from '../../shared/vault-settings';
import { readOrderFacts } from '../limit-orders';
import { readLockedSales, readSweptRests } from '../swept-rest';

type ApprovalMap = Record<string, ApprovalRequestRecord>;

export interface ApprovalControllerContext extends ControllerContext {
    readonly permissionState: PermissionStateStore;
    readonly permissionCoordinator: PermissionCoordinator;
    readonly approvalStore: ApprovalRequestStore;
    approvalRequests: ApprovalMap;
    passwordRememberedAt: number | null;
    qrSigningSessions: Map<string, QrSignerAdapter>;

    cleanupApprovalRequests(now?: number, force?: boolean): Promise<void>;
    ensureRequestTxOperation(requestId: string, signerKind: TxSignerKind): Promise<TxOperationStatus>;
    getTxOperationByRequestId(requestId: string): TxOperationStatus | null;
    notifyTxSubmitted(origin: string, rawPayload: unknown): Promise<{ accepted: boolean; operationId: string }>;
    unlock(payload: { password: string }): Promise<PopupState>;
    unlockPasskey(payload: { prfOutput: string }): Promise<PopupState>;
}

async function maybeInjectVaultV7MetadataHash(
    request: SignPayloadRequest & { metadataRpc: string },
    adapter: SignerAdapter,
): Promise<SignPayloadRequest> {
    if (adapter.signerKind !== 'qr_signer' || !request.withSignedTransaction) return request;
    if (!(await isVaultV7Enabled())) return request;
    return { ...request, mode: 1, metadataHash: computeMetadataHash(request.metadataRpc) };
}

const isFor = ({ genesisHash }: SignPayloadRequest, network: NetworkConfig) => genesisHash === network.genesisHash;

/** Reads the call of a request, unless its payload names another metadata than the one that reads it. */
function readRequestCall(chain: ChainHandle, { method, mode, metadataHash }: SignPayloadRequest): DecodeCallInfoResult {
    if (mode === 1) {
        let digest: string | undefined;
        try {
            digest = computeMetadataHash(chain.getMetadataHex());
        } catch (err) {
            debug('[approval]', 'digest of the metadata failed', errDetail(err));
        }
        if (!digest || metadataHash?.toLowerCase() !== digest) return { status: 'metadata_missing', info: null };
    }
    return decodeCallInfo(chain, method);
}

/** The metadata that lays out the bytes to sign, once it reads in the call what the review showed. */
async function ensureMetadataRpc(
    request: SignPayloadRequest,
    network: NetworkConfig,
): Promise<SignPayloadRequest & { metadataRpc: string }> {
    if (request.metadataRpc) return { ...request, metadataRpc: request.metadataRpc };
    if (!isFor(request, network)) throw new Error(APPROVAL_ERROR_MESSAGES.networkMismatch);
    const chain = await getChainHandle(network.rpcEndpoint);
    if (readRequestCall(chain, request).status !== 'ok') {
        throw new Error(APPROVAL_ERROR_MESSAGES.runtimeContextChanged);
    }
    return { ...request, metadataRpc: chain.getMetadataHex() };
}

// --- Private helpers ---

/**
 * Ledger public metadata for signing while the vault is locked: prefer the in-memory cache
 * filled on last unlock; fall back to the persisted public account snapshot (same fields).
 */
function resolveLedgerSignerForLockedBypass(
    address: string,
    ledgerCache: Map<string, LedgerSigner>,
    accounts: readonly VaultAccountPublicInfo[],
): LedgerSigner | undefined {
    const fromCache = ledgerCache.get(address);
    if (fromCache) return fromCache;
    const signer = accounts.find((a) => a.address === address)?.signer;
    return signer?.kind === KIND.ledger ? signer : undefined;
}

/**
 * QR signer public metadata for signing while the vault is locked: prefer the in-memory cache
 * filled on last unlock; fall back to the persisted public account snapshot (same fields).
 */
function resolveQrSignerForLockedBypass(
    address: string,
    qrCache: Map<string, { publicKeyHex: string; cryptoType: AccountType }>,
    accounts: readonly VaultAccountPublicInfo[],
): { publicKeyHex: string; cryptoType: AccountType } | undefined {
    const fromCache = qrCache.get(address);
    if (fromCache) return fromCache;
    const account = accounts.find((a) => a.address === address);
    if (!account || account.signer.kind !== KIND.qr_signer) return undefined;
    const signer = account.signer as { publicKeyHex: string };
    return { publicKeyHex: signer.publicKeyHex, cryptoType: getCryptoType(account) };
}

type LockedDeviceSigner = { kind: typeof KIND.ledger | typeof KIND.qr_signer; signerAddress: string };

/**
 * Resolves which device (Ledger/QR) would produce the signature for a locked-wallet
 * bypass. Routes by the resolved effective signatory rather than the request's signer
 * kind, so a multisig or proxied request whose signatory is a device account reaches
 * the device flow. Returns null when the effective signer is not a known device account
 * or resolution fails; callers then fall back to the password path, which produces the
 * authoritative error.
 *
 * @internal Exported for tests
 */
export function resolveLockedDeviceSigner(
    request: ApprovalRequestRecord,
    payload: ResolveRequestPayload,
    accounts: readonly VaultAccountPublicInfo[],
    relationships: ProxyRelationship[],
    ledgerCache: Map<string, LedgerSigner>,
    qrCache: Map<string, { publicKeyHex: string; cryptoType: AccountType }>,
    networkGenesisHash: string,
    proxyCanExecute?: (proxyType: string) => boolean,
): LockedDeviceSigner | null {
    let signerAddress: string;
    if (request.kind === APPROVAL_KIND.sign_raw) {
        signerAddress = (request.data as SignRawRequestData).request.address;
    } else {
        const signPayloadData = request.data as SignPayloadRequestData;
        const methodHex = signPayloadData.request.method ?? '';
        const networkMatch = signPayloadData.request.genesisHash === networkGenesisHash;
        try {
            ({ effectiveSignerAddress: signerAddress } = resolveSignPayloadExecution(
                signPayloadData.request.address,
                accounts,
                methodHex,
                networkMatch ? payload.proxyFor : undefined,
                networkMatch ? relationships : [],
                payload.signatoryAddress,
                payload.delegateAddress,
                isAlreadyProxyApprovalCall(request.decodedCall, methodHex),
                proxyCanExecute,
            ));
        } catch (err) {
            debug(
                '[approval]',
                'locked device signer resolution failed; deferring to the password path',
                errDetail(err),
            );
            return null;
        }
    }
    if (resolveLedgerSignerForLockedBypass(signerAddress, ledgerCache, accounts)) {
        return { kind: KIND.ledger, signerAddress };
    }
    if (resolveQrSignerForLockedBypass(signerAddress, qrCache, accounts)) {
        return { kind: KIND.qr_signer, signerAddress };
    }
    return null;
}

/**
 * Run preflight chain queries for pure proxy freshness, then approve with the refreshed state.
 * Shared by all unlocked approval paths (already-unlocked, passkey, remember-password).
 */
async function preflightAndApproveUnlocked(
    ctx: ControllerContext,
    approve: (state: VaultUnlockedState) => Promise<ApprovalRequestRecord>,
): Promise<ApprovalRequestRecord> {
    const state = ctx.vault.requireUnlockedState();
    const pureAddrs = extractPureProxyAddresses(state.accounts);
    await preflightUnlockedProxyRelationships(
        ctx.vault,
        state.settings.network.rpcEndpoint,
        pureAddrs,
        APPROVAL_PREFLIGHT_TIMEOUT_MS,
    );
    const freshState = ctx.vault.requireUnlockedState();
    return approve(freshState);
}

async function signApprovalPayloadWithProxyRevalidation(
    request: SignPayloadRequest,
    adapter: SignerAdapter,
    network: NetworkConfig,
    proxyFor: ProxyForPayload | undefined,
    relationships: readonly ProxyRelationship[],
    delegateAddress: string,
    prepareSigningBookkeeping: () => Promise<void>,
    persistSignedAnnouncement: () => Promise<void>,
) {
    const relationshipClassification = await assertCurrentRegularProxyRelationship(
        proxyFor,
        relationships,
        delegateAddress,
        network.rpcEndpoint,
        APPROVAL_PREFLIGHT_TIMEOUT_MS,
    );
    if (relationshipClassification === REGULAR_PROXY_RELATIONSHIP_CLASSIFICATION.nonRegular) {
        await prepareSigningBookkeeping();
        const result = await signPayloadUnified(request, adapter, network);
        await persistSignedAnnouncement();
        return result;
    }

    const result = await signPayloadUnified(request, adapter, network);
    await prepareSigningBookkeeping();
    await persistSignedAnnouncement();
    await assertCurrentRegularProxyRelationship(
        proxyFor,
        relationships,
        delegateAddress,
        network.rpcEndpoint,
        APPROVAL_PREFLIGHT_TIMEOUT_MS,
    );
    return result;
}

async function buildProxyCapabilityChecker(
    chain: ChainHandle,
    rpcEndpoint: string,
    decodedCall: { palletName: string; callName: string | null } | null | undefined,
    conditionContext?: ProxyFilterCallContext,
): Promise<(proxyType: string) => boolean> {
    let filters: readonly ProxyFilterInfo[] = EMPTY_PROXY_FILTERS;
    try {
        const data = await getProxyFilterData(chain, rpcEndpoint);
        filters = data.filters;
    } catch (err) {
        debug('[approval]', 'proxy filter fetch failed; treating capability as unverified', errDetail(err));
    }
    return createProxyCapabilityChecker(filters, decodedCall, conditionContext);
}

async function resolveApprovalProxyCapabilityChecker(
    request: ApprovalRequestRecord,
    rpcEndpoint: string,
): Promise<(proxyType: string) => boolean> {
    const chain = await getChainHandle(rpcEndpoint);
    initChainUtilsFromMetadata(chain);
    return buildProxyCapabilityChecker(chain, rpcEndpoint, request.decodedCall, request.conditionContext ?? undefined);
}

function isAlreadyProxyApprovalCall(
    decodedCall: { palletName: string; callName: string | null } | null | undefined,
    methodHex: string,
): boolean {
    if (decodedCall) return isProxyWrapperCall(decodedCall.palletName, decodedCall.callName);
    // No decoded call: the pallet index is all there is to go on. A request in this state cannot be
    // approved anyway — `assertCallVerified` blocks on `callDecodeStatus !== 'ok'` — so the coarser
    // whole-pallet answer stays as it is rather than growing a call-index accessor for a dead path.
    return (
        getProxyPalletIndex() >= 0 &&
        methodHex.length >= 4 &&
        parseInt(methodHex.slice(2, 4), 16) === getProxyPalletIndex()
    );
}

/**
 * Structural comparison of two signing plans. Plans are plain serializable data built fresh on every
 * pass, so identity never matches and only the contents can say whether anything moved.
 */
function signingPlansEqual(left: ProxySigningPlan | null, right: ProxySigningPlan | null): boolean {
    return JSON.stringify(left) === JSON.stringify(right);
}

/** Enriches sign_payload approval records with decoded call, description, proxy plan, and lock warning. */
export async function enrichSignPayloadApprovalRecord(
    ctx: ApprovalControllerContext,
    record: ApprovalRequestRecord,
    relationshipsOverride?: ProxyRelationship[],
): Promise<boolean> {
    if (record.kind !== APPROVAL_KIND.sign_payload) return false;
    const signData = record.data as SignPayloadRequestData;
    const methodHex = signData.request.method ?? '';
    // A request for another network says so by itself, and is read once the wallet is on that network.
    if (!methodHex || !isFor(signData.request, ctx.lastNetwork)) return false;

    let enriched = false;
    try {
        let chain = await getChainHandle(ctx.lastNetwork.rpcEndpoint);
        if (record.callDecodeStatus === undefined && chain.specVersion !== parseVersion(signData.request.specVersion)) {
            // The site may know of an upgrade that the cached handle has not seen yet.
            invalidateChainHandle();
            chain = await getChainHandle(ctx.lastNetwork.rpcEndpoint);
        }
        initChainUtilsFromMetadata(chain);

        if (
            record.decodedCall === undefined ||
            record.conditionContext === undefined ||
            record.callDecodeStatus === undefined
        ) {
            const decodeResult = readRequestCall(chain, signData.request);
            const decoded = decodeResult.status === 'ok' ? decodeResult.info : undefined;
            if (record.decodedCall === undefined) {
                record.decodedCall = decoded ? { palletName: decoded.section, callName: decoded.method } : null;
                enriched = true;
            }
            if (record.callDecodeStatus === undefined) {
                record.callDecodeStatus = decodeResult.status;
                record.describedSpecVersion = chain.specVersion;
                enriched = true;
            }
            if (record.conditionContext === undefined) {
                record.conditionContext = decoded ? proxyCallContext(decoded) : null;
                enriched = true;
            }
        }

        const accounts = ctx.vault.unlockedState?.accounts ?? ctx.vault.getAccountsPublicMetadataForUi();
        const proxyRelationships =
            relationshipsOverride ??
            ctx.vault.unlockedState?.proxyRelationships ??
            ctx.vault.getCachedProxyRelationships();
        const relationshipsFingerprint = proxyRelationshipsFingerprint(proxyRelationships);
        // A blocked plan is recomputed on every pass: the user resolves it by importing an account,
        // and account changes leave the relationship fingerprint untouched. The builder is a pure
        // function over data already in hand, so recomputing it costs nothing.
        const needsProxyPlan =
            record.proxyPlan === undefined ||
            record.proxyPlanSourceFingerprint !== relationshipsFingerprint ||
            isIncompleteSigningPlan(record.proxyPlan?.kind);
        if (needsProxyPlan) {
            try {
                const checker = await buildProxyCapabilityChecker(
                    chain,
                    ctx.lastNetwork.rpcEndpoint,
                    record.decodedCall,
                    record.conditionContext ?? undefined,
                );
                const nextPlan = buildProxySigningPlan(
                    signData.request.address,
                    accounts,
                    methodHex,
                    proxyRelationships,
                    isAlreadyProxyApprovalCall(record.decodedCall, methodHex),
                    checker,
                );
                // While a plan is blocked this runs on every poll, so only a plan that actually
                // changed is worth a store write and a new `updatedAt`.
                if (record.proxyPlan === undefined || !signingPlansEqual(record.proxyPlan, nextPlan)) {
                    record.proxyPlan = nextPlan;
                    enriched = true;
                }
                if (record.proxyPlanSourceFingerprint !== relationshipsFingerprint) {
                    record.proxyPlanSourceFingerprint = relationshipsFingerprint;
                    enriched = true;
                }
            } catch (err) {
                debug('[approval]', 'pre-compute proxyPlan failed', errDetail(err));
            }
        }

        if (record.callDecodeStatus !== 'ok') return enriched;

        if (!record.description) {
            record.description = buildTransactionDescription(methodHex, chain, signData.request.address);
            enriched = true;
        }

        if (record.destroyedHoldings === undefined) {
            try {
                record.destroyedHoldings = await readDestroyedHoldings(ctx.lastNetwork.rpcEndpoint, methodHex);
                enriched = true;
            } catch (err) {
                debug('[approval]', 'read what a destroyed Pure Proxy holds failed', errDetail(err));
            }
        }

        if (record.sweptRests === undefined) {
            try {
                record.sweptRests = await readSweptRests(ctx.lastNetwork.rpcEndpoint, signData.request.address, {
                    callDataHex: methodHex,
                });
                enriched = true;
            } catch (err) {
                debug('[approval]', 'read what a partial sale leaves failed', errDetail(err));
            }
        }

        if (record.lockedSales === undefined) {
            try {
                record.lockedSales = await readLockedSales(
                    ctx.lastNetwork.rpcEndpoint,
                    signData.request.address,
                    methodHex,
                );
                enriched = true;
            } catch (err) {
                debug('[approval]', 'read what a lock holds of a sale failed', errDetail(err));
            }
        }

        if (record.orderFacts === undefined) {
            try {
                const { info } = decodeCallInfo(chain, methodHex);
                record.orderFacts = await readOrderFacts(ctx.lastNetwork.rpcEndpoint, info ? limitOrdersIn(info) : []);
                enriched = true;
            } catch (err) {
                debug('[approval]', 'read what the chain says of a limit order failed', errDetail(err));
            }
        }
    } catch (err) {
        debug('[approval]', 'enrich approval request with decoded call failed', errDetail(err));
    }

    if (enriched) {
        record.updatedAt = Date.now();
    }
    return enriched;
}

function findPendingConnectRequest(ctx: ApprovalControllerContext, origin: string): ApprovalRequestRecord | null {
    const now = Date.now();
    for (const record of Object.values(ctx.approvalRequests)) {
        if (
            record.kind === APPROVAL_KIND.connect &&
            record.origin === origin &&
            record.status === 'pending' &&
            record.expiresAt > now
        ) {
            return record;
        }
    }
    return null;
}

async function resolveSignerInfoForRequest(
    ctx: ApprovalControllerContext,
    origin: string,
    address: string,
): Promise<{ signerKind: TxSignerKind; cachedAccount?: WalletAccountPublic } | undefined> {
    let normalizedAddress = address.trim();
    if (!normalizedAddress) return undefined;

    const accounts = ctx.vault.unlockedState?.accounts;
    if (accounts) {
        normalizedAddress = findAccountByAddress(accounts, normalizedAddress)?.address ?? normalizedAddress;
        const pureRes = findPureProxyController(normalizedAddress, accounts, ctx.vault.getCachedProxyRelationships());
        if (pureRes) {
            const controller = accounts.find((a) => a.address === pureRes.controllerAddress);
            if (controller) {
                return { signerKind: resolveSignerKind(controller) };
            }
        }
    }

    const unlockedAccount = accounts?.find((account) => account.address === normalizedAddress);
    if (unlockedAccount) {
        if (isWatchOnly(unlockedAccount)) return undefined;
        return { signerKind: resolveSignerKind(unlockedAccount) };
    }

    const cachedAccounts = ctx.permissionState.getEffectiveAccounts(origin);
    const requestedAccountId = canonicalizeAccountAddress(normalizedAddress);
    const cachedAccount = requestedAccountId
        ? cachedAccounts?.find((account) => canonicalizeAccountAddress(account.address) === requestedAccountId)
        : undefined;
    if (!cachedAccount) return undefined;
    const cachedSignerKind =
        cachedAccount.signerKind ?? (cachedAccount.type === CRYPTO_TYPE.ed25519 ? 'ledger' : 'software');
    return {
        signerKind: cachedSignerKind as TxSignerKind,
        cachedAccount,
    };
}

async function createApprovalRequest(
    ctx: ApprovalControllerContext,
    kind: ApprovalRequestKind,
    origin: string,
    data: ApprovalRequestData,
): Promise<ApprovalRequestRecord> {
    const now = Date.now();
    const logicalAccountId =
        kind === APPROVAL_KIND.sign_raw
            ? canonicalizeAccountAddress((data as SignRawRequestData).request.address)
            : kind === APPROVAL_KIND.sign_payload
              ? canonicalizeAccountAddress((data as SignPayloadRequestData).request.address)
              : null;
    if ((kind === APPROVAL_KIND.sign_raw || kind === APPROVAL_KIND.sign_payload) && !logicalAccountId) {
        throw new Error(APPROVAL_ERROR_MESSAGES.invalidSigningAddress);
    }
    const record: ApprovalRequestRecord = {
        id: createId('req'),
        kind,
        origin,
        status: 'pending',
        approvalWindowId: null,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + PENDING_REQUEST_TTL_MS,
        data:
            kind === APPROVAL_KIND.sign_raw
                ? {
                      ...data,
                      verificationContext: {
                          genesisHash: (ctx.vault.unlockedState?.settings.network ?? ctx.lastNetwork).genesisHash,
                          rpcEndpoint: (ctx.vault.unlockedState?.settings.network ?? ctx.lastNetwork).rpcEndpoint,
                      },
                  }
                : data,
        ...(logicalAccountId ? { logicalAccountId } : {}),
    };

    if (kind === APPROVAL_KIND.sign_payload) {
        await enrichSignPayloadApprovalRecord(ctx, record);
    }

    await ctx.approvalStore.update((current) => ({
        next: { ...current, [record.id]: record },
        result: undefined,
    }));

    let openedWindowId: number | null = null;
    try {
        const windowId = await openApprovalWindow(record.id);
        openedWindowId = windowId;
        const attached = await ctx.approvalStore.update((current) => {
            const latest = current[record.id];
            if (!latest || latest.status !== 'pending') {
                return {
                    next: current,
                    result: { request: latest ?? record, windowAttached: false },
                };
            }
            const next: ApprovalRequestRecord = {
                ...latest,
                approvalWindowId: windowId,
                updatedAt: Date.now(),
            };
            return {
                next: { ...current, [record.id]: next },
                result: { request: next, windowAttached: true },
            };
        });
        if (!attached.windowAttached) {
            try {
                await closeApprovalWindow(windowId);
            } catch (error) {
                debug('[approval]', 'close detached approval window failed', errDetail(error));
            }
        }
        return attached.request;
    } catch (err) {
        if (openedWindowId !== null) {
            try {
                await closeApprovalWindow(openedWindowId);
            } catch (error) {
                debug('[approval]', 'close approval window after persistence failure failed', errDetail(error));
            }
        }
        debug('[approval]', 'open approval window failed', errDetail(err));
        return updateApprovalRequest(
            ctx,
            record.id,
            'error',
            { error: 'Failed to open approval window.' },
            { requirePending: true, clearWindowId: true },
        );
    }
}

/** @internal Exported for deterministic permission-barrier regression tests. */
/** Last chain refresh per blocked request, dropped as soon as that request stops being pending. */
const blockedPlanRefreshAt = new Map<string, number>();
/**
 * Delegates read for a blocked request while the vault is locked. They cannot be written to the
 * encrypted store, so they are held here for the throttle window — without them the next poll would
 * rebuild the plan from the stale cache and undo the recovery the refresh just produced.
 */
const blockedPlanRelationships = new Map<string, ProxyRelationship[]>();

export async function updateApprovalRequest(
    ctx: ApprovalControllerContext,
    requestId: string,
    status: ApprovalRequestStatus,
    patch: { result?: unknown; error?: string },
    options?: { requirePending?: boolean; clearWindowId?: boolean; beforeApprove?: () => Promise<void> },
): Promise<ApprovalRequestRecord> {
    let blockedRequest: ApprovalRequestRecord | null = null;
    const resolved = await ctx.approvalStore.update(async (current) => {
        const existing = current[requestId];

        if (!existing) {
            throw new Error('Approval request not found.');
        }
        if (options?.requirePending && existing.status !== 'pending') {
            return { next: current, result: existing };
        }
        if (existing.status !== 'pending') {
            return { next: current, result: existing };
        }

        if (status === 'approved') await options?.beforeApprove?.();

        const rawContext =
            existing.kind === APPROVAL_KIND.sign_raw
                ? (existing.data as SignRawRequestData).verificationContext
                : undefined;
        const network = ctx.vault.unlockedState?.settings.network ?? ctx.lastNetwork;
        const blockedByPermissionBarrier =
            status === 'approved' &&
            (existing.expiresAt <= Date.now() ||
                (existing.kind === APPROVAL_KIND.sign_raw &&
                    (!rawContext ||
                        rawContext.genesisHash.toLowerCase() !== network.genesisHash.toLowerCase() ||
                        rawContext.rpcEndpoint !== network.rpcEndpoint)) ||
                ctx.permissionState.isBlockedByPending(existing.origin, existing.logicalAccountId ?? null));
        if (blockedByPermissionBarrier) blockedRequest = existing;
        const next: ApprovalRequestRecord = {
            ...existing,
            status: blockedByPermissionBarrier ? 'error' : status,
            result: blockedByPermissionBarrier ? undefined : patch.result,
            error: blockedByPermissionBarrier ? DAPP_REQUEST_EXPIRED_ERROR : patch.error,
            approvalWindowId: options?.clearWindowId ? null : (existing.approvalWindowId ?? null),
            updatedAt: Date.now(),
        };

        return {
            next: { ...current, [requestId]: next },
            result: next,
        };
    });
    if (blockedRequest) {
        await ctx.approvalStore.cleanupBlockedResolution(blockedRequest);
    }
    if (resolved.status !== 'pending') {
        blockedPlanRefreshAt.delete(requestId);
        blockedPlanRelationships.delete(requestId);
    }
    // A signer still waiting for a scan has nobody left to make it.
    if (resolved.status === 'rejected') {
        const operation = ctx.getTxOperationByRequestId(requestId);
        if (operation) ctx.qrSigningSessions.get(operation.operationId)?.cancel();
    }
    return resolved;
}

function ensureRequestActive(request: ApprovalRequestRecord): void {
    if (request.status !== 'pending') {
        throw new Error('Approval request is already resolved.');
    }

    if (request.expiresAt <= Date.now()) {
        throw new Error('Approval request has expired.');
    }
}

async function ensureUnlocked(ctx: ApprovalControllerContext, password?: string): Promise<void> {
    if (ctx.vault.unlockedState) return;

    if (!password) {
        throw new Error('Wallet is locked. Enter password to approve.');
    }

    await ctx.unlock({ password });
}

/** @internal Exported for tests */
export async function runApprovalSigningWithOperation(
    ctx: ApprovalControllerContext,
    requestId: string,
    adapter: SignerAdapter,
    sign: () => Promise<ApprovalRequestRecord>,
): Promise<ApprovalRequestRecord> {
    const signerKind = adapter.signerKind;
    const operation = await ctx.ensureRequestTxOperation(requestId, signerKind);
    // Another approval may have started while this one was stored: each shows its own code.
    if (signerKind === KIND.qr_signer) ctx.registerQrSigningSession?.(operation.operationId, adapter);

    try {
        const approved = await sign();
        if (approved.status !== 'approved') {
            throw new Error(approved.error ?? DAPP_REQUEST_EXPIRED_ERROR);
        }
        await ctx.updateTxOperation(operation.operationId, {
            phase: 'done',
            deadlineAt: undefined,
            message: APPROVAL_SIGN_MESSAGES.done,
            error: undefined,
        });
        return approved;
    } catch (error) {
        debug('[controller-approval]', 'approval signing with operation failed', errDetail(error));
        if (isRegularProxyRevalidationError(error)) {
            if (adapter.signerKind === KIND.qr_signer) {
                (adapter as QrSignerAdapter).cancel();
            }
            await ctx.updateTxOperation(operation.operationId, {
                phase: 'error',
                deadlineAt: undefined,
                error: undefined,
            });
            return updateApprovalRequest(
                ctx,
                requestId,
                'error',
                { error: APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable },
                { requirePending: true, clearWindowId: true },
            );
        }
        const mapped = adapter.signerKind === 'ledger' ? toLedgerUserError(error) : error;
        const message =
            mapped instanceof Error
                ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                : 'Signing request failed.';
        await ctx.updateTxOperation(operation.operationId, {
            phase: 'error',
            deadlineAt: undefined,
            error: message,
        });
        throw mapped;
    }
}

const SAFE_APPROVAL_ERRORS = new Set([
    'User rejected request.',
    DAPP_REQUEST_EXPIRED_ERROR,
    'User closed approval window.',
    'Failed to open approval window.',
]);

function toResolvedPageResult(request: ApprovalRequestRecord): PageRpcResult {
    if (request.status === 'pending') {
        return {
            status: 'pending',
            requestId: request.id,
        };
    }

    if (request.status === 'approved') {
        return {
            status: 'approved',
            result: request.result,
        };
    }

    const safeError = request.error && SAFE_APPROVAL_ERRORS.has(request.error) ? request.error : 'Request failed.';
    return {
        status: request.status === 'rejected' ? 'rejected' : 'error',
        error: safeError,
    };
}

// --- Public API ---

export async function handleApprovalWindowClosed(ctx: ApprovalControllerContext, windowId: number): Promise<void> {
    ctx.requireInitialized();
    if (!Number.isFinite(windowId)) return;

    await ctx.cleanupApprovalRequests();
    const pending = Object.values(ctx.approvalRequests).find(
        (request) => request.status === 'pending' && request.approvalWindowId === windowId,
    );
    if (!pending) return;

    await updateApprovalRequest(
        ctx,
        pending.id,
        'rejected',
        { error: 'User closed approval window.' },
        { requirePending: true, clearWindowId: true },
    );
}

/** Re-opens the approval window for a pending request. */
export async function reopenRequest(
    ctx: ApprovalControllerContext,
    payload: ReopenRequestPayload,
): Promise<ApprovalRequestRecord> {
    ctx.requireInitialized();
    await ctx.cleanupApprovalRequests();

    const requestId = assertString(payload.requestId, 'Request ID');
    const request = ctx.approvalRequests[requestId];
    if (!request) {
        throw new Error('Request not found or expired.');
    }
    if (request.status !== 'pending') {
        throw new Error(`Request is already ${request.status}.`);
    }

    if (request.expiresAt <= Date.now()) {
        await updateApprovalRequest(
            ctx,
            request.id,
            'error',
            { error: DAPP_REQUEST_EXPIRED_ERROR },
            { requirePending: true, clearWindowId: true },
        );
        throw new Error(DAPP_REQUEST_EXPIRED_ERROR);
    }

    if (typeof request.approvalWindowId === 'number') {
        const focused = await focusApprovalWindow(request.approvalWindowId);
        if (focused) return request;

        await ctx.approvalStore.update((current) => {
            const latest = current[request.id];
            if (!latest || latest.status !== 'pending') {
                return { next: current, result: undefined };
            }
            return {
                next: {
                    ...current,
                    [request.id]: {
                        ...latest,
                        approvalWindowId: null,
                        updatedAt: Date.now(),
                    },
                },
                result: undefined,
            };
        });
    }

    let openedWindowId: number | null = null;
    try {
        const windowId = await openApprovalWindow(request.id);
        openedWindowId = windowId;
        return await ctx.approvalStore.update((current) => {
            const latest = current[request.id];
            if (!latest || latest.status !== 'pending') {
                throw new Error('Request is no longer pending.');
            }

            const reopened: ApprovalRequestRecord = {
                ...latest,
                approvalWindowId: windowId,
                updatedAt: Date.now(),
            };
            return {
                next: { ...current, [request.id]: reopened },
                result: reopened,
            };
        });
    } catch (err) {
        if (openedWindowId !== null) {
            try {
                await closeApprovalWindow(openedWindowId);
            } catch (error) {
                debug('[approval]', 'close detached reopened approval window failed', errDetail(error));
            }
        }
        debug('[approval]', 'reopen approval window failed', errDetail(err));
        if (ctx.approvalRequests[request.id]?.status === 'pending') {
            await updateApprovalRequest(
                ctx,
                request.id,
                'error',
                { error: 'Failed to open approval window.' },
                { requirePending: true, clearWindowId: true },
            );
        }
        throw new Error('Failed to open approval window.');
    }
}

/**
 * Pulls fresh pure-proxy relationships while a request sits on a blocked plan, so the window can
 * come back to life once the missing controller appears on chain or in the wallet.
 *
 * Kept outside the approval store update: it talks to the chain, and holding the store lock for a
 * network round trip would stall every other approval write. Throttled because the window polls
 * every couple of seconds for the whole request TTL.
 */
async function refreshRelationshipsForBlockedPlan(
    ctx: ApprovalControllerContext,
    request: ApprovalRequestRecord,
): Promise<ProxyRelationship[] | undefined> {
    const state = ctx.vault.unlockedState;
    const blocked = isIncompleteSigningPlan(request.proxyPlan?.kind);

    // Unlocked: the refresh writes straight into the vault, so the plan build needs nothing back.
    // A snapshot read while the vault was locked is chain truth the vault does not have yet — unlock
    // loads the stale persisted cache — so it keeps serving the plan until a persist refresh lands,
    // and only then is dropped. Dropping it earlier would flip a recovered plan back to blocked.
    if (state) {
        const held = blockedPlanRelationships.get(request.id);
        if (!blocked && !held) return undefined;
        const pureAddresses = requestPureProxyAddresses(request, state.accounts);
        if (pureAddresses.length === 0 || !claimRefreshSlot(request.id)) return held;
        try {
            await preflightUnlockedProxyRelationships(
                ctx.vault,
                state.settings.network.rpcEndpoint,
                pureAddresses,
                APPROVAL_PREFLIGHT_TIMEOUT_MS,
            );
            blockedPlanRelationships.delete(request.id);
            return undefined;
        } catch (err) {
            debug('[approval]', 'blocked plan relationship refresh failed', errDetail(err));
            return held;
        }
    }

    // Locked: a locked vault renders the same wizard from its cache, so the delegates it names can be
    // stale, and they cannot be written back. What was read is therefore held for the life of the
    // request — hand it back on every pass, or the next one rebuilds the plan from the stale cache
    // and undoes the recovery this refresh just produced.
    const held = blockedPlanRelationships.get(request.id);
    if (!blocked) return held;

    const pureAddresses = requestPureProxyAddresses(request, ctx.vault.getAccountsPublicMetadataForUi());
    if (pureAddresses.length === 0 || !claimRefreshSlot(request.id)) return held;

    try {
        const fresh = await preflightLockedProxyRelationships(
            ctx.vault.getCachedProxyRelationships(),
            pureAddresses,
            ctx.lastNetwork.rpcEndpoint,
            APPROVAL_PREFLIGHT_TIMEOUT_MS,
        );
        blockedPlanRelationships.set(request.id, fresh);
        return fresh;
    } catch (err) {
        debug('[approval]', 'blocked plan relationship refresh failed', errDetail(err));
        return held;
    }
}

/**
 * The pure proxy the request signs for, if the wallet holds it. Only that account can unblock the
 * request, so the other pure proxies of the wallet have no reason to be queried on this path.
 */
function requestPureProxyAddresses(
    request: ApprovalRequestRecord,
    accounts: readonly VaultAccountPublicInfo[],
): string[] {
    const signingAddress = (request.data as SignPayloadRequestData).request.address;
    return extractPureProxyAddresses(accounts).filter((address) => accountAddressesEqual(address, signingAddress));
}

/**
 * Drops the blocked-plan tracking of requests that no longer exist. The resolve path already purges
 * its own id; this covers deletion that bypasses it — a pending request expiring out of the store.
 */
export function pruneBlockedPlanTracking(liveRequestIds: ReadonlySet<string>): void {
    for (const requestId of blockedPlanRefreshAt.keys()) {
        if (!liveRequestIds.has(requestId)) blockedPlanRefreshAt.delete(requestId);
    }
    for (const requestId of blockedPlanRelationships.keys()) {
        if (!liveRequestIds.has(requestId)) blockedPlanRelationships.delete(requestId);
    }
}

/** True when this request may talk to the chain again; the window polls far faster than that. */
function claimRefreshSlot(requestId: string): boolean {
    const lastRefreshAt = blockedPlanRefreshAt.get(requestId) ?? 0;
    if (Date.now() - lastRefreshAt < APPROVAL_INCOMPLETE_PLAN_REFRESH_MIN_MS) return false;
    blockedPlanRefreshAt.set(requestId, Date.now());
    return true;
}

/** Loads one approval record by id. */
export async function getRequest(
    ctx: ApprovalControllerContext,
    payload: GetRequestPayload,
): Promise<ApprovalRequestRecord> {
    ctx.requireInitialized();

    await ctx.cleanupApprovalRequests();

    const requestId = assertString(payload.requestId, 'Request ID');
    const request = ctx.approvalRequests[requestId];

    if (!request) {
        throw new Error('Request not found or expired.');
    }

    if (request.kind === APPROVAL_KIND.sign_payload && request.status === 'pending') {
        const freshRelationships = await refreshRelationshipsForBlockedPlan(ctx, request);
        await ctx.approvalStore.update(async (current) => {
            const latest = current[requestId];
            if (!latest || latest.kind !== APPROVAL_KIND.sign_payload || latest.status !== 'pending') {
                return { next: current, result: undefined };
            }
            const candidate = structuredClone(latest);
            const enriched = await enrichSignPayloadApprovalRecord(ctx, candidate, freshRelationships);
            if (enriched) {
                return {
                    next: { ...current, [requestId]: candidate },
                    result: undefined,
                };
            }
            return { next: current, result: undefined };
        });
    }

    return ctx.approvalRequests[requestId] ?? request;
}

/** Approves connect/sign after user confirmation. */
export async function approveRequest(
    ctx: ApprovalControllerContext,
    payload: ResolveRequestPayload,
): Promise<ApprovalRequestRecord> {
    ctx.requireInitialized();

    const requestId = assertString(payload.requestId, 'Request ID');
    const request = ctx.approvalRequests[requestId];

    if (!request) {
        throw new Error('Request not found or expired.');
    }

    ensureRequestActive(request);

    try {
        if (request.kind === APPROVAL_KIND.connect) {
            await ensureUnlocked(ctx, payload.password);
            const state = ctx.vault.requireUnlockedState();
            const connectData = request.data as ConnectRequestData;
            const selectedAddresses = Array.isArray(payload.selectedAddresses)
                ? payload.selectedAddresses.map((address) => String(address).trim()).filter(Boolean)
                : [];
            if (selectedAddresses.length === 0) {
                throw new Error('Select at least one account to connect.');
            }

            const selectedAccountsById = new Map<string, VaultAccountPublicInfo>();
            for (const address of selectedAddresses) {
                const identity = resolveAccountIdentity(address, state.accounts);
                if (identity.status !== 'found') {
                    throw new Error(INVALID_OR_AMBIGUOUS_ACCOUNT_SELECTION_ERROR);
                }
                const account = state.accounts.find(
                    (candidate) => canonicalizeAccountAddress(candidate.address) === identity.accountId,
                );
                if (!account) throw new Error(`Unknown account requested: ${address}`);
                selectedAccountsById.set(account.id, account);
            }
            const selectedAccounts = [...selectedAccountsById.values()];
            const selectedAccountIds = [...selectedAccountsById.keys()];

            await ctx.permissionCoordinator.mutate((vault) => {
                const patched = allowOriginForAccountIds(
                    vault,
                    request.origin,
                    selectedAccountIds,
                    connectData.appName,
                );
                return { patched, result: undefined };
            });

            const selectedPublicAccounts = toPublicAccounts(selectedAccounts, state.settings.network.genesisHash, {
                developerMode: state.settings.developerMode,
            });
            return updateApprovalRequest(
                ctx,
                request.id,
                'approved',
                {
                    result: selectedPublicAccounts,
                },
                { requirePending: true, clearWindowId: true },
            );
        }

        const rememberPassword = Boolean(payload.rememberPassword);

        const approveWithUnlockedState = async (state: VaultUnlockedState): Promise<ApprovalRequestRecord> => {
            const rawSignAddress =
                request.kind === APPROVAL_KIND.sign_raw
                    ? (request.data as SignRawRequestData).request.address
                    : (request.data as SignPayloadRequestData).request.address;

            // Resolve to the vault-stored address format for all internal operations.
            // The original dApp-provided address is preserved in request.data and used
            // only in the signed payload bytes — it is never rewritten.
            const signAddress = findAccountByAddress(state.accounts, rawSignAddress)?.address ?? rawSignAddress;

            if (
                !isOriginAllowed(state, request.origin) ||
                !canOriginAccessAddress(state, request.origin, signAddress)
            ) {
                throw new Error(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
            }

            if (request.kind === APPROVAL_KIND.sign_raw) {
                const signData = request.data as SignRawRequestData;
                assertRawApprovalNetwork(signData, state.settings.network);
                const pureRaw = findPureProxyController(signAddress, state.accounts, state.proxyRelationships);
                if (pureRaw)
                    throw new Error(
                        'Pure Proxy accounts cannot sign raw messages. Use the controller account directly.',
                    );
                const adapter = ctx.createAdapterFromUnlockedState(state, signAddress);
                return runApprovalSigningWithOperation(ctx, request.id, adapter, async () => {
                    const signature = await adapter.signRaw(signData.request, state.settings.network);
                    await adapter.recheck?.();
                    return updateApprovalRequest(
                        ctx,
                        request.id,
                        'approved',
                        {
                            result: publicRawSignResult(signData.request.id, signature),
                        },
                        {
                            requirePending: true,
                            clearWindowId: true,
                            beforeApprove: async () => {
                                await (adapter as SignerAdapter).recheck?.();
                            },
                        },
                    );
                });
            }

            assertCallVerified(request);
            await assertRuntimeContextMatch(request, state.settings.network.rpcEndpoint);
            await assertLossWasShown(request, state.settings.network.rpcEndpoint);

            const signPayloadData = request.data as SignPayloadRequestData;
            const methodHex = signPayloadData.request.method ?? '';
            const networkMatch = signPayloadData.request.genesisHash === state.settings.network.genesisHash;
            const isAlreadyProxyCall = isAlreadyProxyApprovalCall(request.decodedCall, methodHex);
            const proxyChecker = await resolveApprovalProxyCapabilityChecker(
                request,
                state.settings.network.rpcEndpoint,
            );
            assertApprovalProxyForAllowed(proxyChecker, networkMatch ? payload.proxyFor : undefined);
            const { effectiveSignerAddress, effectiveProxyFor, effectiveMultisigFor } = resolveSignPayloadExecution(
                signAddress,
                state.accounts,
                methodHex,
                networkMatch ? payload.proxyFor : undefined,
                networkMatch ? state.proxyRelationships : [],
                payload.signatoryAddress,
                payload.delegateAddress,
                isAlreadyProxyCall,
                proxyChecker,
            );
            await assertMevCarrierRouteSupported(
                methodHex,
                effectiveProxyFor,
                effectiveMultisigFor,
                state.settings.network.rpcEndpoint,
            );
            const adapter = ctx.createAdapterFromUnlockedState(state, effectiveSignerAddress);
            return runApprovalSigningWithOperation(ctx, request.id, adapter, async () => {
                const proxySignerAddress = effectiveMultisigFor?.multisigAddress ?? effectiveSignerAddress;
                const wrapResult = await maybeWrapForProxy(
                    signPayloadData.request,
                    effectiveProxyFor,
                    state.settings.network.rpcEndpoint,
                    proxySignerAddress,
                    effectiveMultisigFor?.multisigAddress,
                );
                if (wrapResult.announceMetadata) {
                    const freshState = ctx.vault.requireUnlockedState();
                    assertNoDuplicateAnnouncement(
                        freshState.pendingAnnouncements,
                        wrapResult.announceMetadata.realAddress,
                        wrapResult.announceMetadata.delegateAddress,
                        wrapResult.announceMetadata.callHash,
                    );
                }
                const multisigResult = await maybeWrapForMultisig(
                    wrapResult.request,
                    effectiveMultisigFor,
                    state.settings.network.rpcEndpoint,
                );
                const finalMethodUnlocked = multisigResult.request.method;
                if (finalMethodUnlocked !== signPayloadData.request.method) {
                    await assertWrappedCallVerified(finalMethodUnlocked, state.settings.network.rpcEndpoint);
                }
                const withMeta = await ensureMetadataRpc(multisigResult.request, state.settings.network);
                const v7Request = await maybeInjectVaultV7MetadataHash(withMeta, adapter);
                const result = await signApprovalPayloadWithProxyRevalidation(
                    v7Request,
                    adapter,
                    state.settings.network,
                    effectiveProxyFor,
                    state.proxyRelationships,
                    proxySignerAddress,
                    async () => {
                        if (multisigResult.callDataHex) {
                            await cacheMultisigCallData(
                                ctx,
                                effectiveMultisigFor!.multisigAddress,
                                multisigResult.callDataHex,
                            );
                        }
                        await cacheAnnouncedInnerCall(ctx, effectiveMultisigFor, wrapResult.announceMetadata);
                    },
                    async () => {
                        if (wrapResult.announceMetadata && isMultisigCallDispatched(effectiveMultisigFor)) {
                            try {
                                await persistAnnouncementFromApproval(
                                    ctx,
                                    state.settings.network.rpcEndpoint,
                                    wrapResult.announceMetadata,
                                );
                            } catch (err) {
                                debug('[approval]', 'best-effort announcement persistence failed', errDetail(err));
                            }
                        }
                    },
                );
                await adapter.recheck?.();
                return updateApprovalRequest(
                    ctx,
                    request.id,
                    'approved',
                    {
                        result: {
                            ...result,
                            id: signPayloadData.request.id,
                        },
                    },
                    {
                        requirePending: true,
                        clearWindowId: true,
                        beforeApprove: async () => {
                            await (adapter as SignerAdapter).recheck?.();
                        },
                    },
                );
            });
        };

        if (ctx.vault.unlockedState) {
            if (payload.passkeyPrfOutput) {
                await ctx.verifyAuthForTransaction(undefined, payload.passkeyPrfOutput);
            } else if (payload.password) {
                await ctx.vault.verifyPassword(String(payload.password));
            }
            const approved = await preflightAndApproveUnlocked(ctx, approveWithUnlockedState);
            await ctx.vault.touchActivity();
            if (rememberPassword) {
                ctx.passwordRememberedAt = Date.now();
                await setSessionStorageValue(SESSION_KEYS.passwordRememberedAt, ctx.passwordRememberedAt);
            }
            return approved;
        }

        // Locked device bypass (Ledger/QR): device private keys never leave the device,
        // so we can sign using cached public metadata without vault decryption. Routing is
        // based on the resolved effective signatory rather than the request's signer kind,
        // so a multisig or proxied request whose signatory is a device account still
        // reaches the device flow instead of a dead-end password prompt.
        const lockedDeviceSigner = payload.password
            ? null
            : resolveLockedDeviceSigner(
                  request,
                  payload,
                  ctx.vault.getAccountsPublicMetadataForUi(),
                  ctx.vault.getCachedProxyRelationships(),
                  ctx.vault.ledgerMetadataCache,
                  ctx.vault.qrSignerMetadataCache,
                  ctx.lastNetwork.genesisHash,
                  request.kind === APPROVAL_KIND.sign_raw
                      ? undefined
                      : await resolveApprovalProxyCapabilityChecker(request, ctx.lastNetwork.rpcEndpoint),
              );
        if (lockedDeviceSigner?.kind === KIND.ledger) {
            const accountsForLedger = ctx.vault.getAccountsPublicMetadataForUi();
            const network = ctx.lastNetwork;
            const cachedRelsLedger = ctx.vault.getCachedProxyRelationships();
            const pureAddrsLedger = extractPureProxyAddresses(accountsForLedger);
            const freshRelsLedger = await preflightLockedProxyRelationships(
                cachedRelsLedger,
                pureAddrsLedger,
                network.rpcEndpoint,
                APPROVAL_PREFLIGHT_TIMEOUT_MS,
            );

            if (request.kind === APPROVAL_KIND.sign_raw) {
                const signData = request.data as SignRawRequestData;
                const ledgerRawDenied = requireSignerAuthorized(ctx, request.origin, signData.request.address);
                if (ledgerRawDenied) throw new Error(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
                const pureRaw = findPureProxyController(signData.request.address, accountsForLedger, freshRelsLedger);
                if (pureRaw)
                    throw new Error(
                        'Pure Proxy accounts cannot sign raw messages. Use the controller account directly.',
                    );
                const ledgerSigner = resolveLedgerSignerForLockedBypass(
                    signData.request.address,
                    ctx.vault.ledgerMetadataCache,
                    accountsForLedger,
                );
                if (!ledgerSigner) {
                    throw new Error(APPROVAL_ERROR_MESSAGES.ledgerSignerUnavailableLocked);
                }
                const adapter = LedgerSignerAdapter.fromPublicMetadata({
                    ledgerAccountIndex: ledgerSigner.ledgerAccountIndex,
                    ledgerAddressOffset: ledgerSigner.ledgerAddressOffset,
                    publicKeyHex: ledgerSigner.publicKeyHex,
                });
                return runApprovalSigningWithOperation(ctx, request.id, adapter, async () => {
                    assertRawApprovalNetwork(signData, network);
                    const signature = await adapter.signRaw(signData.request, network);
                    return updateApprovalRequest(
                        ctx,
                        request.id,
                        'approved',
                        {
                            result: publicRawSignResult(signData.request.id, signature),
                        },
                        {
                            requirePending: true,
                            clearWindowId: true,
                            beforeApprove: async () => {
                                await (adapter as SignerAdapter).recheck?.();
                            },
                        },
                    );
                });
            }

            const signPayloadData = request.data as SignPayloadRequestData;
            const ledgerPayloadDenied = requireSignerAuthorized(ctx, request.origin, signPayloadData.request.address);
            if (ledgerPayloadDenied) throw new Error(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
            assertCallVerified(request);
            await assertRuntimeContextMatch(request, network.rpcEndpoint);
            await assertLossWasShown(request, network.rpcEndpoint);
            const methodHexLedger = signPayloadData.request.method ?? '';
            const networkMatch = signPayloadData.request.genesisHash === network.genesisHash;
            const isAlreadyProxyCallLedger = isAlreadyProxyApprovalCall(request.decodedCall, methodHexLedger);
            const proxyCheckerLedger = await resolveApprovalProxyCapabilityChecker(request, network.rpcEndpoint);
            assertApprovalProxyForAllowed(proxyCheckerLedger, networkMatch ? payload.proxyFor : undefined);
            const { effectiveSignerAddress, effectiveProxyFor, effectiveMultisigFor } = resolveSignPayloadExecution(
                signPayloadData.request.address,
                accountsForLedger,
                methodHexLedger,
                networkMatch ? payload.proxyFor : undefined,
                networkMatch ? freshRelsLedger : [],
                payload.signatoryAddress,
                payload.delegateAddress,
                isAlreadyProxyCallLedger,
                proxyCheckerLedger,
            );
            await assertMevCarrierRouteSupported(
                methodHexLedger,
                effectiveProxyFor,
                effectiveMultisigFor,
                network.rpcEndpoint,
            );
            const ledgerSigner = resolveLedgerSignerForLockedBypass(
                effectiveSignerAddress,
                ctx.vault.ledgerMetadataCache,
                accountsForLedger,
            );
            if (!ledgerSigner) {
                throw new Error(APPROVAL_ERROR_MESSAGES.ledgerSignerUnavailableLocked);
            }
            const adapter = LedgerSignerAdapter.fromPublicMetadata({
                ledgerAccountIndex: ledgerSigner.ledgerAccountIndex,
                ledgerAddressOffset: ledgerSigner.ledgerAddressOffset,
                publicKeyHex: ledgerSigner.publicKeyHex,
            });
            return runApprovalSigningWithOperation(ctx, request.id, adapter, async () => {
                const proxySignerAddress = effectiveMultisigFor?.multisigAddress ?? effectiveSignerAddress;
                const wrapResult = await maybeWrapForProxy(
                    signPayloadData.request,
                    effectiveProxyFor,
                    network.rpcEndpoint,
                    proxySignerAddress,
                    effectiveMultisigFor?.multisigAddress,
                );
                const multisigResult = await maybeWrapForMultisig(
                    wrapResult.request,
                    effectiveMultisigFor,
                    network.rpcEndpoint,
                );
                const finalMethodLedger = multisigResult.request.method;
                if (finalMethodLedger !== signPayloadData.request.method) {
                    await assertWrappedCallVerified(finalMethodLedger, network.rpcEndpoint);
                }
                const withMeta = await ensureMetadataRpc(multisigResult.request, network);
                const v7Request = await maybeInjectVaultV7MetadataHash(withMeta, adapter);
                const result = await signApprovalPayloadWithProxyRevalidation(
                    v7Request,
                    adapter,
                    network,
                    effectiveProxyFor,
                    freshRelsLedger,
                    proxySignerAddress,
                    async () => {
                        await deferMultisigCallData(
                            ctx,
                            effectiveMultisigFor,
                            multisigResult.callDataHex,
                            wrapResult.announceMetadata,
                            network.genesisHash,
                        );
                    },
                    async () => {
                        if (wrapResult.announceMetadata && isMultisigCallDispatched(effectiveMultisigFor)) {
                            await ctx.enqueueDeferredAnnouncement({
                                meta: wrapResult.announceMetadata,
                                rpcEndpoint: network.rpcEndpoint,
                            });
                        }
                    },
                );
                return updateApprovalRequest(
                    ctx,
                    request.id,
                    'approved',
                    {
                        result: {
                            ...result,
                            id: signPayloadData.request.id,
                        },
                    },
                    {
                        requirePending: true,
                        clearWindowId: true,
                        beforeApprove: async () => {
                            await (adapter as SignerAdapter).recheck?.();
                        },
                    },
                );
            });
        }

        // Locked QR signer bypass: like Ledger, private keys never leave the device.
        if (lockedDeviceSigner?.kind === KIND.qr_signer) {
            const accountsForQr = ctx.vault.getAccountsPublicMetadataForUi();
            const network = ctx.lastNetwork;
            const cachedRelsQr = ctx.vault.getCachedProxyRelationships();
            const pureAddrsQr = extractPureProxyAddresses(accountsForQr);
            const freshRelsQr = await preflightLockedProxyRelationships(
                cachedRelsQr,
                pureAddrsQr,
                network.rpcEndpoint,
                APPROVAL_PREFLIGHT_TIMEOUT_MS,
            );

            if (request.kind === APPROVAL_KIND.sign_raw) {
                const signData = request.data as SignRawRequestData;
                const qrRawDenied = requireSignerAuthorized(ctx, request.origin, signData.request.address);
                if (qrRawDenied) throw new Error(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
                const pureRaw = findPureProxyController(signData.request.address, accountsForQr, freshRelsQr);
                if (pureRaw)
                    throw new Error(
                        'Pure Proxy accounts cannot sign raw messages. Use the controller account directly.',
                    );
                const qrSigner = resolveQrSignerForLockedBypass(
                    signData.request.address,
                    ctx.vault.qrSignerMetadataCache,
                    accountsForQr,
                );
                if (!qrSigner) {
                    throw new Error(APPROVAL_ERROR_MESSAGES.qrSignerUnavailableLocked);
                }
                const adapter = new QrSignerAdapter(qrSigner.cryptoType);
                ctx.setPendingQrAdapter?.(adapter);
                return runApprovalSigningWithOperation(ctx, request.id, adapter, async () => {
                    assertRawApprovalNetwork(signData, network);
                    const signature = await adapter.signRaw(signData.request, network);
                    return updateApprovalRequest(
                        ctx,
                        request.id,
                        'approved',
                        {
                            result: publicRawSignResult(signData.request.id, signature),
                        },
                        {
                            requirePending: true,
                            clearWindowId: true,
                            beforeApprove: async () => {
                                await (adapter as SignerAdapter).recheck?.();
                            },
                        },
                    );
                });
            }

            const signPayloadData = request.data as SignPayloadRequestData;
            const qrPayloadDenied = requireSignerAuthorized(ctx, request.origin, signPayloadData.request.address);
            if (qrPayloadDenied) throw new Error(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
            assertCallVerified(request);
            await assertRuntimeContextMatch(request, network.rpcEndpoint);
            await assertLossWasShown(request, network.rpcEndpoint);
            const methodHexQr = signPayloadData.request.method ?? '';
            const networkMatch = signPayloadData.request.genesisHash === network.genesisHash;
            const isAlreadyProxyCallQr = isAlreadyProxyApprovalCall(request.decodedCall, methodHexQr);
            const proxyCheckerQr = await resolveApprovalProxyCapabilityChecker(request, network.rpcEndpoint);
            assertApprovalProxyForAllowed(proxyCheckerQr, networkMatch ? payload.proxyFor : undefined);
            const { effectiveSignerAddress, effectiveProxyFor, effectiveMultisigFor } = resolveSignPayloadExecution(
                signPayloadData.request.address,
                accountsForQr,
                methodHexQr,
                networkMatch ? payload.proxyFor : undefined,
                networkMatch ? freshRelsQr : [],
                payload.signatoryAddress,
                payload.delegateAddress,
                isAlreadyProxyCallQr,
                proxyCheckerQr,
            );
            await assertMevCarrierRouteSupported(
                methodHexQr,
                effectiveProxyFor,
                effectiveMultisigFor,
                network.rpcEndpoint,
            );
            const qrSigner = resolveQrSignerForLockedBypass(
                effectiveSignerAddress,
                ctx.vault.qrSignerMetadataCache,
                accountsForQr,
            );
            if (!qrSigner) {
                throw new Error(APPROVAL_ERROR_MESSAGES.qrSignerUnavailableLocked);
            }
            const adapter = new QrSignerAdapter(qrSigner.cryptoType);
            ctx.setPendingQrAdapter?.(adapter);
            return runApprovalSigningWithOperation(ctx, request.id, adapter, async () => {
                const proxySignerAddress = effectiveMultisigFor?.multisigAddress ?? effectiveSignerAddress;
                const wrapResult = await maybeWrapForProxy(
                    signPayloadData.request,
                    effectiveProxyFor,
                    network.rpcEndpoint,
                    proxySignerAddress,
                    effectiveMultisigFor?.multisigAddress,
                );
                const multisigResult = await maybeWrapForMultisig(
                    wrapResult.request,
                    effectiveMultisigFor,
                    network.rpcEndpoint,
                );
                const finalMethodQr = multisigResult.request.method;
                if (finalMethodQr !== signPayloadData.request.method) {
                    await assertWrappedCallVerified(finalMethodQr, network.rpcEndpoint);
                }
                const withMeta = await ensureMetadataRpc(multisigResult.request, network);
                const v7Request = await maybeInjectVaultV7MetadataHash(withMeta, adapter);
                const result = await signApprovalPayloadWithProxyRevalidation(
                    v7Request,
                    adapter,
                    network,
                    effectiveProxyFor,
                    freshRelsQr,
                    proxySignerAddress,
                    async () => {
                        await deferMultisigCallData(
                            ctx,
                            effectiveMultisigFor,
                            multisigResult.callDataHex,
                            wrapResult.announceMetadata,
                            network.genesisHash,
                        );
                    },
                    async () => {
                        if (wrapResult.announceMetadata && isMultisigCallDispatched(effectiveMultisigFor)) {
                            await ctx.enqueueDeferredAnnouncement({
                                meta: wrapResult.announceMetadata,
                                rpcEndpoint: network.rpcEndpoint,
                            });
                        }
                    },
                );
                return updateApprovalRequest(
                    ctx,
                    request.id,
                    'approved',
                    {
                        result: {
                            ...result,
                            id: signPayloadData.request.id,
                        },
                    },
                    {
                        requirePending: true,
                        clearWindowId: true,
                        beforeApprove: async () => {
                            await (adapter as SignerAdapter).recheck?.();
                        },
                    },
                );
            });
        }

        if (payload.passkeyPrfOutput) {
            const passkeyResult = await ctx.unlockPasskey({
                prfOutput: payload.passkeyPrfOutput,
            });
            if (passkeyResult.isLocked) {
                const err = new Error('Passkey unlock failed.');
                (err as unknown as { i18nKey: string }).i18nKey = 'auth:passkey.unlockFailed';
                throw err;
            }
            const approved = await preflightAndApproveUnlocked(ctx, approveWithUnlockedState);
            await ctx.vault.touchActivity();
            return approved;
        }

        const password = assertString(payload.password, 'Password');

        if (rememberPassword) {
            await ctx.unlock({ password });
            const approved = await preflightAndApproveUnlocked(ctx, approveWithUnlockedState);
            ctx.passwordRememberedAt = Date.now();
            await setSessionStorageValue(SESSION_KEYS.passwordRememberedAt, ctx.passwordRememberedAt);
            return approved;
        }

        const unlocked = await ctx.vault.unlockWithPasswordAndLockout(password);
        const vault = unlocked.vault;
        // The wallet stays locked on this path: vault writes must carry the temporary
        // unlock session explicitly instead of relying on ambient unlocked state.
        const vaultWriteCtx: VaultWriteContext = {
            genesisHash: vault.settings.network.genesisHash,
            session: unlocked.session,
        };

        const cachedRelsVault = ctx.vault.getCachedProxyRelationships();
        const pureAddrsVault = extractPureProxyAddresses(vault.accounts);
        const freshRelsVault = await preflightLockedProxyRelationships(
            cachedRelsVault,
            pureAddrsVault,
            vault.settings.network.rpcEndpoint,
            APPROVAL_PREFLIGHT_TIMEOUT_MS,
        );

        // Resolve the dApp-provided address to vault-stored format for all internal
        // operations. The original address in request.data is preserved and used only
        // in the signed payload bytes — it is never rewritten.
        const rawLockedAddress =
            request.kind === APPROVAL_KIND.sign_raw
                ? (request.data as SignRawRequestData).request.address
                : (request.data as SignPayloadRequestData).request.address;
        const resolvedLockedAddress =
            findAccountByAddress(vault.accounts, rawLockedAddress)?.address ?? rawLockedAddress;

        if (!canOriginAccessAddress(vault, request.origin, rawLockedAddress)) {
            throw new Error(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
        }

        if (request.kind === APPROVAL_KIND.sign_raw) {
            const signData = request.data as SignRawRequestData;
            assertRawApprovalNetwork(signData, vault.settings.network);
            const pureRawVault = findPureProxyController(resolvedLockedAddress, vault.accounts, freshRelsVault);
            if (pureRawVault)
                throw new Error('Pure Proxy accounts cannot sign raw messages. Use the controller account directly.');
            if (!vault.accounts.find((item) => item.address === resolvedLockedAddress)) {
                throw new Error('Signing key not found.');
            }
            const adapter = ctx.createAdapterFromVault(vault, resolvedLockedAddress);
            return runApprovalSigningWithOperation(ctx, request.id, adapter, async () => {
                const signature = await adapter.signRaw(signData.request, vault.settings.network);
                await adapter.recheck?.();
                return updateApprovalRequest(
                    ctx,
                    request.id,
                    'approved',
                    {
                        result: publicRawSignResult(signData.request.id, signature),
                    },
                    {
                        requirePending: true,
                        clearWindowId: true,
                        beforeApprove: async () => {
                            await (adapter as SignerAdapter).recheck?.();
                        },
                    },
                );
            });
        }

        assertCallVerified(request);
        await assertRuntimeContextMatch(request, vault.settings.network.rpcEndpoint);
        await assertLossWasShown(request, vault.settings.network.rpcEndpoint);

        const signPayloadData = request.data as SignPayloadRequestData;
        const methodHexVault = signPayloadData.request.method ?? '';
        const networkMatch = signPayloadData.request.genesisHash === vault.settings.network.genesisHash;
        const isAlreadyProxyCallVault = isAlreadyProxyApprovalCall(request.decodedCall, methodHexVault);
        const proxyCheckerVault = await resolveApprovalProxyCapabilityChecker(
            request,
            vault.settings.network.rpcEndpoint,
        );
        assertApprovalProxyForAllowed(proxyCheckerVault, networkMatch ? payload.proxyFor : undefined);
        const {
            effectiveSignerAddress: vaultSignerAddress,
            effectiveProxyFor: vaultProxyFor,
            effectiveMultisigFor: vaultMultisigFor,
        } = resolveSignPayloadExecution(
            resolvedLockedAddress,
            vault.accounts,
            methodHexVault,
            networkMatch ? payload.proxyFor : undefined,
            networkMatch ? freshRelsVault : [],
            payload.signatoryAddress,
            payload.delegateAddress,
            isAlreadyProxyCallVault,
            proxyCheckerVault,
        );
        await assertMevCarrierRouteSupported(
            methodHexVault,
            vaultProxyFor,
            vaultMultisigFor,
            vault.settings.network.rpcEndpoint,
        );
        if (!vault.accounts.find((item) => item.address === vaultSignerAddress)) {
            throw new Error('Signing key not found.');
        }
        const adapter = ctx.createAdapterFromVault(vault, vaultSignerAddress);
        return runApprovalSigningWithOperation(ctx, request.id, adapter, async () => {
            const proxySignerAddress = vaultMultisigFor?.multisigAddress ?? vaultSignerAddress;
            const wrapResult = await maybeWrapForProxy(
                signPayloadData.request,
                vaultProxyFor,
                vault.settings.network.rpcEndpoint,
                proxySignerAddress,
                vaultMultisigFor?.multisigAddress,
            );
            if (wrapResult.announceMetadata) {
                assertNoDuplicateAnnouncement(
                    getNetworkData(vault).pendingAnnouncements,
                    wrapResult.announceMetadata.realAddress,
                    wrapResult.announceMetadata.delegateAddress,
                    wrapResult.announceMetadata.callHash,
                );
            }
            const multisigResult = await maybeWrapForMultisig(
                wrapResult.request,
                vaultMultisigFor,
                vault.settings.network.rpcEndpoint,
            );
            const finalMethodVault = multisigResult.request.method;
            if (finalMethodVault !== signPayloadData.request.method) {
                await assertWrappedCallVerified(finalMethodVault, vault.settings.network.rpcEndpoint);
            }
            const withMeta = await ensureMetadataRpc(multisigResult.request, vault.settings.network);
            const v7Request = await maybeInjectVaultV7MetadataHash(withMeta, adapter);
            const result = await signApprovalPayloadWithProxyRevalidation(
                v7Request,
                adapter,
                vault.settings.network,
                vaultProxyFor,
                freshRelsVault,
                proxySignerAddress,
                async () => {
                    if (multisigResult.callDataHex) {
                        await cacheMultisigCallData(
                            ctx,
                            vaultMultisigFor!.multisigAddress,
                            multisigResult.callDataHex,
                            vaultWriteCtx,
                        );
                    }
                    await cacheAnnouncedInnerCall(ctx, vaultMultisigFor, wrapResult.announceMetadata, vaultWriteCtx);
                },
                async () => {
                    if (wrapResult.announceMetadata && isMultisigCallDispatched(vaultMultisigFor)) {
                        try {
                            await persistAnnouncementFromApproval(
                                ctx,
                                vault.settings.network.rpcEndpoint,
                                wrapResult.announceMetadata,
                                vaultWriteCtx,
                            );
                        } catch (err) {
                            debug('[approval]', 'best-effort announcement persistence failed', errDetail(err));
                        }
                    }
                },
            );
            await adapter.recheck?.();
            return updateApprovalRequest(
                ctx,
                request.id,
                'approved',
                {
                    result: {
                        ...result,
                        id: signPayloadData.request.id,
                    },
                },
                {
                    requirePending: true,
                    clearWindowId: true,
                    beforeApprove: async () => {
                        await (adapter as SignerAdapter).recheck?.();
                    },
                },
            );
        });
    } catch (error) {
        debug('[controller-approval]', 'sign payload resolve failed', errDetail(error));
        if (isRegularProxyRevalidationError(error)) {
            return updateApprovalRequest(
                ctx,
                request.id,
                'error',
                { error: APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable },
                { requirePending: true, clearWindowId: true },
            );
        }
        if (request.kind === APPROVAL_KIND.sign_raw && error instanceof MessageAuthorityRequiredError) {
            // Setup is a separate fee-approved operation; the live raw request can continue afterwards.
            throw error;
        }
        if (error instanceof PermissionStorageError) {
            throw error;
        }
        if (shouldKeepApprovalPendingOnDeviceError(error)) {
            throw error;
        }
        const isRecoverableAuth =
            (error as { isAuthError?: boolean }).isAuthError === true ||
            !!(error as { lockedUntil?: number }).lockedUntil;
        if (isRecoverableAuth) {
            throw error;
        }
        // The user can fix these without leaving: import the controller, import a signatory. The
        // adapter throws before any tx operation starts, so nothing is left half-done. Keeping the
        // request pending lets the same window recover instead of forcing the dApp to resubmit.
        // Raw signing is excluded: its signer is the requested account itself, so no import can
        // ever unblock it, and a window left open would only promise a recovery that cannot come.
        if (
            request.kind === APPROVAL_KIND.sign_payload &&
            error instanceof Error &&
            isRecoverableSignerMissingError(error.message)
        ) {
            throw error;
        }
        const message =
            error instanceof Error
                ? ((error as Error & { i18nKey?: string }).i18nKey ?? error.message)
                : 'Approval failed.';
        return updateApprovalRequest(
            ctx,
            request.id,
            'error',
            {
                error: message,
            },
            { requirePending: true, clearWindowId: true },
        );
    }
}

/** Rejects a pending approval. */
export async function rejectRequest(
    ctx: ApprovalControllerContext,
    payload: ResolveRequestPayload,
): Promise<ApprovalRequestRecord> {
    ctx.requireInitialized();

    const requestId = assertString(payload.requestId, 'Request ID');
    const request = ctx.approvalRequests[requestId];

    if (!request) {
        throw new Error('Request not found or expired.');
    }

    ensureRequestActive(request);

    const windowId = request.approvalWindowId;
    const result = await updateApprovalRequest(
        ctx,
        request.id,
        'rejected',
        {
            error: 'User rejected request.',
        },
        { requirePending: true, clearWindowId: true },
    );

    if (windowId) {
        try {
            await closeApprovalWindow(windowId);
        } catch (error) {
            debug('[approval]', 'close rejected approval window failed', errDetail(error));
        }
    }

    return result;
}

const signRequestTimestamps = new Map<string, number[]>();

function isSignRateLimited(origin: string): boolean {
    const now = Date.now();
    const timestamps = signRequestTimestamps.get(origin) ?? [];
    const recent = timestamps.filter((t) => now - t < SIGN_RATE_LIMIT_WINDOW_MS);
    if (recent.length >= SIGN_RATE_LIMIT_MAX_REQUESTS) return true;
    recent.push(now);
    signRequestTimestamps.set(origin, recent);
    return false;
}

/**
 * Reject signing requests from origins that never called wallet_enable.
 * Both unlocked and locked requests use the effective fail-closed permission projection.
 * Returns null if the origin is allowed, or a rejection result otherwise.
 */
async function requireOriginAuthorized(ctx: ApprovalControllerContext, origin: string): Promise<PageRpcResult | null> {
    const effectiveAccounts = ctx.permissionState.getEffectiveAccounts(origin);
    return effectiveAccounts && effectiveAccounts.length > 0
        ? null
        : { status: 'rejected', error: 'Origin is not authorized. Call enable() first.' };
}

/**
 * Throws if `record.callDecodeStatus` is missing or indicates the call could not be
 * decoded. Fail-closed: `undefined` means enrichment never verified the call (e.g. the
 * chain was unreachable), so signing must refuse rather than proceed on an unverified
 * payload. Does not block sign_raw requests (no call data to decode).
 */
function assertCallVerified(record: ApprovalRequestRecord): void {
    if (record.kind !== APPROVAL_KIND.sign_payload) return;
    if (record.callDecodeStatus !== 'ok') {
        throw new Error(APPROVAL_ERROR_MESSAGES.callNotVerifiable);
    }
}

/** A runtime version as a site sends it: a number, its digits or its hex. */
function parseVersion(version: number | string | undefined): number {
    return Number(version ?? 0);
}

/**
 * Asserts that the dApp-provided specVersion/transactionVersion still matches the
 * live chain at the moment of signing, and the runtime that the call was read with.
 * Fail-closed: if the chain is unreachable we refuse to sign rather than skipping the
 * check. Only applies to sign_payload requests.
 */
async function assertRuntimeContextMatch(record: ApprovalRequestRecord, rpcEndpoint: string): Promise<void> {
    if (record.kind !== APPROVAL_KIND.sign_payload) return;
    let chain: ChainHandle;
    try {
        chain = await getChainHandle(rpcEndpoint);
    } catch (err) {
        debug('[approval]', 'getChainHandle failed in assertRuntimeContextMatch', errDetail(err));
        throw new Error(APPROVAL_ERROR_MESSAGES.callNotVerifiable);
    }
    const signData = record.data as SignPayloadRequestData;
    const dAppSpecVersion = parseVersion(signData.request.specVersion);
    const dAppTxVersion = parseVersion(signData.request.transactionVersion);
    if (
        chain.specVersion !== dAppSpecVersion ||
        chain.transactionVersion !== dAppTxVersion ||
        record.describedSpecVersion !== dAppSpecVersion
    ) {
        throw new Error(APPROVAL_ERROR_MESSAGES.runtimeContextChanged);
    }
}

/** Refuses a call that destroys a Pure Proxy holding more than the review showed, or that could not be read for it. */
async function assertLossWasShown(record: ApprovalRequestRecord, rpcEndpoint: string): Promise<void> {
    const { method } = (record.data as SignPayloadRequestData).request;
    await assertNothingLost(rpcEndpoint, method ?? '', record.destroyedHoldings);
}

/**
 * Top-level MEV carriers cannot take a wallet-added proxy, announce, or multisig
 * route: Subtensor recognizes shielded extrinsics only at the top level. Decode
 * the original bytes against this chain; never trust a cached UI description or
 * recursively classify calls the dApp already wrapped.
 */
async function assertMevCarrierRouteSupported(
    methodHex: string,
    proxyFor: ProxyForPayload | undefined,
    multisigFor: MultisigForPayload | undefined,
    rpcEndpoint: string,
): Promise<void> {
    if (!proxyFor && !multisigFor) return;
    let chain: ChainHandle;
    try {
        chain = await getChainHandle(rpcEndpoint);
    } catch (err) {
        debug('[approval]', 'getChainHandle failed in assertMevCarrierRouteSupported', errDetail(err));
        throw new Error(APPROVAL_ERROR_MESSAGES.callNotVerifiable);
    }
    const original = decodeCallInfo(chain, methodHex);
    if (original.status !== 'ok') {
        throw new Error(APPROVAL_ERROR_MESSAGES.callNotVerifiable);
    }
    if (
        original.info.section === stringCamelCase(PALLETS.MevShield) &&
        original.info.method === stringCamelCase(CALLS.MevShield.submit_encrypted)
    ) {
        throw new Error(APPROVAL_ERROR_MESSAGES.mevCarrierWrappingUnsupported);
    }
}

/**
 * Asserts that the final wrapped call (after proxy/multisig transformation) is still
 * decodable against the live chain metadata. Fail-closed: if the chain is unreachable
 * we refuse to sign rather than proceeding with an unverifiable payload.
 * Only called when the method hex actually changed (i.e. wrapping occurred).
 */
async function assertWrappedCallVerified(methodHex: string, rpcEndpoint: string): Promise<void> {
    let chain: ChainHandle;
    try {
        chain = await getChainHandle(rpcEndpoint);
    } catch (err) {
        debug('[approval]', 'getChainHandle failed in assertWrappedCallVerified', errDetail(err));
        throw new Error(APPROVAL_ERROR_MESSAGES.callNotVerifiable);
    }
    const result = decodeCallInfo(chain, methodHex);
    if (result.status !== 'ok') {
        throw new Error(APPROVAL_ERROR_MESSAGES.callNotVerifiable);
    }
}

/**
 * Whether signing this approval puts the wrapped call on chain immediately.
 *
 * The dApp approval path always submits a fresh `as_multi` without a timepoint, so it
 * can never be the final approval of an existing multisig operation. A multisig call
 * therefore dispatches only when a single signature already satisfies the threshold;
 * otherwise it merely opens a pending operation that the remaining signatories must
 * approve before any announcement exists on chain.
 */
function isMultisigCallDispatched(multisigFor: MultisigForPayload | undefined): boolean {
    return !multisigFor || multisigFor.threshold === 1;
}

/**
 * Caches the announced inner call under the multisig address so the announcement can be
 * recovered once the multisig operation finally dispatches. The multisig recovery path
 * looks the call up by the announced call hash, which is only reachable if the inner
 * call data was cached at announce time.
 */
async function cacheAnnouncedInnerCall(
    ctx: ApprovalControllerContext,
    multisigFor: MultisigForPayload | undefined,
    announceMetadata: AnnounceMetadata | undefined,
    writeCtx?: VaultWriteContext,
): Promise<void> {
    if (!multisigFor || !announceMetadata) return;
    await cacheMultisigCallData(ctx, multisigFor.multisigAddress, announceMetadata.callDataHex, writeCtx);
}

/**
 * Queues multisig call data for vault persistence after the next unlock. Locked device
 * bypass flows (Ledger/QR) have no unlock session, so both the wrapped multisig call and
 * the announced inner call are deferred instead of written to the vault at signing time.
 */
async function deferMultisigCallData(
    ctx: ApprovalControllerContext,
    multisigFor: MultisigForPayload | undefined,
    multisigCallDataHex: string | undefined,
    announceMetadata: AnnounceMetadata | undefined,
    genesisHash: string,
): Promise<void> {
    if (!multisigFor) return;
    if (multisigCallDataHex) {
        await ctx.enqueueDeferredMultisigCallData({
            multisigAddress: multisigFor.multisigAddress,
            innerCallHex: multisigCallDataHex,
            genesisHash,
        });
    }
    if (announceMetadata) {
        await ctx.enqueueDeferredMultisigCallData({
            multisigAddress: multisigFor.multisigAddress,
            innerCallHex: announceMetadata.callDataHex,
            genesisHash,
        });
    }
}

/**
 * Reject signing requests for accounts that the origin is not authorized to use.
 * Checks the logical account the dApp is requesting to sign with — not the internal
 * signer used behind a proxy or multisig, which does not require separate authorization.
 * Uses the live vault when unlocked, or the fail-closed permission cache when locked.
 */
function requireSignerAuthorized(
    ctx: ApprovalControllerContext,
    origin: string,
    address: string,
): PageRpcResult | null {
    if (ctx.vault.unlockedState) {
        return canOriginAccessAddress(ctx.vault.unlockedState, origin, address)
            ? null
            : { status: 'rejected', error: APPROVAL_ERROR_MESSAGES.accountNotAuthorized };
    }
    const effectiveAccounts = ctx.permissionState.getEffectiveAccounts(origin);
    const requestedId = canonicalizeAccountAddress(address);
    return requestedId && effectiveAccounts?.some((a) => canonicalizeAccountAddress(a.address) === requestedId)
        ? null
        : { status: 'rejected', error: APPROVAL_ERROR_MESSAGES.accountNotAuthorized };
}

/** Dispatches `wallet_*` RPC from the content script. */
export async function pageRpc(ctx: ApprovalControllerContext, envelope: PageRpcEnvelope): Promise<PageRpcResult> {
    ctx.requireInitialized();

    await ctx.cleanupApprovalRequests();

    if (!ctx.vault.hasVault) {
        return {
            status: 'error',
            error: 'Wallet vault is not initialized.',
        };
    }

    const origin = envelope.origin;

    if (envelope.method === 'wallet_enable') {
        const forceReauth =
            envelope.params && typeof envelope.params === 'object'
                ? Boolean((envelope.params as { forceReauth?: unknown }).forceReauth)
                : false;

        const effectiveAccounts = ctx.permissionState.getEffectiveAccounts(origin);

        if (!forceReauth && effectiveAccounts && effectiveAccounts.length > 0) {
            return {
                status: 'approved',
                result: effectiveAccounts,
            };
        }

        const appName =
            envelope.params && typeof envelope.params === 'object'
                ? String((envelope.params as { appName?: unknown }).appName ?? '')
                : undefined;

        let connectedAddresses: string[] | undefined;
        if (effectiveAccounts && effectiveAccounts.length > 0) {
            connectedAddresses = effectiveAccounts.map((account) => account.address);
        }

        const existingPending = findPendingConnectRequest(ctx, origin);
        if (existingPending) {
            if (existingPending.approvalWindowId != null) {
                void focusApprovalWindow(existingPending.approvalWindowId);
            }
            return toResolvedPageResult(existingPending);
        }

        const request = await createApprovalRequest(ctx, APPROVAL_KIND.connect, origin, {
            appName,
            connectedAddresses,
        });
        return toResolvedPageResult(request);
    }

    if (envelope.method === 'wallet_getAccounts') {
        const state = ctx.vault.unlockedState;

        const effectiveAccounts = ctx.permissionState.getEffectiveAccounts(origin);
        if (!state) {
            if (effectiveAccounts && effectiveAccounts.length > 0) {
                return {
                    status: 'approved',
                    result: effectiveAccounts,
                };
            }
            return {
                status: 'error',
                error: 'Wallet is locked.',
            };
        }

        if (!effectiveAccounts || effectiveAccounts.length === 0) {
            return {
                status: 'rejected',
                error: 'Origin is not authorized. Call enable() first.',
            };
        }

        return {
            status: 'approved',
            result: effectiveAccounts,
        };
    }

    // Block signing from sites that haven't gone through the connect (enable) flow.
    if (envelope.method === 'wallet_signRaw' || envelope.method === 'wallet_signPayload') {
        const denied = await requireOriginAuthorized(ctx, origin);
        if (denied) return denied;
    }

    if (
        (envelope.method === 'wallet_signRaw' || envelope.method === 'wallet_signPayload') &&
        isSignRateLimited(origin)
    ) {
        return { status: 'error', error: 'Too many signing requests. Try again later.' };
    }

    if (envelope.method === 'wallet_signRaw') {
        const requestPayload = parseSignRawRequest(envelope.params);
        const rawAccount = findAccountByAddress(
            ctx.vault.unlockedState?.accounts ?? [],
            requestPayload.address?.trim() ?? '',
        );
        const woRawAccount = rawAccount && isWatchOnly(rawAccount) ? rawAccount : undefined;
        if (woRawAccount) {
            return { status: 'error', error: APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign };
        }
        const rawAccountDenied = requireSignerAuthorized(ctx, origin, requestPayload.address);
        if (rawAccountDenied) return rawAccountDenied;
        const info = await resolveSignerInfoForRequest(ctx, origin, requestPayload.address);
        if (isPostQuantumProfile(rawAccount?.cryptoType ?? info?.cachedAccount?.type))
            return { status: 'error', error: SDK_PQ_MESSAGE_UNSUPPORTED };
        if (info?.signerKind === 'multisig') {
            return { status: 'error', error: 'Multisig accounts cannot sign raw messages.' };
        }
        if (info?.signerKind === 'watch_only') {
            return { status: 'error', error: APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign };
        }
        const request = await createApprovalRequest(ctx, APPROVAL_KIND.sign_raw, origin, {
            request: requestPayload,
            signerKind: info?.signerKind,
        });

        return toResolvedPageResult(request);
    }

    if (envelope.method === 'wallet_signPayload') {
        const requestPayload = parseSignPayloadRequest(envelope.params);
        const payloadAccount = findAccountByAddress(
            ctx.vault.unlockedState?.accounts ?? [],
            requestPayload.address?.trim() ?? '',
        );
        const woPayloadAccount = payloadAccount && isWatchOnly(payloadAccount) ? payloadAccount : undefined;
        if (woPayloadAccount) {
            return { status: 'error', error: APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign };
        }
        const payloadAccountDenied = requireSignerAuthorized(ctx, origin, requestPayload.address);
        if (payloadAccountDenied) return payloadAccountDenied;
        const info = await resolveSignerInfoForRequest(ctx, origin, requestPayload.address);
        if (info?.signerKind === 'watch_only') {
            return { status: 'error', error: APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign };
        }
        const request = await createApprovalRequest(ctx, APPROVAL_KIND.sign_payload, origin, {
            request: requestPayload,
            signerKind: info?.signerKind,
        });

        return toResolvedPageResult(request);
    }

    if (envelope.method === 'wallet_pollRequest') {
        const params = envelope.params as { requestId?: unknown } | undefined;
        const requestId = String(params?.requestId ?? '').trim();

        if (!requestId) {
            return {
                status: 'error',
                error: 'requestId is required.',
            };
        }

        const request = ctx.approvalRequests[requestId];

        if (!request) {
            return {
                status: 'error',
                error: 'Request not found or expired.',
            };
        }

        if (request.origin !== origin) {
            return {
                status: 'error',
                error: 'Request not found or expired.',
            };
        }

        if (request.status === 'pending' && request.expiresAt <= Date.now()) {
            const expired = await updateApprovalRequest(
                ctx,
                request.id,
                'error',
                {
                    error: DAPP_REQUEST_EXPIRED_ERROR,
                },
                { requirePending: true, clearWindowId: true },
            );
            return toResolvedPageResult(expired);
        }

        return toResolvedPageResult(request);
    }

    if (envelope.method === 'wallet_notify_tx_submitted') {
        const result = await ctx.notifyTxSubmitted(origin, envelope.params);
        return {
            status: 'approved',
            result,
        };
    }

    if (envelope.method === 'wallet_disconnect') {
        const state = ctx.vault.unlockedState;
        if (!state) {
            return { status: 'error', error: 'WALLET_LOCKED' };
        }

        if (isOriginAllowed(state, origin)) {
            await ctx.permissionCoordinator.mutate((vault) => {
                const patched = revokeOrigin(vault, origin);
                return { patched, result: undefined };
            });
        }

        return { status: 'approved', result: true };
    }

    if (envelope.method === 'wallet_disconnectAccounts') {
        const state = ctx.vault.unlockedState;
        if (!state) {
            return { status: 'error', error: 'WALLET_LOCKED' };
        }

        const params = envelope.params as { addresses?: unknown } | undefined;
        const rawAddresses = Array.isArray(params?.addresses) ? (params!.addresses as string[]) : [];
        const addressesToRemove = new Set<NonNullable<ReturnType<typeof canonicalizeAccountAddress>>>();
        let invalidSelection = false;
        for (const address of rawAddresses) {
            if (typeof address !== 'string') {
                invalidSelection = true;
                break;
            }
            const identity = resolveAccountIdentity(address, state.accounts);
            if (identity.status === 'invalid' || identity.status === 'ambiguous') {
                invalidSelection = true;
                break;
            }
            const accountId = canonicalizeAccountAddress(address);
            if (!accountId) {
                invalidSelection = true;
                break;
            }
            addressesToRemove.add(accountId);
        }

        if (invalidSelection || addressesToRemove.size === 0 || addressesToRemove.size !== rawAddresses.length) {
            return { status: 'error', error: 'addresses array is required and must not be empty.' };
        }

        if (!isOriginAllowed(state, origin)) {
            return { status: 'approved', result: true };
        }

        // Subtracted from what the vault holds at its turn: two calls at once must not restore each other's account.
        await ctx.permissionCoordinator.mutate((vault) => {
            const currentIds = getAllowedAccountIdsForOrigin(vault, origin);
            const accountsById = new Map(vault.accounts.map((a) => [a.id, a]));
            const remainingIds = currentIds.filter((id) => {
                const acc = accountsById.get(id);
                const accountId = acc ? canonicalizeAccountAddress(acc.address) : null;
                return accountId !== null && !addressesToRemove.has(accountId);
            });
            if (remainingIds.length === currentIds.length) return { patched: vault, result: undefined };
            const patched =
                remainingIds.length === 0
                    ? revokeOrigin(vault, origin)
                    : allowOriginForAccountIds(vault, origin, remainingIds);
            return { patched, result: undefined };
        });

        return { status: 'approved', result: true };
    }

    return {
        status: 'error',
        error: `Unsupported method: ${envelope.method}`,
    };
}

function assertRawApprovalNetwork(data: SignRawRequestData, network: NetworkConfig): void {
    if (
        !data.verificationContext ||
        data.verificationContext.genesisHash.toLowerCase() !== network.genesisHash.toLowerCase() ||
        data.verificationContext.rpcEndpoint !== network.rpcEndpoint
    )
        throw Object.assign(new Error('Network changed. Request a new message approval.'), {
            i18nKey: 'accounts:messageAuthority.changed',
        });
}
