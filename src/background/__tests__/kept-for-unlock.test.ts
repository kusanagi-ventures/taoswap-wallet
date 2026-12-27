/**
 * What an order leaves in the wallet once it is in a block, over the real controller and vault: the storage, the chain and
 * the engine that signs and sends are played.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { toHex } from '@polkadot-api/utils';
import type { ChainHandle, InclusionEvent } from '../chain';
import { buildBatch, buildBatchAll, buildCall } from '../chain/call';
import { parseMetadataHex } from '../chain/metadata';
import type { AnnounceMetadata } from '../proxy-chain';
import type { TxLifecycleEvent } from '../signing';
import type { signAndSendExtrinsic } from '../signing/engine-papi';
import type { OrderTime } from '../signing/order-time';
import { PALLETS, STORAGE } from '../chain/pallets';
import { DEFAULT_NETWORK } from '../../shared/constants';
import type { PopupState } from '../../shared/types';
import '../../test-helpers/cheap-password-key';
import { estimateCreatePureProxyFee } from '../proxy-chain';
import { WalletController } from '../controller';
import { addNewPureProxy, persistAnnouncementAfterSend } from '../controller/extrinsic';

type Sent = { txHash: string; events: InclusionEvent[]; blockNumber: string };
type Send = (options: { time: OrderTime }, tell?: (event: TxLifecycleEvent) => void | Promise<void>) => Promise<Sent>;
const { areas, area, chain, send } = vi.hoisted(() => {
    const areas = [new Map<string, unknown>(), new Map<string, unknown>()];
    const area = (kept: Map<string, unknown>) => ({
        get: async (key: string) => (kept.has(key) ? { [key]: kept.get(key) } : {}),
        set: async (items: object) => Object.entries(items).forEach(([key, value]) => kept.set(key, value)),
        remove: async (key: string) => void kept.delete(key),
        clear: async () => kept.clear(),
    });
    return { areas, area, chain: {} as ChainHandle, send: vi.fn<Send>() };
});
vi.mock('../../platform/browser', () => ({
    webext: {
        storage: { local: area(areas[0]), session: area(areas[1]) },
        alarms: { create: async () => {}, clear: async () => true, get: async () => undefined },
        action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
        runtime: { getURL: () => '', onConnect: { addListener: () => {} }, sendMessage: async () => {} },
        windows: { create: async () => ({ id: 1 }), remove: async () => {}, getLastFocused: async () => ({}) },
        tabs: { query: async () => [] },
    },
}));
vi.mock('../chain', async (original) => ({ ...(await original<object>()), getChainHandle: async () => chain }));
vi.mock('../rpc', async (original) => ({
    ...(await original<object>()),
    wsRpcCall: async (_endpoint: string, method: string) => chain.request(method, []),
    getFinalizedBlockHeader: async () => ({ hash: chain.genesisHash, number: 100 }),
}));
vi.mock('../proxy-filter', () => ({ getProxyTypeIndex: () => 0, getProxyFilterData: async () => null }));
vi.mock('../signing/engine-papi', () => ({
    signAndSendExtrinsic: (...args: Parameters<typeof signAndSendExtrinsic>) =>
        send(args[6] as { time: OrderTime }, args[5]),
}));
vi.stubGlobal('fetch', async () => Promise.reject(new Error('no network')));

const parsed = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-487.scale.gz', import.meta.url)))),
);
const password = 'Correct-horse-battery-9';
const MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
const [PURE, OTHER] = [3, 8].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
const { rpcEndpoint, genesisHash } = DEFAULT_NETWORK;
/** Who controls every Pure Proxy on chain. */
let controllers: object[];
const constants: Record<string, bigint> = { ProxyDepositBase: 100n, ProxyDepositFactor: 20n, ExistentialDeposit: 1n };
Object.assign(chain, {
    genesisHash,
    getPalletIndex: () => 60,
    request: async (method: string) => (method === 'chain_getHeader' ? { number: '0x64' } : genesisHash),
    getStorage: async (pallet: string, entry: string) => {
        if (pallet !== PALLETS.System) return entry === STORAGE.Proxy.Proxies ? [controllers, 0n] : undefined;
        return { data: { free: 10_000n, frozen: 0n, reserved: 0n }, providers: 1, consumers: 0 };
    },
    buildCall: (pallet: string, method: string, args: unknown) => buildCall(parsed, pallet, method, args),
    buildBatch: (calls: Uint8Array[]) => buildBatch(parsed, calls),
    buildBatchAll: (calls: Uint8Array[]) => buildBatchAll(parsed, calls),
    getSignerPayload: async (call: Uint8Array) => ({ payload: { method: toHex(call) } }),
    getFeeEstimate: async () => 10n,
    getConstant: (_pallet: string, name: string) => constants[name] ?? 0n,
});

let wallet: WalletController;
let address: string;
const accounts = () => wallet.vault.requireUnlockedState().accounts;
const ended = (operationId: string) =>
    vi.waitFor(() => {
        const { phase, message, error } = wallet.txOperations[operationId];
        expect(['done', 'error']).toContain(phase);
        return { phase, message, error };
    });

beforeEach(async () => {
    areas.forEach((kept) => kept.clear());
    controllers = [];
    wallet = new WalletController();
    await wallet.init();
    await wallet.createWallet({ mode: 'import', password, mnemonic: MNEMONIC, cryptoType: 'sr25519' });
    ({ address } = accounts()[0]);
    const created = {
        phase: { isApplyExtrinsic: true, asApplyExtrinsic: 2 },
        event: {
            section: 'proxy',
            method: 'PureCreated',
            data: { pure: PURE, who: address, proxy_type: { type: 'Any' }, disambiguation_index: 0, length: 4 },
        },
    } as unknown as InclusionEvent;
    send.mockReset().mockImplementation(async ({ time }, tell) => {
        time.assertAwaited();
        const inBlock = { txHash: '0x01', blockHash: '0x0a', blockNumber: '10' };
        await tell?.({ ...inBlock, phase: 'in_block', dispatchOutcome: 'success' });
        return { ...inBlock, events: [created] };
    });
});

/** The wallet locks between the sending of an order and its block. */
const locksBeforeItsBlock = () => {
    const sent = send.getMockImplementation()!;
    send.mockImplementationOnce(async (...args) => {
        const inBlock = await sent(...args);
        await wallet.lock();
        return inBlock;
    });
};
const quote = async () => (await estimateCreatePureProxyFee(rpcEndpoint, address, 'Any', 0)).pureCreationQuote;
const createPure = async () =>
    wallet.createPureProxyOnChain({
        controllerAddress: address,
        proxyType: 'Any',
        delay: 0,
        label: 'Vault',
        password,
        pureCreationQuote: await quote(),
    });
async function createForMultisig() {
    await wallet.addMultisigAccount({ signatories: [address, OTHER], threshold: 2, label: 'Board' });
    const multisigAddress = accounts()[1].address;
    const { operationId } = await wallet.addPureProxyToExistingMultisig({
        controllerAddress: address,
        multisigAddress,
        proxyType: 'Any',
        delay: 0,
        label: 'Vault',
        password,
        pureCreationQuote: await quote(),
    });
    return { operationId, multisigAddress };
}
const meta = { spawnerIndex: 0, creationHeight: 10, creationExtrinsicIndex: 2, proxyType: 'Any' };

describe('a Pure Proxy created just before the wallet locks', () => {
    const prfOutput = btoa('a passkey answers with 32 bytes.');
    it.each<[string, () => Promise<PopupState>]>([
        ['by a password', () => wallet.unlock({ password })],
        ['by a passkey', () => wallet.unlockPasskey({ prfOutput })],
        [
            'in the next worker',
            async () => {
                wallet = new WalletController();
                await wallet.init();
                return wallet.unlock({ password });
            },
        ],
    ])('is in the wallet that is unlocked %s', async (_, unlocks) => {
        await wallet.enablePasskey({
            prfOutput,
            prfSalt: 'c2FsdA==',
            credentialId: 'key',
            authenticatorType: 'platform',
        });
        locksBeforeItsBlock();
        const { operationId } = await createPure();
        expect(await ended(operationId)).toMatchObject({ phase: 'done', error: undefined });
        expect(wallet.vault.isLocked).toBe(true);
        const { accounts: own, pureProxyMetas } = await unlocks();
        expect(own).toMatchObject([{ address }, { address: PURE, label: 'Vault', signer: { kind: 'pure_proxy' } }]);
        expect(pureProxyMetas).toMatchObject([{ ...meta, address: PURE, spawner: address }]);
        await wallet.lock();
        expect((await wallet.unlock({ password })).accounts).toHaveLength(2);
    });

    it('is in the wallet that was being unlocked when its block came', async () => {
        const sent = send.getMockImplementation()!;
        let unlocked: Promise<PopupState> | undefined;
        send.mockImplementationOnce(async (...args) => {
            const inBlock = await sent(...args);
            await wallet.lock();
            unlocked = wallet.unlock({ password });
            return inBlock;
        });
        await ended((await createPure()).operationId);
        await unlocked;
        expect(accounts()).toMatchObject([{ address }, { address: PURE, label: 'Vault' }]);
    });

    it('is in the wallet whose lock cut the removal of an account short', async () => {
        await wallet.addWatchOnlyAccount({ address: OTHER, label: 'Watched' });
        const sent = send.getMockImplementation()!;
        const persist = wallet.vault.persistEncryptedVaultCandidate.bind(wallet.vault);
        send.mockImplementationOnce(async (...args) => {
            const inBlock = await sent(...args);
            vi.spyOn(wallet.vault, 'persistEncryptedVaultCandidate').mockImplementationOnce(async (candidate) => {
                await persist(candidate);
                await wallet.lock();
            });
            await wallet.removeAccount({ address: OTHER, force: true }).catch(() => {});
            return inBlock;
        });
        await ended((await createPure()).operationId);
        expect([wallet.vault.isLocked, !!wallet.permissionState.getSnapshot().pending]).toEqual([true, true]);
        const { accounts: own } = await wallet.unlock({ password });
        expect(own).toMatchObject([{ address }, { address: PURE, label: 'Vault' }]);
    });

    it.each<[string, () => Promise<PopupState>]>([
        ['by a password', () => wallet.unlock({ password })],
        ['by a passkey', () => wallet.unlockPasskey({ prfOutput })],
    ])('is there with its controllers beside those of the others once unlocked %s', async (_, unlocks) => {
        const passkey = { prfOutput, prfSalt: 'c2FsdA==', credentialId: 'key' };
        await wallet.enablePasskey({ ...passkey, authenticatorType: 'platform' });
        controllers = [{ delegate: address, proxy_type: { type: 'Any' }, delay: 0 }];
        const former = { ...meta, spawner: address };
        await addNewPureProxy(wallet, { address: OTHER, meta: former, label: 'Former', genesisHash });
        await wallet.vault.updatePureProxyCacheForAddress(OTHER, rpcEndpoint);
        const controlled = () => wallet.getPopupState().proxyRelationships.map(({ realAddress }) => realAddress);
        expect(controlled()).toEqual([OTHER]);
        locksBeforeItsBlock();
        await ended((await createPure()).operationId);
        await unlocks();
        expect(controlled()).toContain(OTHER);
        await vi.waitFor(() => expect(controlled().sort()).toEqual([OTHER, PURE].sort()));
    });

    it('is on the network that it was created on, when the wallet has left it since', async () => {
        const elsewhere = { ...DEFAULT_NETWORK, name: 'Other', genesisHash: `0x${'3f'.repeat(32)}` };
        const moveTo = async (network: typeof elsewhere) => {
            Object.assign(chain, { genesisHash: network.genesisHash });
            await wallet.updateNetwork(network);
        };
        const sent = send.getMockImplementation()!;
        send.mockImplementationOnce(async (...args) => {
            const inBlock = await sent(...args);
            await moveTo(elsewhere);
            return inBlock;
        });
        await ended((await createPure()).operationId);
        expect(accounts()).toMatchObject([{ address }]);
        await moveTo({ ...DEFAULT_NETWORK });
        expect(accounts()).toMatchObject([{ address }, { address: PURE, label: 'Vault' }]);
    });

    it('for a multisig is there with what is left to set up', async () => {
        locksBeforeItsBlock();
        const { operationId, multisigAddress } = await createForMultisig();
        expect(await ended(operationId)).toMatchObject({ phase: 'error' });
        const state = await wallet.unlock({ password });
        expect(state.accounts[2]).toMatchObject({ address: PURE, label: 'Vault' });
        expect(state.pendingPureProxySetup).toEqual({ multisigAddress, pureAddress: PURE });
    });
});

describe('a Pure Proxy created for a multisig, then handed to it', () => {
    it('is set up, even if the wallet locks before the block of the second step', async () => {
        send.mockImplementationOnce(send.getMockImplementation()!);
        locksBeforeItsBlock();
        const { operationId } = await createForMultisig();
        expect(await ended(operationId)).toMatchObject({ phase: 'done', error: undefined });
        expect([send.mock.calls.length, wallet.vault.isLocked]).toEqual([2, true]);
    });

    it('is not told as set up when the worker stops before the second step', async () => {
        send.mockImplementationOnce(send.getMockImplementation()!).mockReturnValueOnce(new Promise(() => {}));
        const { operationId } = await createForMultisig();
        await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
        const next = new WalletController();
        await next.init();
        expect(next.txOperations[operationId]).toMatchObject({ phase: 'error' });
    });
});

const announcement = (): AnnounceMetadata => ({
    callHash: `0x${'22'.repeat(32)}`,
    callDataHex: '0x000000',
    delay: 5,
    realAddress: OTHER,
    delegateAddress: address,
    proxyType: 'Any',
});

describe('an announcement in a block after the wallet has locked', () => {
    it('is among those that wait once it is unlocked', async () => {
        await wallet.lock();
        await persistAnnouncementAfterSend(wallet, rpcEndpoint, announcement());
        const { pendingAnnouncements } = await wallet.unlock({ password });
        expect(pendingAnnouncements).toMatchObject([{ ...announcement(), status: 'pending', genesisHash }]);
    });

    it('is not kept without a word when an open wallet refuses it', async () => {
        vi.spyOn(wallet.vault, 'patchAndPersistVault').mockRejectedValueOnce(new Error('Full.'));
        await expect(persistAnnouncementAfterSend(wallet, rpcEndpoint, announcement())).rejects.toThrow('Full.');
        expect(wallet.deferredAnnouncements).toEqual([]);
    });
});

it('another wallet is given nothing of the one whose place it took', async () => {
    locksBeforeItsBlock();
    await ended((await createPure()).operationId);
    await persistAnnouncementAfterSend(wallet, rpcEndpoint, announcement());
    await wallet.deleteWallet({ password });
    await wallet.createWallet({ mode: 'generate', password });
    await wallet.lock();
    const state = await wallet.unlock({ password });
    expect([state.accounts.length, state.pendingAnnouncements]).toEqual([1, []]);
});
