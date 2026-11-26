import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { DAPP_REQUEST_EXPIRED_ERROR, DEFAULT_NETWORK, SESSION_KEYS } from '../../shared/constants';
import type { ApprovalRequestRecord, TxOperationStatus } from '../../shared/types';
import { APPROVAL_KIND } from '../../shared/types';
import { ApprovalRequestStore, normalizePersistedApprovalRequests } from '../approval-request-store';
import type { PendingPermissionMutationV1 } from '../permissions/model';
import { PermissionStateStore, type PermissionStorageAdapter } from '../permissions/store';
import { updateApprovalRequest, type ApprovalControllerContext } from '../controller/approval';
import { createTxOperation, type TxOpsControllerContext } from '../controller/tx-ops';

const { closeApprovalWindow, setSessionStorageValue, setSessionStorageValues } = vi.hoisted(() => ({
    closeApprovalWindow: vi.fn(async () => undefined),
    setSessionStorageValue: vi.fn(async () => undefined),
    setSessionStorageValues: vi.fn(async () => undefined),
}));

vi.mock('../../platform/windows', () => ({ closeApprovalWindow }));
vi.mock('../../platform/storage', () => ({ setSessionStorageValue, setSessionStorageValues }));

const ACCOUNT_A = `0x${'11'.repeat(32)}` as ApprovalRequestRecord['logicalAccountId'];
const ACCOUNT_B = `0x${'22'.repeat(32)}` as ApprovalRequestRecord['logicalAccountId'];
const LEGACY_SIGN_ADDRESS = encodeAddress(new Uint8Array(32).fill(7), 42);
const runTxOperationExclusive = <R>(operation: () => Promise<R>): Promise<R> => operation();

function createExclusiveRunner(): <R>(operation: () => Promise<R>) => Promise<R> {
    let queue: Promise<void> = Promise.resolve();
    return async <R>(operation: () => Promise<R>): Promise<R> => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const wait = queue;
        queue = gate;
        await wait;
        try {
            return await operation();
        } finally {
            release();
        }
    };
}

function request(
    id: string,
    kind: ApprovalRequestRecord['kind'],
    status: ApprovalRequestRecord['status'],
    accountId?: ApprovalRequestRecord['logicalAccountId'],
): ApprovalRequestRecord {
    return {
        id,
        kind,
        origin: 'https://dapp.example',
        status,
        approvalWindowId: 7,
        createdAt: 1,
        updatedAt: 1,
        expiresAt: 10_000,
        data: {} as ApprovalRequestRecord['data'],
        ...(accountId ? { logicalAccountId: accountId } : {}),
    };
}

function pending(
    accountIds: PendingPermissionMutationV1['revocations'][number]['accountIds'],
): PendingPermissionMutationV1 {
    return {
        version: 1,
        operationId: 'permission-1',
        baseRevision: 0,
        targetRevision: 1,
        restrictiveSites: {},
        revocations: [{ origin: 'https://dapp.example', accountIds }],
        approvalPolicy: 'matching_pending',
        baseVaultFingerprint: null,
        targetVaultFingerprint: null,
    };
}

class MemoryPermissionStorage implements PermissionStorageAdapter {
    readonly values = new Map<string, unknown>();

    async get(key: string): Promise<unknown> {
        return this.values.get(key) ?? null;
    }

    async set(key: string, value: unknown): Promise<void> {
        this.values.set(key, structuredClone(value));
    }

    async remove(key: string): Promise<void> {
        this.values.delete(key);
    }
}

async function approvalBarrierHarness() {
    const runtime = {
        vault: { unlockedState: null },
        lastNetwork: DEFAULT_NETWORK,
        approvalRequests: {
            sign: request('sign', APPROVAL_KIND.sign_payload, 'pending', ACCOUNT_A),
        },
        txOperationByRequestId: {} as Record<string, string>,
        txOperations: {} as Record<string, TxOperationStatus>,
        qrSigningSessions: new Map(),
        updateTxOperation: vi.fn(async () => null),
        resetTransientControllerState: vi.fn(),
        runTxOperationExclusive,
    };
    runtime.approvalRequests.sign.expiresAt = Date.now() + 60_000;
    const approvalStore = new ApprovalRequestStore(runtime);
    const permissionAccess = PermissionStateStore.create(new MemoryPermissionStorage());
    await permissionAccess.reader.initialize();
    const ctx = Object.assign(runtime, {
        approvalStore,
        permissionState: permissionAccess.reader,
    }) as unknown as ApprovalControllerContext;
    return { runtime, approvalStore, permissionAccess, ctx };
}

describe('ApprovalRequestStore', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('hydrates legacy pending sign records and expires malformed ones', () => {
        const valid = {
            ...request('valid', APPROVAL_KIND.sign_payload, 'pending'),
            data: { request: { address: LEGACY_SIGN_ADDRESS } },
        } as ApprovalRequestRecord;
        const invalid = {
            ...request('invalid', APPROVAL_KIND.sign_raw, 'pending'),
            data: { request: { address: 'not-an-address' } },
        } as ApprovalRequestRecord;
        const approved = request('approved', APPROVAL_KIND.sign_raw, 'approved');

        const normalized = normalizePersistedApprovalRequests({ valid, invalid, approved });

        expect(normalized.valid.logicalAccountId).toMatch(/^0x[0-9a-f]{64}$/);
        expect(normalized.invalid).toMatchObject({
            status: 'error',
            error: DAPP_REQUEST_EXPIRED_ERROR,
            approvalWindowId: null,
        });
        expect(normalized.approved).toBe(approved);
    });

    it('serializes durable permission barriers with approval publication', async () => {
        const ctx = {
            approvalRequests: {},
            txOperationByRequestId: {},
            txOperations: {},
            qrSigningSessions: new Map(),
            updateTxOperation: vi.fn(async () => null),
            resetTransientControllerState: vi.fn(),
            runTxOperationExclusive,
        };
        const store = new ApprovalRequestStore(ctx);
        let releaseBarrier!: () => void;
        const barrierGate = new Promise<void>((resolve) => {
            releaseBarrier = resolve;
        });
        const order: string[] = [];

        const barrier = store.establishPermissionBarrier(async () => {
            order.push('barrier-start');
            await barrierGate;
            order.push('barrier-durable');
        });
        const publication = store.update((current) => {
            order.push('approval-publication');
            return { next: current, result: undefined };
        });

        await Promise.resolve();
        expect(order).toEqual(['barrier-start']);
        releaseBarrier();
        await Promise.all([barrier, publication]);
        expect(order).toEqual(['barrier-start', 'barrier-durable', 'approval-publication']);
    });

    it('partially revokes only matching pending sign requests in one storage write', async () => {
        const approvals: Record<string, ApprovalRequestRecord> = {
            connect: request('connect', APPROVAL_KIND.connect, 'pending'),
            matching: request('matching', APPROVAL_KIND.sign_raw, 'pending', ACCOUNT_A),
            other: request('other', APPROVAL_KIND.sign_payload, 'pending', ACCOUNT_B),
            approved: request('approved', APPROVAL_KIND.sign_raw, 'approved', ACCOUNT_A),
        };
        const operation: TxOperationStatus = {
            operationId: 'operation-1',
            requestId: 'matching',
            kind: 'approval',
            signerKind: 'software',
            phase: 'signing',
            createdAt: 1,
            updatedAt: 1,
        };
        const cancel = vi.fn();
        const ctx = {
            approvalRequests: approvals,
            txOperationByRequestId: { matching: operation.operationId },
            txOperations: { [operation.operationId]: operation },
            qrSigningSessions: new Map([[operation.operationId, { cancel } as never]]),
            updateTxOperation: vi.fn(async () => operation),
            resetTransientControllerState: vi.fn(),
            runTxOperationExclusive,
        };
        const store = new ApprovalRequestStore(ctx);

        await store.cancelPendingForPermissionMutation(pending([ACCOUNT_A!]));

        expect(ctx.approvalRequests.matching.status).toBe('error');
        expect(ctx.approvalRequests.connect.status).toBe('pending');
        expect(ctx.approvalRequests.other.status).toBe('pending');
        expect(ctx.approvalRequests.approved.status).toBe('approved');
        expect(setSessionStorageValue).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(ctx.updateTxOperation).toHaveBeenCalledTimes(1);
        expect(closeApprovalWindow).toHaveBeenCalledWith(7);
    });

    it('replays transaction cleanup after restart when approval cancellation was already persisted', async () => {
        const canceledRequest: ApprovalRequestRecord = {
            ...request('matching', APPROVAL_KIND.sign_raw, 'error', ACCOUNT_A),
            approvalWindowId: null,
            error: DAPP_REQUEST_EXPIRED_ERROR,
        };
        const operation: TxOperationStatus = {
            operationId: 'operation-1',
            requestId: canceledRequest.id,
            kind: 'approval',
            signerKind: 'software',
            phase: 'signing',
            createdAt: 1,
            updatedAt: 1,
        };
        const ctx = {
            approvalRequests: { [canceledRequest.id]: canceledRequest },
            txOperationByRequestId: { [canceledRequest.id]: operation.operationId },
            txOperations: { [operation.operationId]: operation },
            qrSigningSessions: new Map(),
            updateTxOperation: vi.fn(async () => operation),
            resetTransientControllerState: vi.fn(),
            runTxOperationExclusive,
        };
        const store = new ApprovalRequestStore(ctx);

        await store.cancelPendingForPermissionMutation(pending([ACCOUNT_A!]));

        expect(setSessionStorageValue).not.toHaveBeenCalled();
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(operation.operationId, {
            phase: 'error',
            deadlineAt: undefined,
            error: DAPP_REQUEST_EXPIRED_ERROR,
        });
    });

    it('fully revokes pending connect and sign requests but preserves resolved records', async () => {
        const ctx = {
            approvalRequests: {
                connect: request('connect', APPROVAL_KIND.connect, 'pending'),
                sign: request('sign', APPROVAL_KIND.sign_payload, 'pending', ACCOUNT_A),
                rejected: request('rejected', APPROVAL_KIND.sign_raw, 'rejected', ACCOUNT_A),
            },
            txOperationByRequestId: {},
            txOperations: {},
            qrSigningSessions: new Map(),
            updateTxOperation: vi.fn(async () => null),
            resetTransientControllerState: vi.fn(),
            runTxOperationExclusive,
        };
        const store = new ApprovalRequestStore(ctx);

        await store.cancelPendingForPermissionMutation(pending(null));

        expect(ctx.approvalRequests.connect.status).toBe('error');
        expect(ctx.approvalRequests.sign.status).toBe('error');
        expect(ctx.approvalRequests.rejected.status).toBe('rejected');
    });

    it('does not cancel pending approvals for an additive permission update', async () => {
        const approvals = {
            connect: request('connect', APPROVAL_KIND.connect, 'pending'),
            sign: request('sign', APPROVAL_KIND.sign_payload, 'pending', ACCOUNT_A),
        };
        const ctx = {
            approvalRequests: approvals,
            txOperationByRequestId: {},
            txOperations: {},
            qrSigningSessions: new Map(),
            updateTxOperation: vi.fn(async () => null),
            resetTransientControllerState: vi.fn(),
            runTxOperationExclusive,
        };
        const store = new ApprovalRequestStore(ctx);

        await store.cancelPendingForPermissionMutation({
            ...pending([]),
            revocations: [],
        });

        expect(ctx.approvalRequests).toEqual(approvals);
        expect(setSessionStorageValue).not.toHaveBeenCalled();
        expect(closeApprovalWindow).not.toHaveBeenCalled();
    });

    it('does not mutate memory or runtime resources when batch persistence fails', async () => {
        setSessionStorageValue.mockRejectedValueOnce(new Error('session write failed'));
        const cancel = vi.fn();
        const ctx = {
            approvalRequests: {
                matching: request('matching', APPROVAL_KIND.sign_raw, 'pending', ACCOUNT_A),
            },
            txOperationByRequestId: { matching: 'operation-1' },
            txOperations: {},
            qrSigningSessions: new Map([['operation-1', { cancel } as never]]),
            updateTxOperation: vi.fn(async () => null),
            resetTransientControllerState: vi.fn(),
            runTxOperationExclusive,
        };
        const store = new ApprovalRequestStore(ctx);

        await expect(store.cancelPendingForPermissionMutation(pending([ACCOUNT_A!]))).rejects.toThrow(
            'session write failed',
        );

        expect(ctx.approvalRequests.matching.status).toBe('pending');
        expect(cancel).not.toHaveBeenCalled();
        expect(ctx.updateTxOperation).not.toHaveBeenCalled();
        expect(closeApprovalWindow).not.toHaveBeenCalled();
    });

    it('all-pending lifecycle cancellation includes unrelated origins even without revocations', async () => {
        const unrelated = {
            ...request('unrelated', APPROVAL_KIND.sign_payload, 'pending', ACCOUNT_B),
            origin: 'https://other.example',
        };
        const ctx = {
            approvalRequests: { unrelated },
            txOperationByRequestId: {},
            txOperations: {},
            qrSigningSessions: new Map(),
            updateTxOperation: vi.fn(async () => null),
            resetTransientControllerState: vi.fn(),
            runTxOperationExclusive,
        };
        const store = new ApprovalRequestStore(ctx);

        await store.cancelPendingForPermissionMutation({
            ...pending([]),
            revocations: [],
            approvalPolicy: 'all_pending',
        });

        expect(ctx.approvalRequests.unrelated.status).toBe('error');
    });

    it('durably clears approval and transaction records before resetting wallet lifecycle memory', async () => {
        const cancel = vi.fn();
        const resetTransientControllerState = vi.fn();
        const ctx = {
            approvalRequests: {
                approved: request('approved', APPROVAL_KIND.sign_payload, 'approved', ACCOUNT_A),
            },
            txOperationByRequestId: { approved: 'operation-1' },
            txOperations: {
                'operation-1': {
                    operationId: 'operation-1',
                    requestId: 'approved',
                    kind: 'approval',
                    signerKind: 'qr_signer',
                    phase: 'done',
                    createdAt: 1,
                    updatedAt: 1,
                } satisfies TxOperationStatus,
            },
            qrSigningSessions: new Map([['operation-1', { cancel } as never]]),
            updateTxOperation: vi.fn(async () => null),
            resetTransientControllerState,
            runTxOperationExclusive,
        };
        const store = new ApprovalRequestStore(ctx);

        await store.resetForWalletLifecycle();

        expect(setSessionStorageValues).toHaveBeenCalledWith({
            [SESSION_KEYS.approvalRequests]: {},
            [SESSION_KEYS.txOperations]: {},
        });
        expect(resetTransientControllerState).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(ctx.qrSigningSessions.size).toBe(0);
        expect(closeApprovalWindow).toHaveBeenCalledWith(7);
    });

    it('clears lifecycle memory and runtime resources when the durable reset fails', async () => {
        setSessionStorageValues.mockRejectedValueOnce(new Error('session reset failed'));
        const cancel = vi.fn();
        const resetTransientControllerState = vi.fn();
        const ctx = {
            approvalRequests: {
                pending: request('pending', APPROVAL_KIND.sign_raw, 'pending', ACCOUNT_A),
            },
            txOperationByRequestId: { pending: 'operation-1' },
            txOperations: {},
            qrSigningSessions: new Map([['operation-1', { cancel } as never]]),
            updateTxOperation: vi.fn(async () => null),
            resetTransientControllerState,
            runTxOperationExclusive,
        };
        const store = new ApprovalRequestStore(ctx);

        await expect(store.resetForWalletLifecycle()).rejects.toThrow('session reset failed');

        expect(resetTransientControllerState).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(ctx.qrSigningSessions.size).toBe(0);
        expect(closeApprovalWindow).toHaveBeenCalledWith(7);
    });

    it('serializes wallet lifecycle reset after an in-flight transaction persistence', async () => {
        let releaseTxWrite!: () => void;
        let markTxWriteStarted!: () => void;
        const txWriteStarted = new Promise<void>((resolve) => {
            markTxWriteStarted = resolve;
        });
        const txWriteGate = new Promise<void>((resolve) => {
            releaseTxWrite = resolve;
        });
        setSessionStorageValue.mockImplementationOnce(async () => {
            markTxWriteStarted();
            await txWriteGate;
        });

        const ctx = {
            approvalRequests: {},
            txOperationByRequestId: {},
            txOperationByTxHash: {},
            txOperations: {},
            txNotifyEventsByOrigin: {},
            qrSigningSessions: new Map(),
            updateTxOperation: vi.fn(async () => null),
            runTxOperationExclusive: createExclusiveRunner(),
            resetTransientControllerState: vi.fn(),
        };
        ctx.resetTransientControllerState.mockImplementation(() => {
            ctx.approvalRequests = {};
            ctx.txOperations = {};
            ctx.txOperationByRequestId = {};
            ctx.txOperationByTxHash = {};
        });
        const store = new ApprovalRequestStore(ctx);

        const create = createTxOperation(ctx as unknown as TxOpsControllerContext, {
            kind: 'approval',
            signerKind: 'software',
            phase: 'signing',
        });
        await txWriteStarted;
        const reset = store.resetForWalletLifecycle();
        await Promise.resolve();

        expect(setSessionStorageValues).not.toHaveBeenCalled();
        releaseTxWrite();
        await Promise.all([create, reset]);

        expect(setSessionStorageValues).toHaveBeenCalledWith({
            [SESSION_KEYS.approvalRequests]: {},
            [SESSION_KEYS.txOperations]: {},
        });
        expect(ctx.txOperations).toEqual({});
    });

    it.each(['network', 'genesis', 'expiry'])(
        'checks raw %s after the asynchronous final authority barrier',
        async (change) => {
            const harness = await approvalBarrierHarness();
            const record = harness.runtime.approvalRequests.sign;
            record.kind = APPROVAL_KIND.sign_raw;
            record.data = {
                request: { address: LEGACY_SIGN_ADDRESS, data: '0x01', type: 'bytes' },
                verificationContext: DEFAULT_NETWORK,
            };
            const result = await updateApprovalRequest(
                harness.ctx,
                'sign',
                'approved',
                { result: { signature: '0xlate' } },
                {
                    beforeApprove: async () => {
                        if (change === 'network')
                            harness.runtime.lastNetwork = { ...DEFAULT_NETWORK, rpcEndpoint: 'wss://other.invalid' };
                        else if (change === 'genesis')
                            harness.runtime.lastNetwork = { ...DEFAULT_NETWORK, genesisHash: `0x${'ab'.repeat(32)}` };
                        else record.expiresAt = Date.now() - 1;
                    },
                },
            );
            expect(result.status).toBe('error');
            expect(result.result).toBeUndefined();
        },
    );
    it.each(['request', 'network'] as const)(
        'publishes raw approval for identical genesis bytes with uppercase %s hex',
        async (uppercase) => {
            const harness = await approvalBarrierHarness();
            const record = harness.runtime.approvalRequests.sign;
            record.kind = APPROVAL_KIND.sign_raw;
            record.data = {
                request: { address: LEGACY_SIGN_ADDRESS, data: '0x01', type: 'bytes' },
                verificationContext: {
                    ...DEFAULT_NETWORK,
                    genesisHash:
                        uppercase === 'request'
                            ? DEFAULT_NETWORK.genesisHash.toUpperCase()
                            : DEFAULT_NETWORK.genesisHash,
                },
            };
            const result = await updateApprovalRequest(
                harness.ctx,
                'sign',
                'approved',
                { result: { signature: '0xapproved' } },
                {
                    beforeApprove: async () => {
                        if (uppercase === 'network')
                            harness.runtime.lastNetwork = {
                                ...DEFAULT_NETWORK,
                                genesisHash: DEFAULT_NETWORK.genesisHash.toUpperCase(),
                            };
                    },
                },
            );
            expect(result.status).toBe('approved');
            expect(result.result).toEqual({ signature: '0xapproved' });
        },
    );
    it('does not publish a result when the final authority recheck rejects', async () => {
        const harness = await approvalBarrierHarness();
        await expect(
            updateApprovalRequest(
                harness.ctx,
                'sign',
                'approved',
                { result: { signature: '0xlate' } },
                {
                    beforeApprove: async () => {
                        throw new Error('Signing session changed');
                    },
                },
            ),
        ).rejects.toThrow('Signing session changed');
        expect(harness.runtime.approvalRequests.sign.status).toBe('pending');
        expect(harness.runtime.approvalRequests.sign.result).toBeUndefined();
    });

    it('preserves an approved result published before the durable permission barrier', async () => {
        const harness = await approvalBarrierHarness();

        await updateApprovalRequest(
            harness.ctx,
            'sign',
            'approved',
            { result: { signature: '0xapproved' } },
            { requirePending: true, clearWindowId: true },
        );
        const mutation = pending(null);
        await harness.approvalStore.establishPermissionBarrier(() =>
            harness.permissionAccess.writer.prepare({}, mutation),
        );
        await harness.approvalStore.cancelPendingForPermissionMutation(mutation);

        expect(harness.runtime.approvalRequests.sign.status).toBe('approved');
        expect(harness.runtime.approvalRequests.sign.result).toEqual({ signature: '0xapproved' });
    });

    it.each([
        {
            name: 'full origin revoke during software signing',
            signerKind: 'software' as const,
            accountIds: null,
        },
        {
            name: 'partial account revoke during Ledger signing',
            signerKind: 'ledger' as const,
            accountIds: [ACCOUNT_A!],
        },
        {
            name: 'partial account revoke during QR signing',
            signerKind: 'qr_signer' as const,
            accountIds: [ACCOUNT_A!],
        },
        {
            name: 'account removal during signing',
            signerKind: 'software' as const,
            accountIds: [ACCOUNT_A!],
        },
    ])('blocks a late result after the durable barrier for $name', async ({ signerKind, accountIds }) => {
        const harness = await approvalBarrierHarness();
        const operation: TxOperationStatus = {
            operationId: 'operation-sign',
            requestId: 'sign',
            kind: 'approval',
            signerKind,
            phase: 'signing',
            createdAt: 1,
            updatedAt: 1,
        };
        harness.runtime.txOperationByRequestId.sign = operation.operationId;
        harness.runtime.txOperations[operation.operationId] = operation;
        const cancel = vi.fn();
        if (signerKind === 'qr_signer') {
            harness.runtime.qrSigningSessions.set(operation.operationId, { cancel } as never);
        }
        const mutation = pending(accountIds);
        await harness.approvalStore.establishPermissionBarrier(() =>
            harness.permissionAccess.writer.prepare({}, mutation),
        );

        const resolved = await updateApprovalRequest(
            harness.ctx,
            'sign',
            'approved',
            { result: { signature: '0xlate' } },
            { requirePending: true, clearWindowId: true },
        );

        expect(resolved.status).toBe('error');
        expect(resolved.result).toBeUndefined();
        expect(harness.runtime.approvalRequests.sign.status).toBe('error');
        expect(harness.runtime.updateTxOperation).toHaveBeenCalledWith(operation.operationId, {
            phase: 'error',
            deadlineAt: undefined,
            error: DAPP_REQUEST_EXPIRED_ERROR,
        });
        expect(cancel).toHaveBeenCalledTimes(signerKind === 'qr_signer' ? 1 : 0);
        expect(closeApprovalWindow).toHaveBeenCalledWith(7);
    });
});
