/**
 * Destroying a pure proxy from its screen: the controller asks the guard before anything is signed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KIND, type PureProxyHoldings } from '../../../shared/types';
import { DEFAULT_NETWORK } from '../../../shared/constants';

const { assertPureProxyEmpty, signAndSendExtrinsic } = vi.hoisted(() => ({
    assertPureProxyEmpty: vi.fn(),
    signAndSendExtrinsic: vi.fn(async () => ({ txHash: '0xtx' })),
}));

vi.mock('../../proxy-chain', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    assertPureProxyEmpty,
    buildProxyCallDataOrAnnounce: vi.fn(() => ({ tx: new Uint8Array([1]), isAnnounce: false })),
}));
vi.mock('../../chain', async () => ({
    ...(await vi.importActual<object>('../../chain/pallets')),
    getChainHandle: vi.fn(async () => ({ buildCall: vi.fn(() => new Uint8Array([1])) })),
}));
vi.mock('../../proxy-filter', () => ({ getProxyFilterData: vi.fn() }));
vi.mock('../../signing/engine-papi', () => ({ signAndSendExtrinsic }));
vi.mock('../tx-ops', () => ({ buildProgressCallback: vi.fn(() => vi.fn()) }));
vi.mock('../extrinsic', () => ({ persistAnnouncementAfterSend: vi.fn() }));

import { killPureProxyOnChain, type ProxyControllerContext } from '../proxy';

const PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const CONTROLLER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

function makeCtx(): ProxyControllerContext {
    const account = { createdAt: '2026-01-01T00:00:00.000Z' };
    const state = {
        settings: { network: { ...DEFAULT_NETWORK } },
        accounts: [
            { ...account, id: 'pure', label: 'Pure', address: PURE, signer: { kind: KIND.pure_proxy } },
            { ...account, id: 'ctrl', label: 'Controller', address: CONTROLLER, signer: { kind: KIND.software } },
        ],
        pureProxyMetas: [
            {
                address: PURE,
                spawner: CONTROLLER,
                proxyType: 'Any',
                spawnerIndex: 0,
                creationHeight: 100,
                creationExtrinsicIndex: 1,
            },
        ],
        proxyRelationships: [
            {
                id: 'rel',
                kind: KIND.pure_proxy,
                realAddress: PURE,
                delegateAddress: CONTROLLER,
                proxyType: 'Any',
                delay: 0,
                verified: true,
                createdAt: account.createdAt,
            },
        ],
        pendingAnnouncements: [],
    };
    return {
        requireInitialized: vi.fn(),
        verifyAuthForTransaction: vi.fn(async () => undefined),
        createAdapterFromUnlockedState: vi.fn(() => ({ signerKind: 'software', signingTimeoutMs: 1_000 })),
        createTxOperation: vi.fn(async () => ({ operationId: 'op_1' })),
        updateTxOperation: vi.fn(async () => undefined),
        scheduleChainSyncAfterWalletChange: vi.fn(),
        permissionCoordinator: { mutate: vi.fn(async () => undefined) },
        vault: {
            requireUnlockedState: vi.fn(() => state),
            ensurePureProxyCached: vi.fn(async () => undefined),
            touchActivity: vi.fn(async () => undefined),
        },
    } as unknown as ProxyControllerContext;
}

describe('killPureProxyOnChain', () => {
    beforeEach(() => vi.clearAllMocks());

    it('signs nothing while the account holds more than its owner gave up', async () => {
        assertPureProxyEmpty.mockRejectedValue(new Error('has funds'));
        const ctx = makeCtx();
        await expect(killPureProxyOnChain(ctx, { pureProxyAddress: PURE, password: 'pw' })).rejects.toThrow(
            'has funds',
        );
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
        expect(signAndSendExtrinsic).not.toHaveBeenCalled();
    });

    it('signs once the guard is told what was given up', async () => {
        assertPureProxyEmpty.mockResolvedValue(undefined);
        const givenUp: PureProxyHoldings[] = [{ address: PURE, taoRao: '7', stakes: [], lendingPositions: 0 }];
        await killPureProxyOnChain(makeCtx(), { pureProxyAddress: PURE, password: 'pw', givenUp });
        expect(assertPureProxyEmpty).toHaveBeenCalledWith(expect.anything(), PURE, givenUp);
        await vi.waitFor(() => expect(signAndSendExtrinsic).toHaveBeenCalled());
    });
});
