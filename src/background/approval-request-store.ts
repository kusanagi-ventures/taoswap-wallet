import { setSessionStorageValue, setSessionStorageValues } from '../platform/storage';
import { closeApprovalWindow } from '../platform/windows';
import { DAPP_REQUEST_EXPIRED_ERROR, SESSION_KEYS } from '../shared/constants';
import type { ApprovalRequestRecord, TxOperationStatus } from '../shared/types';
import { APPROVAL_KIND } from '../shared/types';
import { debug, errDetail } from '../shared/logger';
import type { QrSignerAdapter } from './qr-signer/adapter';
import type { PermissionApprovalFinalizer } from './permissions/coordinator';
import type { PendingPermissionMutationV1 } from './permissions/model';
import { canonicalizeAccountAddress, isCanonicalAccountId } from './permissions/identity';
import { SerialTaskQueue } from './concurrency';

type ApprovalMap = Record<string, ApprovalRequestRecord>;

export function normalizePersistedApprovalRequests(records: ApprovalMap): ApprovalMap {
    let changed = false;
    const normalized: ApprovalMap = {};
    for (const [id, record] of Object.entries(records)) {
        if (
            record.status !== 'pending' ||
            (record.kind !== APPROVAL_KIND.sign_raw && record.kind !== APPROVAL_KIND.sign_payload) ||
            isCanonicalAccountId(record.logicalAccountId)
        ) {
            normalized[id] = record;
            continue;
        }
        const address = (record.data as { request?: { address?: unknown } }).request?.address;
        const logicalAccountId = typeof address === 'string' ? canonicalizeAccountAddress(address) : null;
        changed = true;
        normalized[id] = logicalAccountId
            ? { ...record, logicalAccountId }
            : {
                  ...record,
                  status: 'error',
                  error: DAPP_REQUEST_EXPIRED_ERROR,
                  result: undefined,
                  approvalWindowId: null,
                  updatedAt: Date.now(),
              };
    }
    return changed ? normalized : records;
}

interface ApprovalStoreContext {
    approvalRequests: ApprovalMap;
    txOperationByRequestId: Record<string, string>;
    txOperations: Record<string, TxOperationStatus>;
    qrSigningSessions: Map<string, QrSignerAdapter>;
    resetTransientControllerState(): void;
    updateTxOperation(
        operationId: string,
        patch: Partial<Pick<TxOperationStatus, 'phase' | 'deadlineAt' | 'error'>>,
    ): Promise<TxOperationStatus | null>;
    runTxOperationExclusive<R>(operation: () => Promise<R>): Promise<R>;
}

export class ApprovalRequestStore implements PermissionApprovalFinalizer {
    private readonly queue = new SerialTaskQueue();

    constructor(private readonly ctx: ApprovalStoreContext) {}

    private async runExclusive<R>(operation: () => Promise<R>): Promise<R> {
        return this.queue.run(operation);
    }

    private async persist(next: ApprovalMap): Promise<void> {
        await setSessionStorageValue(SESSION_KEYS.approvalRequests, next);
        this.ctx.approvalRequests = next;
    }

    async update<R>(
        operation: (
            current: ApprovalMap,
        ) => Promise<{ next: ApprovalMap; result: R }> | { next: ApprovalMap; result: R },
    ): Promise<R> {
        return this.runExclusive(async () => {
            const { next, result } = await operation(this.ctx.approvalRequests);
            if (next !== this.ctx.approvalRequests) {
                await this.persist(next);
            }
            return result;
        });
    }

    async establishPermissionBarrier(establish: () => Promise<void>): Promise<void> {
        await this.runExclusive(establish);
    }

    async cancelPendingForPermissionMutation(pending: PendingPermissionMutationV1): Promise<void> {
        await this.runExclusive(async () => {
            const canceled: ApprovalRequestRecord[] = [];
            const next: ApprovalMap = { ...this.ctx.approvalRequests };
            let changed = false;

            for (const request of Object.values(this.ctx.approvalRequests)) {
                const shouldCancel =
                    pending.approvalPolicy === 'all_pending' ||
                    pending.revocations.some((revocation) => {
                        if (request.origin !== revocation.origin) return false;
                        if (revocation.accountIds === null) return true;
                        if (request.kind === APPROVAL_KIND.connect) return false;
                        return (
                            request.logicalAccountId !== undefined &&
                            revocation.accountIds.includes(request.logicalAccountId)
                        );
                    });
                if (!shouldCancel) continue;
                if (request.status === 'error' && request.error === DAPP_REQUEST_EXPIRED_ERROR) {
                    canceled.push(request);
                    continue;
                }
                if (request.status !== 'pending') continue;

                const terminal: ApprovalRequestRecord = {
                    ...request,
                    status: 'error',
                    result: undefined,
                    error: DAPP_REQUEST_EXPIRED_ERROR,
                    approvalWindowId: null,
                    updatedAt: Date.now(),
                };
                next[request.id] = terminal;
                canceled.push(request);
                changed = true;
            }

            if (canceled.length === 0) return;
            if (changed) await this.persist(next);

            for (const request of canceled) {
                await this.cleanupRuntime(request);
            }
        });
    }

    async resetForWalletLifecycle(): Promise<void> {
        await this.runExclusive(async () => {
            const approvalWindowIds = Object.values(this.ctx.approvalRequests)
                .map((request) => request.approvalWindowId)
                .filter((windowId): windowId is number => windowId != null);
            const qrAdapters = [...this.ctx.qrSigningSessions.values()];

            let persistenceError: unknown;
            await this.ctx.runTxOperationExclusive(async () => {
                try {
                    await setSessionStorageValues({
                        [SESSION_KEYS.approvalRequests]: {},
                        [SESSION_KEYS.txOperations]: {},
                    });
                } catch (error) {
                    persistenceError = error;
                    debug('[approval-store]', 'persist wallet lifecycle reset failed', errDetail(error));
                } finally {
                    this.ctx.resetTransientControllerState();
                }
            });
            for (const adapter of qrAdapters) {
                try {
                    adapter.cancel();
                } catch (error) {
                    debug('[approval-store]', 'cancel QR signing session during wallet reset failed', errDetail(error));
                }
            }
            this.ctx.qrSigningSessions.clear();
            for (const windowId of approvalWindowIds) {
                try {
                    await closeApprovalWindow(windowId);
                } catch (error) {
                    debug('[approval-store]', 'close approval window during wallet reset failed', errDetail(error));
                }
            }
            if (persistenceError) throw persistenceError;
        });
    }

    async cleanupBlockedResolution(request: ApprovalRequestRecord): Promise<void> {
        await this.cleanupRuntime(request);
    }

    private async cleanupRuntime(request: ApprovalRequestRecord): Promise<void> {
        const operationId = this.ctx.txOperationByRequestId[request.id];
        if (operationId) {
            const adapter = this.ctx.qrSigningSessions.get(operationId);
            if (adapter) {
                try {
                    adapter.cancel();
                } catch (error) {
                    debug('[approval-store]', 'cancel QR signing session failed', errDetail(error));
                }
            }
            try {
                await this.ctx.updateTxOperation(operationId, {
                    phase: 'error',
                    deadlineAt: undefined,
                    error: DAPP_REQUEST_EXPIRED_ERROR,
                });
            } catch (error) {
                debug('[approval-store]', 'mark canceled tx operation failed', errDetail(error));
            }
            this.ctx.qrSigningSessions.delete(operationId);
        }

        if (request.approvalWindowId != null) {
            try {
                await closeApprovalWindow(request.approvalWindowId);
            } catch (error) {
                debug('[approval-store]', 'close canceled approval window failed', errDetail(error));
            }
        }
    }
}
