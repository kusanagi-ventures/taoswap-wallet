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
import type { OrderTime } from '../signing/order-time';
import { PALLETS, STORAGE } from '../chain/pallets';
import { DEFAULT_NETWORK } from '../../shared/constants';
import type { PopupState } from '../../shared/types';
import { estimateCreatePureProxyFee } from '../proxy-chain';
import { WalletController } from '../controller';
import { persistAnnouncementAfterSend } from '../controller/extrinsic';

type Sent = { txHash: string; events: InclusionEvent[]; blockNumber: string };
const { areas, area, chain, send } = vi.hoisted(() => {
    const areas = [new Map<string, unknown>(), new Map<string, unknown>()];
    const area = (kept: Map<string, unknown>) => ({
        get: async (key: string) => (kept.has(key) ? { [key]: kept.get(key) } : {}),
        set: async (items: object) => Object.entries(items).forEach(([key, value]) => kept.set(key, value)),
        remove: async (key: string) => void kept.delete(key),
        clear: async () => kept.clear(),
    });
    return { areas, area, chain: {} as ChainHandle, send: vi.fn<(options: { time: OrderTime }) => Promise<Sent>>() };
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
vi.mock('../proxy-filter', () => ({ getProxyTypeIndex: () => 0, getProxyFilterData: async () => null }));
vi.mock('../signing/engine-papi', () => ({
    signAndSendExtrinsic: (...args: unknown[]) => send(args[6] as { time: OrderTime }),
}));
vi.stubGlobal('fetch', async () => Promise.reject(new Error('no network')));

const parsed = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-487.scale.gz', import.meta.url)))),
);
const password = 'Correct-horse-battery-9';
const MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
const [PURE, OTHER] = [3, 8].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
const { rpcEndpoint, genesisHash } = DEFAULT_NETWORK;
const constants: Record<string, bigint> = { ProxyDepositBase: 100n, ProxyDepositFactor: 20n, ExistentialDeposit: 1n };
Object.assign(chain, {
    genesisHash,
    getPalletIndex: () => 60,
    request: async (method: string) => (method === 'chain_getHeader' ? { number: '0x64' } : genesisHash),
    getStorage: async (pallet: string, entry: string) => {
        if (pallet !== PALLETS.System) return entry === STORAGE.Proxy.Proxies ? [[], 0n] : undefined;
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
    send.mockReset().mockImplementation(async ({ time }) => {
        time.assertAwaited();
        return { txHash: '0x01', blockNumber: '10', events: [created] };
    });
});

/** The wallet locks between the sending of an order and its block. */
const locksBeforeItsBlock = () => {
    const sent = send.getMockImplementation()!;
    send.mockImplementationOnce(async (options) => {
        const inBlock = await sent(options);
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

    it('for a multisig is there with what is left to set up', async () => {
        await wallet.addMultisigAccount({ signatories: [address, OTHER], threshold: 2, label: 'Board' });
        const multisigAddress = accounts()[1].address;
        locksBeforeItsBlock();
        const { operationId } = await wallet.addPureProxyToExistingMultisig({
            controllerAddress: address,
            multisigAddress,
            proxyType: 'Any',
            delay: 0,
            label: 'Vault',
            password,
            pureCreationQuote: await quote(),
        });
        expect(await ended(operationId)).toMatchObject({ phase: 'error' });
        const state = await wallet.unlock({ password });
        expect(state.accounts[2]).toMatchObject({ address: PURE, label: 'Vault' });
        expect(state.pendingPureProxySetup).toEqual({ multisigAddress, pureAddress: PURE });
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
