/**
 * Unit tests for enrichSignPayloadApprovalRecord and getRequest lazy enrich.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_KIND, KIND, type ApprovalRequestRecord, type SignPayloadRequestData } from '../../../shared/types';
import { APPROVAL_INCOMPLETE_PLAN_REFRESH_MIN_MS, DEFAULT_NETWORK } from '../../../shared/constants';
import { enrichSignPayloadApprovalRecord, getRequest, pruneBlockedPlanTracking } from '../approval';
import type { ApprovalControllerContext } from '../approval';
import { ANY_PROXY_TYPE } from '../../../shared/proxy-filter';

const mockChain = {
    getPalletIndex: vi.fn(() => -1),
    decodeCallRecursive: vi.fn(),
    genesisHash: '0x123',
    specVersion: 1,
};

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn(async () => mockChain),
    invalidateChainHandle: vi.fn(),
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('../../chain-utils', () => ({
    initChainUtilsFromMetadata: vi.fn(),
    buildTransactionDescription: vi.fn(() => ({ transfer: null, staking: null, mevShield: false, batchLabel: null })),
    getProxyPalletIndex: vi.fn(() => -1),
}));

vi.mock('../extrinsic', () => ({
    decodeCallInfo: vi.fn(),
    persistAnnouncementFromApproval: vi.fn(),
}));

vi.mock('../../proxy-filter', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../proxy-filter')>();
    return {
        ...actual,
        getProxyFilterData: vi.fn(async () => ({
            specVersion: 1,
            types: [{ name: ANY_PROXY_TYPE, index: 0, deprecated: false }],
            filters: [],
        })),
    };
});

vi.mock('../../approval-preflight', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../approval-preflight')>();
    return {
        ...actual,
        preflightUnlockedProxyRelationships: vi.fn(async () => undefined),
        preflightLockedProxyRelationships: vi.fn(async (cached: unknown) => cached),
    };
});

vi.mock('../../lock-state', () => ({
    fetchStakeAvailability: vi.fn(),
}));

vi.mock('../../swept-rest', () => ({
    readSweptRests: vi.fn(async () => []),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((e: unknown) => String(e)),
}));

import { decodeCallInfo } from '../extrinsic';
import { getChainHandle, invalidateChainHandle } from '../../chain';
import { preflightLockedProxyRelationships, preflightUnlockedProxyRelationships } from '../../approval-preflight';
import { fetchStakeAvailability } from '../../lock-state';
import { readSweptRests } from '../../swept-rest';

const ADDR_SIGNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_DELEGATE = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

function makeSignPayloadRecord(overrides: Partial<ApprovalRequestRecord> = {}): ApprovalRequestRecord {
    const now = Date.now();
    return {
        id: 'req_1',
        kind: APPROVAL_KIND.sign_payload,
        origin: 'https://dapp.example',
        status: 'pending',
        createdAt: now,
        updatedAt: now,
        expiresAt: now + 60_000,
        data: {
            request: {
                id: 1,
                address: ADDR_SIGNER,
                blockHash: '0x1234',
                blockNumber: 1,
                era: '0x00',
                genesisHash: DEFAULT_NETWORK.genesisHash,
                method: '0x0503ff',
                nonce: 1,
                specVersion: 1,
                tip: 0,
                transactionVersion: 1,
                version: 4,
            },
        } as SignPayloadRequestData,
        ...overrides,
    };
}

type ApprovalTestContext = ApprovalControllerContext & {
    persistApprovalMap: ReturnType<typeof vi.fn>;
};

function makeCtx(locked: boolean): ApprovalTestContext {
    const publicAccounts = [
        {
            id: 'a1',
            label: 'Signer',
            address: ADDR_SIGNER,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.software },
        },
        {
            id: 'd1',
            label: 'Delegate',
            address: ADDR_DELEGATE,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.software },
        },
    ];
    const proxyRelationships = [
        {
            id: 'r1',
            kind: KIND.proxy,
            delegateAddress: ADDR_DELEGATE,
            realAddress: ADDR_SIGNER,
            proxyType: ANY_PROXY_TYPE,
            delay: 0,
            createdAt: '2026-01-01T00:00:00.000Z',
            realPaysFee: false,
        },
    ];
    const persistApprovalMap = vi.fn(async () => undefined);
    let ctx!: ApprovalTestContext;
    const approvalStore = {
        update: async <R>(
            operation: (current: Record<string, ApprovalRequestRecord>) => Promise<{
                next: Record<string, ApprovalRequestRecord>;
                result: R;
            }>,
        ) => {
            const { next, result } = await operation(ctx.approvalRequests);
            if (next !== ctx.approvalRequests) {
                await persistApprovalMap();
                ctx.approvalRequests = next;
            }
            return result;
        },
    } as unknown as ApprovalControllerContext['approvalStore'];
    ctx = {
        requireInitialized: vi.fn(),
        lastNetwork: DEFAULT_NETWORK,
        approvalRequests: {},
        persistApprovalMap,
        vault: {
            unlockedState: locked
                ? {
                      accounts: publicAccounts,
                      proxyRelationships,
                      settings: { autoLockMinutes: 15, network: DEFAULT_NETWORK },
                  }
                : null,
            getAccountsPublicMetadataForUi: vi.fn(() => publicAccounts),
            getCachedProxyRelationships: vi.fn(() => proxyRelationships),
        },
        cleanupApprovalRequests: vi.fn(async () => undefined),
        approvalStore,
    } as unknown as ApprovalTestContext;
    return ctx;
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(decodeCallInfo).mockReturnValue({
        status: 'ok',
        info: {
            section: 'balances',
            method: 'transferKeepAlive',
            args: [{ name: 'value', value: '100000000' }],
        },
    });
});

describe('enrichSignPayloadApprovalRecord', () => {
    it('builds proxyPlan for locked vault using public metadata and cached relationships', async () => {
        const ctx = makeCtx(false);
        const record = makeSignPayloadRecord();

        const enriched = await enrichSignPayloadApprovalRecord(ctx, record);

        expect(enriched).toBe(true);
        expect(record.decodedCall).toEqual({ palletName: 'balances', callName: 'transferKeepAlive' });
        expect(record.callDecodeStatus).toBe('ok');
        expect(record.conditionContext).toEqual({ args: { value: '100000000' } });
        expect(record.proxyPlan).toBeDefined();
        expect(record.proxyPlan?.kind).toBe('regular_proxy_options');
        expect(getChainHandle).toHaveBeenCalled();
        expect(ctx.vault.getAccountsPublicMetadataForUi).toHaveBeenCalled();
        expect(ctx.vault.getCachedProxyRelationships).toHaveBeenCalled();
    });

    it('builds proxyPlan when vault is unlocked', async () => {
        const ctx = makeCtx(true);
        const record = makeSignPayloadRecord();

        await enrichSignPayloadApprovalRecord(ctx, record);

        expect(record.proxyPlan?.kind).toBe('regular_proxy_options');
    });

    it('uses Any-only checker when decode fails', async () => {
        vi.mocked(decodeCallInfo).mockReturnValue({ status: 'pallet_unknown', info: null });
        const ctx = makeCtx(true);
        const record = makeSignPayloadRecord();

        await enrichSignPayloadApprovalRecord(ctx, record);

        expect(record.decodedCall).toBeNull();
        expect(record.callDecodeStatus).toBe('pallet_unknown');
        expect(record.conditionContext).toBeNull();
        expect(record.proxyPlan?.kind).toBe('regular_proxy_options');
    });

    it('recomputes proxyPlan when cached relationships fingerprint changes', async () => {
        const ctx = makeCtx(true);
        const record = makeSignPayloadRecord({
            proxyPlan: { kind: KIND.direct, feePayerAddress: ADDR_SIGNER },
            proxyPlanSourceFingerprint: 'stale',
        });

        const enriched = await enrichSignPayloadApprovalRecord(ctx, record);

        expect(enriched).toBe(true);
        expect(record.proxyPlan?.kind).toBe('regular_proxy_options');
        expect(record.proxyPlanSourceFingerprint).toBe('r1:0');
    });

    it('recomputes proxyPlan when realPaysFee changes for an existing relationship', async () => {
        const ctx = makeCtx(true);
        const record = makeSignPayloadRecord({
            proxyPlan: { kind: KIND.direct, feePayerAddress: ADDR_SIGNER },
            proxyPlanSourceFingerprint: 'r1:0',
        });

        ctx.vault.unlockedState!.proxyRelationships[0].realPaysFee = true;

        const enriched = await enrichSignPayloadApprovalRecord(ctx, record);

        expect(enriched).toBe(true);
        expect(record.proxyPlanSourceFingerprint).toBe('r1:1');
    });
});

const ADDR_PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_STALE_DELEGATE = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';

/** A vault that owns a pure proxy whose controller has not been imported yet. */
function makePureCtx(): ApprovalTestContext {
    const ctx = makeCtx(true);
    const accounts = [
        {
            id: 'p1',
            label: 'Pure',
            address: ADDR_PURE,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.pure_proxy },
        },
    ];
    const relationships = [
        {
            id: 'chain:pure',
            kind: KIND.pure_proxy,
            delegateAddress: ADDR_DELEGATE,
            realAddress: ADDR_PURE,
            proxyType: ANY_PROXY_TYPE,
            delay: 0,
            createdAt: '2026-01-01T00:00:00.000Z',
            realPaysFee: false,
        },
    ];
    (ctx as { vault: ApprovalControllerContext['vault'] }).vault = {
        ...ctx.vault,
        unlockedState: {
            accounts,
            proxyRelationships: relationships,
            settings: { autoLockMinutes: 15, network: DEFAULT_NETWORK },
        },
    } as unknown as ApprovalControllerContext['vault'];
    return ctx;
}

function makePureRecord(id: string): ApprovalRequestRecord {
    const record = makeSignPayloadRecord({ id });
    (record.data as SignPayloadRequestData).request.address = ADDR_PURE;
    return record;
}

describe('the runtime a call is read with', () => {
    const upgraded = { ...mockChain, specVersion: 2 };
    afterEach(() => void vi.mocked(getChainHandle).mockImplementation(async () => mockChain as never));

    const makeUpgradedRecord = () => {
        const record = makeSignPayloadRecord();
        (record.data as SignPayloadRequestData).request.specVersion = '0x00000002';
        return record;
    };

    it('is the one the chain runs now, when a site names a newer one than the last read', async () => {
        let runs = mockChain;
        vi.mocked(invalidateChainHandle).mockImplementation(() => void (runs = upgraded));
        vi.mocked(getChainHandle).mockImplementation(async () => runs as never);
        const record = makeUpgradedRecord();

        await enrichSignPayloadApprovalRecord(makeCtx(true), record);

        vi.mocked(invalidateChainHandle).mockReset();
        expect(vi.mocked(decodeCallInfo).mock.lastCall![0]).toBe(upgraded);
        expect(record.describedSpecVersion).toBe(2);
    });

    it('is read again only once for a site that names one the chain does not run', async () => {
        const ctx = makeCtx(true);
        const record = makeUpgradedRecord();
        for (let i = 0; i < 3; i++) await enrichSignPayloadApprovalRecord(ctx, record);

        expect(invalidateChainHandle).toHaveBeenCalledTimes(1);
        expect(record.describedSpecVersion).toBe(1);
    });

    it('is not read again for a site that names the last read', async () => {
        const record = makeSignPayloadRecord();
        await enrichSignPayloadApprovalRecord(makeCtx(true), record);

        expect(invalidateChainHandle).not.toHaveBeenCalled();
        expect(record.describedSpecVersion).toBe(1);
    });
});

describe('enrichSignPayloadApprovalRecord is idempotent', () => {
    it('reports nothing enriched on a second pass over the same record', async () => {
        const ctx = makeCtx(true);
        const record = makeSignPayloadRecord();

        expect(await enrichSignPayloadApprovalRecord(ctx, record)).toBe(true);
        const stampedAt = record.updatedAt;

        expect(await enrichSignPayloadApprovalRecord(ctx, record)).toBe(false);
        expect(record.updatedAt).toBe(stampedAt);
    });

    it('marks a call that cannot carry a lock warning as checked', async () => {
        const ctx = makeCtx(true);
        const record = makeSignPayloadRecord();

        await enrichSignPayloadApprovalRecord(ctx, record);

        expect(record.lockWarning).toBeNull();
    });
});

describe('pruneBlockedPlanTracking', () => {
    it('lets an expired request refresh again if the same id ever returns', async () => {
        vi.useFakeTimers();
        try {
            const ctx = makePureCtx();
            const record = makePureRecord('req_pure_expiring');
            ctx.approvalRequests[record.id] = record;

            // First pass computes the blocked plan; the second finds it blocked and refreshes.
            await getRequest(ctx, { requestId: record.id });
            await getRequest(ctx, { requestId: record.id });
            expect(preflightUnlockedProxyRelationships).toHaveBeenCalledTimes(1);

            // The request expires out of the store without passing through the resolve path.
            pruneBlockedPlanTracking(new Set());

            await getRequest(ctx, { requestId: record.id });
            expect(preflightUnlockedProxyRelationships).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('lock warning enrichment', () => {
    function makeUnstakeRecord(): ApprovalRequestRecord {
        const record = makeSignPayloadRecord({ id: 'req_unstake' });
        record.decodedCall = { palletName: 'subtensorModule', callName: 'removeStake' };
        record.callDecodeStatus = 'ok';
        record.conditionContext = { args: {} };
        record.description = {
            transfer: null,
            staking: { callName: 'removeStake', netuid: 1 },
            mevShield: false,
            batchLabel: null,
        } as never;
        return record;
    }

    const chainSays = (lockedRao: string, availableRao: string) =>
        vi.mocked(fetchStakeAvailability).mockResolvedValue({
            1: { totalRao: '10', lockedRao, availableRao },
            2: { totalRao: '10', lockedRao: '0', availableRao: '10' },
        });

    it('retries after a failed lock lookup instead of marking the warning as checked', async () => {
        vi.mocked(fetchStakeAvailability).mockRejectedValue(new Error('RPC unavailable'));
        const ctx = makeCtx(true);
        const record = makeUnstakeRecord();

        await enrichSignPayloadApprovalRecord(ctx, record);
        expect(record.lockWarning).toBeUndefined();

        chainSays('10', '0');
        await enrichSignPayloadApprovalRecord(ctx, record);

        expect(record.lockWarning).toBe('None of the stake on this subnet can be unstaked now: it is locked.');
        const { address } = (record.data as { request: { address: string } }).request;
        expect(vi.mocked(fetchStakeAvailability).mock.calls).toEqual(
            Array(2).fill([ctx.lastNetwork!.rpcEndpoint, address, { requireRuntime: true }]),
        );
    });

    it.each<[what: string, locked: string, available: string, warning: string | null]>([
        ['part of the stake is locked', '4', '6', 'Part of the stake on this subnet is locked.'],
        ['an unstake carries no lock', '0', '10', null],
    ])('records that %s', async (_what, locked, available, warning) => {
        chainSays(locked, available);
        const record = makeUnstakeRecord();

        await enrichSignPayloadApprovalRecord(makeCtx(true), record);

        if (warning === null) expect(record.lockWarning).toBeNull();
        else expect(record.lockWarning).toContain(warning);
    });
});

describe('the rest of a partial sale', () => {
    it("is read for the account a site names, and asked again only while it can't be", async () => {
        const rests = [{ netuid: 64, amountRao: '300000000', minimumRao: '20000000' }];
        vi.mocked(readSweptRests).mockRejectedValueOnce(new Error('RPC unavailable')).mockResolvedValue(rests);
        const ctx = makeCtx(true);
        const record = makeSignPayloadRecord();

        await enrichSignPayloadApprovalRecord(ctx, record);
        expect(record.sweptRests).toBeUndefined();

        for (let pass = 0; pass < 2; pass++) {
            await enrichSignPayloadApprovalRecord(ctx, record);
            expect(record.sweptRests).toEqual(rests);
        }
        const asked = [ctx.lastNetwork!.rpcEndpoint, ADDR_SIGNER, { callDataHex: '0x0503ff' }];
        expect(vi.mocked(readSweptRests).mock.calls).toEqual([asked, asked]);
    });
});

describe('getRequest keeps an incomplete plan moving', () => {
    it('recomputes the plan when the missing controller is imported', async () => {
        const ctx = makePureCtx();
        const record = makePureRecord('req_pure_recompute');
        ctx.approvalRequests[record.id] = record;

        const blocked = await getRequest(ctx, { requestId: record.id });
        expect(blocked.proxyPlan?.kind).toBe('pure_incomplete');
        const fingerprint = blocked.proxyPlanSourceFingerprint;

        ctx.vault.unlockedState!.accounts = [
            ...ctx.vault.unlockedState!.accounts,
            {
                id: 'c1',
                label: 'Controller',
                address: ADDR_DELEGATE,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
        ];

        const revived = await getRequest(ctx, { requestId: record.id });
        expect(revived.proxyPlan?.kind).toBe(KIND.pure);
        expect(revived.proxyPlanSourceFingerprint).toBe(fingerprint);
    });

    it('refreshes chain relationships once per throttle window', async () => {
        vi.useFakeTimers();
        try {
            const ctx = makePureCtx();
            const record = makePureRecord('req_pure_throttle');
            ctx.approvalRequests[record.id] = record;

            await getRequest(ctx, { requestId: record.id });
            await getRequest(ctx, { requestId: record.id });
            expect(preflightUnlockedProxyRelationships).toHaveBeenCalledTimes(1);

            vi.advanceTimersByTime(APPROVAL_INCOMPLETE_PLAN_REFRESH_MIN_MS);
            await getRequest(ctx, { requestId: record.id });
            expect(preflightUnlockedProxyRelationships).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('rebuilds a locked blocked plan from current chain delegates without writing them', async () => {
        const ctx = makePureCtx();
        const staleRelationships = [
            {
                id: 'chain:stale',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_STALE_DELEGATE,
                realAddress: ADDR_PURE,
                proxyType: ANY_PROXY_TYPE,
                delay: 0,
                createdAt: '2026-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        const currentRelationships = [
            { ...staleRelationships[0], id: 'chain:current', delegateAddress: ADDR_DELEGATE },
        ];
        (ctx as { vault: ApprovalControllerContext['vault'] }).vault = {
            ...ctx.vault,
            unlockedState: null,
            getAccountsPublicMetadataForUi: vi.fn(() => [
                {
                    id: 'p1',
                    label: 'Pure',
                    address: ADDR_PURE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.pure_proxy },
                },
                {
                    id: 'c1',
                    label: 'Controller',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ]),
            getCachedProxyRelationships: vi.fn(() => staleRelationships),
        } as unknown as ApprovalControllerContext['vault'];
        vi.mocked(preflightLockedProxyRelationships).mockResolvedValue(currentRelationships);
        const record = makePureRecord('req_pure_locked');
        ctx.approvalRequests[record.id] = record;

        const blocked = await getRequest(ctx, { requestId: record.id });
        expect(blocked.proxyPlan?.kind).toBe('pure_incomplete');

        const revived = await getRequest(ctx, { requestId: record.id });

        expect(preflightLockedProxyRelationships).toHaveBeenCalledWith(
            staleRelationships,
            [ADDR_PURE],
            DEFAULT_NETWORK.rpcEndpoint,
            expect.any(Number),
        );
        expect(revived.proxyPlan?.kind).toBe(KIND.pure);
        if (revived.proxyPlan?.kind === KIND.pure) {
            expect(revived.proxyPlan.controllerAddress).toBe(ADDR_DELEGATE);
        }
        expect(preflightUnlockedProxyRelationships).not.toHaveBeenCalled();

        // The next poll is inside the throttle window: it must reuse what was read, not fall back to
        // the stale cache and undo the recovery.
        const stillRecovered = await getRequest(ctx, { requestId: record.id });

        expect(stillRecovered.proxyPlan?.kind).toBe(KIND.pure);
        expect(preflightLockedProxyRelationships).toHaveBeenCalledTimes(1);
    });

    it('keeps a locked-window recovery through the unlock', async () => {
        const ctx = makePureCtx();
        const staleRelationships = [
            {
                id: 'chain:stale',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_STALE_DELEGATE,
                realAddress: ADDR_PURE,
                proxyType: ANY_PROXY_TYPE,
                delay: 0,
                createdAt: '2026-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        const currentRelationships = [
            { ...staleRelationships[0], id: 'chain:current', delegateAddress: ADDR_DELEGATE },
        ];
        const accounts = [
            {
                id: 'p1',
                label: 'Pure',
                address: ADDR_PURE,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.pure_proxy },
            },
            {
                id: 'c1',
                label: 'Controller',
                address: ADDR_DELEGATE,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
        ];
        (ctx as { vault: ApprovalControllerContext['vault'] }).vault = {
            ...ctx.vault,
            unlockedState: null,
            getAccountsPublicMetadataForUi: vi.fn(() => accounts),
            getCachedProxyRelationships: vi.fn(() => staleRelationships),
        } as unknown as ApprovalControllerContext['vault'];
        vi.mocked(preflightLockedProxyRelationships).mockResolvedValue(currentRelationships);
        const record = makePureRecord('req_pure_unlock');
        ctx.approvalRequests[record.id] = record;

        // Locked: the chain read recovers the plan.
        await getRequest(ctx, { requestId: record.id });
        const recovered = await getRequest(ctx, { requestId: record.id });
        expect(recovered.proxyPlan?.kind).toBe(KIND.pure);

        // The user unlocks. The vault state still carries the stale persisted cache; the real
        // preflight rewrites it from chain, which the mock reproduces.
        const unlockedState = {
            accounts,
            proxyRelationships: staleRelationships,
            settings: { autoLockMinutes: 15, network: DEFAULT_NETWORK },
        };
        (ctx.vault as { unlockedState: unknown }).unlockedState = unlockedState;
        vi.mocked(preflightUnlockedProxyRelationships).mockImplementation(async () => {
            unlockedState.proxyRelationships = currentRelationships;
        });

        // Inside the throttle window the held snapshot bridges the gap; the plan must not regress.
        const afterUnlock = await getRequest(ctx, { requestId: record.id });
        expect(afterUnlock.proxyPlan?.kind).toBe(KIND.pure);

        // Once the window opens, the refresh persists into the vault and the snapshot is retired.
        vi.useFakeTimers();
        try {
            vi.advanceTimersByTime(APPROVAL_INCOMPLETE_PLAN_REFRESH_MIN_MS);
            const settled = await getRequest(ctx, { requestId: record.id });
            expect(settled.proxyPlan?.kind).toBe(KIND.pure);
            expect(preflightUnlockedProxyRelationships).toHaveBeenCalledTimes(1);

            const afterRetirement = await getRequest(ctx, { requestId: record.id });
            expect(afterRetirement.proxyPlan?.kind).toBe(KIND.pure);
        } finally {
            vi.useRealTimers();
        }
    });

    it('leaves a complete plan alone', async () => {
        const ctx = makeCtx(true);
        const record = makeSignPayloadRecord({ id: 'req_complete' });
        ctx.approvalRequests[record.id] = record;

        await getRequest(ctx, { requestId: record.id });

        expect(preflightUnlockedProxyRelationships).not.toHaveBeenCalled();
    });
});

describe('getRequest lazy enrich', () => {
    it('persists when enrich mutates pending sign_payload record', async () => {
        const ctx = makeCtx(false);
        const record = makeSignPayloadRecord();
        ctx.approvalRequests[record.id] = record;

        const result = await getRequest(ctx, { requestId: record.id });

        expect(result.proxyPlan).toBeDefined();
        expect(ctx.persistApprovalMap).toHaveBeenCalled();
    });
});
