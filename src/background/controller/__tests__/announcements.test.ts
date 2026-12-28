import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { expectOwnClock } from '../../../test-helpers/order-clock';

vi.mock('../../../platform/browser', () => ({
    webext: {
        storage: { local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() }, session: { get: vi.fn(), set: vi.fn() } },
        alarms: { create: vi.fn(), clear: vi.fn() },
        notifications: { create: vi.fn() },
    },
}));

vi.mock('../../../platform/alarms', () => ({
    scheduleAlarm: vi.fn(async () => undefined),
    clearAlarm: vi.fn(async () => undefined),
}));

vi.mock('../../../platform/notifications', () => ({
    showNotification: vi.fn(),
}));

vi.mock('@polkadot/util-crypto', () => ({
    decodeAddress: vi.fn(() => new Uint8Array(32)),
    encodeAddress: vi.fn(() => '5Real'),
    blake2AsU8a: vi.fn(() => new Uint8Array([0xab])),
}));

vi.mock('@polkadot/util', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@polkadot/util')>();
    return {
        ...actual,
        hexToU8a: vi.fn(() => new Uint8Array([0x04, 0x00])),
        u8aToHex: vi.fn(() => '0xcomputed'),
    };
});

const metadata = vi.hoisted(() => ({ hasBoundary: false }));
vi.mock('../../chain/metadata', () => ({
    parseMetadataHex: vi.fn(() => ({
        unified: {
            pallets: [
                { name: 'Proxy', storage: { items: metadata.hasBoundary ? [{ name: 'AnnouncementValidFrom' }] : [] } },
            ],
        },
    })),
}));

vi.mock('../../chain-utils', () => ({
    enrichChainError: vi.fn((msg: string) => msg),
}));

vi.mock('../../proxy-filter', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../proxy-filter')>()),
    getProxyFilterData: vi.fn(async () => ({
        specVersion: 602,
        types: [],
        filters: [
            { proxyType: 'Staking', mode: 'Allow', calls: [{ palletName: 'subtensorModule', callName: '*' }] },
            { proxyType: 'Transfer', mode: 'Allow', calls: [{ palletName: 'balances', callName: '*' }] },
            { proxyType: 'SmallTransfer', mode: 'Allow', calls: [{ palletName: 'balances', callName: '*' }] },
        ],
    })),
}));

const { assertNothingLostMock, destroyedMock, controllersMock } = vi.hoisted(() => ({
    assertNothingLostMock: vi.fn(async () => undefined),
    destroyedMock: vi.fn(async (): Promise<string[]> => []),
    controllersMock: vi.fn(async (): Promise<unknown[]> => []),
}));
vi.mock('../../proxy-chain', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../proxy-chain')>()),
    assertNothingLost: assertNothingLostMock,
    pureProxiesDestroyedBy: destroyedMock,
    queryChainProxies: controllersMock,
}));

/** The hashes here are made up: by default each record's bytes are its call's. */
const { makesCallHashMock } = vi.hoisted(() => ({ makesCallHashMock: vi.fn(() => true) }));
vi.mock('../../call-hash', () => ({
    makesCallHash: makesCallHashMock,
    keptCall: (calls: Record<string, string> | undefined, callHash: string) => calls?.[callHash],
}));

const { mockWsRpcCall, mockChainHandle, mockDebug } = vi.hoisted(() => ({
    mockWsRpcCall: vi.fn(),
    mockDebug: vi.fn(),
    mockChainHandle: {
        specVersion: 602,
        buildCall: vi.fn(() => new Uint8Array([0x04, 0x00])),
        getSignerPayload: vi.fn(async (_call: unknown, address: string) => ({
            payload: { method: '0x0400', address },
        })),
        getFeeEstimate: vi.fn(async () => 1234n),
        decodeCall: vi.fn(() => ({ palletName: 'balances', methodName: 'transferKeepAlive', args: {} })),
        decodeCallRecursive: vi.fn(() => ({ palletName: 'balances', methodName: 'transferKeepAlive', args: {} })),
        getMetadataHex: vi.fn(() => '0x'),
        getMetadataAtBlock: vi.fn(async () => '0x'),
        getStorage: vi.fn(),
        request: vi.fn(),
    },
}));

vi.mock('../../../shared/logger', () => ({
    debug: mockDebug,
    errDetail: (error: unknown) => (error instanceof Error ? error.message : error),
    catchDebug: (tag: string, message: string, fallback?: (error: unknown) => void) => (error: unknown) => {
        mockDebug(tag, message, error instanceof Error ? error.message : error);
        fallback?.(error);
    },
}));
vi.mock('../../chain', () => ({
    RPC_METHODS: {
        chain_getBlockHash: 'chain_getBlockHash',
        chain_getFinalizedHead: 'chain_getFinalizedHead',
        state_getRuntimeVersion: 'state_getRuntimeVersion',
    },
    getChainHandle: vi.fn(async () => mockChainHandle),
    PALLETS: { Proxy: 'Proxy', MevShield: 'MevShield' },
    STORAGE: { Proxy: { Announcements: 'Announcements', AnnouncementValidFrom: 'AnnouncementValidFrom' } },
    CALLS: {
        Proxy: {
            proxy_announced: 'proxy_announced',
            remove_announcement: 'remove_announcement',
            reject_announcement: 'reject_announcement',
        },
        MevShield: { submit_encrypted: 'submit_encrypted' },
    },
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: mockWsRpcCall,
    // Delegates the finalized-header read to the same wsRpcCall mock, so existing
    // per-test "header then storage" sequences keep lining up. Real reorg-safe
    // logic (finalized head + finalized-hash storage) is covered in rpc.test.ts.
    getFinalizedBlockHeader: vi.fn(async (endpoint: string) => {
        const header = (await mockWsRpcCall(endpoint, 'chain_getHeader', [])) as { number?: string } | null;
        if (!header || typeof header.number !== 'string') return null;
        return { hash: '0xfinalized', number: parseInt(header.number, 16) };
    }),
}));

vi.mock('../../chain/transport', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../chain/transport')>();
    return {
        ...actual,
        trackCallStart: vi.fn(),
        trackCallEnd: vi.fn(),
    };
});

vi.mock('../../signing', () => ({}));

vi.mock('../../signing/engine-papi', () => ({
    signAndSendExtrinsic: vi.fn(),
    signAndSubmitEncrypted: vi.fn(),
}));

vi.mock('../mev-utils', () => ({
    verifyInnerTx: vi.fn(async () => undefined),
}));

vi.mock('../../mev-verify', () => ({
    verifyInnerTransaction: vi.fn(),
}));

vi.mock('../../../domain/vault', () => ({
    addPendingAnnouncement: vi.fn((vault) => vault),
    removeAccountFromVault: vi.fn((vault) => vault),
    removePendingAnnouncement: vi.fn((vault) => vault),
    updateAnnouncementStatus: vi.fn((vault) => vault),
}));

vi.mock('../../../shared/utils', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    createId: vi.fn(() => 'ann_discovered_1'),
    nowIso: vi.fn(() => '2026-01-15T00:00:00.000Z'),
}));

vi.mock('../tx-ops', () => ({
    buildProgressCallback: vi.fn(() => vi.fn()),
}));

vi.mock('../../../shared/ledger-errors', () => ({
    toLedgerUserError: vi.fn((e) => e),
}));

import { u8aToHex } from '@polkadot/util';
import { KIND, type PendingAnnouncement, type VaultAccountPublicInfo } from '../../../shared/types';
import { ANNOUNCEMENT_GRACE_PERIOD_MS, UNKNOWN_CALL_DESCRIPTION } from '../../../shared/constants';
import { REVIEW_CHANGED_ERROR } from '../../../shared/tx-messages';
import { sessionChanged } from '../../signing/session';
import {
    addPendingAnnouncement,
    removeAccountFromVault,
    removePendingAnnouncement,
    updateAnnouncementStatus,
} from '../../../domain/vault';
import { verifyInnerTransaction } from '../../mev-verify';
import { getProxyFilterData } from '../../proxy-filter';

beforeEach(async () => {
    const { u8aToHex } = await import('@polkadot/util');
    vi.mocked(u8aToHex).mockReturnValue('0xcomputed');
});

const REAL_ADDRESS_PREFIX_42 = '5C7LYpP2ZH3tpKbvVvwiVe54AapxErdPBbvkYhe6y9ZBkqWt';
const REAL_ADDRESS_PREFIX_13116 = 'bt3EcTrDXdtqrtyrrAAKHbLynh8AThxcXkUmHYzvzDyP1z6bg';

function makeAnnouncement(overrides: Partial<PendingAnnouncement> = {}): PendingAnnouncement {
    return {
        id: 'ann_1',
        callHash: '0xabc',
        callDataHex: '0x0400',
        description: 'balances.transferKeepAlive',
        announcedAtBlock: 1_000_000,
        delay: 10,
        realAddress: '5PureAddr',
        delegateAddress: '5Delegate',
        proxyType: 'Any',
        status: 'pending',
        createdAt: new Date(Date.now() - 600_000).toISOString(),
        ...overrides,
    };
}

function makeExecutableAnnouncement(overrides: Partial<PendingAnnouncement> = {}): PendingAnnouncement {
    return makeAnnouncement({ callHash: `0x${'ab'.repeat(32)}`, ...overrides });
}

function makeAccount(overrides: Partial<VaultAccountPublicInfo> = {}): VaultAccountPublicInfo {
    return {
        id: 'acct1',
        label: 'Account 1',
        address: '5TestAddr',
        createdAt: '2026-01-01T00:00:00.000Z',
        signer: { kind: 'software' },
        ...overrides,
    } as VaultAccountPublicInfo;
}

describe('refreshAnnouncements — ghost cleanup + on-chain height', () => {
    it('keeps announcement found on-chain and updates announcedAtBlock from height', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'a1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xcomputed',
            announcedAtBlock: 100,
            delay: 10,
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 150 }],
            0n,
        ]);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(1);
        expect(result.announcements[0].announcedAtBlock).toBe(150);
        expect(result.announcements[0].status).toBe('ready');
        expect(result.removedIds).toEqual([]);
    });

    it('persists the on-chain height to the vault, healing a stale announcedAtBlock of 0', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        (updateAnnouncementStatus as any).mockClear();

        // Crash-safe persistence left announcedAtBlock at 0; a valid description means no
        // re-decode, so the status-only path (updateAnnouncementStatus) must carry the height.
        const ann = makeAnnouncement({
            id: 'a1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xcomputed',
            announcedAtBlock: 0,
            delay: 10,
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 150 }],
            0n,
        ]);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(updateAnnouncementStatus).toHaveBeenCalledWith(expect.anything(), 'a1', 'ready', true, 150);
    });

    it('marks announcement pending until currentBlock exceeds announcedAtBlock + delay', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'a2',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xcomputed',
            announcedAtBlock: 1000,
            delay: 10,
        });

        const makeCtx = () =>
            ({
                requireInitialized: vi.fn(),
                vault: {
                    requireUnlockedState: () => ({
                        accounts: [makeAccount({ address: '5Real' })],
                        pendingAnnouncements: [ann],
                        proxyRelationships: [],
                        settings: { network: { rpcEndpoint: 'wss://test' } },
                    }),
                    patchAndPersistVault: vi.fn(async (fn: any) => {
                        fn({ updatedAt: '', networkData: {} });
                    }),
                    buildUnlockedMemory: vi.fn(),
                },
            }) as any;

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0x3f2' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 1000 }],
            0n,
        ]);

        const pendingResult = await refreshAnnouncements(makeCtx(), { accountAddress: '5Real' });
        expect(pendingResult.announcements[0].status).toBe('pending');

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0x3f3' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 1000 }],
            0n,
        ]);

        const readyResult = await refreshAnnouncements(makeCtx(), { accountAddress: '5Real' });
        expect(readyResult.announcements[0].status).toBe('ready');
    });

    it('removes announcement not found on-chain and returns its id in removedIds', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'ghost1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xdef',
            announcedAtBlock: 100,
            createdAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce(undefined);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(0);
        expect(result.removedIds).toEqual(['ghost1']);
    });
});

describe('executeAnnouncement — executorAddress', () => {
    beforeEach(async () => {
        const { u8aToHex } = await import('@polkadot/util');
        vi.mocked(u8aToHex).mockReturnValue(`0x${'ab'.repeat(32)}`);
        mockChainHandle.request.mockImplementation(async (method: string) =>
            method === 'chain_getBlockHash' ? `0x${'00'.repeat(32)}` : '0xfinalized',
        );
        mockChainHandle.getStorage.mockResolvedValue([
            [{ real: '5PureAddr', call_hash: `0x${'ab'.repeat(32)}`, height: 1000000 }],
            0n,
        ]);
    });

    it('uses ann.delegateAddress when executorAddress is not provided', async () => {
        const { executeAnnouncement } = await import('../announcements');
        const ann = makeExecutableAnnouncement();
        const mockAdapter = { isHardware: false };
        const mockOperation = {
            operationId: 'op_1',
            phase: 'signing',
            kind: 'transfer',
            signerKind: 'software',
            createdAt: 0,
            updatedAt: 0,
        };

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [
                        makeAccount({ address: '5TestAddr' }),
                        makeAccount({ address: '5Delegate', signer: { kind: 'software' } }),
                    ],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: {
                        network: {
                            rpcEndpoint: 'wss://test',
                            name: 'Test',
                            genesisHash: `0x${'00'.repeat(32)}`,
                            chainId: 'test',
                        },
                    },
                }),
                patchAndPersistVault: vi.fn(),
                buildUnlockedMemory: vi.fn(),
            },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: vi.fn(() => mockAdapter),
            createTxOperation: vi.fn(async () => mockOperation),
            updateTxOperation: vi.fn(),
        } as any;

        const result = await executeAnnouncement(ctx, {
            accountAddress: '5TestAddr',
            announcementId: 'ann_1',
            password: 'pass',
        });

        expect(result.operationId).toBe('op_1');
        expect(ctx.createAdapterFromUnlockedState).toHaveBeenCalledWith(expect.anything(), '5Delegate');
    });

    it('is awaited no longer than another order', async () => {
        const { executeAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        const network = { rpcEndpoint: 'wss://test', name: 'Test', genesisHash: `0x${'00'.repeat(32)}` };
        const state = {
            accounts: [makeAccount(), makeAccount({ address: '5Delegate' })],
            pendingAnnouncements: [makeExecutableAnnouncement()],
            proxyRelationships: [],
            settings: { network },
        };
        const ctx = {
            requireInitialized: vi.fn(),
            vault: { requireUnlockedState: () => state },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: () => ({ signerKind: 'software' }),
            createTxOperation: vi.fn(async () => ({ operationId: 'op_1' })),
            updateTxOperation: vi.fn(),
        } as any;
        const order = { accountAddress: '5TestAddr', announcementId: 'ann_1', password: 'pass' };
        const [announcement] = state.pendingAnnouncements;
        const press = () => executeAnnouncement(ctx, order);
        const paid = {
            palletName: 'balances',
            methodName: 'transferKeepAlive',
            args: { dest: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty', value: 1_500_000_000n },
        };
        mockChainHandle.decodeCallRecursive.mockReturnValue(paid);
        onTestFinished(() => void mockChainHandle.decodeCallRecursive.mockReset());
        announcement.decodedArgs = [
            { name: 'dest', value: paid.args.dest },
            { name: 'value', value: String(paid.args.value) },
        ];
        const named = `Execute Announcement · Transfer TAO · 1.5 TAO · 5FHneW46...M694ty · ${announcement.callHash}`;
        await expectOwnClock(ctx, vi.mocked(signAndSendExtrinsic), press, named);
    });

    it('signs nothing when the announced call would destroy a pure proxy still holding something', async () => {
        const { executeAnnouncement } = await import('../announcements');
        const ann = makeExecutableAnnouncement();
        const network = {
            rpcEndpoint: 'wss://test',
            name: 'Test',
            genesisHash: `0x${'00'.repeat(32)}`,
            chainId: 'test',
        };
        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [
                        makeAccount({ address: '5TestAddr' }),
                        makeAccount({ address: '5Delegate', signer: { kind: 'software' } }),
                    ],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network },
                }),
            },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: vi.fn(() => ({ isHardware: false })),
            createTxOperation: vi.fn(),
        } as any;
        assertNothingLostMock.mockRejectedValueOnce(new Error('has funds'));
        const givenUp = [{ address: '5Real', taoRao: '7', stakes: [], lendingPositions: 0 }];

        await expect(
            executeAnnouncement(ctx, {
                accountAddress: '5TestAddr',
                announcementId: 'ann_1',
                password: 'pass',
                givenUp,
            }),
        ).rejects.toThrow('has funds');
        expect(assertNothingLostMock).toHaveBeenCalledWith('wss://test', ann.callDataHex, givenUp);
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
    });

    it('uses executorAddress when provided', async () => {
        const { executeAnnouncement } = await import('../announcements');
        const ann = makeExecutableAnnouncement();
        const mockAdapter = { isHardware: false };
        const mockOperation = {
            operationId: 'op_2',
            phase: 'signing',
            kind: 'transfer',
            signerKind: 'software',
            createdAt: 0,
            updatedAt: 0,
        };

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [
                        makeAccount({ address: '5TestAddr' }),
                        makeAccount({ address: '5Delegate', signer: { kind: 'software' } }),
                        makeAccount({ address: '5Executor', signer: { kind: 'software' } }),
                    ],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: {
                        network: {
                            rpcEndpoint: 'wss://test',
                            name: 'Test',
                            genesisHash: `0x${'00'.repeat(32)}`,
                            chainId: 'test',
                        },
                    },
                }),
                patchAndPersistVault: vi.fn(),
                buildUnlockedMemory: vi.fn(),
            },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: vi.fn(() => mockAdapter),
            createTxOperation: vi.fn(async () => mockOperation),
            updateTxOperation: vi.fn(),
        } as any;

        const result = await executeAnnouncement(ctx, {
            accountAddress: '5TestAddr',
            announcementId: 'ann_1',
            executorAddress: '5Executor',
            password: 'pass',
        });

        expect(result.operationId).toBe('op_2');
        expect(ctx.createAdapterFromUnlockedState).toHaveBeenCalledWith(expect.anything(), '5Executor');
    });

    it('uses executorAddress over signatoryAddress for multisig announcement', async () => {
        const { executeAnnouncement } = await import('../announcements');
        const ann = makeExecutableAnnouncement({ multisigAddress: '5Multisig' });
        const mockAdapter = { isHardware: false };
        const mockOperation = {
            operationId: 'op_3',
            phase: 'signing',
            kind: 'transfer',
            signerKind: 'software',
            createdAt: 0,
            updatedAt: 0,
        };

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [
                        makeAccount({ address: '5TestAddr' }),
                        makeAccount({ address: '5Signatory', signer: { kind: 'software' } }),
                        makeAccount({ address: '5Executor', signer: { kind: 'software' } }),
                    ],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: {
                        network: {
                            rpcEndpoint: 'wss://test',
                            name: 'Test',
                            genesisHash: `0x${'00'.repeat(32)}`,
                            chainId: 'test',
                        },
                    },
                }),
                patchAndPersistVault: vi.fn(),
                buildUnlockedMemory: vi.fn(),
            },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: vi.fn(() => mockAdapter),
            createTxOperation: vi.fn(async () => mockOperation),
            updateTxOperation: vi.fn(),
        } as any;

        const result = await executeAnnouncement(ctx, {
            accountAddress: '5TestAddr',
            announcementId: 'ann_1',
            signatoryAddress: '5Signatory',
            executorAddress: '5Executor',
            password: 'pass',
        });

        expect(result.operationId).toBe('op_3');
        expect(ctx.createAdapterFromUnlockedState).toHaveBeenCalledWith(expect.anything(), '5Executor');
    });

    it('falls back to signatoryAddress for multisig when no executorAddress', async () => {
        const { executeAnnouncement } = await import('../announcements');
        const ann = makeExecutableAnnouncement({ multisigAddress: '5Multisig' });
        const mockAdapter = { isHardware: false };
        const mockOperation = {
            operationId: 'op_4',
            phase: 'signing',
            kind: 'transfer',
            signerKind: 'software',
            createdAt: 0,
            updatedAt: 0,
        };

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [
                        makeAccount({ address: '5TestAddr' }),
                        makeAccount({ address: '5Signatory', signer: { kind: 'software' } }),
                    ],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: {
                        network: {
                            rpcEndpoint: 'wss://test',
                            name: 'Test',
                            genesisHash: `0x${'00'.repeat(32)}`,
                            chainId: 'test',
                        },
                    },
                }),
                patchAndPersistVault: vi.fn(),
                buildUnlockedMemory: vi.fn(),
            },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: vi.fn(() => mockAdapter),
            createTxOperation: vi.fn(async () => mockOperation),
            updateTxOperation: vi.fn(),
        } as any;

        const result = await executeAnnouncement(ctx, {
            accountAddress: '5TestAddr',
            announcementId: 'ann_1',
            signatoryAddress: '5Signatory',
            password: 'pass',
        });

        expect(result.operationId).toBe('op_4');
        expect(ctx.createAdapterFromUnlockedState).toHaveBeenCalledWith(expect.anything(), '5Signatory');
    });

    it.each<Partial<PendingAnnouncement>>([
        { description: 'system.remark' },
        { decodedArgs: [{ name: 'dest', value: '5Else' }] },
    ])('signs nothing under other words than those of the call: %j', async (words) => {
        vi.clearAllMocks();
        const { executeAnnouncement, estimateExecuteAnnouncementFee } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        const state = {
            accounts: [makeAccount({ address: '5TestAddr' }), makeAccount({ address: '5Delegate' })],
            pendingAnnouncements: [makeExecutableAnnouncement(words)],
            proxyRelationships: [],
            settings: { network: { rpcEndpoint: 'wss://test', genesisHash: `0x${'00'.repeat(32)}` } },
        };
        const ctx = {
            requireInitialized: vi.fn(),
            vault: { requireUnlockedState: () => state },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: vi.fn(() => ({ signerKind: 'software' })),
            createTxOperation: vi.fn(async () => ({ operationId: 'op' })),
            updateTxOperation: vi.fn(),
        } as any;
        const request = { accountAddress: '5TestAddr', announcementId: 'ann_1' };
        const changed = 'accounts:messageAuthority.changed';
        await expect(estimateExecuteAnnouncementFee(ctx, { ...request, kind: 'execute' })).rejects.toThrow(changed);
        await expect(executeAnnouncement(ctx, { ...request, password: 'pass' })).rejects.toThrow(changed);
        expect(signAndSendExtrinsic).not.toHaveBeenCalled();
    });

    it.each(['success', 'execution failure', 'cleanup failure', 'another record', 'interrupted batch'] as const)(
        'forgets a pure proxy once the call that destroys it is executed: %s',
        async (outcome) => {
            vi.clearAllMocks();
            const { executeAnnouncement } = await import('../announcements');
            const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
            if (outcome === 'execution failure') {
                vi.mocked(signAndSendExtrinsic).mockRejectedValueOnce(new Error('execution rejected'));
            } else
                vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({
                    txHash: '0xtx',
                    blockHash: '0xblock',
                    blockNumber: '1',
                    events: [],
                });
            destroyedMock.mockResolvedValue(outcome === 'another record' ? [] : ['5PureAddr']);
            controllersMock.mockResolvedValue(outcome === 'interrupted batch' ? [{ delegate: '5Delegate' }] : []);
            // Only the call decides which account is forgotten.
            const extra = { postExecuteAction: { kind: 'remove_account', address: '5Delegate' } } as object;
            const ann = makeExecutableAnnouncement(outcome === 'another record' ? extra : {});
            const operation = {
                operationId: 'op_cleanup_failure',
                phase: 'signing',
                kind: 'transfer',
                signerKind: 'software',
                createdAt: 0,
                updatedAt: 0,
            };
            const updateTxOperation = vi.fn(async () => operation);
            const permissionCoordinator = {
                mutate: vi.fn(async (mutate) => {
                    if (outcome === 'cleanup failure') throw new Error('local storage failed');
                    return mutate(state);
                }),
            };
            const state = {
                accounts: [
                    makeAccount({ address: '5TestAddr' }),
                    makeAccount({ address: '5Delegate', signer: { kind: 'software' } }),
                    makeAccount({ address: '5PureAddr', signer: { kind: 'pure_proxy' } }),
                ],
                pendingAnnouncements: [ann],
                proxyRelationships: [],
                settings: {
                    network: {
                        rpcEndpoint: 'wss://test',
                        name: 'Test',
                        genesisHash: `0x${'00'.repeat(32)}`,
                        chainId: 'test',
                    },
                },
            };
            const ctx = {
                requireInitialized: vi.fn(),
                vault: {
                    requireUnlockedState: () => state,
                    unlockedState: state,
                    updatePureProxyCacheForAddress: vi.fn(async () => undefined),
                    patchAndPersistVault: vi.fn(async (patch) => patch(state)),
                },
                permissionCoordinator,
                verifyAuthForTransaction: vi.fn(),
                createAdapterFromUnlockedState: vi.fn(() => ({
                    signerKind: 'software',
                    signingTimeoutMs: 60_000,
                })),
                createTxOperation: vi.fn(async () => operation),
                updateTxOperation,
            } as any;

            await executeAnnouncement(ctx, {
                accountAddress: '5TestAddr',
                announcementId: ann.id,
                password: 'pass',
            });
            await vi.waitFor(() =>
                expect(updateTxOperation).toHaveBeenCalledWith(
                    operation.operationId,
                    expect.objectContaining({ phase: outcome === 'execution failure' ? 'error' : 'done' }),
                ),
            );
            if (outcome === 'execution failure') {
                expect(permissionCoordinator.mutate).not.toHaveBeenCalled();
                expect(removeAccountFromVault).not.toHaveBeenCalled();
                return;
            }
            if (outcome === 'another record' || outcome === 'interrupted batch') {
                await vi.waitFor(() => expect(removePendingAnnouncement).toHaveBeenCalledWith(state, ann.id));
                expect(removeAccountFromVault).not.toHaveBeenCalled();
                return;
            }
            expect(destroyedMock).toHaveBeenCalledWith(mockChainHandle, 'wss://test', ann.callDataHex);
            expect(controllersMock).toHaveBeenCalledWith('wss://test', '5PureAddr', '0xblock');
            expect(permissionCoordinator.mutate).toHaveBeenCalledTimes(1);
            expect(updateTxOperation).toHaveBeenCalledWith(
                operation.operationId,
                expect.objectContaining({ phase: 'done', finalizationStatus: 'in_block' }),
            );
            expect(updateTxOperation).not.toHaveBeenCalledWith(
                operation.operationId,
                expect.objectContaining({ phase: 'error', finalizationStatus: 'failed' }),
            );
            if (outcome === 'success') {
                expect(removePendingAnnouncement).toHaveBeenCalledWith(state, ann.id);
                expect(removeAccountFromVault).toHaveBeenCalledWith(state, ann.realAddress, true);
                expect(vi.mocked(signAndSendExtrinsic).mock.invocationCallOrder[0]).toBeLessThan(
                    permissionCoordinator.mutate.mock.invocationCallOrder[0],
                );
            }
        },
    );
});

describe('cancelAnnouncement — direct delegate', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(verifyInnerTransaction).mockResolvedValue({ found: true, success: true });
    });

    function cancelContext(overrides: { storedEntries?: unknown[]; realAddress?: string } = {}) {
        const realAddress = overrides.realAddress ?? '5Real';
        const ann = makeAnnouncement({ realAddress, delegateAddress: '5Delegate' });
        const state = {
            accounts: [
                makeAccount({ address: realAddress, signer: { kind: 'software' } }),
                makeAccount({ address: '5Delegate', signer: { kind: 'software' } }),
            ],
            pendingAnnouncements: [ann],
            proxyRelationships: [],
            settings: {
                network: {
                    rpcEndpoint: 'wss://test',
                    name: 'Test',
                    genesisHash: `0x${'00'.repeat(32)}`,
                    chainId: 'test',
                },
            },
        };
        const patchAndPersistVault = vi.fn(async (mutate: any) => mutate(state));
        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => state,
                patchAndPersistVault,
            },
            verifyAuthForTransaction: vi.fn(async () => undefined),
            createAdapterFromUnlockedState: vi.fn(() => ({ signerKind: 'software', signingTimeoutMs: 60_000 })),
            createTxOperation: vi.fn(async () => ({ operationId: 'op_cancel', signerKind: 'software' })),
            updateTxOperation: vi.fn(async () => undefined),
        } as any;
        mockChainHandle.getStorage.mockResolvedValue([overrides.storedEntries ?? [], 0n]);
        return { ann, ctx, patchAndPersistVault, state };
    }

    it('builds remove_announcement, signs as the delegate, and cleans up only after exact chain proofs', async () => {
        const { cancelAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({
            txHash: '0xtx',
            blockHash: '0xblock',
            blockNumber: '42',
            events: [],
        });
        const { ann, ctx, patchAndPersistVault } = cancelContext();

        await expect(
            cancelAnnouncement(ctx, {
                accountAddress: ann.delegateAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).resolves.toEqual({ operationId: 'op_cancel' });

        expect(ctx.verifyAuthForTransaction).toHaveBeenCalledWith('secret', undefined);
        expect(ctx.createAdapterFromUnlockedState).toHaveBeenCalledWith(expect.anything(), ann.delegateAddress);
        await vi.waitFor(() => expect(signAndSendExtrinsic).toHaveBeenCalledTimes(1));
        expect(mockChainHandle.buildCall).toHaveBeenCalledWith('Proxy', 'remove_announcement', {
            real: { Id: ann.realAddress },
            call_hash: ann.callHash,
        });
        expect(signAndSendExtrinsic).toHaveBeenCalledWith(
            'wss://test',
            ann.delegateAddress,
            expect.any(Uint8Array),
            expect.anything(),
            expect.anything(),
            expect.any(Function),
            { time: expect.anything() },
        );
        await vi.waitFor(() => expect(patchAndPersistVault).toHaveBeenCalledTimes(1));
        expect(verifyInnerTransaction).toHaveBeenCalledWith(mockChainHandle, '0xblock', '0xtx');
        expect(mockChainHandle.getStorage).toHaveBeenCalledWith(
            'Proxy',
            'Announcements',
            [ann.delegateAddress],
            '0xblock',
        );
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(
            'op_cancel',
            expect.objectContaining({ phase: 'done', txHash: '0xtx', blockHash: '0xblock' }),
        );
        expect(vi.mocked(removePendingAnnouncement)).toHaveBeenCalledWith(expect.anything(), ann.id);
        expect(vi.mocked(verifyInnerTransaction).mock.invocationCallOrder[0]).toBeLessThan(
            mockChainHandle.getStorage.mock.invocationCallOrder[0],
        );
        expect(mockChainHandle.getStorage.mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(removePendingAnnouncement).mock.invocationCallOrder[0],
        );
    });

    it.each([
        ['ExtrinsicFailed', { found: true, success: false, error: 'Proxy.NotFound' }],
        ['missing transaction', { found: false, success: false }],
        ['RPC verification failure', { found: false, success: false, error: 'RPC down' }],
        ['missing success event', { found: true, success: false }],
    ])('does not accept storage absence after %s', async (_label, verification) => {
        const { cancelAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({
            txHash: '0xtx',
            blockHash: '0xblock',
            blockNumber: '42',
            events: [],
        });
        vi.mocked(verifyInnerTransaction).mockResolvedValueOnce(verification);
        const { ann, ctx, patchAndPersistVault } = cancelContext();

        await cancelAnnouncement(ctx, {
            accountAddress: ann.delegateAddress,
            announcementId: ann.id,
            password: 'secret',
        });

        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'op_cancel',
                expect.objectContaining({
                    phase: 'error',
                    finalizationStatus: 'failed',
                    error: 'common:announcement.cancellationVerificationFailed',
                }),
            ),
        );
        expect(mockChainHandle.getStorage).not.toHaveBeenCalled();
        expect(patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('does not accept storage absence when the inclusion block hash is missing', async () => {
        const { cancelAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({ txHash: '0xtx', events: [] });
        const { ann, ctx, patchAndPersistVault } = cancelContext();

        await cancelAnnouncement(ctx, {
            accountAddress: ann.delegateAddress,
            announcementId: ann.id,
            password: 'secret',
        });

        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'op_cancel',
                expect.objectContaining({
                    phase: 'error',
                    finalizationStatus: 'failed',
                    error: 'common:announcement.cancellationVerificationFailed',
                }),
            ),
        );
        expect(verifyInnerTransaction).not.toHaveBeenCalled();
        expect(mockChainHandle.getStorage).not.toHaveBeenCalled();
        expect(patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('returns the storage verification error key and preserves local state when the exact read fails', async () => {
        const { cancelAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({
            txHash: '0xtx',
            blockHash: '0xblock',
            blockNumber: '42',
            events: [],
        });
        mockChainHandle.getStorage.mockRejectedValueOnce(new Error('RPC storage read failed'));
        const { ann, ctx, patchAndPersistVault } = cancelContext();

        await cancelAnnouncement(ctx, {
            accountAddress: ann.delegateAddress,
            announcementId: ann.id,
            password: 'secret',
        });

        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'op_cancel',
                expect.objectContaining({
                    phase: 'error',
                    finalizationStatus: 'failed',
                    error: 'common:announcement.cancellationStorageVerificationFailed',
                }),
            ),
        );
        expect(patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('keeps terminal chain success when local pending cleanup fails', async () => {
        const { cancelAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({
            txHash: '0xtx',
            blockHash: '0xblock',
            blockNumber: '42',
            events: [],
        });
        const { ann, ctx, patchAndPersistVault } = cancelContext();
        patchAndPersistVault.mockRejectedValueOnce(new Error('local persistence failed'));

        await expect(
            cancelAnnouncement(ctx, {
                accountAddress: ann.delegateAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).resolves.toEqual({ operationId: 'op_cancel' });

        await vi.waitFor(() => expect(patchAndPersistVault).toHaveBeenCalledTimes(1));
        await new Promise<void>((resolve) => queueMicrotask(() => queueMicrotask(resolve)));
        expect(ctx.updateTxOperation.mock.calls.map(([, update]: any[]) => update.phase)).toEqual(['done']);
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(
            'op_cancel',
            expect.objectContaining({ phase: 'done', txHash: '0xtx', blockHash: '0xblock' }),
        );
    });

    it('preserves local state when the announcement remains under another SS58 prefix', async () => {
        const { cancelAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({ txHash: '0xtx', blockHash: '0xblock', events: [] });
        const { ann, ctx, patchAndPersistVault } = cancelContext({
            realAddress: REAL_ADDRESS_PREFIX_42,
            storedEntries: [{ real: REAL_ADDRESS_PREFIX_13116, call_hash: '0xabc' }],
        });

        await cancelAnnouncement(ctx, {
            accountAddress: ann.delegateAddress,
            announcementId: ann.id,
            password: 'secret',
        });

        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'op_cancel',
                expect.objectContaining({
                    phase: 'error',
                    finalizationStatus: 'failed',
                    error: 'common:announcement.cancellationStateMismatch',
                }),
            ),
        );
        expect(patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('fails closed when the announcement is removed during auth', async () => {
        const { cancelAnnouncement } = await import('../announcements');
        const { ann, ctx, state } = cancelContext();
        ctx.verifyAuthForTransaction.mockImplementationOnce(async () => {
            state.pendingAnnouncements = [];
        });

        await expect(
            cancelAnnouncement(ctx, {
                accountAddress: ann.delegateAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).rejects.toThrow('Announcement is no longer available after authentication.');
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
    });

    it('fails closed when the announcement identity changes during auth', async () => {
        const { cancelAnnouncement } = await import('../announcements');
        const { ann, ctx, state } = cancelContext();
        ctx.verifyAuthForTransaction.mockImplementationOnce(async () => {
            state.pendingAnnouncements = [{ ...ann, callHash: '0xchanged' }];
        });

        await expect(
            cancelAnnouncement(ctx, {
                accountAddress: ann.delegateAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).rejects.toThrow('Announcement changed during authentication.');
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
    });

    it('fails closed when the network changes during auth', async () => {
        const { cancelAnnouncement } = await import('../announcements');
        const { ann, ctx, state } = cancelContext();
        ctx.verifyAuthForTransaction.mockImplementationOnce(async () => {
            state.settings.network = { ...state.settings.network, rpcEndpoint: 'wss://other' };
        });

        await expect(
            cancelAnnouncement(ctx, {
                accountAddress: ann.delegateAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).rejects.toThrow('Network changed during authentication.');
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
    });
});

describe('rejectAnnouncement — direct real account', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(verifyInnerTransaction).mockResolvedValue({ found: true, success: true });
    });

    function rejectContext(
        overrides: {
            realKind?: string;
            storedEntries?: unknown[];
            walletRealAddress?: string;
            announcementRealAddress?: string;
        } = {},
    ) {
        const walletRealAddress = overrides.walletRealAddress ?? '5Real';
        const ann = makeAnnouncement({
            realAddress: overrides.announcementRealAddress ?? walletRealAddress,
            delegateAddress: '5Delegate',
        });
        const state = {
            accounts: [
                makeAccount({ address: walletRealAddress, signer: { kind: overrides.realKind ?? 'software' } as any }),
                makeAccount({ address: '5Delegate', signer: { kind: 'software' } }),
            ],
            pendingAnnouncements: [ann],
            proxyRelationships: [],
            settings: {
                network: {
                    rpcEndpoint: 'wss://test',
                    name: 'Test',
                    genesisHash: `0x${'00'.repeat(32)}`,
                    chainId: 'test',
                },
            },
        };
        const patchAndPersistVault = vi.fn(async (mutate: any) => mutate(state));
        const adapter = { signerKind: 'software', signingTimeoutMs: 60_000 };
        const operation = { operationId: 'op_reject', signerKind: 'software' };
        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => state,
                patchAndPersistVault,
            },
            verifyAuthForTransaction: vi.fn(async () => undefined),
            createAdapterFromUnlockedState: vi.fn(() => adapter),
            createTxOperation: vi.fn(async () => operation),
            updateTxOperation: vi.fn(async () => undefined),
        } as any;
        mockChainHandle.getStorage.mockResolvedValue([overrides.storedEntries ?? [], 0n]);
        return { ann, ctx, patchAndPersistVault, state };
    }

    it('builds reject_announcement, authenticates, signs as the real account, and cleans up after storage absence', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({
            txHash: '0xtx',
            blockHash: '0xblock',
            blockNumber: '42',
            events: [],
        });
        const { ann, ctx, patchAndPersistVault } = rejectContext();

        await expect(
            rejectAnnouncement(ctx, {
                accountAddress: ann.realAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).resolves.toEqual({ operationId: 'op_reject' });

        expect(ctx.verifyAuthForTransaction).toHaveBeenCalledWith('secret', undefined);
        expect(ctx.createAdapterFromUnlockedState).toHaveBeenCalledWith(expect.anything(), ann.realAddress);
        await vi.waitFor(() => expect(signAndSendExtrinsic).toHaveBeenCalledTimes(1));
        expect(mockChainHandle.buildCall).toHaveBeenCalledWith('Proxy', 'reject_announcement', {
            delegate: { Id: ann.delegateAddress },
            call_hash: ann.callHash,
        });
        expect(signAndSendExtrinsic).toHaveBeenCalledWith(
            'wss://test',
            ann.realAddress,
            expect.any(Uint8Array),
            expect.anything(),
            expect.anything(),
            expect.any(Function),
            { time: expect.anything() },
        );
        await vi.waitFor(() => expect(patchAndPersistVault).toHaveBeenCalledTimes(1));
        expect(verifyInnerTransaction).toHaveBeenCalledWith(mockChainHandle, '0xblock', '0xtx');
        expect(mockChainHandle.getStorage).toHaveBeenCalledWith(
            'Proxy',
            'Announcements',
            [ann.delegateAddress],
            '0xblock',
        );
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(
            'op_reject',
            expect.objectContaining({ phase: 'done', txHash: '0xtx', blockHash: '0xblock' }),
        );
        expect(vi.mocked(removePendingAnnouncement)).toHaveBeenCalledWith(expect.anything(), ann.id);
        expect(vi.mocked(verifyInnerTransaction).mock.invocationCallOrder[0]).toBeLessThan(
            mockChainHandle.getStorage.mock.invocationCallOrder[0],
        );
        expect(mockChainHandle.getStorage.mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(removePendingAnnouncement).mock.invocationCallOrder[0],
        );
    });

    it('signs with the wallet account when the announcement uses another SS58 prefix', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const walletRealAddress = 'bt3EcTrDXdtqrtyrrAAKHbLynh8AThxcXkUmHYzvzDyP1z6bg';
        const announcementRealAddress = '5C7LYpP2ZH3tpKbvVvwiVe54AapxErdPBbvkYhe6y9ZBkqWt';
        const { ann, ctx } = rejectContext({ walletRealAddress, announcementRealAddress });

        await expect(
            rejectAnnouncement(ctx, {
                accountAddress: walletRealAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).resolves.toEqual({ operationId: 'op_reject' });

        expect(ctx.createAdapterFromUnlockedState).toHaveBeenCalledWith(expect.anything(), walletRealAddress);
    });

    it.each([
        ['ExtrinsicFailed', { found: true, success: false, error: 'Proxy.NotFound' }],
        ['missing transaction', { found: false, success: false }],
        ['RPC verification failure', { found: false, success: false, error: 'RPC down' }],
        ['missing success event', { found: true, success: false }],
    ])('does not accept storage absence after %s', async (_label, verification) => {
        const { rejectAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({
            txHash: '0xtx',
            blockHash: '0xblock',
            blockNumber: '42',
            events: [],
        });
        vi.mocked(verifyInnerTransaction).mockResolvedValueOnce(verification);
        const { ann, ctx, patchAndPersistVault } = rejectContext();

        await rejectAnnouncement(ctx, {
            accountAddress: ann.realAddress,
            announcementId: ann.id,
            password: 'secret',
        });

        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'op_reject',
                expect.objectContaining({
                    phase: 'error',
                    finalizationStatus: 'failed',
                    error: 'common:announcement.cancellationVerificationFailed',
                }),
            ),
        );
        expect(mockChainHandle.getStorage).not.toHaveBeenCalled();
        expect(patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('does not accept storage absence when the inclusion block hash is missing', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({ txHash: '0xtx', events: [] });
        const { ann, ctx, patchAndPersistVault } = rejectContext();

        await rejectAnnouncement(ctx, {
            accountAddress: ann.realAddress,
            announcementId: ann.id,
            password: 'secret',
        });

        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'op_reject',
                expect.objectContaining({
                    phase: 'error',
                    finalizationStatus: 'failed',
                    error: 'common:announcement.cancellationVerificationFailed',
                }),
            ),
        );
        expect(verifyInnerTransaction).not.toHaveBeenCalled();
        expect(mockChainHandle.getStorage).not.toHaveBeenCalled();
        expect(patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('logs an unreadable exact-block storage state and returns its deterministic i18n key', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({
            txHash: '0xtx',
            blockHash: '0xblock',
            blockNumber: '42',
            events: [],
        });
        const storageError = new Error('RPC storage read failed');
        mockChainHandle.getStorage.mockRejectedValueOnce(storageError);
        const { ann, ctx, patchAndPersistVault } = rejectContext();

        await rejectAnnouncement(ctx, {
            accountAddress: ann.realAddress,
            announcementId: ann.id,
            password: 'secret',
        });

        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'op_reject',
                expect.objectContaining({
                    phase: 'error',
                    finalizationStatus: 'failed',
                    error: 'common:announcement.cancellationStorageVerificationFailed',
                }),
            ),
        );
        expect(mockDebug).toHaveBeenCalledWith(
            '[announcements]',
            'post-cancellation storage verification failed',
            storageError.message,
        );
        expect(patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('estimates the exact Reject call fee for the stored real account', async () => {
        const { estimateExecuteAnnouncementFee } = await import('../announcements');
        const { ann, ctx } = rejectContext();

        await expect(
            estimateExecuteAnnouncementFee(ctx, {
                accountAddress: ann.realAddress,
                announcementId: ann.id,
                executorAddress: '5Attacker',
                kind: 'reject',
            }),
        ).resolves.toEqual({ estimatedFeeRao: '1234' });

        expect(mockChainHandle.buildCall).toHaveBeenCalledWith('Proxy', 'reject_announcement', {
            delegate: { Id: ann.delegateAddress },
            call_hash: ann.callHash,
        });
        expect(mockChainHandle.getSignerPayload).toHaveBeenCalledWith(expect.any(Uint8Array), ann.realAddress);
    });

    it('fails closed when the UI account does not match the stored real role', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const { ann, ctx } = rejectContext();

        await expect(
            rejectAnnouncement(ctx, { accountAddress: '5Delegate', announcementId: ann.id, password: 'secret' }),
        ).rejects.toThrow('Account is not the announcement real account.');
        expect(ctx.createAdapterFromUnlockedState).not.toHaveBeenCalled();
    });

    it('does not expose a direct Reject adapter for a real multisig account', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const { ann, ctx } = rejectContext({ realKind: 'multisig' });

        await expect(
            rejectAnnouncement(ctx, {
                accountAddress: ann.realAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).rejects.toThrow('Direct announcement rejection is unavailable.');
        expect(ctx.createAdapterFromUnlockedState).not.toHaveBeenCalled();
    });

    it('fails closed when the announcement is removed during auth', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const { ann, ctx, state } = rejectContext();
        ctx.verifyAuthForTransaction.mockImplementationOnce(async () => {
            state.pendingAnnouncements = [];
        });

        await expect(
            rejectAnnouncement(ctx, {
                accountAddress: ann.realAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).rejects.toThrow('Announcement is no longer available after authentication.');
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
    });

    it('fails closed when the announcement identity changes during auth', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const { ann, ctx, state } = rejectContext();
        ctx.verifyAuthForTransaction.mockImplementationOnce(async () => {
            state.pendingAnnouncements = [{ ...ann, delegateAddress: '5ChangedDelegate' }];
        });

        await expect(
            rejectAnnouncement(ctx, {
                accountAddress: ann.realAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).rejects.toThrow('Announcement changed during authentication.');
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
    });

    it('fails closed when the network changes during auth', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const { ann, ctx, state } = rejectContext();
        ctx.verifyAuthForTransaction.mockImplementationOnce(async () => {
            state.settings.network = { ...state.settings.network, chainId: 'other' };
        });

        await expect(
            rejectAnnouncement(ctx, {
                accountAddress: ann.realAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).rejects.toThrow('Network changed during authentication.');
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
    });

    it('keeps terminal chain success when local pending cleanup fails', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({
            txHash: '0xtx',
            blockHash: '0xblock',
            blockNumber: '42',
            events: [],
        });
        const { ann, ctx, patchAndPersistVault } = rejectContext();
        patchAndPersistVault.mockRejectedValueOnce(new Error('local persistence failed'));

        await expect(
            rejectAnnouncement(ctx, {
                accountAddress: ann.realAddress,
                announcementId: ann.id,
                password: 'secret',
            }),
        ).resolves.toEqual({ operationId: 'op_reject' });

        await vi.waitFor(() => expect(patchAndPersistVault).toHaveBeenCalledTimes(1));
        await new Promise<void>((resolve) => queueMicrotask(() => queueMicrotask(resolve)));
        expect(ctx.updateTxOperation.mock.calls.map(([, update]: any[]) => update.phase)).toEqual(['done']);
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(
            'op_reject',
            expect.objectContaining({ phase: 'done', txHash: '0xtx', blockHash: '0xblock' }),
        );
    });

    it('preserves local state when the announcement remains under another SS58 prefix', async () => {
        const { rejectAnnouncement } = await import('../announcements');
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({ txHash: '0xtx', blockHash: '0xblock', events: [] });
        const { ann, ctx, patchAndPersistVault } = rejectContext({
            walletRealAddress: REAL_ADDRESS_PREFIX_42,
            announcementRealAddress: REAL_ADDRESS_PREFIX_42,
            storedEntries: [{ real: REAL_ADDRESS_PREFIX_13116, call_hash: '0xabc' }],
        });

        await rejectAnnouncement(ctx, {
            accountAddress: ann.realAddress,
            announcementId: ann.id,
            password: 'secret',
        });

        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'op_reject',
                expect.objectContaining({
                    phase: 'error',
                    finalizationStatus: 'failed',
                    error: 'common:announcement.cancellationStateMismatch',
                }),
            ),
        );
        expect(patchAndPersistVault).not.toHaveBeenCalled();
    });
});

describe('reconcileAnnouncementsForDelegate — stored-only target', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    function storedOnlyContext(ann: PendingAnnouncement) {
        const state = {
            accounts: [makeAccount({ address: ann.realAddress })],
            pendingAnnouncements: [ann],
            proxyRelationships: [],
            announcementCallDataCache: {},
            settings: { network: { rpcEndpoint: 'wss://test', genesisHash: '0xgenesis' } },
        };
        const patchAndPersistVault = vi.fn(async (mutate: any) => mutate(state));
        const ctx = {
            vault: {
                requireUnlockedState: () => state,
                unlockedState: state,
                patchAndPersistVault,
            },
        } as any;
        return { ctx, patchAndPersistVault, state };
    }

    it('refreshes the exact stored identity through its external delegate without importing foreign entries', async () => {
        const { reconcileAnnouncementsForDelegate } = await import('../announcements');
        const ann = makeAnnouncement({
            id: 'stored-real-only',
            realAddress: '5Real',
            delegateAddress: '5ExternalDelegate',
            callHash: '0xtracked',
            announcedAtBlock: 80,
            delay: 10,
            confirmedOnChain: true,
        });
        const { ctx } = storedOnlyContext(ann);
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [
                { real: ann.realAddress, call_hash: ann.callHash, height: 80 },
                { real: '5Foreign', call_hash: '0xforeign', height: 70 },
            ],
            0n,
        ]);

        const result = await reconcileAnnouncementsForDelegate(
            ctx,
            {
                delegateAddress: ann.delegateAddress,
                exactAnnouncementIds: [ann.id],
                discoverUnknown: false,
            },
            { hash: '0xfinalized', number: 100 },
        );

        expect(mockChainHandle.getStorage).toHaveBeenCalledWith(
            'Proxy',
            'Announcements',
            [ann.delegateAddress],
            '0xfinalized',
        );
        expect(result.announcements).toEqual([expect.objectContaining({ id: ann.id, status: 'ready' })]);
        expect(addPendingAnnouncement).not.toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ realAddress: '5Foreign', callHash: '0xforeign' }),
        );
        expect(updateAnnouncementStatus).toHaveBeenCalledWith(expect.anything(), ann.id, 'ready', true, 80);
    });

    it('prunes an exact confirmed stored identity when the finalized snapshot proves absence', async () => {
        const { reconcileAnnouncementsForDelegate } = await import('../announcements');
        const ann = makeAnnouncement({
            id: 'stored-missing',
            realAddress: '5Real',
            delegateAddress: '5ExternalDelegate',
            announcedAtBlock: 80,
            confirmedOnChain: true,
        });
        const { ctx } = storedOnlyContext(ann);
        mockChainHandle.getStorage.mockResolvedValueOnce([[], 0n]);

        const result = await reconcileAnnouncementsForDelegate(
            ctx,
            {
                delegateAddress: ann.delegateAddress,
                exactAnnouncementIds: [ann.id],
                discoverUnknown: false,
            },
            { hash: '0xfinalized', number: 100 },
        );

        expect(result.removedIds).toEqual([ann.id]);
        expect(removePendingAnnouncement).toHaveBeenCalledWith(expect.anything(), ann.id);
    });

    it('checks the caller generation guard again before invoking the vault write', async () => {
        const { reconcileAnnouncementsForDelegate } = await import('../announcements');
        const ann = makeAnnouncement({
            id: 'stored-generation',
            realAddress: '5Real',
            delegateAddress: '5ExternalDelegate',
            announcedAtBlock: 80,
            confirmedOnChain: true,
        });
        const { ctx, patchAndPersistVault } = storedOnlyContext(ann);
        let isCurrentGeneration = true;
        mockChainHandle.getStorage.mockImplementationOnce(async () => {
            isCurrentGeneration = false;
            return [[{ real: ann.realAddress, call_hash: ann.callHash, height: 80 }], 0n];
        });

        const result = await reconcileAnnouncementsForDelegate(
            ctx,
            {
                delegateAddress: ann.delegateAddress,
                exactAnnouncementIds: [ann.id],
                discoverUnknown: false,
            },
            { hash: '0xfinalized', number: 100 },
            () => isCurrentGeneration,
        );

        expect(result).toEqual({ announcements: [], currentBlock: 100, removedIds: [] });
        expect(patchAndPersistVault).not.toHaveBeenCalled();
    });
});

describe('refreshAnnouncements — stored-only targets derived from the requested real account', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    function publicRefreshContext() {
        const ready = makeAnnouncement({
            id: 'external-ready',
            realAddress: '5Real',
            delegateAddress: '5ExternalDelegate',
            callHash: '0xready',
            announcedAtBlock: 80,
            delay: 10,
            confirmedOnChain: true,
        });
        const pending = makeAnnouncement({
            id: 'external-pending',
            realAddress: '5Real',
            delegateAddress: '5ExternalDelegate',
            callHash: '0xpending',
            announcedAtBlock: 98,
            delay: 10,
            confirmedOnChain: true,
        });
        const state = {
            accounts: [makeAccount({ address: '5Real' })],
            pendingAnnouncements: [ready, pending],
            proxyRelationships: [],
            announcementCallDataCache: {},
            settings: { network: { rpcEndpoint: 'wss://test', genesisHash: '0xgenesis' } },
        };
        const patchAndPersistVault = vi.fn(async (mutate: any) => mutate(state));
        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => state,
                unlockedState: state,
                patchAndPersistVault,
            },
        } as any;
        return { ctx, patchAndPersistVault, ready, pending };
    }

    it('aggregates multiple exact external rows once, updates ready/pending, and skips foreign discovery', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { ctx, ready, pending } = publicRefreshContext();
        mockWsRpcCall.mockResolvedValueOnce({ number: '0x64' });
        mockChainHandle.getStorage.mockResolvedValueOnce([[], 0n]).mockResolvedValueOnce([
            [
                { real: ready.realAddress, call_hash: ready.callHash, height: 80 },
                { real: pending.realAddress, call_hash: pending.callHash, height: 98 },
                { real: '5Foreign', call_hash: '0xforeign', height: 70 },
            ],
            0n,
        ]);

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(mockChainHandle.getStorage).toHaveBeenCalledTimes(2);
        expect(mockChainHandle.getStorage).toHaveBeenCalledWith(
            'Proxy',
            'Announcements',
            ['5ExternalDelegate'],
            '0xfinalized',
        );
        expect(result.announcements).toEqual([
            expect.objectContaining({ id: ready.id, status: 'ready' }),
            expect.objectContaining({ id: pending.id, status: 'pending' }),
        ]);
        expect(result.announcements).not.toContainEqual(
            expect.objectContaining({ realAddress: '5Foreign', callHash: '0xforeign' }),
        );
        expect(updateAnnouncementStatus).toHaveBeenCalledWith(expect.anything(), ready.id, 'ready', true, 80);
        expect(updateAnnouncementStatus).toHaveBeenCalledWith(expect.anything(), pending.id, 'pending', true, 98);
    });

    it('aggregates absence pruning for all exact external rows', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { ctx, ready, pending } = publicRefreshContext();
        mockWsRpcCall.mockResolvedValueOnce({ number: '0x64' });
        mockChainHandle.getStorage.mockResolvedValueOnce([[], 0n]).mockResolvedValueOnce([[], 0n]);

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toEqual([]);
        expect(result.removedIds).toEqual([ready.id, pending.id]);
        expect(removePendingAnnouncement).toHaveBeenCalledWith(expect.anything(), ready.id);
        expect(removePendingAnnouncement).toHaveBeenCalledWith(expect.anything(), pending.id);
        expect(mockChainHandle.getStorage).toHaveBeenCalledTimes(2);
    });

    it('reconciles one external delegate once across SS58 prefixes', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const first = makeAnnouncement({
            id: 'external-prefix-42',
            realAddress: '5Real',
            delegateAddress: REAL_ADDRESS_PREFIX_42,
            callHash: '0xprefix42',
            announcedAtBlock: 80,
            delay: 10,
            confirmedOnChain: true,
        });
        const second = makeAnnouncement({
            id: 'external-prefix-13116',
            realAddress: '5Real',
            delegateAddress: REAL_ADDRESS_PREFIX_13116,
            callHash: '0xprefix13116',
            announcedAtBlock: 81,
            delay: 10,
            confirmedOnChain: true,
        });
        const state = {
            accounts: [makeAccount({ address: '5Real' })],
            pendingAnnouncements: [first, second],
            proxyRelationships: [],
            announcementCallDataCache: {},
            settings: { network: { rpcEndpoint: 'wss://test', genesisHash: '0xgenesis' } },
        };
        const patchAndPersistVault = vi.fn(async (mutate: any) => mutate(state));
        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => state,
                unlockedState: state,
                patchAndPersistVault,
            },
        } as any;
        mockWsRpcCall.mockResolvedValueOnce({ number: '0x64' });
        mockChainHandle.getStorage.mockImplementation(
            async (_pallet: string, _entry: string, [delegateAddress]: string[]) =>
                delegateAddress === '5Real'
                    ? [[], 0n]
                    : [
                          [
                              { real: first.realAddress, call_hash: first.callHash, height: 80 },
                              { real: second.realAddress, call_hash: second.callHash, height: 81 },
                          ],
                          0n,
                      ],
        );

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(mockChainHandle.getStorage).toHaveBeenCalledTimes(2);
        expect(mockChainHandle.getStorage).toHaveBeenCalledWith(
            'Proxy',
            'Announcements',
            [REAL_ADDRESS_PREFIX_42],
            '0xfinalized',
        );
        expect(result.announcements).toEqual([
            expect.objectContaining({ id: first.id, status: 'ready' }),
            expect.objectContaining({ id: second.id, status: 'ready' }),
        ]);
        expect(patchAndPersistVault).toHaveBeenCalledTimes(1);
    });
});

describe('announcementTargets', () => {
    const OUTSIDE = '5Outside';
    const relation = (realAddress: string, delegateAddress: string, delay: number, kind: string = KIND.proxy) =>
        ({ kind, realAddress, delegateAddress, delay, proxyType: 'Transfer' }) as never;
    const targetsOf = async (
        accounts: VaultAccountPublicInfo[],
        relations: never[],
        stored: PendingAnnouncement[] = [],
    ) => (await import('../announcements')).announcementTargets(accounts, relations, stored);

    it('follows whoever waits a delay to act for an account, for that account alone', async () => {
        const targets = await targetsOf(
            [makeAccount({ address: '5Real' }), makeAccount({ address: '5Other' })],
            [
                relation('5Real', OUTSIDE, 7_200),
                relation('5Other', OUTSIDE, 100),
                relation('5Real', '5AtOnce', 0),
                relation('5NotMine', '5Stranger', 7_200),
                relation('5Real', '5Other', 7_200),
            ],
        );

        expect(targets).toEqual([
            { delegateAddress: '5Real', discoverUnknown: true },
            { delegateAddress: '5Other', discoverUnknown: true },
            { delegateAddress: OUTSIDE, discoverUnknown: true, realAddresses: ['5Real', '5Other'] },
        ]);
    });

    it("reads an outside controller for its pure proxy alone, the wallet's own whole", async () => {
        const pure = makeAccount({ address: '5Pure', signer: { kind: KIND.pure_proxy } });
        const held = [relation('5Pure', '5Controller', 0, KIND.pure_proxy)];

        expect(await targetsOf([pure], held)).toEqual([
            { delegateAddress: '5Controller', discoverUnknown: true, realAddresses: ['5Pure'] },
        ]);
        expect(await targetsOf([pure, makeAccount({ address: '5Controller' })], held)).toEqual([
            { delegateAddress: '5Controller', discoverUnknown: true },
        ]);
    });

    describe('of the grants a delegate holds on an account', () => {
        const grant = (proxyType: string, delay: number) =>
            ({ kind: KIND.proxy, realAddress: '5Real', delegateAddress: OUTSIDE, proxyType, delay }) as never;
        const refresh = async (
            grants: never[],
            cache: Record<string, string> = {},
            stored: PendingAnnouncement[] = [],
        ) => {
            const { refreshAnnouncements } = await import('../announcements');
            const state = {
                accounts: [makeAccount({ address: '5Real' })],
                pendingAnnouncements: stored,
                proxyRelationships: grants,
                announcementCallDataCache: cache,
                settings: { network: { rpcEndpoint: 'wss://test', genesisHash: '0xgenesis' } },
            };
            const vault = {
                requireUnlockedState: () => state,
                unlockedState: state,
                patchAndPersistVault: vi.fn(async (mutate: any) => mutate(state)),
            };
            mockWsRpcCall.mockResolvedValueOnce({ number: '0x64' });
            mockChainHandle.getStorage.mockImplementation(async (_pallet: string, _entry: string, [by]: string[]) =>
                by === OUTSIDE ? [[{ real: '5Real', call_hash: '0xdrain', height: 95 }], 0n] : [[], 0n],
            );
            const ctx = { requireInitialized: vi.fn(), blockTimeSeconds: 12, vault } as any;
            return (await refreshAnnouncements(ctx, { accountAddress: '5Real' })).announcements[0];
        };

        it('waits on a delayed one while the call is unknown, never on an immediate one beside it', async () => {
            const announcement = await refresh([grant('Staking', 0), grant('Transfer', 7_200), grant('Any', 9_000)]);
            expect(announcement).toMatchObject({ delay: 7_200, proxyType: 'Transfer', status: 'pending' });
        });

        const noFilters = () =>
            vi.mocked(getProxyFilterData).mockResolvedValueOnce({ specVersion: 602, types: [], filters: [] });

        it('waits on a delayed one while the network does not say what each type may run', async () => {
            noFilters();
            const announcement = await refresh([grant('Staking', 0), grant('Transfer', 100)], { '0xdrain': '0x0400' });
            expect(announcement).toMatchObject({ delay: 100, proxyType: 'Transfer', status: 'pending' });
        });

        it('counts the amount among what a type allows', async () => {
            const value = { kind: 'paramLessThan', paramName: 'value', limitRao: '500000000' } as const;
            const small = { palletName: 'balances', callName: '*', condition: value };
            vi.mocked(getProxyFilterData).mockResolvedValueOnce({
                specVersion: 602,
                types: [],
                filters: [{ proxyType: 'SmallTransfer', mode: 'Allow', calls: [small] }],
            });
            mockChainHandle.decodeCallRecursive.mockReturnValue({
                palletName: 'balances',
                methodName: 'transferKeepAlive',
                args: { value: 499_999_999n },
            });
            const grants = [grant('SmallTransfer', 300), grant('Any', 7_200)];
            const announcement = await refresh(grants, { '0xdrain': '0x0400' });
            mockChainHandle.decodeCallRecursive.mockReset();
            expect(announcement).toMatchObject({ delay: 300, proxyType: 'SmallTransfer' });
        });

        describe('and a record', () => {
            afterEach(() => void controllersMock.mockReset().mockResolvedValue([]));
            const said = (proxyType: string, delay: number, delegate = OUTSIDE) => ({ delegate, proxyType, delay });
            const recorded = async (known: never[], own: Partial<PendingAnnouncement>) => {
                vi.mocked(addPendingAnnouncement).mockClear();
                controllersMock.mockClear();
                const record = { realAddress: '5Real', delegateAddress: OUTSIDE, callHash: '0xdrain' };
                return refresh(known, {}, [makeAnnouncement({ ...record, status: 'ready', ...own })]);
            };

            it.each<Partial<PendingAnnouncement>>([
                { proxyType: 'Any', delay: 0 },
                { proxyType: 'Transfer', delay: 10 },
                { proxyType: 'Any', delay: 0, callDataHex: '', description: '' },
            ])('that no longer stands give it one that does: %j', async (own) => {
                controllersMock.mockResolvedValue([
                    said('Any', 0, '5Else'),
                    said('Staking', 0),
                    said('Any', 7_200),
                    said('Transfer', 100),
                ]);
                const announcement = await recorded([grant('Staking', 0)], own);
                const waiting = { id: 'ann_1', delay: 100, proxyType: 'Transfer', status: 'pending' };
                expect(announcement).toMatchObject(waiting);
                expect(addPendingAnnouncement).toHaveBeenCalledWith(
                    expect.anything(),
                    expect.objectContaining(waiting),
                );
            });

            const own = { proxyType: 'Any', delay: 7_200 };
            const other = grant('Transfer', 100);
            it.each([
                ['the wallet knows it', [other, grant('Any', 7_200)], async () => [], 0],
                ['the chain alone has it', [other], async () => [said('Any', 7_200), said('Transfer', 100)], 1],
                ['the chain has none', [other], async () => [], 1],
                ['the chain does not answer', [other], () => Promise.reject(new Error('offline')), 1],
                ['none that stands may run its call', [other], async () => [said('Staking', 0)], 1],
            ])('leave it its own while %s', async (_, known, answer, reads) => {
                controllersMock.mockImplementation(answer);
                expect(await recorded(known, own)).toMatchObject({ ...own, status: 'pending' });
                expect(addPendingAnnouncement).not.toHaveBeenCalled();
                expect(controllersMock).toHaveBeenCalledTimes(reads);
            });

            it('leave it its own while the network does not say what each type may run', async () => {
                controllersMock.mockResolvedValue([said('Staking', 0)]);
                noFilters();
                expect(await recorded([other], own)).toMatchObject({ ...own, status: 'pending' });
                expect(addPendingAnnouncement).not.toHaveBeenCalled();
            });
        });

        it('waits on the shortest delay of those that may run the call', async () => {
            const grants = [
                grant('Staking', 0),
                grant('Any', 7_200),
                grant('Transfer', 100),
                grant('SmallTransfer', 300),
            ];
            const known = { '0xdrain': '0x0400' };
            const waiting = { delay: 100, proxyType: 'Transfer', status: 'pending' };
            expect(await refresh(grants, known)).toMatchObject(waiting);

            const found = makeAnnouncement({
                realAddress: '5Real',
                delegateAddress: OUTSIDE,
                callHash: '0xdrain',
                callDataHex: '',
                proxyType: 'Staking',
                delay: 0,
            });
            expect(await refresh(grants, known, [found])).toMatchObject({ id: found.id, ...waiting });
        });
    });

    it('takes from an outside delegate only what it announced for the account', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const state = {
            accounts: [makeAccount({ address: '5Real' })],
            pendingAnnouncements: [],
            proxyRelationships: [relation('5Real', OUTSIDE, 10)],
            settings: { network: { rpcEndpoint: 'wss://test', genesisHash: '0xgenesis' } },
        };
        const ctx = {
            requireInitialized: vi.fn(),
            blockTimeSeconds: 12,
            vault: {
                requireUnlockedState: () => state,
                unlockedState: state,
                patchAndPersistVault: vi.fn(async (mutate: any) => mutate(state)),
            },
        } as any;
        mockWsRpcCall.mockResolvedValueOnce({ number: '0x64' });
        mockChainHandle.getStorage.mockImplementation(async (_pallet: string, _entry: string, [delegate]: string[]) =>
            delegate === OUTSIDE
                ? [
                      [
                          { real: '5Real', call_hash: '0xdrain', height: 95 },
                          { real: '5Foreign', call_hash: '0xforeign', height: 70 },
                      ],
                      0n,
                  ]
                : [[], 0n],
        );

        const { announcements } = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(announcements).toEqual([
            expect.objectContaining({ realAddress: '5Real', delegateAddress: OUTSIDE, callHash: '0xdrain', delay: 10 }),
        ]);
        expect(announcements[0].status).toBe('pending');
    });
});

describe('refreshAnnouncements — grace period', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('keeps announcement not yet on-chain when within grace period', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const recentAnn = makeAnnouncement({
            id: 'recent1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xnew',
            createdAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce(undefined);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [recentAnn],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(1);
        expect(result.announcements[0].id).toBe('recent1');
        expect(result.removedIds).toEqual([]);
    });

    it('removes announcement not on-chain when past grace period', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const oldAnn = makeAnnouncement({
            id: 'old1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xold',
            announcedAtBlock: 100,
            createdAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce(undefined);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [oldAnn],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(0);
        expect(result.removedIds).toEqual(['old1']);
    });

    it('prunes confirmedOnChain announcement immediately when chain proves absence', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'confirmed1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xgone',
            announcedAtBlock: 100,
            confirmedOnChain: true,
            createdAt: new Date(Date.now() - 30_000).toISOString(),
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce(undefined);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(0);
        expect(result.removedIds).toEqual(['confirmed1']);
    });

    it('keeps confirmedOnChain announcement when node is behind', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'behind1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xfuture',
            announcedAtBlock: 300,
            confirmedOnChain: true,
            createdAt: new Date(Date.now() - 30_000).toISOString(),
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce(undefined);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(1);
        expect(result.announcements[0].id).toBe('behind1');
        expect(result.removedIds).toEqual([]);
    });

    it('removes stale announcement after chain restart when age exceeds grace period', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'stale_after_restart',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xoldchain',
            announcedAtBlock: 5_000_000,
            confirmedOnChain: true,
            createdAt: new Date(Date.now() - ANNOUNCEMENT_GRACE_PERIOD_MS - 1000).toISOString(),
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0x64' }); // currentBlock = 100
        mockChainHandle.getStorage.mockResolvedValueOnce(undefined);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(0);
        expect(result.removedIds).toEqual(['stale_after_restart']);
    });

    it('keeps unconfirmed announcement within grace period even when chain proves absence', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'fresh1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xfresh',
            announcedAtBlock: 100,
            createdAt: new Date(Date.now() - 30_000).toISOString(),
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce(undefined);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(1);
        expect(result.announcements[0].id).toBe('fresh1');
        expect(result.removedIds).toEqual([]);
    });
});

describe('refreshAnnouncements — on-chain discovery', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('discovers untracked on-chain announcement and adds to vault', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        (wsRpcCall as any).mockReset();
        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 180 }],
            0n,
        ]);

        const ctx = {
            requireInitialized: vi.fn(),
            blockTimeSeconds: 12,
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [],
                    proxyRelationships: [
                        { delegateAddress: '5Real', realAddress: '5Real', proxyType: 'Staking', delay: 5 },
                    ],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(1);
        expect(result.announcements[0].callHash).toBe('0xcomputed');
        expect(result.announcements[0].callDataHex).toBe('');
        expect(result.announcements[0].description).toBe('');
        expect(result.announcements[0].proxyType).toBe('Staking');
        expect(result.announcements[0].delay).toBe(5);
        // 20 blocks of 12 s before the one the wallet found it at.
        expect((Date.now() - Date.parse(result.announcements[0].createdAt)) / 1000).toBeCloseTo(240, 0);
        expect(addPendingAnnouncement).toHaveBeenCalled();
    });

    it('decodes description from cached call bytes for a discovered announcement', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        (wsRpcCall as any).mockReset();
        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 180 }],
            0n,
        ]);

        const ctx = {
            requireInitialized: vi.fn(),
            blockTimeSeconds: 12,
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [],
                    proxyRelationships: [],
                    announcementCallDataCache: { '0xcomputed': '0x0400' },
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(1);
        expect(result.announcements[0].callDataHex).toBe('0x0400');
        expect(result.announcements[0].description).toBe('balances.transferKeepAlive');
    });

    it('re-decodes and upserts label for an on-chain announcement with cached bytes but empty description', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'heal1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xcomputed',
            callDataHex: '0x0400',
            description: '',
            announcedAtBlock: 100,
            delay: 0,
        });

        (wsRpcCall as any).mockReset();
        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 150 }],
            0n,
        ]);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(1);
        expect(result.announcements[0].description).toBe('balances.transferKeepAlive');
        expect(addPendingAnnouncement).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ id: 'heal1', description: 'balances.transferKeepAlive' }),
        );
    });

    describe('a record written by another wallet', () => {
        const refreshed = async (stored: Partial<PendingAnnouncement>) => {
            const { refreshAnnouncements } = await import('../announcements');
            mockWsRpcCall.mockReset().mockResolvedValueOnce({ number: '0xc8' });
            const announced = { real: '5Real', call_hash: '0xcomputed', height: 150 };
            mockChainHandle.getStorage.mockReset().mockResolvedValueOnce([[announced], 0n]);
            const network = { rpcEndpoint: 'wss://test' };
            const record = { id: 'theirs', realAddress: '5Real', delegateAddress: '5Real', callHash: '0xcomputed' };
            const ctx = {
                requireInitialized: vi.fn(),
                blockTimeSeconds: 12,
                vault: {
                    requireUnlockedState: () => ({
                        accounts: [makeAccount({ address: '5Real' })],
                        pendingAnnouncements: [makeAnnouncement({ ...record, ...stored })],
                        proxyRelationships: [],
                        settings: { network },
                    }),
                    patchAndPersistVault: vi.fn(async (patch) => patch({ updatedAt: '', networkData: {} })),
                },
            } as any;
            return refreshAnnouncements(ctx, { accountAddress: '5Real' });
        };

        it.each([
            { description: 'system.remark' },
            { description: 'balances.transferKeepAlive', decodedArgs: [{ name: 'dest', value: '5Else' }] },
        ])('is told in the words of this one, from its call, and not as %j', async (words) => {
            const { announcements } = await refreshed(words);
            const told = { id: 'theirs', description: 'balances.transferKeepAlive', decodedArgs: [] };
            expect(announcements).toEqual([expect.objectContaining(told)]);
            expect(addPendingAnnouncement).toHaveBeenCalledWith(expect.anything(), expect.objectContaining(told));
        });

        it('has no words while its call is not known', async () => {
            const decodedArgs = [{ name: 'dest', value: '5Else' }];
            const { announcements } = await refreshed({ callDataHex: '', decodedArgs });
            const told = { id: 'theirs', description: '', decodedArgs: undefined };
            expect(announcements).toEqual([expect.objectContaining(told)]);
            expect(addPendingAnnouncement).toHaveBeenCalledWith(expect.anything(), expect.objectContaining(told));
        });

        it('gives way to what the chain says when its bytes are not the announced call', async () => {
            makesCallHashMock.mockReturnValueOnce(false);
            const { announcements, removedIds } = await refreshed({ description: 'system.remark' });
            expect(removedIds).toEqual(['theirs']);
            expect(removePendingAnnouncement).toHaveBeenCalledWith(expect.anything(), 'theirs');
            expect(announcements).toEqual([
                expect.objectContaining({ callHash: '0xcomputed', callDataHex: '', description: '' }),
            ]);
        });
    });

    it('sets confirmedOnChain true on discovered announcements', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        (wsRpcCall as any).mockReset();
        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 180 }],
            0n,
        ]);

        const ctx = {
            requireInitialized: vi.fn(),
            blockTimeSeconds: 12,
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [],
                    proxyRelationships: [
                        { delegateAddress: '5Real', realAddress: '5Real', proxyType: 'Any', delay: 0 },
                    ],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(1);
        expect(result.announcements[0].confirmedOnChain).toBe(true);
    });

    it('does not create duplicate for existing vault announcement', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'existing1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xcomputed',
            announcedAtBlock: 100,
            delay: 10,
        });

        (wsRpcCall as any).mockReset();
        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 150 }],
            0n,
        ]);

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(result.announcements).toHaveLength(1);
        expect(result.announcements[0].id).toBe('existing1');
        expect(addPendingAnnouncement).not.toHaveBeenCalled();
    });

    const said = [
        { delegate: '5Else', proxyType: 'Any', delay: 1 },
        { delegate: '5Real', proxyType: 'Transfer', delay: 100 },
    ];
    it.each([
        ['what the chain says', async () => said, { proxyType: 'Transfer', delay: 100, status: 'pending' }],
        ['type Any and delay 0 when there is none', async () => [], { proxyType: 'Any', delay: 0 }],
        [
            'type Any and delay 0 when it cannot be read',
            () => Promise.reject(new Error()),
            { proxyType: 'Any', delay: 0 },
        ],
    ])('takes %s of a grant that the wallet does not know', async (_, answer, taken) => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');
        controllersMock.mockImplementationOnce(answer);

        (wsRpcCall as any).mockReset();
        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 190 }],
            0n,
        ]);

        const ctx = {
            requireInitialized: vi.fn(),
            blockTimeSeconds: 12,
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [],
                    proxyRelationships: [],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        const { announcements } = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(announcements).toEqual([expect.objectContaining({ ...taken, callDataHex: '' })]);
        expect(controllersMock).toHaveBeenCalledExactlyOnceWith('wss://test', '5Real');
    });
});

describe('cacheAnnouncementCallData', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('throws when call data does not match the announcement hash', async () => {
        const { cacheAnnouncementCallData } = await import('../announcements');

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    proxyRelationships: [],
                    pendingAnnouncements: [makeAnnouncement({ callHash: '0xwrong' })],
                }),
            },
        } as any;

        await expect(
            cacheAnnouncementCallData(ctx, {
                callHash: '0xwrong',
                callDataHex: '0x0400',
            }),
        ).rejects.toThrow('Call data does not match the announcement hash.');
    });

    it('throws when announcement not found', async () => {
        const { cacheAnnouncementCallData } = await import('../announcements');
        const { u8aToHex: mockU8aToHex } = await import('@polkadot/util');
        (mockU8aToHex as any).mockReturnValueOnce('0xorphan');

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    proxyRelationships: [],
                    pendingAnnouncements: [],
                }),
            },
        } as any;

        await expect(
            cacheAnnouncementCallData(ctx, {
                callHash: '0xorphan',
                callDataHex: '0x0400',
            }),
        ).rejects.toThrow('Announcement not found.');
    });

    it('saves call data and derives description for matching announcement', async () => {
        const { cacheAnnouncementCallData } = await import('../announcements');
        const { u8aToHex: mockU8aToHex } = await import('@polkadot/util');
        (mockU8aToHex as any).mockReturnValueOnce('0xabc');

        const ann = makeAnnouncement({ callHash: '0xabc', callDataHex: '', description: '' });
        const patchFn = vi.fn(async (fn: any) => {
            fn({ updatedAt: '', networkData: {} });
        });

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    proxyRelationships: [],
                    pendingAnnouncements: [ann],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: patchFn,
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        await cacheAnnouncementCallData(ctx, {
            callHash: '0xabc',
            callDataHex: '0x0400',
        });

        expect(patchFn).toHaveBeenCalledOnce();
        expect(addPendingAnnouncement).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                callHash: '0xabc',
                callDataHex: '0x0400',
                description: 'balances.transferKeepAlive',
            }),
        );
    });

    it('preserves existing description when not empty', async () => {
        const { cacheAnnouncementCallData } = await import('../announcements');
        const { u8aToHex: mockU8aToHex } = await import('@polkadot/util');
        (mockU8aToHex as any).mockReturnValueOnce('0xabc');

        const ann = makeAnnouncement({ callHash: '0xabc', callDataHex: '', description: 'proxy.announce' });
        const patchFn = vi.fn(async (fn: any) => {
            fn({ updatedAt: '', networkData: {} });
        });

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    proxyRelationships: [],
                    pendingAnnouncements: [ann],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: patchFn,
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        await cacheAnnouncementCallData(ctx, {
            callHash: '0xabc',
            callDataHex: '0x0400',
        });

        expect(addPendingAnnouncement).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ description: 'proxy.announce' }),
        );
    });

    it('re-decodes when the stored description is the Unknown call placeholder', async () => {
        const { cacheAnnouncementCallData } = await import('../announcements');
        const { u8aToHex: mockU8aToHex } = await import('@polkadot/util');
        (mockU8aToHex as any).mockReturnValueOnce('0xabc');

        const ann = makeAnnouncement({ callHash: '0xabc', callDataHex: '', description: UNKNOWN_CALL_DESCRIPTION });
        const patchFn = vi.fn(async (fn: any) => {
            fn({ updatedAt: '', networkData: {} });
        });

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    proxyRelationships: [],
                    pendingAnnouncements: [ann],
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: patchFn,
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        await cacheAnnouncementCallData(ctx, {
            callHash: '0xabc',
            callDataHex: '0x0400',
        });

        expect(addPendingAnnouncement).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ description: 'balances.transferKeepAlive' }),
        );
    });
});

describe('executeAnnouncement — MEV Shield', () => {
    beforeEach(async () => {
        const { u8aToHex } = await import('@polkadot/util');
        vi.mocked(u8aToHex).mockReturnValue(`0x${'ab'.repeat(32)}`);
        mockChainHandle.request.mockImplementation(async (method: string) =>
            method === 'chain_getBlockHash' ? `0x${'00'.repeat(32)}` : '0xfinalized',
        );
        mockChainHandle.getStorage.mockResolvedValue([
            [{ real: '5PureAddr', call_hash: `0x${'ab'.repeat(32)}`, height: 1000000 }],
            0n,
        ]);
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('uses signAndSubmitEncrypted and calls verifyInnerTx when ann.mevShield is true', async () => {
        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        const { verifyInnerTx } = await import('../mev-utils');
        const { executeAnnouncement } = await import('../announcements');

        vi.mocked(signAndSubmitEncrypted).mockResolvedValue({
            txHash: '0xwrapper',
            blockHash: '0xblock123',
            innerTxHash: '0xinner456',
            innerWindow: { fromBlock: 100, toBlock: 113 },
        });

        const ann = makeExecutableAnnouncement({ mevShield: true });
        const mockAdapter = { isHardware: false, signerKind: 'software', signingTimeoutMs: 60000 };
        const mockOperation = {
            operationId: 'op_mev_1',
            phase: 'signing',
            kind: 'transfer',
            signerKind: 'software',
            createdAt: 0,
            updatedAt: 0,
        };

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [
                        makeAccount({ address: '5TestAddr' }),
                        makeAccount({ address: '5Delegate', signer: { kind: 'software' } }),
                    ],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: {
                        network: {
                            rpcEndpoint: 'wss://test',
                            name: 'Test',
                            genesisHash: `0x${'00'.repeat(32)}`,
                            chainId: 'test',
                        },
                    },
                }),
                patchAndPersistVault: vi.fn(),
                buildUnlockedMemory: vi.fn(),
            },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: vi.fn(() => mockAdapter),
            createTxOperation: vi.fn(async () => mockOperation),
            updateTxOperation: vi.fn(),
        } as any;

        await executeAnnouncement(ctx, {
            accountAddress: '5TestAddr',
            announcementId: 'ann_1',
            password: 'pass',
        });

        await vi.waitFor(() => {
            expect(ctx.updateTxOperation).toHaveBeenCalled();
        });

        expect(signAndSubmitEncrypted).toHaveBeenCalled();
        const innerWindow = { fromBlock: 100, toBlock: 113 };
        expect(verifyInnerTx).toHaveBeenCalledWith('wss://test', '0xinner456', innerWindow, expect.any(Function));
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(
            'op_mev_1',
            expect.objectContaining({
                phase: 'done',
                txHash: '0xwrapper',
                blockHash: '0xblock123',
                innerTxHash: '0xinner456',
                viaMevShield: true,
            }),
        );
    });

    it.each(['wallet is locked', 'signer is let go'])(
        'goes no further once its %s, and says so first',
        async (change) => {
            const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
            const { executeAnnouncement } = await import('../announcements');
            const network = {
                rpcEndpoint: 'wss://test',
                name: 'Test',
                genesisHash: `0x${'00'.repeat(32)}`,
                chainId: 'test',
            };
            const state = {
                accounts: [
                    makeAccount({ address: '5TestAddr' }),
                    makeAccount({ address: '5Delegate', signer: { kind: 'software' } }),
                ],
                pendingAnnouncements: [makeExecutableAnnouncement({ mevShield: true })],
                proxyRelationships: [],
                settings: { network },
            };
            const vault = { requireUnlockedState: () => state, unlockedState: state, signingSessionRevision: 0 };
            const assertActive = vi.fn();
            const ctx = {
                requireInitialized: vi.fn(),
                vault,
                verifyAuthForTransaction: vi.fn(),
                createAdapterFromUnlockedState: () => ({
                    signerKind: 'ledger',
                    signingTimeoutMs: 60_000,
                    assertActive,
                }),
                createTxOperation: vi.fn(async () => ({ operationId: 'op' })),
                updateTxOperation: vi.fn(),
            } as any;
            vi.mocked(signAndSubmitEncrypted).mockImplementationOnce(async (...order) => {
                if (change === 'wallet is locked') vault.signingSessionRevision++;
                else
                    assertActive.mockImplementation(() => {
                        throw sessionChanged();
                    });
                vault.requireUnlockedState = () => {
                    throw new Error('read after the change');
                };
                await order[6]!({ phase: 'signing_wrapper' });
                throw new Error('signed after the change');
            });

            await executeAnnouncement(ctx, { accountAddress: '5TestAddr', announcementId: 'ann_1' });

            await vi.waitFor(() =>
                expect(ctx.updateTxOperation).toHaveBeenLastCalledWith(
                    'op',
                    expect.objectContaining({ phase: 'error', error: REVIEW_CHANGED_ERROR }),
                ),
            );
        },
    );

    it('passes the wrapper signer kind, timeout and MEV progress messages to the progress callback', async () => {
        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        const { buildProgressCallback } = await import('../tx-ops');
        const { executeAnnouncement } = await import('../announcements');

        vi.mocked(signAndSubmitEncrypted).mockResolvedValue({
            txHash: '0xwrapper',
            blockHash: '0xblock',
            innerTxHash: '0xinner',
            innerWindow: { fromBlock: 100, toBlock: 113 },
        });

        const ann = makeExecutableAnnouncement({ mevShield: true });
        // Vault (QR) signer: the wrapper is signed by the same adapter, so the callback must be told
        // the wrapper is a device signer (waiting_user phase + deadline) rather than defaulting to none.
        const mockAdapter = { isHardware: true, signerKind: 'qr_signer', signingTimeoutMs: 90_000 };
        const mockOperation = {
            operationId: 'op_mev_msgs',
            phase: 'waiting_user',
            kind: 'transfer',
            signerKind: 'qr_signer',
            createdAt: 0,
            updatedAt: 0,
        };

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [
                        makeAccount({ address: '5TestAddr' }),
                        makeAccount({
                            address: '5Delegate',
                            signer: { kind: 'qr_signer', publicKeyHex: '0x' + '00'.repeat(32) },
                        }),
                    ],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: {
                        network: {
                            rpcEndpoint: 'wss://test',
                            name: 'Test',
                            genesisHash: `0x${'00'.repeat(32)}`,
                            chainId: 'test',
                        },
                    },
                }),
                patchAndPersistVault: vi.fn(),
                buildUnlockedMemory: vi.fn(),
            },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: vi.fn(() => mockAdapter),
            createTxOperation: vi.fn(async () => mockOperation),
            updateTxOperation: vi.fn(),
            registerQrSigningSession: vi.fn(),
        } as any;

        await executeAnnouncement(ctx, {
            accountAddress: '5TestAddr',
            announcementId: 'ann_1',
        });

        await vi.waitFor(() => {
            expect(ctx.updateTxOperation).toHaveBeenCalled();
        });

        expect(buildProgressCallback).toHaveBeenCalledWith(
            expect.anything(),
            'op_mev_msgs',
            expect.objectContaining({
                signingInner: expect.any(String),
                encrypting: expect.any(String),
                signingWrapper: expect.any(String),
                signingWrapperDevice: expect.any(String),
                submittingEncrypted: expect.any(String),
            }),
            'qr_signer',
            90_000,
            'mevOnchain',
        );
    });

    it('uses signAndSendExtrinsic without verifyInnerTx when ann.mevShield is false', async () => {
        const { signAndSendExtrinsic, signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        const { verifyInnerTx } = await import('../mev-utils');
        const { executeAnnouncement } = await import('../announcements');

        vi.mocked(signAndSendExtrinsic).mockResolvedValue({ txHash: '0xdirect', blockHash: '0xdirectblock' });

        const ann = makeExecutableAnnouncement({ mevShield: false });
        const mockAdapter = { isHardware: false, signerKind: 'software', signingTimeoutMs: 60000 };
        const mockOperation = {
            operationId: 'op_no_mev',
            phase: 'signing',
            kind: 'transfer',
            signerKind: 'software',
            createdAt: 0,
            updatedAt: 0,
        };

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [
                        makeAccount({ address: '5TestAddr' }),
                        makeAccount({ address: '5Delegate', signer: { kind: 'software' } }),
                    ],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: {
                        network: {
                            rpcEndpoint: 'wss://test',
                            name: 'Test',
                            genesisHash: `0x${'00'.repeat(32)}`,
                            chainId: 'test',
                        },
                    },
                }),
                patchAndPersistVault: vi.fn(),
                buildUnlockedMemory: vi.fn(),
            },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: vi.fn(() => mockAdapter),
            createTxOperation: vi.fn(async () => mockOperation),
            updateTxOperation: vi.fn(),
        } as any;

        await executeAnnouncement(ctx, {
            accountAddress: '5TestAddr',
            announcementId: 'ann_1',
            password: 'pass',
        });

        await vi.waitFor(() => {
            expect(ctx.updateTxOperation).toHaveBeenCalled();
        });

        expect(signAndSendExtrinsic).toHaveBeenCalled();
        expect(signAndSubmitEncrypted).not.toHaveBeenCalled();
        expect(verifyInnerTx).not.toHaveBeenCalled();
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(
            'op_no_mev',
            expect.objectContaining({
                phase: 'done',
                txHash: '0xdirect',
                blockHash: '0xdirectblock',
                viaMevShield: false,
            }),
        );
    });

    it('sets phase error when verifyInnerTx throws in MEV path', async () => {
        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        const { verifyInnerTx } = await import('../mev-utils');
        const { executeAnnouncement } = await import('../announcements');

        vi.mocked(signAndSubmitEncrypted).mockResolvedValue({
            txHash: '0xwrapper',
            blockHash: '0xblock',
            innerTxHash: '0xinner',
            innerWindow: { fromBlock: 100, toBlock: 113 },
        });
        vi.mocked(verifyInnerTx).mockRejectedValue(new Error('Inner transaction was not included or failed'));

        const ann = makeExecutableAnnouncement({ mevShield: true });
        const mockAdapter = { isHardware: false, signerKind: 'software', signingTimeoutMs: 60000 };
        const mockOperation = {
            operationId: 'op_fail',
            phase: 'signing',
            kind: 'transfer',
            signerKind: 'software',
            createdAt: 0,
            updatedAt: 0,
        };

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [
                        makeAccount({ address: '5TestAddr' }),
                        makeAccount({ address: '5Delegate', signer: { kind: 'software' } }),
                    ],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: {
                        network: {
                            rpcEndpoint: 'wss://test',
                            name: 'Test',
                            genesisHash: `0x${'00'.repeat(32)}`,
                            chainId: 'test',
                        },
                    },
                }),
                patchAndPersistVault: vi.fn(),
                buildUnlockedMemory: vi.fn(),
            },
            verifyAuthForTransaction: vi.fn(),
            createAdapterFromUnlockedState: vi.fn(() => mockAdapter),
            createTxOperation: vi.fn(async () => mockOperation),
            updateTxOperation: vi.fn(),
        } as any;

        ctx.vault.unlockedState = ctx.vault.requireUnlockedState();
        ctx.reconcileActivePending = vi.fn(async () => {});
        await executeAnnouncement(ctx, {
            accountAddress: '5TestAddr',
            announcementId: 'ann_1',
            password: 'pass',
        });

        await vi.waitFor(() => {
            expect(ctx.updateTxOperation).toHaveBeenCalled();
        });

        await vi.waitFor(() => expect(ctx.reconcileActivePending).toHaveBeenCalledOnce());
        expect(ctx.vault.patchAndPersistVault).not.toHaveBeenCalled();
        expect(ctx.updateTxOperation).not.toHaveBeenCalledWith('op_fail', expect.objectContaining({ phase: 'done' }));
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(
            'op_fail',
            expect.objectContaining({
                phase: 'error',
            }),
        );
    });
});

describe('estimateExecuteAnnouncementFee — RPC guards', () => {
    beforeEach(async () => {
        const { u8aToHex } = await import('@polkadot/util');
        vi.mocked(u8aToHex).mockReturnValue(`0x${'ab'.repeat(32)}`);
        mockChainHandle.request.mockImplementation(async (method: string) =>
            method === 'chain_getBlockHash' ? `0x${'00'.repeat(32)}` : '0xfinalized',
        );
        mockChainHandle.getStorage.mockResolvedValue([
            [{ real: '5PureAddr', call_hash: `0x${'ab'.repeat(32)}`, height: 1000000 }],
            0n,
        ]);
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    function feeCtx(ann: PendingAnnouncement) {
        return {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    pendingAnnouncements: [ann],
                    settings: { network: { rpcEndpoint: 'wss://test', genesisHash: `0x${'00'.repeat(32)}` } },
                }),
            },
        } as any;
    }

    it('returns estimated fee and balances the tracked call on success', async () => {
        const { estimateExecuteAnnouncementFee } = await import('../announcements');
        const { trackCallStart, trackCallEnd } = await import('../../chain/transport');

        mockChainHandle.getFeeEstimate.mockResolvedValueOnce(1234n);

        const res = await estimateExecuteAnnouncementFee(feeCtx(makeExecutableAnnouncement({ mevShield: false })), {
            accountAddress: '5X',
            announcementId: 'ann_1',
            kind: 'execute',
        });

        expect(res.estimatedFeeRao).toBe('1234');
        expect(mockChainHandle.getSignerPayload).toHaveBeenCalledWith(expect.any(Uint8Array), '5Delegate');
        expect(trackCallStart).toHaveBeenCalledTimes(1);
        expect(trackCallEnd).toHaveBeenCalledTimes(1);
    });

    it('rejects (does not hang) and still ends the tracked call when getFeeEstimate fails', async () => {
        const { estimateExecuteAnnouncementFee } = await import('../announcements');
        const { trackCallEnd } = await import('../../chain/transport');

        mockChainHandle.getFeeEstimate.mockRejectedValueOnce(
            new Error('No response received from RPC endpoint in 60s'),
        );

        await expect(
            estimateExecuteAnnouncementFee(feeCtx(makeExecutableAnnouncement({ mevShield: false })), {
                accountAddress: '5X',
                announcementId: 'ann_1',
                kind: 'execute',
            }),
        ).rejects.toThrow(/No response received/);

        expect(trackCallEnd).toHaveBeenCalledTimes(1);
    });
});

describe('refreshAnnouncements — genesis hash guard', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('skips vault writes when network switches during RPC round-trip', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'a1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xcomputed',
            announcedAtBlock: 100,
            delay: 10,
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 150 }],
            0n,
        ]);

        const networkState = { rpcEndpoint: 'wss://test', genesisHash: '0xgenesis_a' };
        const patchSpy = vi.fn(async (fn: any) => fn({ updatedAt: '', networkData: {} }));

        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: networkState },
                }),
                unlockedState: {
                    settings: { network: networkState },
                },
                patchAndPersistVault: patchSpy,
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        // Simulate network switch after RPC but before vault writes
        ctx.vault.unlockedState = {
            settings: { network: { rpcEndpoint: 'wss://other', genesisHash: '0xgenesis_b' } },
        };

        const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(patchSpy).not.toHaveBeenCalled();
        expect(result.announcements).toEqual([]);
        expect(result.removedIds).toEqual([]);
    });

    it('applies updates, removals, and discoveries in a single atomic vault patch', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');

        const ann = makeAnnouncement({
            id: 'existing-1',
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: '0xcall1',
            announcedAtBlock: 50,
            delay: 10,
            status: 'pending',
        });

        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5Real', call_hash: '0xcomputed', height: 150 }],
            0n,
        ]);

        const genesisHash = '0xgenesis_a';
        const networkState = { rpcEndpoint: 'wss://test', genesisHash };
        const patchSpy = vi.fn(async (fn: any) => fn({ updatedAt: '', networkData: {} }));

        const ctx = {
            requireInitialized: vi.fn(),
            blockTimeSeconds: 12,
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: '5Real' })],
                    pendingAnnouncements: [ann],
                    proxyRelationships: [],
                    settings: { network: networkState },
                }),
                unlockedState: { settings: { network: networkState } },
                patchAndPersistVault: patchSpy,
                buildUnlockedMemory: vi.fn(),
            },
        } as any;

        await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        expect(patchSpy).toHaveBeenCalledTimes(1);
    });
});

describe('refreshAnnouncements — call data a multisig delegate keeps (approved elsewhere)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    // A multisig that announces keeps the inner call under `${multisig}:${hash}` when the
    // operation is opened; the approval that dispatched the announcement came from another
    // wallet, so `announcementCallDataCache` never got it.
    async function refreshWith(input: {
        delegate: string;
        onChainHash: string;
        multisigCallDataCache?: Record<string, string>;
        pendingAnnouncements?: PendingAnnouncement[];
    }) {
        const { refreshAnnouncements } = await import('../announcements');
        const { wsRpcCall } = await import('../../rpc');
        (wsRpcCall as any).mockReset();
        (wsRpcCall as any).mockResolvedValueOnce({ number: '0xc8' });
        // Answers queued and left unread by earlier tests survive `clearAllMocks`: none here.
        mockChainHandle.getStorage.mockReset();
        mockChainHandle.getStorage.mockResolvedValueOnce([
            [{ real: '5PureAddr', call_hash: input.onChainHash, height: 180 }],
            0n,
        ]);
        const ctx = {
            requireInitialized: vi.fn(),
            blockTimeSeconds: 12,
            vault: {
                requireUnlockedState: () => ({
                    accounts: [makeAccount({ address: input.delegate })],
                    pendingAnnouncements: input.pendingAnnouncements ?? [],
                    proxyRelationships: [
                        { delegateAddress: input.delegate, realAddress: '5PureAddr', proxyType: 'Any', delay: 5 },
                    ],
                    announcementCallDataCache: {},
                    multisigCallDataCache: input.multisigCallDataCache ?? {},
                    settings: { network: { rpcEndpoint: 'wss://test' } },
                }),
                patchAndPersistVault: vi.fn(async (fn: any) => {
                    fn({ updatedAt: '', networkData: {} });
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as any;
        return refreshAnnouncements(ctx, { accountAddress: input.delegate });
    }

    it('discovers the announcement with the inner call the multisig kept, so it can be executed', async () => {
        const result = await refreshWith({
            delegate: '5Multisig',
            onChainHash: '0xcomputed',
            multisigCallDataCache: { '5Multisig:0xcomputed': '0x0400' },
        });

        expect(result.announcements).toHaveLength(1);
        expect(result.announcements[0].callDataHex).toBe('0x0400');
        expect(result.announcements[0].description).toBe('balances.transferKeepAlive');
        expect(addPendingAnnouncement).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ callHash: '0xcomputed', callDataHex: '0x0400' }),
        );
    });

    it('heals an announcement already discovered without its bytes, and persists them', async () => {
        const stored = makeAnnouncement({
            id: 'empty1',
            realAddress: '5PureAddr',
            delegateAddress: '5Multisig',
            callHash: '0xcomputed',
            callDataHex: '',
            description: '',
            announcedAtBlock: 180,
            delay: 5,
        });
        const result = await refreshWith({
            delegate: '5Multisig',
            onChainHash: '0xcomputed',
            multisigCallDataCache: { '5Multisig:0xcomputed': '0x0400' },
            pendingAnnouncements: [stored],
        });

        expect(result.announcements[0]).toMatchObject({
            id: 'empty1',
            callDataHex: '0x0400',
            description: 'balances.transferKeepAlive',
        });
        expect(addPendingAnnouncement).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ id: 'empty1', callDataHex: '0x0400' }),
        );
    });

    it('finds the multisig under another SS58 spelling of its address', async () => {
        const result = await refreshWith({
            delegate: REAL_ADDRESS_PREFIX_42,
            onChainHash: '0xcomputed',
            multisigCallDataCache: { [`${REAL_ADDRESS_PREFIX_13116}:0xcomputed`]: '0x0400' },
        });

        expect(result.announcements[0].callDataHex).toBe('0x0400');
    });

    it('never takes bytes that do not hash to the announced call, or another account’s', async () => {
        // The mocked blake2 hashes everything to 0xcomputed: bytes kept under 0xother are not it.
        const mismatched = await refreshWith({
            delegate: '5Multisig',
            onChainHash: '0xother',
            multisigCallDataCache: { '5Multisig:0xother': '0x0400' },
        });
        expect(mismatched.announcements[0].callDataHex).toBe('');

        const foreign = await refreshWith({
            delegate: '5Multisig',
            onChainHash: '0xcomputed',
            multisigCallDataCache: { '5OtherMultisig:0xcomputed': '0x0400' },
        });
        expect(foreign.announcements[0].callDataHex).toBe('');
    });
});

describe('announcement upgrade invalidation', () => {
    beforeEach(() => {
        metadata.hasBoundary = true;
    });
    afterEach(() => {
        metadata.hasBoundary = false;
    });

    function setup(height = 150, boundary: unknown = 151) {
        vi.mocked(u8aToHex).mockReturnValue(`0x${'ab'.repeat(32)}`);
        const ann = makeAnnouncement({
            realAddress: '5Real',
            delegateAddress: '5Real',
            callHash: `0x${'ab'.repeat(32)}`,
            announcedAtBlock: height,
            delay: 10,
            status: 'ready',
        });
        mockWsRpcCall.mockResolvedValue({ number: '0xc8' });
        mockChainHandle.request.mockImplementation(async (method: string) =>
            method === 'chain_getBlockHash' ? '0xgenesis' : '0xfinalized',
        );
        mockChainHandle.getStorage.mockImplementation(async (_p: string, entry: string) =>
            entry === 'AnnouncementValidFrom'
                ? boundary
                : [[{ real: '5Real', call_hash: `0x${'ab'.repeat(32)}`, height }], 0n],
        );
        const state = {
            accounts: [makeAccount({ address: '5Real' })],
            pendingAnnouncements: [ann],
            proxyRelationships: [],
            settings: { network: { rpcEndpoint: 'wss://test', genesisHash: '0xgenesis' } },
        };
        const ctx = {
            requireInitialized: vi.fn(),
            blockTimeSeconds: 12,
            vault: {
                requireUnlockedState: () => state,
                patchAndPersistVault: vi.fn(async (fn: any) => fn({ updatedAt: '', networkData: {} })),
            },
        } as any;
        return { ann, ctx, state };
    }

    it.each([
        [149, 'invalidated'],
        [150, 'ready'],
        [151, 'ready'],
    ] as const)(
        'keeps height %s relative to boundary 150 as %s without removing cancellation recovery',
        async (height, status) => {
            const { refreshAnnouncements } = await import('../announcements');
            const { resolveSupportedAnnouncementActions } = await import('../../../domain/announcement-actions');
            const { ctx, ann, state } = setup(height, 150);
            const result = await refreshAnnouncements(ctx, { accountAddress: '5Real' });
            expect(result.removedIds).toEqual([]);
            expect(result.announcements[0]).toMatchObject({ id: ann.id, status, confirmedOnChain: true });
            expect(resolveSupportedAnnouncementActions(result.announcements[0], state.accounts)).toMatchObject({
                withdraw: { route: 'direct' },
                reject: { signerAddress: '5Real' },
            });
            expect(mockChainHandle.getMetadataAtBlock).toHaveBeenCalledWith('0xfinalized');
            expect(mockChainHandle.getStorage).toHaveBeenCalledWith(
                'Proxy',
                'AnnouncementValidFrom',
                [],
                '0xfinalized',
            );
        },
    );

    it('reads the boundary once for every delegate', async () => {
        const { refreshAnnouncements } = await import('../announcements');
        const { ctx, state } = setup(151, 150);
        state.proxyRelationships = ['5One', '5Two', '5Three'].map((delegateAddress) => ({
            kind: KIND.proxy,
            realAddress: '5Real',
            delegateAddress,
            proxyType: 'Transfer',
            delay: 7_200,
        })) as never;
        mockChainHandle.getStorage.mockClear();

        await refreshAnnouncements(ctx, { accountAddress: '5Real' });

        const reads = mockChainHandle.getStorage.mock.calls.map(([, entry]) => entry);
        expect(reads.filter((entry) => entry === 'Announcements')).toHaveLength(4);
        expect(reads.filter((entry) => entry === 'AnnouncementValidFrom')).toHaveLength(1);
    });

    it.each(['150', -1, NaN, {}, null])(
        'fails closed on malformed boundary %s but retains the announcement',
        async (boundary) => {
            const { refreshAnnouncements, assertAnnouncedCallReady } = await import('../announcements');
            const { ctx, ann, state } = setup(149, boundary);
            expect((await refreshAnnouncements(ctx, { accountAddress: '5Real' })).announcements[0].status).toBe(
                'pending',
            );
            await expect(
                assertAnnouncedCallReady(mockChainHandle as any, ann, state.settings.network as any),
            ).rejects.toThrow();
        },
    );

    it('does not treat RPC failure as an old runtime and retains cancellation', async () => {
        const { refreshAnnouncements, assertAnnouncedCallReady, estimateExecuteAnnouncementFee } =
            await import('../announcements');
        const { ctx, ann, state } = setup();
        mockChainHandle.getStorage.mockImplementation(async (_p: string, entry: string) => {
            if (entry === 'AnnouncementValidFrom') throw new Error('RPC unavailable');
            return [[{ real: '5Real', call_hash: `0x${'ab'.repeat(32)}`, height: 149 }], 0n];
        });
        expect((await refreshAnnouncements(ctx, { accountAddress: '5Real' })).announcements[0].status).toBe('pending');
        await expect(
            assertAnnouncedCallReady(mockChainHandle as any, ann, state.settings.network as any),
        ).rejects.toThrow('RPC unavailable');
        await expect(
            estimateExecuteAnnouncementFee(ctx, { accountAddress: '5Real', announcementId: ann.id, kind: 'cancel' }),
        ).resolves.toBeDefined();
    });

    it('supports an unset OptionQuery boundary while still checking it at finalized state', async () => {
        const { assertAnnouncedCallReady } = await import('../announcements');
        const { ann, state } = setup(150);
        mockChainHandle.getStorage.mockImplementation(async (_p: string, entry: string) =>
            entry === 'AnnouncementValidFrom'
                ? undefined
                : [[{ real: '5Real', call_hash: `0x${'ab'.repeat(32)}`, height: 150 }], 0n],
        );
        await expect(
            assertAnnouncedCallReady(mockChainHandle as any, ann, state.settings.network as any),
        ).resolves.toBeUndefined();
    });

    it('keeps readiness unverified when finalized metadata is unavailable', async () => {
        const { refreshAnnouncements, assertAnnouncedCallReady } = await import('../announcements');
        const { ctx, ann, state } = setup(150);
        mockChainHandle.getMetadataAtBlock.mockRejectedValueOnce(new Error('Metadata unavailable'));
        expect((await refreshAnnouncements(ctx, { accountAddress: '5Real' })).announcements[0].status).toBe('pending');
        mockChainHandle.getMetadataAtBlock.mockRejectedValueOnce(new Error('Metadata unavailable'));
        await expect(
            assertAnnouncedCallReady(mockChainHandle as any, ann, state.settings.network as any),
        ).rejects.toThrow('Metadata unavailable');
    });

    it('rechecks the finalized boundary after an initially valid execution', async () => {
        const { assertAnnouncedCallReady } = await import('../announcements');
        const { ann, state } = setup(150, 150);
        await expect(
            assertAnnouncedCallReady(mockChainHandle as any, ann, state.settings.network as any),
        ).resolves.toBeUndefined();
        mockChainHandle.getStorage.mockImplementation(async (_p: string, entry: string) =>
            entry === 'AnnouncementValidFrom'
                ? 151
                : [[{ real: '5Real', call_hash: `0x${'ab'.repeat(32)}`, height: 150 }], 0n],
        );
        await expect(
            assertAnnouncedCallReady(mockChainHandle as any, ann, state.settings.network as any),
        ).rejects.toThrow('common:announcement.invalidated');
    });

    it('supports absent boundary storage in older metadata without requesting it', async () => {
        const { assertAnnouncedCallReady } = await import('../announcements');
        const { ann, state } = setup();
        metadata.hasBoundary = false;
        mockChainHandle.getStorage.mockClear();
        await expect(
            assertAnnouncedCallReady(mockChainHandle as any, ann, state.settings.network as any),
        ).resolves.toBeUndefined();
        expect(mockChainHandle.getStorage).not.toHaveBeenCalledWith(
            'Proxy',
            'AnnouncementValidFrom',
            [],
            expect.anything(),
        );
    });
});
