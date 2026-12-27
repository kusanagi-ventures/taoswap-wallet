/**
 * How long an order is awaited, over the real transport, chain handle, engine and records: only the vault and the node are
 * played. The network that drops, or a computer that sleeps, leaves an order either sent in its time or never.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { ORDER_TIME_MS, POPUP_ANSWER_TIMEOUT_MS, RPC_TIMEOUT_MS, WS_CONNECT_TIMEOUT_MS } from '../../shared/constants';
import {
    ORDER_CHANGED_ERROR,
    ORDER_DROPPED_ERROR,
    REVIEW_CHANGED_ERROR,
    SILENT_NETWORK_ERROR,
    WALLET_LOCKED_ERROR,
} from '../../shared/tx-messages';
import type { TxOperationStatus } from '../../shared/types';
import { orderTime } from '../../test-helpers/order-clock';
import { network } from '../../test-helpers/played-network';
import { LATENCY_MS, Line, networkIsBack, node, resetNode } from '../../test-helpers/played-node';
import { getChainHandle, invalidateChainHandle } from '../chain';
import { closeTransport, getAnsweringClient, papiRpcCall } from '../chain/transport';
import { SerialTaskQueue } from '../concurrency';
import { estimateFee, startSendTao, submitCustomExtrinsic } from '../controller/extrinsic';
import { createProxyOnChain } from '../controller/proxy';
import { startStake } from '../controller/staking';
import { createTxOperation, updateTxOperation } from '../controller/tx-ops';
import { holdSession } from '../signing/session';

vi.mock('../../platform/storage', () => ({
    getLocalStorageValue: async () => null,
    setLocalStorageValue: async () => {},
    removeLocalStorageValue: async () => {},
    getSessionStorageValue: async () => null,
    setSessionStorageValue: async () => {},
}));

const [SENDER, OTHER] = [9, 7].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1_000);

let ctx: any;
let onSignature: () => unknown;
const nonces: number[] = [];

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', Line);
    resetNode();
    nonces.length = 0;
    onSignature = () => {};
    const account = { id: 'a', address: SENDER, cryptoType: 'sr25519', signer: { kind: 'software' }, label: 'a' };
    const state = {
        accounts: [account],
        settings: { network, developerMode: true },
        proxyRelationships: [],
        pendingAnnouncements: [],
    };
    const session = {};
    const updates = new SerialTaskQueue();
    ctx = {
        requireInitialized() {},
        resolveAccount: (vault: typeof state, address: string) =>
            vault.accounts.find((account) => account.address === address),
        verifyAuthForTransaction: async () => {},
        createAdapterFromUnlockedState() {
            const assertSession = holdSession(this.vault, account as never);
            return {
                signerKind: 'software',
                signingTimeoutMs: 30_000,
                assertActive: () => assertSession(network),
                signPayload: async ({ nonce }: { nonce: string }) => {
                    nonces.push(Number(nonce));
                    onSignature();
                    return { signature: `0x01${'11'.repeat(64)}` };
                },
            };
        },
        vault: {
            requireUnlockedState() {
                if (!this.unlockedState) throw new Error(WALLET_LOCKED_ERROR);
                return this.unlockedState;
            },
            unlockedState: state,
            requireUnlockSession() {
                return this.unlockSession;
            },
            unlockSession: session,
            signingSessionRevision: 0,
            touchActivity: async () => {},
        },
        txOperations: {},
        runTxOperationExclusive: (operation: () => Promise<unknown>) => updates.run(operation),
        createTxOperation: vi.fn((init) => createTxOperation(ctx, init)),
        updateTxOperation: (id: string, patch: object) => updateTxOperation(ctx, id, patch),
        scheduleChainSyncAfterWalletChange() {},
    };
});

afterEach(() => {
    closeTransport();
    invalidateChainHandle();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

const password = 'x';
const purchase = {
    hotkey: OTHER,
    netuid: 64,
    amountRao: '1000000000',
    limitPrice: '27000000',
    genesisHash: network.genesisHash,
};
const proxy = { proxyType: 'Any', delay: 0, withRealPaysFee: false };
const transfer = { fromAddress: SENDER, toAddress: OTHER, amountRao: '1000000000' };

/** What a person does for each order: reads its review where there is one, then presses. */
const orders: [string, () => Promise<() => Promise<{ operationId: string }>>][] = [
    ['a purchase', async () => () => startStake(ctx, { ...purchase, fromAddress: SENDER, password } as never)],
    [
        'a transfer',
        async () => {
            const { transferQuote } = await estimateFee(ctx, transfer);
            return () => startSendTao(ctx, { ...transfer, transferQuote, password });
        },
    ],
    [
        'a call typed by hand',
        async () => () => submitCustomExtrinsic(ctx, { fromAddress: SENDER, callDataHex: '0x000000', password }),
    ],
    [
        'a new proxy',
        async () => () => createProxyOnChain(ctx, { ...proxy, realAddress: SENDER, delegateAddress: OTHER, password }),
    ],
];

const records = () => Object.values(ctx.txOperations as Record<string, TxOperationStatus>);

/** Reviews an order with the network as it is, then presses. The answer to the popup comes in its own time. */
async function ask(review: (typeof orders)[number][1], beforePress = () => {}) {
    const reviewed = review();
    await seconds(1);
    const press = await reviewed;
    beforePress();
    const popup: { isTold?: unknown } = {};
    press().then(
        () => (popup.isTold = 'followed'),
        (error) => (popup.isTold = error.i18nKey ?? error.message),
    );
    await seconds(1);
    return popup;
}

const atTheRecord = (happens: () => void) =>
    void ctx.createTxOperation.mockImplementationOnce(async (init: never) => {
        const opened = await createTxOperation(ctx, init);
        happens();
        return opened;
    });

const isHandedOver = () => void (node.lastWords = 'author_submitAndWatchExtrinsic');

/** When the network goes down, and what the record says of it. */
const moments: [string, (goesDown: () => void) => (() => void) | void, string][] = [
    ['is pressed', (goesDown) => goesDown, ORDER_DROPPED_ERROR],
    ['has its record', atTheRecord, ORDER_DROPPED_ERROR],
    ['is signed', (goesDown) => void (onSignature = goesDown), ORDER_DROPPED_ERROR],
    ['is handed over', isHandedOver, SILENT_NETWORK_ERROR],
];

const waitsForItsLine = (happens: () => void) =>
    void (onSignature = () => {
        node.lines.forEach((line) => line.close());
        setTimeout(happens, LATENCY_MS);
    });

/** What becomes of the wallet, as its vault holds it. */
const known = (settings: object = {}) => {
    const { unlockedState: state } = ctx.vault;
    return { unlockedState: { ...state, settings: { ...state.settings, ...settings } } };
};
const changes: [string, () => object][] = [
    ['is locked', () => ({ unlockedState: null, unlockSession: null, signingSessionRevision: 1 })],
    ['is locked, then unlocked', () => ({ ...known(), unlockSession: {}, signingSessionRevision: 1 })],
    ['loses the account that signs', () => ({ unlockedState: { ...ctx.vault.unlockedState, accounts: [] } })],
    ['moves to another network', () => known({ network: { ...network, genesisHash: `0x${'3f'.repeat(32)}` } })],
    ['moves to another endpoint', () => known({ network: { ...network, rpcEndpoint: 'wss://other.example' } })],
];
const steps: [string, (happens: () => void) => void, number[]][] = [
    ['has its record', atTheRecord, []],
    ['is signed', (happens) => void (onSignature = happens), [5]],
    ['waits for its line', waitsForItsLine, [5]],
];

describe.each(orders)('%s', (_, review) => {
    it('is sent once when the network answers', async () => {
        await ask(review);
        expect([node.pool.length, nonces]).toEqual([1, [5]]);
    });

    describe.each(steps)('that %s', (_step, set, signed) => {
        it.each(changes)('goes no further once the wallet %s', async (_change, change) => {
            set(() => void Object.assign(ctx.vault, change()));
            await ask(review);
            await seconds(1);
            expect([node.pool, nonces]).toEqual([[], signed]);
            expect(records()).toMatchObject([{ phase: 'error', error: ORDER_CHANGED_ERROR }]);
        });

        it('is sent when the open wallet only learns something new, or is unlocked again', async () => {
            set(() => void Object.assign(ctx.vault, known({ autoLockMinutes: 5 }), { unlockSession: {} }));
            await ask(review);
            await seconds(1);
            expect([node.pool.length, nonces]).toEqual([1, [5]]);
        });
    });

    it.each(moments)(
        'is alone when asked again after a network that went down as it %s',
        async (_moment, set, said) => {
            const popup = await ask(review, set(() => (node.isUp = false)) ?? undefined);
            await seconds(RPC_TIMEOUT_MS / 1_000);
            const signed = nonces.length;
            expect(node.pool).toEqual([]);
            if (records().length === 0) expect(popup.isTold).toBe(SILENT_NETWORK_ERROR);
            for (const record of records()) expect(record).toMatchObject({ phase: 'error', error: said });

            await seconds(8);
            onSignature = () => {};
            networkIsBack();
            await seconds(6);
            expect(node.pool).toEqual([]);
            await ask(review);
            await seconds(1);
            expect(node.pool).toHaveLength(1);
            expect(nonces.slice(signed)).toEqual([5]);
        },
    );

    it.each([
        ['signed', (wakesUp: () => void) => atTheRecord(wakesUp), []],
        ['sent', (wakesUp: () => void) => void (onSignature = wakesUp), [5]],
    ])('is not %s by a computer that wakes up past its time, before any timer has run', async (_step, set, signed) => {
        set(() => void vi.setSystemTime(Date.now() + ORDER_TIME_MS + 1));
        await ask(review);
        expect([node.pool, nonces]).toEqual([[], signed]);
        expect(records()).toMatchObject([{ phase: 'error', error: ORDER_DROPPED_ERROR }]);
    });
});

describe('what was handed to the line', () => {
    const [, purchaseAgain] = orders[0];
    const goesSilent = () => node.lines.forEach((line) => (line.isSilent = true));
    const errors = () => records().map(({ phase, error }) => (phase === 'error' ? error : phase));

    it.each([
        ['leaves on the next line', 0, 1, 'submitting'],
        ['is dropped by a computer that slept until the next line', ORDER_TIME_MS + 1, 0, ORDER_DROPPED_ERROR],
    ])('%s when the last one closes as it is signed', async (_, asleepMs, sent, said) => {
        onSignature = () => {
            node.lines.forEach((line) => line.close());
            setTimeout(() => vi.setSystemTime(Date.now() + asleepMs), LATENCY_MS);
        };
        await ask(purchaseAgain);
        expect([node.pool.length, errors()]).toEqual([sent, [said]]);
    });

    it('does not leave once the line has dropped, however long the computer slept meanwhile', async () => {
        isHandedOver();
        await ask(purchaseAgain);
        expect(node.asked).toContain('author_submitAndWatchExtrinsic');
        vi.setSystemTime(Date.now() + 10 * 60_000);
        networkIsBack();
        await seconds(6);
        expect([node.pool, errors()]).toEqual([[], [SILENT_NETWORK_ERROR]]);

        await ask(purchaseAgain);
        expect(node.pool).toHaveLength(1);
    });

    it('is told in the language of the wallet for every order that the line carried', async () => {
        await ask(purchaseAgain);
        isHandedOver();
        await ask(purchaseAgain);
        await seconds(RPC_TIMEOUT_MS / 1_000);
        expect([node.pool.length, errors()]).toEqual([1, [SILENT_NETWORK_ERROR, SILENT_NETWORK_ERROR]]);
    });

    it('waits no more on a line gone silent, and is followed on the next one', async () => {
        onSignature = goesSilent;
        await ask(purchaseAgain);
        await seconds(RPC_TIMEOUT_MS / 1_000 - 5);
        void papiRpcCall(network.rpcEndpoint, 'chain_getHeader', []);
        await seconds(35);
        expect([node.pool.length, errors()]).toEqual([1, ['submitting']]);
    });

    it('shares the next line with an order signed at the same time', async () => {
        onSignature = () => nonces.length === 2 && goesSilent();
        const press = await purchaseAgain();
        await Promise.all([press(), press(), seconds(RPC_TIMEOUT_MS / 1_000)]);
        expect([node.pool.length, errors(), node.lines.size]).toEqual([2, ['submitting', 'submitting'], 1]);
    });

    it('leaves open a line that is only slow, for the order that it carries', async () => {
        await ask(purchaseAgain);
        node.slow = { method: 'system_chain', ms: 10_000 };
        await ask(purchaseAgain);
        await seconds(10);
        expect([node.pool.length, errors()]).toEqual([2, ['submitting', 'submitting']]);
    });

    it('is not concerned by the failure of a network that the wallet has left', async () => {
        void papiRpcCall('wss://left.example', 'chain_getHeader', []).catch(() => {});
        isHandedOver();
        await ask(purchaseAgain);
        await seconds(6);
        expect(errors()).toEqual(['submitting']);
    });

    it('leaves the line open for the others when the node refuses it', async () => {
        await ask(purchaseAgain);
        node.isRefusing = true;
        await ask(purchaseAgain);
        await seconds(35);
        expect(errors()).toEqual(['submitting', 'Invalid Transaction']);
    });

    it('is followed on a line that no other request keeps open', async () => {
        const opened = getChainHandle(network.rpcEndpoint);
        await seconds(1);
        const chain = await opened;
        void chain.request('chain_getHeader', []);
        const ended = vi.fn();
        chain.submitAndWatch(new Uint8Array(40)).then(ended, ended);
        await seconds(35);
        expect([node.pool.length, ended.mock.calls]).toEqual([1, []]);
    });
});

it('does not leave a record open while the network says nothing of its runtime', async () => {
    node.lastWords = 'state_call';
    await ask(orders[0][1]);
    await seconds(RPC_TIMEOUT_MS / 1_000);
    expect(records()).toMatchObject([{ phase: 'error', error: ORDER_DROPPED_ERROR }]);
});

describe.each([
    ['the network did not answer', SILENT_NETWORK_ERROR, ORDER_DROPPED_ERROR],
    ['what was reviewed changed', REVIEW_CHANGED_ERROR, ORDER_CHANGED_ERROR],
    ['the wallet was locked', WALLET_LOCKED_ERROR, ORDER_CHANGED_ERROR],
])('a record that ends because %s', (_, reason, nothingSent) => {
    it.each([
        ['nothing was', {}, nothingSent],
        ['its sending was refused', { txHash: '0x1', dispatchOutcome: 'failure' }, nothingSent],
        ['it was', { txHash: '0x1', dispatchOutcome: 'unknown' }, reason],
        [
            'only its second transaction was refused',
            { txHash: '0x2', dispatchOutcome: 'failure', blockHash: '0xb' },
            reason,
        ],
    ])('says that nothing was sent when it is so: %s', async (_what, held, error) => {
        const init = { kind: 'transfer', signerKind: 'software', phase: 'signing' };
        const { operationId } = await ctx.createTxOperation(init);
        await ctx.updateTxOperation(operationId, held);
        await ctx.updateTxOperation(operationId, { phase: 'error', error: reason });
        expect(records()).toMatchObject([{ error }]);
    });
});

describe('a request', () => {
    it('is asked again on the next line when its own drops', async () => {
        node.slow = { method: 'chain_getHeader', ms: 2_000 };
        const header = papiRpcCall(network.rpcEndpoint, 'chain_getHeader', []);
        await seconds(1);
        networkIsBack();
        await seconds(4);
        expect(await header).toEqual({ number: '0x940d1c' });
    });

    it('says in the language of the wallet that its line was closed between two of them', async () => {
        const opened = getAnsweringClient(network.rpcEndpoint);
        await seconds(1);
        const line = await opened;
        closeTransport();
        const refused = line.request('chain_getHeader', []);
        await expect(refused).rejects.toMatchObject({ i18nKey: SILENT_NETWORK_ERROR });
    });

    it.each([
        ['stays silent', () => seconds(RPC_TIMEOUT_MS / 1_000)],
        ['closes', closeTransport],
    ])('says in the language of the wallet that the line %s', async (_, end) => {
        const ask = () => papiRpcCall(network.rpcEndpoint, 'chain_getHeader', []).catch((error) => error);
        const header = ask();
        await seconds(1);
        expect(await header).toEqual({ number: '0x940d1c' });

        node.isUp = false;
        const unanswered = ask();
        await seconds(1);
        await end();
        expect(await unanswered).toMatchObject({ i18nKey: SILENT_NETWORK_ERROR });
    });

    it('closes the line that opens after the wallet has let it go', async () => {
        const ask = () => papiRpcCall(network.rpcEndpoint, 'chain_getHeader', []).catch(({ i18nKey }) => i18nKey);
        const former = ask();
        closeTransport();
        const answers = Promise.all([former, ask()]);
        await seconds(1);
        expect(await answers).toEqual([SILENT_NETWORK_ERROR, { number: '0x940d1c' }]);
        expect(node.lines.size).toBe(1);
    });

    it('says as much of a line that does not open', async () => {
        node.isUp = false;
        const unanswered = papiRpcCall(network.rpcEndpoint, 'chain_getHeader', []).catch((error) => error);
        await seconds(WS_CONNECT_TIMEOUT_MS / 1_000);
        expect(await unanswered).toMatchObject({ i18nKey: SILENT_NETWORK_ERROR });
    });
});

describe('a runtime', () => {
    const read = () => getChainHandle(network.rpcEndpoint).catch((error) => error);

    it('is awaited no longer than an answer, by whoever asks for it', async () => {
        const readers = [read(), read()];
        await vi.advanceTimersByTimeAsync(LATENCY_MS * 1.5);
        expect(node.asked).toEqual(['system_chain', 'chain_getBlockHash', 'state_getRuntimeVersion']);
        node.isUp = false;
        await seconds(RPC_TIMEOUT_MS / 1_000);
        const silence = expect.objectContaining({ i18nKey: SILENT_NETWORK_ERROR });
        expect(await Promise.all(readers)).toEqual([silence, silence]);
    });

    it('goes on coming down a slow line for the next one who asks', async () => {
        node.slow = { method: 'state_call', ms: 18_000 };
        const first = read();
        await seconds(1);
        void papiRpcCall(network.rpcEndpoint, 'chain_getHeader', []);
        await seconds(RPC_TIMEOUT_MS / 1_000);
        expect(await first).toMatchObject({ i18nKey: SILENT_NETWORK_ERROR });
        const next = read();
        await seconds(6);
        expect(await next).toMatchObject({ specVersion: 502 });
        expect(node.asked.filter((method) => method === 'state_call')).toHaveLength(2);
    });
});

describe('OrderTime', () => {
    it('is less than the popup waits for an answer', () => {
        expect(ORDER_TIME_MS).toBeLessThan(POPUP_ANSWER_TIMEOUT_MS);
    });

    it('ends by the clock, and starts again when the record opens or when a person acts', () => {
        const askedAt = Date.now();
        const time = orderTime();
        const summary = { words: ['send:title', '1 TAO'], party: OTHER };
        vi.setSystemTime(Date.now() + ORDER_TIME_MS);
        expect(time.opened(summary)).toEqual({ askedAt, deadlineAt: Date.now() + ORDER_TIME_MS, summary });
        vi.setSystemTime(Date.now() + ORDER_TIME_MS);
        expect(() => time.assertAwaited()).not.toThrow();
        vi.setSystemTime(Date.now() + 1);
        for (const late of [() => time.assertAwaited(), () => time.opened(summary)])
            expect(late).toThrow(expect.objectContaining({ i18nKey: SILENT_NETWORK_ERROR }));
        expect(time.restart()).toBe(Date.now() + ORDER_TIME_MS);
        expect(() => time.assertAwaited()).not.toThrow();
    });
});
