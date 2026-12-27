/**
 * The orders of proxies, multisigs and announcements, and a call typed by hand: one clock from the press to the engine.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { blake2AsHex } from '@polkadot/util-crypto';
import { DEFAULT_NETWORK, ORDER_TIME_MS } from '../../../shared/constants';
import type { MultisigOperationParams } from '../../../shared/messages';
import { KIND, type MultisigOperationType } from '../../../shared/types';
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
            decodeCallRecursive: (hex: string) => {
                if (hex.startsWith('0x0a')) throw new Error('not a call');
                const args = { dest: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty', value: 1_500_000_000n };
                const paid = { palletName: 'Balances', methodName: 'transfer_keep_alive', args };
                const batch = { palletName: 'Utility', methodName: 'batch_all', args: {}, innerCalls: [paid, paid] };
                const innerCalls = [hex.startsWith('0x02') ? batch : paid];
                return { palletName: 'Proxy', methodName: 'proxy', args: {}, innerCalls };
            },
        },
    };
});
const PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const OWNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const OTHER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const TREASURY = '5DfhGyQdFobKM8NsWvEeAKk5EQQgYe9AydgJ7rMB6E1EqRzV';
/** A pure proxy whose controller has a delay. */
const DELAYED = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';

vi.mock('../../chain', async () => ({
    ...(await vi.importActual<object>('../../chain/pallets')),
    ...(await vi.importActual<object>('../../chain/types')),
    getChainHandle: async () => chain,
}));
vi.mock('../../proxy-chain', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    assertPureProxyEmpty: async () => {},
    assertNothingLost: async () => {},
    assertPureProxySetupCompatible: async () => {},
    assertPureCreationQuote: () => {},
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
    startMultisigOperation,
    transferPureProxyOwnership,
} from '../multisig';
import {
    addProxyTypeToPureProxy,
    batchRevokeProxiesOnChain,
    createProxyOnChain,
    createPureProxyOnChain,
    killPureProxyOnChain,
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
    description: 'balances.transferKeepAlive',
    status: 'pending',
    networkGenesisHash: DEFAULT_NETWORK.genesisHash,
};
const state = {
    settings: { network: { ...DEFAULT_NETWORK }, developerMode: true },
    accounts: [
        account(OWNER, { kind: KIND.software }),
        ...[PURE, DELAYED].map((address) => account(address, { kind: KIND.pure_proxy })),
        account(TREASURY, { kind: KIND.multisig, signatories: [OWNER, OTHER], threshold: 2 }),
    ],
    pureProxyMetas: [PURE, DELAYED].map((address) => ({ ...meta, address, meta })),
    proxyRelationships: [
        { ...grant, id: 'grant', kind: KIND.proxy, realAddress: OWNER, delegateAddress: OTHER },
        { ...grant, id: 'pure', kind: KIND.pure_proxy, realAddress: PURE, delegateAddress: OWNER },
        { ...grant, id: 'delayed', kind: KIND.pure_proxy, realAddress: DELAYED, delegateAddress: OWNER, delay: 5 },
        { ...grant, id: 'treasury', kind: KIND.pure_proxy, realAddress: PURE, delegateAddress: TREASURY },
    ],
    pendingAnnouncements: [
        { ...announced, id: 'sent', delegateAddress: OWNER, realAddress: OTHER },
        { ...announced, id: 'received', delegateAddress: OTHER, realAddress: OWNER },
    ],
    multisigCallDataCache: { [`${TREASURY}:${announced.callHash}`]: announced.callDataHex },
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
const UNHELD = blake2AsHex(new Uint8Array([2]));
const newPure = { controllerAddress: OWNER, proxyType: 'Any', delay: 0, password };
const amountRao = '1500000000';
const PAID = 'Transfer TAO · 1.5 TAO · 5FHneW46...M694ty';
const operations: [MultisigOperationType, MultisigOperationParams, string][] = [
    ['stake', { hotkey: OTHER, netuid: 1, amountRao }, `Stake · 1.5 TAO · SN1 · ${OTHER}`],
    ['unstake', { hotkey: OTHER, netuid: 1, amountRao }, `Unstake · 1.5 α · SN1 · ${OTHER}`],
    ['unstake', { hotkey: OTHER, netuid: 0, amountRao }, `Unstake · 1.5 TAO · SN0 · ${OTHER}`],
    ['unstake', { hotkey: OTHER, netuid: 1, amountRao, unstakeAll: true }, `Unstake · All · SN1 · ${OTHER}`],
    [
        'transferStake',
        { destColdkey: PURE, hotkey: OTHER, origNetuid: 1, destNetuid: 2, amountRao },
        `Transfer Stake · 1.5 α · SN1 → SN2 · ${PURE}`,
    ],
    [
        'swapStake',
        { hotkey: OTHER, destinationHotkey: OWNER, origNetuid: 1, destNetuid: 2, amountRao },
        `Swap Stake · 1.5 α · SN1 → SN2 · ${OWNER}`,
    ],
    ['raw', { callDataHex: '0x01' }, `Raw · ${PAID} · 0x01`],
    ['raw', { callDataHex: '0x02' }, `Raw · Batch all · 2 calls · ${PAID} · ${PAID} · 0x02`],
    ['raw', { callDataHex: `0x${'0a'.repeat(40)}` }, 'Raw · 0x0a0a0a...0a0a0a'],
    ['kill_pure_proxy', { ...meta, pureAddress: PURE }, `Kill Pure Proxy · ${PURE}`],
    [
        'add_proxy_type',
        { delegateAddress: OTHER, proxyType: 'Staking', delay: 0 },
        'Add Proxy Type · 5FHneW46...M694ty · Staking · 0 blk',
    ],
    [
        'revoke_proxy_type',
        { definitions: [0, 100].map((delay) => ({ delegate: OTHER, proxyType: 'Any', delay })) },
        'Revoke Proxy Type · 5FHneW46...M694ty · Any · 0 blk · 5FHneW46...M694ty · Any · 100 blk',
    ],
];

/** An order, how it is pressed, and what names it. */
type Order = [string, () => Promise<unknown>, string];
const onProxies: Order[] = [
    [
        'a proxy',
        () => createProxyOnChain(ctx, { ...newPure, realAddress: OWNER, delegateAddress: OTHER } as never),
        `Create Proxy · Any · 0 blk · ${OTHER}`,
    ],
    [
        'proxies revoked',
        () => batchRevokeProxiesOnChain(ctx, { definitionIds: ['grant'], password }),
        `Revoke Proxy On-Chain · 5FHneW46...M694ty · Any · 0 blk · ${OWNER}`,
    ],
    ...[
        [PURE, '', ''],
        [DELAYED, ', announced', 'Announcement · '],
    ].flatMap(([pureProxyAddress, how, said]): Order[] => [
        [
            `a pure proxy destroyed${how}`,
            () => killPureProxyOnChain(ctx, { pureProxyAddress, password }),
            `${said}Destroy Pure Proxy · ${pureProxyAddress}`,
        ],
        [
            `a type added to a pure proxy${how}`,
            () => addProxyTypeToPureProxy(ctx, { pureProxyAddress, proxyType: 'Staking', password }),
            `${said}Add Proxy Type · Staking · 0 blk · ${pureProxyAddress}`,
        ],
        [
            `a type taken from a pure proxy${how}`,
            () =>
                revokePureProxyTypesOnChain(ctx, {
                    pureProxyAddress,
                    definitions: [{ delegate: OWNER, proxyType: 'Staking', delay: 0 }],
                    password,
                }),
            `${said}Revoke proxy types on-chain · 5GrwvaEF...GKutQY · Staking · 0 blk · ${pureProxyAddress}`,
        ],
    ]),
];
const others: Order[] = [
    [
        'a call typed by hand',
        () => submitCustomExtrinsic(ctx, { fromAddress: OWNER, callDataHex: '0x0100', password }),
        `Custom Extrinsic (DEV) · ${PAID} · 0x0100`,
    ],
    ['a pure proxy', () => createPureProxyOnChain(ctx, newPure), `Create Pure Proxy · ${OWNER}`],
    ...operations.map(([operationType, params, named]): Order => [
        `a multisig operation (${named})`,
        () => startMultisigOperation(ctx, { ...ofTreasury, operationType, params }),
        `Multisig operation · ${named}`,
    ]),
    [
        'a type added by a multisig to its pure proxy',
        () =>
            startMultisigOperation(ctx, {
                ...ofTreasury,
                operationType: 'add_proxy_type',
                params: { delegateAddress: TREASURY, proxyType: 'Staking', delay: 0 },
                viaPureProxy: PURE,
            }),
        `Multisig operation · Add Proxy Type · 5DfhGyQd...1EqRzV · Staking · 0 blk · ${PURE}`,
    ],
    [
        'a type taken by a multisig from its pure proxy',
        () =>
            startMultisigOperation(ctx, {
                ...ofTreasury,
                operationType: 'revoke_proxy_type',
                params: { definitions: [{ delegate: TREASURY, proxyType: 'Staking', delay: 0 }] },
                viaPureProxy: PURE,
            }),
        `Multisig operation · Revoke Proxy Type · 5DfhGyQd...1EqRzV · Staking · 0 blk · ${PURE}`,
    ],
    [
        'an approval',
        () => approveMultisigOperation(ctx, { ...pending, isFinalApproval: false }),
        `Approve operation · ${PAID} · ${announced.callHash}`,
    ],
    [
        'a cancellation',
        () => cancelMultisigOperation(ctx, pending),
        `Cancel operation · ${PAID} · ${announced.callHash}`,
    ],
    [
        'the cancellation of a call that this wallet does not hold',
        () => cancelMultisigOperation(ctx, { ...pending, callHash: UNHELD }),
        `Cancel operation · ${UNHELD}`,
    ],
    [
        'a pure proxy for a multisig',
        () => addPureProxyToExistingMultisig(ctx, { ...newPure, multisigAddress: TREASURY }),
        `Create Pure Proxy · ${TREASURY}`,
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
        `Attach & Transfer Ownership · ${PURE}`,
    ],
    [
        'a pure proxy handed over by a multisig',
        () => transferPureProxyOwnership(ctx, { ...ofTreasury, pureProxyAddress: PURE, newOwnerAddress: OTHER }),
        `Multisig operation · Transfer Pure Proxy Ownership · 5FHneW46...M694ty · ${PURE}`,
    ],
    [
        'an announcement withdrawn',
        () => cancelAnnouncement(ctx, { accountAddress: OWNER, announcementId: 'sent', password }),
        `Withdraw announcement · ${PAID} · ${announced.callHash}`,
    ],
    [
        'an announcement refused',
        () => rejectAnnouncement(ctx, { accountAddress: OWNER, announcementId: 'received', password }),
        `Reject announcement · ${PAID} · ${announced.callHash}`,
    ],
    [
        'an announcement withdrawn by a multisig',
        () => cancelAnnouncementMultisig(ctx, { ...ofTreasury, pureProxyAddress: PURE, announcementId: 'sent' }),
        `Withdraw announcement · ${PAID} · ${announced.callHash}`,
    ],
];

beforeEach(() => vi.clearAllMocks());

it.each([...onProxies, ...others])('holds one clock and one name from the press on: %s', async (_, press, named) => {
    await expectOwnClock(ctx, engine, press, named);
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

it.each<[string, () => Promise<unknown>]>([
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
