/**
 * An order and the wallet it was asked of, over the real controller, vault, signers, engine and transport: only the storage
 * and the node are played. An order that waits for the network leaves only from the wallet that it was asked of.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import {
    ORDER_TIME_MS,
    QR_SIGNING_TIMEOUT_MS,
    SESSION_KEYS,
    TX_INCLUSION_TIMEOUT_MS,
    TX_OPERATION_RESOLVED_TTL_MS,
} from '../../shared/constants';
import { allowOriginForAccountIds } from '../../domain/vault';
import {
    ORDER_CHANGED_ERROR,
    ORDER_DROPPED_ERROR,
    REVIEW_CHANGED_ERROR,
    TX_STATUS_KEYS,
} from '../../shared/tx-messages';
import type { NetworkConfig } from '../../shared/types';
import '../../test-helpers/cheap-password-key';
import { network } from '../../test-helpers/played-network';
import { LATENCY_MS, Line, networkIsBack, node, resetNode } from '../../test-helpers/played-node';
import { getChainHandle, invalidateChainHandle } from '../chain';
import { closeTransport } from '../chain/transport';
import { WalletController } from '../controller';
import { SoftwareSignerAdapter } from '../signing/software';

const { areas, area } = vi.hoisted(() => {
    const areas = [new Map<string, unknown>(), new Map<string, unknown>()];
    const area = (kept: Map<string, unknown>) => ({
        get: async (key: string) => (kept.has(key) ? { [key]: kept.get(key) } : {}),
        set: async (items: object) => Object.entries(items).forEach(([key, value]) => kept.set(key, value)),
        remove: async (key: string) => void kept.delete(key),
        clear: async () => kept.clear(),
    });
    return { areas, area };
});
vi.mock('../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    DEFAULT_NETWORK: (await import('../../test-helpers/played-network')).network,
}));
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

const MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
const password = 'Correct-horse-battery-9';
const [HOTKEY, OTHER, HELD] = [7, 8, 9].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
const OTHER_ENDPOINT = 'wss://other.example';
const OTHER_NETWORK = { ...network, genesisHash: `0x${'3f'.repeat(32)}`, rpcEndpoint: OTHER_ENDPOINT };
const UNKNOWN_OUTCOME = 'accounts:messageAuthority.verificationUnknown';
const { inBlock: IN_BLOCK } = TX_STATUS_KEYS;
const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1_000);

// Played from the first line to the last: a wallet goes on reading after its test.
vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
vi.stubGlobal('WebSocket', Line);
vi.stubGlobal('fetch', async (file: URL) => {
    if (file.protocol !== 'file:') throw new Error('no network');
    return new Response(readFileSync(file), { headers: { 'Content-Type': 'application/wasm' } });
});

let wallet: WalletController;
let address: string;

beforeEach(async () => {
    areas.forEach((kept) => kept.clear());
    resetNode();
    wallet = new WalletController();
    await wallet.init();
    await wallet.createWallet({ mode: 'import', password, mnemonic: MNEMONIC, cryptoType: 'sr25519' });
    await wallet.addWatchOnlyAccount({ address: OTHER, label: 'Watched' });
    await wallet.addQrSignerAccount({
        address: HELD,
        publicKeyHex: `0x${'09'.repeat(32)}`,
        cryptoType: 'sr25519',
        label: 'Held',
    });
    address = wallet.vault.requireUnlockedState().accounts[0].address;
    vi.spyOn(wallet, 'verifyAuthForTransaction').mockResolvedValue();
    const opened = getChainHandle(network.rpcEndpoint);
    await seconds(2);
    await opened;
});

afterEach(async () => {
    vi.restoreAllMocks();
    await seconds(ORDER_TIME_MS / 1_000);
    closeTransport();
    invalidateChainHandle();
});

const buy = (fromAddress = address, amountRao = '1000000000') =>
    wallet.startStake({
        fromAddress,
        hotkey: HOTKEY,
        netuid: 64,
        amountRao,
        limitPrice: '27000000',
        genesisHash: network.genesisHash,
    });
const record = (operationId: string) => wallet.txOperations[operationId];

/** Moves the wallet to another node, which answers. */
async function moveTo(to: NetworkConfig) {
    node.others = [to.rpcEndpoint];
    const moved = wallet.updateNetwork(to);
    await seconds(1);
    await moved;
}

/** What the order meets first: the end of the line that the wallet left, or the check. */
const LEFT = expect.toBeOneOf([ORDER_CHANGED_ERROR, ORDER_DROPPED_ERROR]);

it.each<[string, () => Promise<unknown>, string]>([
    ['is locked', () => wallet.lock(), ORDER_CHANGED_ERROR],
    ['locks by itself', () => wallet.handleAutoLockAlarm(), ORDER_CHANGED_ERROR],
    ['is locked, then unlocked', () => wallet.lock().then(() => wallet.unlock({ password })), ORDER_CHANGED_ERROR],
    [
        'takes another password',
        () => wallet.changePassword({ currentPassword: password, newPassword: `${password}!` }),
        ORDER_CHANGED_ERROR,
    ],
    ['loses the account that signs', () => wallet.removeAccount({ address, force: true }), ORDER_CHANGED_ERROR],
    ['moves to another network', () => moveTo(OTHER_NETWORK), LEFT],
    ['moves to another endpoint', () => moveTo({ ...network, rpcEndpoint: OTHER_ENDPOINT }), LEFT],
])('an order that waits is dropped, and says that nothing was sent, once the wallet %s', async (_, act, said) => {
    node.isUp = false;
    const { operationId } = await buy();
    await act();
    networkIsBack();
    await seconds(6);
    expect(node.pool).toEqual([]);
    expect(record(operationId)).toMatchObject({ phase: 'error', error: said });
});

it('an order whose line fell silent is not sent to the node that the wallet is leaving', async () => {
    node.hushedAt = 'system_chain';
    const { operationId } = await buy();
    await seconds(1);
    expect(node.hushedAt).toBe('');
    await moveTo({ ...network, rpcEndpoint: OTHER_ENDPOINT });
    await seconds(6);
    expect(node.pool).toEqual([]);
    expect(record(operationId)).toMatchObject({ phase: 'error', error: ORDER_CHANGED_ERROR });
    await buy();
    await seconds(6);
    expect(node.pool).toHaveLength(1);
});

it('an order that waits is dropped by a change of network that fails, and one asked again is sent', async () => {
    node.isUp = false;
    const { operationId } = await buy();
    const moved = wallet.updateNetwork({ ...OTHER_NETWORK, genesisHash: '' }).catch((err: Error) => err);
    await seconds(20);
    expect(await moved).toBeInstanceOf(Error);
    expect(wallet.vault.requireUnlockedState().settings.network.rpcEndpoint).toBe(network.rpcEndpoint);
    networkIsBack();
    await seconds(6);
    expect(node.pool).toEqual([]);
    expect(record(operationId)?.phase).toBe('error');
    await buy();
    await seconds(6);
    expect(node.pool).toHaveLength(1);
});

it('an order that waits is dropped once the wallet is deleted, and leaves nothing behind', async () => {
    node.isUp = false;
    const { operationId } = await buy();
    await wallet.deleteWallet({ password });
    networkIsBack();
    await seconds(6);
    expect([node.pool, record(operationId)]).toEqual([[], undefined]);
});

/** A lock that has begun, and lasts until what it gives back is called. */
function locksSlowly(): () => Promise<unknown> {
    let isWritten = () => {};
    const writing = new Promise<void>((resolve) => (isWritten = resolve));
    vi.spyOn(wallet.vault, 'persistAccountsPublicCache').mockReturnValueOnce(writing);
    const locked = wallet.lock();
    return () => {
        isWritten();
        return locked;
    };
}

it('an order that waits is dropped from the first moment of a lock', async () => {
    node.isUp = false;
    const { operationId } = await buy();
    const ends = locksSlowly();
    networkIsBack();
    await seconds(6);
    expect(node.pool).toEqual([]);
    expect(record(operationId)).toMatchObject({ phase: 'error', error: ORDER_CHANGED_ERROR });
    await ends();
});

it('an order pressed before a lock has ended is dropped by it', async () => {
    node.isUp = false;
    const ends = locksSlowly();
    const { operationId } = await buy();
    await ends();
    await wallet.unlock({ password });
    networkIsBack();
    await seconds(6);
    expect(node.pool).toEqual([]);
    expect(record(operationId)).toMatchObject({ phase: 'error', error: ORDER_CHANGED_ERROR });
});

it('an order asked again after an unlock is sent once', async () => {
    node.isUp = false;
    await buy();
    await wallet.lock();
    await wallet.unlock({ password });
    networkIsBack();
    await seconds(6);
    await buy();
    await seconds(6);
    expect(node.pool).toHaveLength(1);
});

it.each<[string, () => Promise<unknown>]>([
    ['is left alone', async () => {}],
    ['renames the account that signs', () => wallet.renameAccount({ address, newLabel: 'Renamed' })],
    ['loses another account', () => wallet.removeAccount({ address: OTHER, force: true })],
    ['takes another account', () => wallet.addWatchOnlyAccount({ address: HOTKEY, label: 'Added' })],
    ['is unlocked while it is open', () => wallet.unlock({ password })],
    ['is told to stay on its network', async () => void wallet.updateNetwork({ ...network })],
])('an order that waits is sent once the network answers, when the wallet %s', async (_, act) => {
    node.isUp = false;
    const { operationId } = await buy();
    await act();
    networkIsBack();
    await seconds(6);
    expect(node.pool).toHaveLength(1);
    expect(record(operationId)?.phase).toBe('submitting');
});

describe('a window opened later', () => {
    const given = (from = wallet) => from.getPopupState().unseenOrders?.map(({ operationId }) => operationId);
    const tell = (operationId: string, from = wallet) => from.getTxOperationStatus({ operationId });
    /** The worker that starts over what the last one kept. */
    async function nextWorker() {
        const next = new WalletController();
        await next.init();
        return next;
    }

    it('is given the order that runs, until it is told how it ended', async () => {
        node.isUp = false;
        const pushed = vi.spyOn(wallet, 'broadcastState');
        const { operationId } = await buy();
        expect(pushed).toHaveBeenCalled();
        await tell(operationId);
        expect(given()).toEqual([operationId]);
        await seconds(ORDER_TIME_MS / 1_000 + 1);
        expect(given()).toEqual([operationId]);
        expect(await tell(operationId)).toMatchObject({ phase: 'error', error: ORDER_DROPPED_ERROR });
        expect([given(), given(await nextWorker())]).toEqual([[], []]);
    });

    it('is given each order that no window was told the end of, the last one first', async () => {
        node.isUp = false;
        const first = await buy();
        await seconds(1);
        const last = await buy();
        expect(given()).toEqual([last.operationId, first.operationId]);
        await seconds(ORDER_TIME_MS / 1_000 + 1);
        await tell(last.operationId);
        expect(given()).toEqual([first.operationId]);
    });

    it('is told of an order by what its own review showed and when it was asked, whatever became of a later one', async () => {
        node.isUp = false;
        const askedAt = Date.now();
        const { operationId } = await buy();
        await seconds(1);
        const later = await buy(address, '2500000000');
        await seconds(ORDER_TIME_MS / 1_000 + 1);
        await tell(later.operationId);
        const from = await nextWorker();
        expect(from.getPopupState().unseenOrders).toEqual([{ operationId, askedAt }]);
        const summary = { words: ['staking:tab.buy', '1 TAO', 'SN64'], party: HOTKEY };
        expect(await tell(operationId, from)).toMatchObject({ phase: 'error', askedAt, summary });
    });

    it('is given an order again as long as its outcome is unknown', async () => {
        const { operationId } = await buy();
        await seconds(TX_INCLUSION_TIMEOUT_MS / 1_000 + 6);
        expect(await tell(operationId)).toMatchObject({ phase: 'error', dispatchOutcome: 'unknown' });
        expect(given()).toEqual([operationId]);
    });

    const HOUR = 3_600;
    it.each<[string, () => Promise<WalletController>]>([
        ['the same worker', async () => wallet],
        ['the next worker', nextWorker],
    ])('an hour later is told by %s how an order ended, then its record goes', async (_, worker) => {
        node.isUp = false;
        const { operationId } = await buy();
        await seconds(HOUR);
        const from = await worker();
        expect(given(from)).toEqual([operationId]);
        expect(await tell(operationId, from)).toMatchObject({ phase: 'error', error: ORDER_DROPPED_ERROR });
        expect(given(from)).toEqual([]);
        await seconds(TX_OPERATION_RESOLVED_TTL_MS / 1_000 + 1);
        expect(await tell(operationId, from)).toBeNull();
    });

    it('an hour later is told once of an order whose outcome is unknown, which can still be verified', async () => {
        const { operationId } = await buy();
        await seconds(HOUR);
        const unknown = { phase: 'error', dispatchOutcome: 'unknown' };
        expect(await tell(operationId)).toMatchObject(unknown);
        expect(given()).toEqual([]);
        expect(await tell(operationId)).toMatchObject(unknown);
    });

    it('an hour later is told that the worker of an order stopped', async () => {
        node.isUp = false;
        const { operationId } = await buy();
        const left = structuredClone(record(operationId));
        await seconds(HOUR);
        areas[1].set(SESSION_KEYS.txOperations, { [operationId]: left });
        expect(await tell(operationId, await nextWorker())).toMatchObject({
            phase: 'error',
            error: ORDER_DROPPED_ERROR,
        });
    });

    it('is not given an order that waits for a phone, whose code went with its window', async () => {
        const asked = buy(HELD);
        await seconds(1);
        const { operationId } = await asked;
        expect(given()).toEqual([]);
        await wallet.submitQrSignature({ requestId: operationId, signature: `0x01${'11'.repeat(64)}` });
        await seconds(1);
        expect(given()).toEqual([operationId]);
    });

    it('is not given what a site asked for', async () => {
        await wallet.ensureRequestTxOperation('request', 'software');
        expect(given()).toEqual([]);
    });

    it.each<[string, () => void, object]>([
        ['was not sent', () => (node.isUp = false), { phase: 'error', error: ORDER_DROPPED_ERROR }],
        ['may have been sent', () => {}, { phase: 'error', error: UNKNOWN_OUTCOME, dispatchOutcome: 'unknown' }],
    ])('is told that an order whose worker stopped %s', async (_, first, end) => {
        first();
        const { operationId } = await buy();
        await seconds(1);
        const next = await nextWorker();
        expect(given(next)).toEqual([operationId]);
        expect(await tell(operationId, next)).toMatchObject(end);
    });

    it('is told that an order whose worker stopped once it was in a block went through', async () => {
        const { operationId } = await buy();
        await seconds(1);
        await wallet.updateTxOperation(operationId, { phase: 'in_block', dispatchOutcome: 'success' });
        expect(await tell(operationId, await nextWorker())).toMatchObject({ phase: 'done', message: IN_BLOCK });
    });
});

it('an order pressed while the open wallet is unlocked again is sent', async () => {
    const unlocked = wallet.unlock({ password });
    const { operationId } = await buy();
    await unlocked;
    await seconds(6);
    expect(node.pool).toHaveLength(1);
    expect(record(operationId)?.phase).toBe('submitting');
});

/** The person shows the code of their device, and scans its answer in their own time. */
async function heldFor(ms: number, meanwhile: () => Promise<unknown> = async () => {}) {
    const asked = buy(HELD);
    await seconds(1);
    const { operationId } = await asked;
    await vi.advanceTimersByTimeAsync(ms);
    await meanwhile();
    await wallet.submitQrSignature({ requestId: operationId, signature: `0x01${'11'.repeat(64)}` });
    await vi.advanceTimersByTimeAsync(LATENCY_MS * 200);
    return record(operationId);
}

it('an order signed on a device in its own time is sent', async () => {
    expect(await heldFor(QR_SIGNING_TIMEOUT_MS - ORDER_TIME_MS)).toMatchObject({ phase: 'submitting' });
    expect(node.pool).toHaveLength(1);
});

it('an order signed on a device after the wallet was locked is not', async () => {
    expect(await heldFor(ORDER_TIME_MS, () => wallet.lock())).toMatchObject({ error: ORDER_CHANGED_ERROR });
    expect(node.pool).toEqual([]);
});

const kinds: [string, () => Promise<string>][] = [
    ['the password alone', async () => address],
    ['a phone', async () => HELD],
    [
        'a Ledger',
        async () => {
            const device = { derivationPath: "m/44'/354'/0'/0'/0'", ledgerAccountIndex: 0, ledgerAddressOffset: 0 };
            await wallet.addLedgerAccount({ ...device, address: HOTKEY, publicKeyHex: `0x${'07'.repeat(32)}` });
            return HOTKEY;
        },
    ],
    [
        'a key of its own kind',
        async () => {
            const former = known();
            await wallet.addImportedAccount({ mnemonic: MNEMONIC, cryptoType: 'ed25519-hashed' });
            return known().find((other) => !former.includes(other))!;
        },
    ],
    [
        'the key of a test account',
        async () => {
            const former = known();
            await wallet.updateDeveloperMode({ enabled: true });
            await wallet.toggleDevAccount({ name: 'bob', enabled: true });
            return known().find((other) => !former.includes(other))!;
        },
    ],
];
const known = () => wallet.vault.requireUnlockedState().accounts.map((account) => account.address);

describe.each(kinds)('an account that signs with %s', (_, add) => {
    const held = async () => {
        const own = await add();
        const { assertActive } = wallet.createAdapterFromUnlockedState(wallet.vault.requireUnlockedState(), own);
        return { own, assertActive: assertActive! };
    };

    it('is kept while the wallet stays open, whatever else changes in it', async () => {
        const { own, assertActive } = await held();
        await wallet.removeAccount({ address: OTHER, force: true });
        await wallet.togglePinAccount({ address: own, pinned: true });
        await wallet.unlock({ password });
        expect(assertActive).not.toThrow();
    });

    it('is let go when it leaves the wallet, even if its address comes back', async () => {
        const { own, assertActive } = await held();
        await wallet.removeAccount({ address: own, force: true });
        expect(assertActive).toThrow('Signing session changed.');
        await wallet.addWatchOnlyAccount({ address: own, label: 'Watched since' });
        expect(assertActive).toThrow('Signing session changed.');
    });

    it.each<[string, () => Promise<unknown>]>([
        ['is locked', () => wallet.lock()],
        ['is locked, then unlocked', () => wallet.lock().then(() => wallet.unlock({ password }))],
        ['moves to another network', () => moveTo(OTHER_NETWORK)],
    ])('is let go once the wallet %s', async (_change, act) => {
        const { assertActive } = await held();
        await act();
        expect(assertActive).toThrow('Signing session changed.');
    });
});

it('the signer of an order holds no copy of the key', () => {
    const { secretKey } = wallet.vault.signingKeys.get(address)!;
    const signer = wallet.createAdapterFromUnlockedState(wallet.vault.requireUnlockedState(), address);
    const bytesIn = (value: unknown): Uint8Array[] => {
        if (value instanceof Uint8Array) return [value];
        return value && typeof value === 'object' ? Object.values(value).flatMap(bytesIn) : [];
    };
    expect(bytesIn({ secretKey })).toHaveLength(1);
    expect(bytesIn(signer)).toEqual([]);
});

it('a site is given no signature by a wallet locked while it signs', async () => {
    const origin = 'https://site.example';
    const { id } = wallet.vault.requireUnlockedState().accounts[0];
    await wallet.permissionCoordinator.mutate((vault) => ({
        patched: allowOriginForAccountIds(vault, origin, [id]),
        result: undefined,
    }));
    const approve = async () => {
        const params = { address, data: '0x68656c6c6f', type: 'bytes' };
        const asked = await wallet.pageRpc({ origin, method: 'wallet_signRaw', params });
        return wallet.approveRequest({ requestId: (asked as { requestId: string }).requestId });
    };
    expect(await approve()).toMatchObject({ status: 'approved', result: { signature: expect.any(String) } });

    const { signRaw } = SoftwareSignerAdapter.prototype;
    vi.spyOn(SoftwareSignerAdapter.prototype, 'signRaw').mockImplementationOnce(async function (
        this: SoftwareSignerAdapter,
        ...request
    ) {
        const signature = await signRaw.apply(this, request);
        await wallet.lock();
        return signature;
    });
    const refused = await approve();
    expect([refused.status, refused.error, refused.result]).toEqual(['error', REVIEW_CHANGED_ERROR, undefined]);
});
