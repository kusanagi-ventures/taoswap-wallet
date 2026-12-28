import { verifyRecipientRegistration } from '../chain/recipient-registration';
/**
 * Background controller: tx ops RPC handlers and helpers.
 */
import { withPinnedChainHandle } from '../chain';
import { DEFAULT_ERA_PERIOD } from '../chain/consts';
import { orderAbsent, orderRan } from '../chain/open-orders';
import { verifyInnerTransaction, scanRecentBlocks, type InnerTxVerifyResult } from '../mev-verify';
import { debug, errDetail } from '../../shared/logger';
import { pruneBlockedPlanTracking } from './approval';
import type { ControllerContext, TxOperationInit, TxOperationPatch } from './context';
import { assertString } from '../../shared/guards';
import {
    INNER_ERA_PERIOD,
    INNER_TX_SCAN_BLOCKS,
    RESOLVED_REQUEST_TTL_MS,
    SESSION_KEYS,
    TX_INCLUSION_TIMEOUT_MS,
    TX_NOTIFY_RATE_LIMIT_MAX_EVENTS,
    TX_NOTIFY_RATE_LIMIT_WINDOW_MS,
    TX_OPERATION_PENDING_TTL_MS,
    TX_OPERATION_RESOLVED_TTL_MS,
} from '../../shared/constants';
import { signerBehaviorByKind } from '../../shared/signer-behavior';
import type { TxLifecycleEvent } from '../signing';
import type { TranslatableString } from '../../shared/translatable';
import type { TxProgressMessages } from '../../shared/tx-messages';
import {
    DAPP_NOTIFY_MESSAGES,
    INNER_NOT_INCLUDED_ERROR,
    NOTHING_SENT,
    SIGN_REQUEST_MESSAGES,
    SILENT_NETWORK_ERROR,
    TX_STATUS_KEYS,
} from '../../shared/tx-messages';
import type {
    ApprovalRequestRecord,
    PopupState,
    TxOperationPhase,
    TxOperationStatus,
    TxSignerKind,
    WalletNotifyTxSubmittedParams,
} from '../../shared/types';
import { isTerminalTxOperationPhase, KIND } from '../../shared/types';
import { canonicalizeAccountAddress } from '../permissions/identity';
import type { PermissionStateStore } from '../permissions/store';
import type { ApprovalRequestStore } from '../approval-request-store';
import { createId } from '../../shared/utils';
import { setSessionStorageValue } from '../../platform/storage';
import type { GetTxOperationStatusPayload } from '../../shared/messages';

type ApprovalMap = Record<string, ApprovalRequestRecord>;
type TxOperationMap = Record<string, TxOperationStatus>;

/**
 * Execution route of a transaction. Determines the exact set of lifecycle
 * phases the chain layer emits, which drives the progress bar step count.
 */
export type TxProgressRoute = 'standard' | 'mevOnchain' | 'mevRelay' | 'wrapperRetry';

/**
 * Single source of truth: lifecycle phases actually emitted per route.
 * Verified against the emitters in `signing/engine-papi.ts` and
 * `controller/mev-utils.ts` — see the correspondence tests.
 */
export const ROUTE_STEP_PHASES: Record<TxProgressRoute, readonly TxLifecycleEvent['phase'][]> = {
    standard: ['signing', 'submitting', 'ready', 'broadcast', 'in_block_unverified', 'in_block'],
    mevOnchain: [
        'signing_inner',
        'encrypting',
        'signing_wrapper',
        'submitting_encrypted',
        'ready',
        'broadcast',
        'in_block_unverified',
        'verifying_inner',
    ],
    mevRelay: ['signing', 'encrypting', 'submitting_encrypted', 'verifying_inner'],
    wrapperRetry: [
        'signing_wrapper',
        'submitting_encrypted',
        'ready',
        'broadcast',
        'in_block_unverified',
        'verifying_inner',
    ],
};

export interface TxOpsControllerContext extends ControllerContext {
    readonly permissionState: PermissionStateStore;
    readonly approvalStore: ApprovalRequestStore;
    approvalRequests: ApprovalMap;
    txOperations: TxOperationMap;
    txOperationByRequestId: Record<string, string>;
    txOperationByTxHash: Record<string, string>;
    txNotifyEventsByOrigin: Record<string, number[]>;
    lastCleanupAt: number;
    lastTxOperationCleanupAt: number;
    runTxOperationExclusive<R>(operation: () => Promise<R>): Promise<R>;
}

const verificationRefreshes = new WeakMap<TxOpsControllerContext, Map<string, Promise<TxOperationStatus | null>>>();

const CLEANUP_THROTTLE_MS = 5_000;

/** Sorts approval records by `createdAt` ascending. */
export function sortByCreatedAtAsc(records: ApprovalRequestRecord[]): ApprovalRequestRecord[] {
    return [...records].sort((a, b) => a.createdAt - b.createdAt);
}

/** Rebuilds `txOperationByRequestId` from stored ops. */
export function rebuildTxOperationIndex(ctx: TxOpsControllerContext): void {
    const nextByRequestId: Record<string, string> = {};
    const nextByTxHash: Record<string, string> = {};
    for (const operation of Object.values(ctx.txOperations)) {
        if (operation.requestId) {
            nextByRequestId[operation.requestId] = operation.operationId;
        }
        if (operation.txHash) {
            nextByTxHash[operation.txHash.toLowerCase()] = operation.operationId;
        }
    }
    ctx.txOperationByRequestId = nextByRequestId;
    ctx.txOperationByTxHash = nextByTxHash;
}

/** Drops stale or expired approval records. */
export async function cleanupApprovalRequests(
    ctx: TxOpsControllerContext,
    now = Date.now(),
    force = false,
): Promise<void> {
    if (!force && now - ctx.lastCleanupAt < CLEANUP_THROTTLE_MS) return;
    ctx.lastCleanupAt = now;

    await ctx.approvalStore.update((current) => {
        const next: ApprovalMap = {};

        for (const record of Object.values(current)) {
            if (record.status === 'pending') {
                if (record.expiresAt > now) {
                    next[record.id] = record;
                }
                continue;
            }

            const isRecentResolved = now - record.updatedAt <= RESOLVED_REQUEST_TTL_MS;
            if (isRecentResolved) {
                next[record.id] = record;
            }
        }

        pruneBlockedPlanTracking(new Set(Object.keys(next)));
        return { next, result: undefined };
    });
}

/**
 * An order asked for in the wallet itself that no window was told the end of. One to be signed by phone waits for the window
 * that shows its code, and ends with it.
 */
function isUnseen({ askedAt, isSeen, signerKind, txHash }: TxOperationStatus): boolean {
    return Boolean(askedAt && !isSeen && (txHash || signerKind !== KIND.qr_signer));
}

/** Drops stale or finished tx-operation rows, once a window was told how an order ended. */
export async function cleanupTxOperations(ctx: TxOpsControllerContext, now = Date.now(), force = false): Promise<void> {
    await ctx.runTxOperationExclusive(async () => {
        if (!force && now - ctx.lastTxOperationCleanupAt < CLEANUP_THROTTLE_MS) return;
        ctx.lastTxOperationCleanupAt = now;

        const next: TxOperationMap = {};

        for (const operation of Object.values(ctx.txOperations)) {
            if (isUnseen(operation)) {
                next[operation.operationId] = operation;
                continue;
            }
            if (isTerminalTxOperationPhase(operation.phase)) {
                const isRecentResolved = now - operation.updatedAt <= TX_OPERATION_RESOLVED_TTL_MS;
                if (isRecentResolved) {
                    next[operation.operationId] = operation;
                }
                continue;
            }

            const isStalePending = now - operation.updatedAt > TX_OPERATION_PENDING_TTL_MS;
            if (!isStalePending) {
                next[operation.operationId] = operation;
            }
        }

        await setSessionStorageValue(SESSION_KEYS.txOperations, next);
        ctx.txOperations = next;
        rebuildTxOperationIndex(ctx);
    });
}

function buildTxOperation(params: TxOperationInit): TxOperationStatus {
    const now = Date.now();
    return {
        operationId: createId('txop'),
        kind: params.kind,
        signerKind: params.signerKind,
        requestId: params.requestId,
        phase: params.phase,
        askedAt: params.askedAt,
        summary: params.summary,
        deadlineAt: params.deadlineAt,
        message: params.message,
        createdAt: now,
        updatedAt: now,
    };
}

async function persistCreatedTxOperation(
    ctx: TxOpsControllerContext,
    operation: TxOperationStatus,
): Promise<TxOperationStatus> {
    const nextOperations = {
        ...ctx.txOperations,
        [operation.operationId]: operation,
    };
    await setSessionStorageValue(SESSION_KEYS.txOperations, nextOperations);
    ctx.txOperations = nextOperations;
    rebuildTxOperationIndex(ctx);
    return operation;
}

/** Registers a new in-flight tx for UI progress. */
export async function createTxOperation(
    ctx: TxOpsControllerContext,
    params: TxOperationInit,
    initialPatch: TxOperationPatch = {},
): Promise<TxOperationStatus> {
    return ctx.runTxOperationExclusive(() =>
        persistCreatedTxOperation(ctx, {
            ...buildTxOperation(params),
            ...initialPatch,
        }),
    );
}

/** What ended an operation, by what its record knows: an order that was dropped before it was sent has sent nothing. */
function endedBy({ txHash, dispatchOutcome, blockHash }: TxOperationStatus, error: string): string {
    const isSent = blockHash || (txHash && dispatchOutcome !== 'failure');
    return (!isSent && NOTHING_SENT.get(error)) || error;
}

/** Patches phase, hash, or errors on a tx operation. */
export async function updateTxOperation(
    ctx: TxOpsControllerContext,
    operationId: string,
    patch: TxOperationPatch,
): Promise<TxOperationStatus | null> {
    return ctx.runTxOperationExclusive(async () => {
        const existing = ctx.txOperations[operationId];
        if (!existing) return null;

        const next: TxOperationStatus = {
            ...existing,
            ...patch,
            ...(patch.error ? { error: endedBy(existing, patch.error) } : {}),
            // In a block, or sent and not heard of since: neither has failed.
            ...(patch.finalizationStatus === 'failed' &&
            existing.dispatchOutcome &&
            (existing.blockHash || existing.dispatchOutcome === 'unknown')
                ? { finalizationStatus: existing.finalizationStatus }
                : {}),
            updatedAt: Date.now(),
        };
        const nextOperations = {
            ...ctx.txOperations,
            [operationId]: next,
        };
        await setSessionStorageValue(SESSION_KEYS.txOperations, nextOperations);
        ctx.txOperations = nextOperations;
        rebuildTxOperationIndex(ctx);
        return next;
    });
}

/** The orders that a window opened now is to be told of, the last one first. */
export function unseenOrders(operations: TxOperationMap): PopupState['unseenOrders'] {
    return Object.values(operations)
        .filter(isUnseen)
        .map(({ operationId, askedAt }) => ({ operationId, askedAt: askedAt! }))
        .sort((a, b) => b.askedAt - a.askedAt);
}

/** A window is told how an order ended. An unknown outcome is told again for as long as a record is kept. */
export async function markSeen(ctx: TxOpsControllerContext, operation: TxOperationStatus): Promise<void> {
    const { operationId, phase, dispatchOutcome, updatedAt } = operation;
    if (!isUnseen(operation) || !isTerminalTxOperationPhase(phase)) return;
    if (dispatchOutcome === 'unknown' && Date.now() - updatedAt <= TX_OPERATION_RESOLVED_TTL_MS) return;
    await updateTxOperation(ctx, operationId, { isSeen: true });
}

/** Ends the orders that a former worker left open: they go no further, and one that may have been sent says so. */
export async function endFormerOrders(ctx: TxOpsControllerContext): Promise<void> {
    for (const { operationId, askedAt, phase, dispatchOutcome } of Object.values(ctx.txOperations)) {
        if (!askedAt || isTerminalTxOperationPhase(phase)) continue;
        const error =
            dispatchOutcome === 'unknown' ? 'accounts:messageAuthority.verificationUnknown' : SILENT_NETWORK_ERROR;
        await updateTxOperation(ctx, operationId, {
            deadlineAt: undefined,
            ...(dispatchOutcome === 'success'
                ? { phase: 'done', message: TX_STATUS_KEYS.inBlock }
                : { phase: 'error', error }),
        });
    }
}

function consumeNotifyRateLimit(ctx: TxOpsControllerContext, origin: string): void {
    const now = Date.now();
    const next = (ctx.txNotifyEventsByOrigin[origin] ?? []).filter((ts) => now - ts <= TX_NOTIFY_RATE_LIMIT_WINDOW_MS);
    if (next.length >= TX_NOTIFY_RATE_LIMIT_MAX_EVENTS) {
        throw new Error('Too many tx notifications for this origin. Retry later.');
    }
    next.push(now);
    ctx.txNotifyEventsByOrigin[origin] = next;
}

function parseNotifyPayload(raw: unknown): WalletNotifyTxSubmittedParams {
    if (!raw || typeof raw !== 'object') {
        throw new Error('notify payload is required.');
    }
    const candidate = raw as Record<string, unknown>;
    const txHash = assertString(candidate.txHash, 'txHash').toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(txHash)) {
        throw new Error('txHash must be a 32-byte hex string.');
    }
    const phaseRaw = String(candidate.phase ?? '').trim();
    const phase = phaseRaw as WalletNotifyTxSubmittedParams['phase'];
    if (phase !== 'submitted' && phase !== 'in_block' && phase !== 'finalized') {
        throw new Error('phase must be one of: submitted, in_block, finalized.');
    }
    const address = candidate.address == null ? undefined : assertString(candidate.address, 'address');
    const kindRaw = String(candidate.kind ?? '').trim();
    const kind = kindRaw === 'transfer' || kindRaw === 'staking' || kindRaw === 'other' ? kindRaw : undefined;
    return {
        txHash,
        phase,
        ...(address ? { address } : {}),
        ...(kind ? { kind } : {}),
    };
}

/** Forwards tx lifecycle to the dApp origin (rate-limited). */
export async function notifyTxSubmitted(
    ctx: TxOpsControllerContext,
    origin: string,
    rawPayload: unknown,
): Promise<{ accepted: boolean; operationId: string }> {
    ctx.requireInitialized();
    const state = ctx.vault.unlockedState;
    if (!state) {
        throw new Error('Wallet is locked.');
    }
    const effectiveAccounts = ctx.permissionState.getEffectiveAccounts(origin);
    if (!effectiveAccounts || effectiveAccounts.length === 0) {
        throw new Error('Origin is not authorized. Call enable() first.');
    }
    const payload = parseNotifyPayload(rawPayload);
    if (payload.address) {
        const requestedAccountId = canonicalizeAccountAddress(payload.address);
        const hasAccess =
            requestedAccountId !== null &&
            effectiveAccounts.some((account) => canonicalizeAccountAddress(account.address) === requestedAccountId);
        if (!hasAccess) throw new Error('Origin does not have access to the provided address.');
    }
    consumeNotifyRateLimit(ctx, origin);

    const existingId = ctx.txOperationByTxHash[payload.txHash];
    const existing = existingId ? ctx.txOperations[existingId] : undefined;
    const patchBase: Partial<TxOperationStatus> = {
        txHash: payload.txHash,
        blockHash: undefined,
        blockNumber: undefined,
    };

    if (!existing) {
        const created = await createTxOperation(
            ctx,
            {
                kind: 'approval',
                signerKind: KIND.software,
                phase:
                    payload.phase === 'finalized' ? 'done' : payload.phase === 'in_block' ? 'in_block' : 'submitting',
                deadlineAt: undefined,
                message:
                    payload.phase === 'finalized'
                        ? DAPP_NOTIFY_MESSAGES.finalized
                        : payload.phase === 'in_block'
                          ? DAPP_NOTIFY_MESSAGES.inBlock
                          : DAPP_NOTIFY_MESSAGES.submitted,
            },
            {
                ...patchBase,
                finalizationStatus: payload.phase,
                error: undefined,
            },
        );
        return { accepted: true, operationId: created.operationId };
    }

    const phase: TxOperationPhase =
        payload.phase === 'finalized' ? 'done' : payload.phase === 'in_block' ? 'in_block' : 'submitting';
    const message =
        payload.phase === 'finalized'
            ? DAPP_NOTIFY_MESSAGES.finalized
            : payload.phase === 'in_block'
              ? DAPP_NOTIFY_MESSAGES.inBlock
              : DAPP_NOTIFY_MESSAGES.submitted;
    const updated = await updateTxOperation(ctx, existing.operationId, {
        phase,
        deadlineAt: undefined,
        message,
        txHash: payload.txHash,
        finalizationStatus: payload.phase,
        error: undefined,
    });
    return { accepted: true, operationId: updated?.operationId ?? existing.operationId };
}

/** Links an approval request to a tx operation if missing. */
export async function ensureRequestTxOperation(
    ctx: TxOpsControllerContext,
    requestId: string,
    signerKind: TxSignerKind,
): Promise<TxOperationStatus> {
    const behavior = signerBehaviorByKind(signerKind);
    const phase: TxOperationPhase = behavior.initialPhase;
    const message = SIGN_REQUEST_MESSAGES[signerKind] ?? SIGN_REQUEST_MESSAGES.software;

    return ctx.runTxOperationExclusive(async () => {
        const existingId = ctx.txOperationByRequestId[requestId];
        if (existingId) {
            const existing = ctx.txOperations[existingId];
            if (existing && !isTerminalTxOperationPhase(existing.phase)) {
                const now = Date.now();
                const signingTimeoutMs = behavior.signingTimeoutMs;
                const refreshed: TxOperationStatus = {
                    ...existing,
                    signerKind,
                    phase,
                    deadlineAt: now + signingTimeoutMs,
                    message,
                    error: undefined,
                    txHash: undefined,
                    finalizationStatus: undefined,
                    blockHash: undefined,
                    blockNumber: undefined,
                    updatedAt: now,
                };
                const nextOperations = {
                    ...ctx.txOperations,
                    [existing.operationId]: refreshed,
                };
                await setSessionStorageValue(SESSION_KEYS.txOperations, nextOperations);
                ctx.txOperations = nextOperations;
                rebuildTxOperationIndex(ctx);
                return refreshed;
            }
        }

        return persistCreatedTxOperation(
            ctx,
            buildTxOperation({
                kind: 'approval',
                signerKind,
                requestId,
                phase,
                deadlineAt: Date.now() + behavior.signingTimeoutMs,
                message,
            }),
        );
    });
}

/** Looks up a tx op by its approval `requestId`. */
export function getTxOperationByRequestId(ctx: TxOpsControllerContext, requestId: string): TxOperationStatus | null {
    const operationId = ctx.txOperationByRequestId[requestId];
    if (!operationId) return null;
    return ctx.txOperations[operationId] ?? null;
}

/** Returns one tx op for the popup status banner. */
export async function getTxOperationStatus(
    ctx: TxOpsControllerContext,
    payload: GetTxOperationStatusPayload,
): Promise<TxOperationStatus | null> {
    ctx.requireInitialized();
    await cleanupTxOperations(ctx);

    const operationId = String(payload.operationId ?? '').trim();
    const requestId = String(payload.requestId ?? '').trim();
    const operation = operationId
        ? ctx.txOperations[operationId]
        : requestId
          ? getTxOperationByRequestId(ctx, requestId)
          : null;
    if (!operation || payload.refresh !== true) return operation ?? null;
    // Old records remain readable, but have no authority to select a network.
    if (!operation.verificationContext || !operation.txHash) return operation;
    let inflight = verificationRefreshes.get(ctx);
    if (!inflight) {
        inflight = new Map();
        verificationRefreshes.set(ctx, inflight);
    }
    const current = inflight.get(operation.operationId);
    if (current) return current;
    const refresh = (async () => {
        try {
            const { genesisHash, rpcEndpoint } = operation.verificationContext!;
            let registrationMessage: TranslatableString | undefined;
            const result = await withPinnedChainHandle(rpcEndpoint, genesisHash, operation.blockHash, async (chain) => {
                const receipt = operation.blockHash
                    ? await verifyInnerTransaction(chain, operation.blockHash, operation.txHash!, true)
                    : undefined;
                const window = operation.submissionWindow;
                // Session receipts are untrusted input. Malformed windows must never expand a scan.
                if (
                    window &&
                    (!Number.isSafeInteger(window.fromBlock) ||
                        !Number.isSafeInteger(window.toBlock) ||
                        window.fromBlock < 0 ||
                        window.toBlock < window.fromBlock ||
                        window.toBlock - window.fromBlock >= DEFAULT_ERA_PERIOD)
                ) {
                    throw new Error('Invalid submission search window');
                }
                const outer = receipt?.found
                    ? receipt
                    : window
                      ? await scanRecentBlocks(
                            chain,
                            operation.txHash!,
                            window.toBlock - window.fromBlock,
                            true,
                            window.toBlock,
                            window.fromBlock,
                        )
                      : await scanRecentBlocks(chain, operation.txHash!, INNER_TX_SCAN_BLOCKS, true);
                await orderRan(chain, operation.txHash!, outer);
                if (operation.registration !== undefined && outer.dispatchOutcome === 'success')
                    registrationMessage = await verifyRecipientRegistration(
                        chain,
                        { genesisHash, rpcEndpoint },
                        operation.registration,
                        outer,
                    );
                if (
                    outer.dispatchOutcome !== 'success' ||
                    !operation.innerTxHash ||
                    operation.innerTxHash === operation.txHash
                )
                    return outer;
                // The saved block belongs to the envelope, signed after what it opens on: read from it on for the era
                // of the latter, even when this explicit retry happens long after the MV3 worker restarted.
                const first = outer.blockNumber === undefined ? undefined : Number(outer.blockNumber);
                const blocks = INNER_ERA_PERIOD - 1;
                const last = first === undefined ? undefined : first + blocks;
                const found = await scanRecentBlocks(chain, operation.innerTxHash, blocks, true, last, first);
                const isAbsent = first !== undefined && !found.found && !found.error;
                const inner: InnerTxVerifyResult = isAbsent
                    ? { ...found, dispatchOutcome: 'failure', error: INNER_NOT_INCLUDED_ERROR }
                    : found;
                if (isAbsent) void orderAbsent(operation.innerTxHash);
                else await orderRan(chain, operation.innerTxHash, found);
                return {
                    ...outer,
                    success: inner.success,
                    dispatchOutcome: inner.dispatchOutcome ?? 'unknown',
                    error: inner.error,
                };
            });
            const outcome = result.dispatchOutcome ?? 'unknown';
            return await updateTxOperation(ctx, operation.operationId, {
                phase: outcome === 'success' ? 'done' : 'error',
                ...(outcome === 'success'
                    ? { message: registrationMessage ?? 'accounts:messageAuthority.verifiedSuccess' }
                    : {}),
                dispatchOutcome: outcome,
                deadlineAt: undefined,
                ...(result.blockHash
                    ? { blockHash: result.blockHash, blockNumber: result.blockNumber, finalizationStatus: 'finalized' }
                    : {}),
                error:
                    outcome === 'success'
                        ? undefined
                        : (result.error ?? operation.error ?? 'accounts:messageAuthority.verificationUnknown'),
            });
        } catch (error) {
            debug('[tx-ops]', 'verification-only refresh failed', errDetail(error));
            return await updateTxOperation(ctx, operation.operationId, {
                phase: 'error',
                dispatchOutcome: 'unknown',
                deadlineAt: undefined,
                error: operation.error ?? 'accounts:messageAuthority.verificationUnknown',
            });
        } finally {
            inflight!.delete(operation.operationId);
        }
    })();
    inflight.set(operation.operationId, refresh);
    return refresh;
}

/** Factory for signing/submit progress updates on a tx op. */
export function buildProgressCallback(
    ctx: ControllerContext,
    operationId: string,
    msgs: TxProgressMessages,
    wrapperSignerKind?: TxSignerKind,
    wrapperSigningTimeoutMs?: number,
    route: TxProgressRoute = 'standard',
): (event: TxLifecycleEvent) => Promise<void> {
    const stepPhases = ROUTE_STEP_PHASES[route];
    // Re-invocation for the same operation (two-step setup, wrapper retry)
    // starts a new leg: restart the step counter along with the total.
    void ctx.updateTxOperation(operationId, { totalSteps: stepPhases.length, stepsDone: 0 });
    const seenSteps = new Set<TxLifecycleEvent['phase']>();
    const isDeviceWrapper = wrapperSignerKind === 'ledger' || wrapperSignerKind === 'qr_signer';
    const STATUS_SEQ: Record<string, number> = { ready: 1, broadcast: 2, in_block_unverified: 3 };
    let lastStatusSeq = 0;

    /** Counts each route phase once; returns a patch fragment for the update. */
    const stepPatch = (phase: TxLifecycleEvent['phase']): { stepsDone?: number } => {
        if (!stepPhases.includes(phase) || seenSteps.has(phase)) return {};
        seenSteps.add(phase);
        return { stepsDone: seenSteps.size };
    };

    return async (event) => {
        if (event.verificationContext || event.submissionWindow || event.dispatchOutcome || event.innerTxHash) {
            await ctx.updateTxOperation(operationId, {
                ...(event.verificationContext ? { verificationContext: event.verificationContext } : {}),
                ...(event.submissionWindow ? { submissionWindow: event.submissionWindow } : {}),
                ...(event.dispatchOutcome ? { dispatchOutcome: event.dispatchOutcome } : {}),
                ...(event.txHash ? { txHash: event.txHash } : {}),
                ...(event.innerTxHash ? { innerTxHash: event.innerTxHash, viaMevShield: true } : {}),
                ...(event.blockHash
                    ? { blockHash: event.blockHash, blockNumber: event.blockNumber, finalizationStatus: 'in_block' }
                    : {}),
            });
        }
        if (event.phase === 'ready' || event.phase === 'broadcast' || event.phase === 'in_block_unverified') {
            const progress = stepPatch(event.phase);
            const seq = STATUS_SEQ[event.phase] ?? 0;
            if (seq <= lastStatusSeq) {
                if (progress.stepsDone != null) await ctx.updateTxOperation(operationId, progress);
                return;
            }
            lastStatusSeq = seq;
            const message =
                event.phase === 'ready'
                    ? (msgs.ready ?? msgs.submitting)
                    : event.phase === 'broadcast'
                      ? (msgs.broadcast ?? msgs.submitting)
                      : (msgs.inBlockUnverified ?? msgs.submitting);
            await ctx.updateTxOperation(operationId, {
                phase: 'submitting',
                message,
                ...progress,
            });
            return;
        }
        if (event.phase === 'signing') {
            await ctx.updateTxOperation(operationId, {
                phase: 'signing',
                message: (event.isLedger && msgs.signingLedger) || msgs.signing,
                signingTarget: 'main',
                ...(event.deadlineAt ? { deadlineAt: event.deadlineAt } : {}),
                ...stepPatch(event.phase),
            });
            return;
        }
        if (event.phase === 'submitting') {
            await ctx.updateTxOperation(operationId, {
                phase: 'submitting',
                message: msgs.submitting,
                deadlineAt: Date.now() + TX_INCLUSION_TIMEOUT_MS,
                txHash: event.txHash,
                finalizationStatus: 'submitted',
                ...stepPatch(event.phase),
            });
            return;
        }
        if (event.phase === 'in_block' && msgs.inBlock) {
            await ctx.updateTxOperation(operationId, {
                phase: 'in_block',
                message: msgs.inBlock,
                deadlineAt: undefined,
                txHash: event.txHash,
                finalizationStatus: 'in_block',
                blockHash: event.blockHash,
                blockNumber: event.blockNumber,
                ...stepPatch(event.phase),
            });
            return;
        }
        if (event.phase === 'signing_inner' && msgs.signingInner) {
            await ctx.updateTxOperation(operationId, {
                phase: 'signing',
                message: (event.isLedger && msgs.signingLedger) || msgs.signingInner,
                signingTarget: 'main',
                ...(event.deadlineAt ? { deadlineAt: event.deadlineAt } : {}),
                ...stepPatch(event.phase),
            });
            return;
        }
        if (event.phase === 'encrypting' && msgs.encrypting) {
            await ctx.updateTxOperation(operationId, {
                phase: 'signing',
                message: msgs.encrypting,
                signingTarget: 'main',
                ...stepPatch(event.phase),
            });
            return;
        }
        if (event.phase === 'signing_wrapper') {
            await ctx.updateTxOperation(operationId, {
                phase: isDeviceWrapper ? 'waiting_user' : 'signing',
                message:
                    isDeviceWrapper && msgs.signingWrapperDevice
                        ? msgs.signingWrapperDevice
                        : (msgs.signingWrapper ?? msgs.signing),
                signingTarget: 'relay',
                deadlineAt:
                    isDeviceWrapper && wrapperSigningTimeoutMs ? Date.now() + wrapperSigningTimeoutMs : undefined,
                ...stepPatch(event.phase),
            });
            return;
        }
        if (event.phase === 'submitting_encrypted') {
            await ctx.updateTxOperation(operationId, {
                phase: 'submitting',
                message: msgs.submittingEncrypted ?? msgs.submitting,
                deadlineAt: Date.now() + TX_INCLUSION_TIMEOUT_MS,
                txHash: event.txHash,
                finalizationStatus: 'submitted',
                signingTarget: 'relay',
                ...stepPatch(event.phase),
            });
            return;
        }
        if (event.phase === 'verifying_inner' && msgs.verifyingInner) {
            await ctx.updateTxOperation(operationId, {
                phase: 'submitting',
                message: msgs.verifyingInner,
                signingTarget: 'main',
                deadlineAt: Date.now() + INNER_ERA_PERIOD * ctx.blockTimeSeconds * 1000,
                ...stepPatch(event.phase),
            });
            return;
        }
    };
}
