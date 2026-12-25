/** What a co-signer's setup brings in: what the chain or a hash vouches for, said by the wallet's own reading. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { blake2AsHex } from '@polkadot/util-crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NETWORK, RPC_TIMEOUT_MS, TESTNET_GENESIS_HASH } from '../../../shared/constants';
import { KIND, type PendingAnnouncement, type PureProxyMeta, type VaultPlaintext } from '../../../shared/types';

/** The chain, in what the import and the reading of announcements ask of it. */
const node = vi.hoisted(() => ({
    proxies: {} as Record<string, { delegate: string; proxy_type: { type: string }; delay: number }[]>,
    announcements: {} as Record<string, { real: string; call_hash: string; height: number }[]>,
    getStorage: vi.fn(),
    getChainHandle: vi.fn(),
}));

vi.mock('../../../platform/browser', () => ({
    webext: {
        storage: {
            local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
            session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
        },
        alarms: { create: vi.fn(), clear: vi.fn() },
        windows: { create: vi.fn() },
        runtime: { getURL: vi.fn(), onConnect: { addListener: vi.fn() } },
    },
}));
vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async () => null),
    setLocalStorageValue: vi.fn(async () => undefined),
    removeLocalStorageValue: vi.fn(async () => undefined),
    getSessionStorageValue: vi.fn(async () => null),
    setSessionStorageValue: vi.fn(async () => undefined),
}));
vi.mock('../../chain', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getChainHandle: node.getChainHandle,
}));
vi.mock('../../proxy-filter', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getProxyFilterData: vi.fn(async () => null),
    getProxyTypeIndex: () => 0,
}));
vi.mock('../../rpc', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getFinalizedBlockHeader: async () => ({ hash: '0xfinalized', number: 200 }),
}));
vi.mock('../../multisig-sharing', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../multisig-sharing')>();
    return { ...actual, decryptMultisigSetup: vi.fn(actual.decryptMultisigSetup) };
});

import { EMPTY_NETWORK_DATA, deriveMultisigAddress, getNetworkDataForHash } from '../../../domain/vault';
import { buildCall } from '../../chain/call';
import { decodeCall, decodeCallRecursive } from '../../chain/call-decoder';
import { parseMetadataHex } from '../../chain/metadata';
import { decryptMultisigSetup, encryptMultisigSetup, type MultisigSharePayload } from '../../multisig-sharing';
import { derivePureProxyAddress } from '../../proxy-chain';
import { refreshAnnouncements } from '../announcements';
import type { ControllerContext } from '../context';
import { importMultisigSetup } from '../multisig';

const runtimeHex = toHex(
    gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-602.scale.gz', import.meta.url))),
);
const runtime = parseMetadataHex(runtimeHex);
const chain = {
    specVersion: 602,
    getMetadataHex: () => runtimeHex,
    getPalletIndex: (name: string) => runtime.unified.pallets.find((pallet) => pallet.name === name)?.index ?? -1,
    decodeCall: (hex: string) => decodeCall(runtime, hex),
    decodeCallRecursive: (hex: string) => decodeCallRecursive(runtime, hex),
    request: async () => ({ specVersion: 602 }),
    getStorage: node.getStorage,
};

const US = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const SENDER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const MULTISIG = deriveMultisigAddress([US, SENDER], 2);
const FINNEY = DEFAULT_NETWORK.genesisHash;

const createdBy = (spawner: string): PureProxyMeta => ({
    spawner,
    proxyType: 'Any',
    spawnerIndex: 0,
    creationHeight: 100,
    creationExtrinsicIndex: 1,
});
const addressOf = ({ spawner, proxyType, spawnerIndex, creationHeight, creationExtrinsicIndex }: PureProxyMeta) =>
    derivePureProxyAddress(spawner, proxyType, spawnerIndex, creationHeight, creationExtrinsicIndex);
const OURS = addressOf(createdBy(MULTISIG));
const THEIRS = addressOf(createdBy(SENDER));
const shared = (spawner: string, more: object = {}) => ({
    address: addressOf(createdBy(spawner)),
    label: 'Treasury',
    meta: createdBy(spawner),
    proxyType: 'Any',
    delay: 0,
    ...more,
});
const may = (delegate: string, type = 'Any', delay = 0) => ({ delegate, proxy_type: { type }, delay });

function walletOf(accounts: VaultPlaintext['accounts'] = []) {
    let vault: VaultPlaintext = {
        version: 1,
        updatedAt: '2026-01-01T00:00:00Z',
        settings: { autoLockMinutes: 5, network: DEFAULT_NETWORK },
        accounts: [
            {
                id: 'us',
                label: 'Main',
                address: US,
                createdAt: '2026-01-01T00:00:00Z',
                signer: { kind: KIND.software, mnemonic: 'test' },
            },
            ...accounts,
        ],
        permissions: {},
        networkData: {},
    };
    const unlocked = () => {
        const { proxyRelationships, pendingAnnouncements, pureProxyMetas, ...caches } = getNetworkDataForHash(
            vault,
            vault.settings.network.genesisHash,
        );
        const { multisigCallDataCache = {}, announcementCallDataCache = {} } = caches;
        const scoped = { proxyRelationships, pendingAnnouncements, pureProxyMetas, pendingOperations: [] };
        return { ...vault, ...scoped, multisigCallDataCache, announcementCallDataCache };
    };
    const patch = async (change: (v: VaultPlaintext) => { patched: VaultPlaintext; result: unknown }) => {
        const { patched, result } = change(vault);
        vault = patched;
        return result;
    };
    const ctx = {
        blockTimeSeconds: 12,
        vault: {
            requireUnlockedState: unlocked,
            get unlockedState() {
                return unlocked();
            },
            patchAndPersistVault: patch,
        },
        permissionCoordinator: { patchVaultAndRefreshProjection: patch },
        scheduleChainSyncAfterWalletChange: vi.fn(),
        requireInitialized: vi.fn(),
        getPopupState: () => ({ network: vault.settings.network, accounts: vault.accounts }),
    } as unknown as ControllerContext;
    return {
        ctx,
        take: (setup: Partial<MultisigSharePayload> & { multisigAddress?: string } = {}) => {
            vi.mocked(decryptMultisigSetup).mockResolvedValueOnce({
                version: 1,
                genesisHash: FINNEY,
                signatories: [US, SENDER],
                threshold: 2,
                label: 'Team',
                multisigAddress: MULTISIG,
                ...setup,
            });
            return importMultisigSetup(ctx, { encryptedData: 'taomsig:v1:…', passphrase: 'a passphrase' });
        },
        switchTo: (genesisHash: string) => {
            vault = { ...vault, settings: { ...vault.settings, network: { ...DEFAULT_NETWORK, genesisHash } } };
        },
        account: (address: string) => vault.accounts.find((item) => item.address === address),
        labels: () => vault.accounts.map(({ label }) => label),
        network: () => vault.settings.network,
        data: (genesisHash = FINNEY) => getNetworkDataForHash(vault, genesisHash),
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    node.proxies = {};
    node.announcements = {};
    node.getChainHandle.mockResolvedValue(chain);
    node.getStorage.mockImplementation(async (_: string, entry: string, [account]: [string?]) => {
        if (entry === 'Proxies' && node.proxies[account!]) return [node.proxies[account!], 0n];
        if (entry === 'Announcements' && node.announcements[account!]) return [node.announcements[account!], 0n];
        return undefined;
    });
});

const knownMultisig: VaultPlaintext['accounts'][number] = {
    id: 'team',
    label: 'Team',
    address: MULTISIG,
    createdAt: '2026-01-01T00:00:00Z',
    signer: { kind: KIND.multisig, signatories: [US, SENDER], threshold: 2 },
};

describe('a pure proxy named by a shared setup', () => {
    it.each([
        ['a new multisig', []],
        ['a multisig of the wallet', [knownMultisig]],
    ])('stays out of %s that does not control it', async (_, accounts) => {
        node.proxies = { [THEIRS]: [may(SENDER)], [OURS]: [may(MULTISIG)] };
        const wallet = walletOf(accounts);
        const noted = shared(MULTISIG, { meta: { ...createdBy(MULTISIG), note: 'ours' } });
        const result = await wallet.take({ linkedPureProxies: [shared(SENDER), noted] });
        expect(result.leftOut).toEqual([{ address: THEIRS, reason: 'controller' }]);
        expect(result.otherControllers).toBeUndefined();
        expect(wallet.account(THEIRS)).toBeUndefined();
        expect(wallet.data().pureProxyMetas).toEqual([{ ...createdBy(MULTISIG), address: OURS }]);
        expect(wallet.account(OURS)).toMatchObject({ label: 'Treasury', signer: { kind: KIND.pure_proxy } });
        expect(wallet.account(MULTISIG)?.label).toBe('Team');
        expect(wallet.ctx.scheduleChainSyncAfterWalletChange).toHaveBeenCalledOnce();
    });

    it('comes in with whoever else may act for it', async () => {
        node.proxies = { [OURS]: [may(MULTISIG, 'Any', 10), may(SENDER), may(SENDER, 'Staking'), may(US)] };
        const wallet = walletOf();
        const result = await wallet.take({ linkedPureProxies: [shared(MULTISIG)] });
        expect(result.leftOut).toBeUndefined();
        expect(result.otherControllers).toEqual([{ address: OURS, controllers: [SENDER, US] }]);
        expect(wallet.account(OURS)).toBeDefined();
    });

    it('stays out once nobody controls it', async () => {
        const wallet = walletOf();
        const { leftOut } = await wallet.take({ linkedPureProxies: [shared(MULTISIG)] });
        expect(leftOut).toEqual([{ address: OURS, reason: 'controller' }]);
        expect(wallet.account(OURS)).toBeUndefined();
    });

    it('stays out when its creation does not make its address', async () => {
        node.proxies = { [SENDER]: [may(MULTISIG)], [OURS]: [may(MULTISIG)] };
        const wallet = walletOf();
        const corrupted = { ...createdBy(MULTISIG), spawner: 'x' };
        const { leftOut } = await wallet.take({
            linkedPureProxies: [shared(MULTISIG, { address: SENDER }), shared(MULTISIG, { meta: corrupted })],
        });
        expect(leftOut).toEqual([
            { address: SENDER, reason: 'terms' },
            { address: OURS, reason: 'terms' },
        ]);
        expect(wallet.labels()).toEqual(['Main', 'Team']);
    });

    it.each<[string, () => void]>([
        ['its controllers', () => node.getStorage.mockRejectedValue(new Error('RPC timeout'))],
        ['its runtime', () => node.getChainHandle.mockRejectedValue(new Error('offline'))],
    ])('stays out while the network does not say %s, and the multisig comes in', async (_, silence) => {
        node.proxies = { [OURS]: [may(MULTISIG)] };
        silence();
        const wallet = walletOf();
        const { leftOut } = await wallet.take({ linkedPureProxies: [shared(MULTISIG)] });
        expect(leftOut).toEqual([{ address: OURS, reason: 'unread' }]);
        expect(wallet.labels()).toEqual(['Main', 'Team']);
    });

    it('stays out, and holds nothing back, when the network never answers', async () => {
        vi.useFakeTimers();
        try {
            node.getStorage.mockReturnValue(new Promise(() => undefined));
            const wallet = walletOf();
            const imported = wallet.take({ linkedPureProxies: [shared(MULTISIG)] });
            await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
            expect((await imported).leftOut).toEqual([{ address: OURS, reason: 'unread' }]);
            expect(wallet.labels()).toEqual(['Main', 'Team']);
        } finally {
            vi.useRealTimers();
        }
    });

    it('stays out until the wallet is on its network, the only one that can say', async () => {
        node.proxies = { [OURS]: [may(MULTISIG)] };
        const wallet = walletOf();
        const setup = {
            genesisHash: TESTNET_GENESIS_HASH,
            networkName: 'Finney',
            linkedPureProxies: [shared(MULTISIG)],
        };
        const result = await wallet.take(setup);
        expect(result.importedForNetwork).toBe('Testnet');
        expect(result.leftOut).toEqual([{ address: OURS, reason: 'unread' }]);
        expect(node.getStorage).not.toHaveBeenCalled();
        expect(wallet.labels()).toEqual(['Main', 'Team']);

        wallet.switchTo(TESTNET_GENESIS_HASH);
        expect(await wallet.take(setup)).not.toHaveProperty('leftOut');
        expect(wallet.labels()).toEqual(['Main', 'Team', 'Treasury']);
        expect(wallet.data(TESTNET_GENESIS_HASH).pureProxyMetas).toHaveLength(1);
        expect(wallet.data(FINNEY).pureProxyMetas).toEqual([]);
    });
});

describe('the network of a shared setup', () => {
    const transfer = '0x0504';
    const callHash = blake2AsHex(transfer, 256);
    const calls = {
        pendingCallData: { [callHash]: transfer },
        pendingAnnouncements: { [US]: [{ callHash, callDataHex: transfer } as PendingAnnouncement] },
    };

    it.each([FINNEY, undefined])('is the one of the wallet when it names %s', async (genesisHash) => {
        node.proxies = { [OURS]: [may(MULTISIG)] };
        const wallet = walletOf();
        const result = await wallet.take({ genesisHash, linkedPureProxies: [shared(MULTISIG)] });
        expect(result.importedForNetwork).toBeUndefined();
        expect(wallet.data().pureProxyMetas).toHaveLength(1);
    });

    it('keeps the calls that belong to it, and no other', async () => {
        const wallet = walletOf();
        await wallet.take({ genesisHash: TESTNET_GENESIS_HASH, ...calls });
        expect(wallet.data(TESTNET_GENESIS_HASH)).toMatchObject({
            multisigCallDataCache: { [`${MULTISIG}:${callHash}`]: transfer },
            announcementCallDataCache: { [callHash]: transfer },
        });
        expect(wallet.data()).toBe(EMPTY_NETWORK_DATA);
        expect(wallet.network()).toEqual(DEFAULT_NETWORK);
    });
});

describe('a setup shared again', () => {
    it('adds to what the wallet has, and renames nothing', async () => {
        node.proxies = { [OURS]: [may(MULTISIG)] };
        const wallet = walletOf();
        const calls = ['0x0504', '0x0505'];
        for (const [i, callDataHex] of calls.entries()) {
            const callHash = blake2AsHex(callDataHex, 256);
            await wallet.take({
                label: `Team ${i}`,
                linkedPureProxies: [shared(MULTISIG, { label: `Treasury ${i}` })],
                pendingCallData: { [callHash]: callDataHex },
                pendingAnnouncements: { [OURS]: [{ callHash, callDataHex } as PendingAnnouncement] },
            });
        }
        expect(wallet.labels()).toEqual(['Main', 'Team 0', 'Treasury 0']);
        expect(wallet.data().pureProxyMetas).toHaveLength(1);
        expect(Object.values(wallet.data().multisigCallDataCache!)).toEqual(calls);
        expect(Object.values(wallet.data().announcementCallDataCache!)).toEqual(calls);
    });
});

describe('what the sender of a setup writes', () => {
    const transfer = toHex(
        buildCall(runtime, 'Balances', 'transfer_all', { dest: { type: 'Id', value: SENDER }, keep_alive: false }),
    );
    const remark = toHex(buildCall(runtime, 'System', 'remark', { remark: new Uint8Array([1]) }));
    const hashOf = (call: string) => blake2AsHex(call, 256);

    it('names an account in words that hide nothing and pass for no address', async () => {
        node.proxies = { [OURS]: [may(MULTISIG)] };
        const hidden = walletOf();
        await hidden.take({
            label: 'Cold\u202e\n wallet',
            linkedPureProxies: [shared(MULTISIG, { label: `${US.slice(0, 8)}…${US.slice(-6)}` })],
        });
        expect(hidden.labels()).toEqual(['Main', 'Cold wallet', 'Pure Proxy']);
        const long = walletOf();
        await long.take({ label: 'x'.repeat(5_000) });
        expect(long.account(MULTISIG)!.label.length).toBeLessThanOrEqual(64);
    });

    it('is refused when the address is not the one its signatories make', async () => {
        const wallet = walletOf();
        await expect(wallet.take({ multisigAddress: SENDER })).rejects.toThrow('does not match its signatories');
        await expect(wallet.take({ threshold: 1 })).rejects.toThrow('does not match its signatories');
        expect(wallet.labels()).toEqual(['Main']);
    });

    it('is refused when it is the multisig of others', async () => {
        const wallet = walletOf();
        const signatories = [SENDER, THEIRS];
        const others = { signatories, multisigAddress: deriveMultisigAddress(signatories, 2) };
        await expect(wallet.take(others)).rejects.toThrow('You are not a signatory of this multisig.');
        expect(wallet.labels()).toEqual(['Main']);
    });

    it('gives the bytes of a call only when they make its hash', async () => {
        const wallet = walletOf();
        await wallet.take({
            pendingCallData: {
                [hashOf(transfer).toUpperCase().replace('0X', '0x')]: transfer,
                [hashOf(remark)]: transfer,
                [`0x${'00'.repeat(32)}`]: '0x',
            },
        });
        expect(wallet.data().multisigCallDataCache).toEqual({ [`${MULTISIG}:${hashOf(transfer)}`]: transfer });
    });

    it('tells of an announcement what the chain and the wallet read, nothing else', async () => {
        const told = (callHash: string, callDataHex: string) => ({
            id: `told ${callHash}`,
            callHash,
            callDataHex,
            description: 'system.remark',
            decodedArgs: [{ name: 'remark', value: 'Hello' }],
            announcedAtBlock: 999_999_999,
            delay: 0,
            realAddress: OURS,
            delegateAddress: SENDER,
            proxyType: 'Any',
            status: 'ready' as const,
            createdAt: '2099-01-01T00:00:00Z',
            confirmedOnChain: true,
            postExecuteAction: { kind: 'remove_account', address: US },
        });
        const payload: MultisigSharePayload = {
            version: 1,
            genesisHash: FINNEY,
            signatories: [US, SENDER],
            threshold: 2,
            linkedPureProxies: [shared(MULTISIG)],
            pendingAnnouncements: {
                [US]: [told(hashOf(remark), transfer)],
                [OURS]: [told(hashOf(transfer), transfer)],
            },
        };
        const setup = await encryptMultisigSetup(MULTISIG, payload, 'a passphrase');
        node.proxies = { [OURS]: [may(MULTISIG, 'Transfer', 30), may(SENDER, 'Any', 50)] };
        const wallet = walletOf();
        await importMultisigSetup(wallet.ctx, { encryptedData: setup, passphrase: 'a passphrase' });
        expect(wallet.data().pendingAnnouncements).toEqual([]);

        const announced = (call: string) => ({ real: OURS, call_hash: hashOf(call), height: 180 });
        node.announcements = { [MULTISIG]: [announced(transfer), announced(remark)] };
        const { announcements } = await refreshAnnouncements(wallet.ctx, { accountAddress: MULTISIG });
        expect(announcements.map(({ description, callDataHex }) => [description, callDataHex])).toEqual([
            ['balances.transferAll', transfer],
            ['', ''],
        ]);
        expect(announcements[0].decodedArgs?.[0].value).toContain(SENDER);
        for (const announcement of announcements) {
            const waiting = { delay: 30, proxyType: 'Transfer', status: 'pending' };
            expect(announcement).toMatchObject({ announcedAtBlock: 180, delegateAddress: MULTISIG, ...waiting });
            expect(announcement).not.toHaveProperty('postExecuteAction');
        }
    });
});
