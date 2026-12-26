/**
 * The orders of proxies, multisigs and announcements, and a call typed by hand: one clock from the press to the engine.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { blake2AsHex } from '@polkadot/util-crypto';
import { DEFAULT_NETWORK, ORDER_TIME_MS } from '../../../shared/constants';
import { KIND } from '../../../shared/types';
import { expectOwnClock } from '../../../test-helpers/order-clock';
import type { OrderTime } from '../../signing/order-time';

const { engine, chain } = vi.hoisted(() => {
    const call = () => new Uint8Array([1]);
    return {
        engine: vi.fn(async (..._args: unknown[]): Promise<unknown> => Promise.reject(new Error('not sent'))),
        chain: {
            buildCall: call,
            buildBatchAll: call,
            buildBatch: call,
            getConstant: () => 1n,
            getStorage: async () => ({ data: { free: 10n } }),
        },
    };
});
const PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const OWNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const OTHER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const TREASURY = '5DfhGyQdFobKM8NsWvEeAKk5EQQgYe9AydgJ7rMB6E1EqRzV';

vi.mock('../../chain', async () => ({
    ...(await vi.importActual<object>('../../chain/pallets')),
    getChainHandle: async () => chain,
}));
vi.mock('../../proxy-chain', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    assertPureProxyEmpty: async () => {},
    assertNothingLost: async () => {},
    assertPureProxySetupCompatible: async () => {},
    assertPureCreationQuote: () => {},
    buildAsMultiExtrinsic: chain.buildCall,
    estimateCreatePureProxyFee: async () => ({ pureCreationQuote: { callDataHex: '0x01' } }),
    parsePureCreatedEvent: () => ({ pure: OTHER, proxyType: 'Any', disambiguationIndex: 0 }),
    queryChainProxies: async () => [OWNER, TREASURY].map((delegate) => ({ delegate, proxyType: 'Any', delay: 0 })),
}));
vi.mock('../../proxy-filter', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getProxyFilterData: async () => ({}),
}));
vi.mock('../../signing/engine-papi', () => ({ signAndSendExtrinsic: engine, signAndSubmitEncrypted: engine }));
vi.mock('../tx-ops', () => ({ buildProgressCallback: () => async () => {} }));

import { cancelAnnouncement, cancelAnnouncementMultisig, rejectAnnouncement } from '../announcements';
import { submitCustomExtrinsic } from '../extrinsic';
import {
    addPureProxyToExistingMultisig,
    approveMultisigOperation,
    attachPureProxyToMultisig,
    cancelMultisigOperation,
    createMultisigWithPureProxy,
    startMultisigOperation,
    transferPureProxyOwnership,
} from '../multisig';
import {
    addProxyTypeToPureProxy,
    batchRevokeProxiesOnChain,
    createProxyOnChain,
    createPureProxyOnChain,
    killPureProxyOnChain,
    revokeProxyOnChain,
    revokePureProxyTypesOnChain,
} from '../proxy';

const created = { createdAt: '2026-01-01T00:00:00.000Z' };
const account = (address: string, signer: object) => ({ ...created, id: address, label: address, address, signer });
const grant = { ...created, proxyType: 'Any', delay: 0, verified: true };
const meta = {
    spawner: OWNER,
    proxyType: 'Any',
    spawnerIndex: 0,
    creationHeight: 100,
    creationExtrinsicIndex: 1,
};
const announced = {
    ...created,
    delay: 5,
    proxyType: 'Any',
    callHash: blake2AsHex(new Uint8Array([1])),
    callDataHex: '0x01',
    status: 'pending',
    networkGenesisHash: DEFAULT_NETWORK.genesisHash,
};
const state = {
    settings: { network: { ...DEFAULT_NETWORK }, developerMode: true },
    accounts: [
        account(OWNER, { kind: KIND.software }),
        account(PURE, { kind: KIND.pure_proxy }),
        account(TREASURY, { kind: KIND.multisig, signatories: [OWNER, OTHER], threshold: 2 }),
    ],
    pureProxyMetas: [{ ...meta, address: PURE, meta }],
    proxyRelationships: [
        { ...grant, id: 'grant', kind: KIND.proxy, realAddress: OWNER, delegateAddress: OTHER },
        { ...grant, id: 'pure', kind: KIND.pure_proxy, realAddress: PURE, delegateAddress: OWNER },
        { ...grant, id: 'treasury', kind: KIND.pure_proxy, realAddress: PURE, delegateAddress: TREASURY },
    ],
    pendingAnnouncements: [
        { ...announced, id: 'sent', delegateAddress: OWNER, realAddress: OTHER },
        { ...announced, id: 'received', delegateAddress: OTHER, realAddress: OWNER },
    ],
    multisigCallDataCache: {},
    announcementCallDataCache: {},
};
const ctx = {
    requireInitialized: () => {},
    resolveAccount: () => state.accounts[0],
    verifyAuthForTransaction: vi.fn(async () => {}),
    createAdapterFromUnlockedState: () => ({ signerKind: 'software', signingTimeoutMs: 30_000 }),
    createTxOperation: vi.fn(async () => ({ operationId: 'op' })),
    updateTxOperation: vi.fn(async () => {}),
    enqueueDeferredMultisigCallData: () => {},
    permissionCoordinator: { patchVaultAndRefreshProjection: async () => {} },
    vault: {
        requireUnlockedState: () => state,
        requireUnlockSession: () => 'session',
        unlockSession: 'session',
        signingSessionRevision: 0,
        ensurePureProxyCached: async () => {},
        patchAndPersistVault: async () => {},
        updatePureProxyCacheForAddress: async () => {},
        touchActivity: async () => {},
    },
} as any;

const password = 'x';
const ofTreasury = { multisigAddress: TREASURY, signatoryAddress: OWNER, password };
const pending = { ...ofTreasury, callHash: announced.callHash, timepoint: { height: 1, index: 1 } };
const newPure = { controllerAddress: OWNER, proxyType: 'Any', delay: 0, password };
const lock = { params: { hotkey: OTHER, netuid: 1, amountRao: '1' }, operationType: 'stake' as const };

type Order = [string, () => Promise<unknown>];
const onProxies: Order[] = [
    ['a proxy', () => createProxyOnChain(ctx, { ...newPure, realAddress: OWNER, delegateAddress: OTHER } as never)],
    ['a proxy revoked', () => revokeProxyOnChain(ctx, { definitionId: 'grant', password })],
    ['proxies revoked', () => batchRevokeProxiesOnChain(ctx, { definitionIds: ['grant'], password })],
    ['a pure proxy destroyed', () => killPureProxyOnChain(ctx, { pureProxyAddress: PURE, password })],
    [
        'a type added to a pure proxy',
        () => addProxyTypeToPureProxy(ctx, { pureProxyAddress: PURE, proxyType: 'Staking', password }),
    ],
    [
        'a type taken from a pure proxy',
        () =>
            revokePureProxyTypesOnChain(ctx, {
                pureProxyAddress: PURE,
                definitions: [{ delegate: OWNER, proxyType: 'Staking', delay: 0 }],
                password,
            }),
    ],
];
const others: Order[] = [
    [
        'a call typed by hand',
        () => submitCustomExtrinsic(ctx, { fromAddress: OWNER, callDataHex: '0x000000', password }),
    ],
    ['a pure proxy', () => createPureProxyOnChain(ctx, newPure)],
    ['a multisig operation', () => startMultisigOperation(ctx, { ...ofTreasury, ...lock })],
    ['an approval', () => approveMultisigOperation(ctx, { ...pending, isFinalApproval: false })],
    ['a cancellation', () => cancelMultisigOperation(ctx, pending)],
    [
        'a multisig with its pure proxy',
        () => createMultisigWithPureProxy(ctx, { ...newPure, signatories: [OWNER, OTHER], threshold: 2 }),
    ],
    [
        'a pure proxy for a multisig',
        () => addPureProxyToExistingMultisig(ctx, { ...newPure, multisigAddress: TREASURY }),
    ],
    [
        'a pure proxy handed to a multisig',
        () =>
            attachPureProxyToMultisig(ctx, {
                controllerAddress: OWNER,
                pureProxyAddress: PURE,
                multisigAddress: TREASURY,
                password,
            }),
    ],
    [
        'a pure proxy handed over by a multisig',
        () => transferPureProxyOwnership(ctx, { ...ofTreasury, pureProxyAddress: PURE, newOwnerAddress: OTHER }),
    ],
    [
        'an announcement withdrawn',
        () => cancelAnnouncement(ctx, { accountAddress: OWNER, announcementId: 'sent', password }),
    ],
    [
        'an announcement refused',
        () => rejectAnnouncement(ctx, { accountAddress: OWNER, announcementId: 'received', password }),
    ],
    [
        'an announcement withdrawn by a multisig',
        () => cancelAnnouncementMultisig(ctx, { ...ofTreasury, pureProxyAddress: PURE, announcementId: 'sent' }),
    ],
];

beforeEach(() => vi.clearAllMocks());

it.each([...onProxies, ...others])('holds one clock from the press to the engine: %s', async (_, press) => {
    await expectOwnClock(ctx, engine, press);
    await vi.waitFor(() =>
        expect(ctx.updateTxOperation).toHaveBeenLastCalledWith('op', expect.objectContaining({ error: 'not sent' })),
    );
});

it.each(onProxies)('leaves no record open when its call cannot be built: %s', async (_, press) => {
    vi.spyOn(chain, 'buildCall').mockImplementationOnce(() => {
        throw new Error('no such type');
    });
    await expect(press()).rejects.toThrow('no such type');
    expect(ctx.createTxOperation).not.toHaveBeenCalled();
});

it.each<Order>([
    ['a pure proxy, then who pays its fees', () => createPureProxyOnChain(ctx, { ...newPure, realPaysFee: true })],
    [
        'a pure proxy, then its multisig',
        () => addPureProxyToExistingMultisig(ctx, { ...newPure, multisigAddress: TREASURY }),
    ],
])('gives a second transaction a time of its own, in the wallet of the press: %s', async (_, press) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const second = async (first: () => void) => {
        engine.mockClear().mockImplementationOnce(async () => {
            first();
            return { events: [] };
        });
        await press();
        await vi.waitFor(() => expect(engine).toHaveBeenCalledTimes(2));
        return (engine.mock.lastCall!.at(-1) as { time: OrderTime }).time;
    };
    try {
        const slow = await second(() => vi.setSystemTime(Date.now() + ORDER_TIME_MS + 1));
        expect(() => slow.assertAwaited()).not.toThrow();
        const locked = await second(() => ctx.vault.signingSessionRevision++);
        expect(() => locked.assertAwaited()).toThrow('Signing session changed.');
    } finally {
        vi.useRealTimers();
    }
});
