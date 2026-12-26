/**
 * How long an order is awaited, over the real transport, chain handle, engine and records: only the vault and the node are
 * played. The network that drops, or a computer that sleeps, leaves an order either sent in its time or never.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compact } from '@polkadot-api/substrate-bindings';
import { mergeUint8, toHex } from '@polkadot-api/utils';
import { encodeAddress } from '@polkadot/util-crypto';
import { ORDER_TIME_MS, POPUP_ANSWER_TIMEOUT_MS, RPC_TIMEOUT_MS, WS_CONNECT_TIMEOUT_MS } from '../../shared/constants';
import { ORDER_DROPPED_ERROR, SILENT_NETWORK_ERROR } from '../../shared/tx-messages';
import type { TxOperationStatus } from '../../shared/types';
import { getChainHandle, invalidateChainHandle } from '../chain';
import { parseMetadataHex } from '../chain/metadata';
import { closeTransport, papiRpcCall } from '../chain/transport';
import { SerialTaskQueue } from '../concurrency';
import { estimateFee, startSendTao, submitCustomExtrinsic } from '../controller/extrinsic';
import { createProxyOnChain } from '../controller/proxy';
import { startStake } from '../controller/staking';
import { createTxOperation, updateTxOperation } from '../controller/tx-ops';
import { OrderTime } from '../signing/order-time';

vi.mock('../../platform/storage', () => ({
    getLocalStorageValue: async () => null,
    setLocalStorageValue: async () => {},
    removeLocalStorageValue: async () => {},
    getSessionStorageValue: async () => null,
    setSessionStorageValue: async () => {},
}));

const v15 = new Uint8Array(
    readFileSync(new URL('../chain/__tests__/fixtures/metadata-502/v15.scale', import.meta.url)),
);
const parsed = parseMetadataHex(toHex(v15));
const GENESIS = `0x${'2f'.repeat(32)}`;
const [SENDER, OTHER] = [9, 7].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1_000);

const LATENCY_MS = 5;
const node = {
    isUp: true,
    /** The request that the network does not live to answer. */
    lastWords: '',
    /** The request that takes more than a moment. */
    slow: { method: '', ms: 0 },
    isRefusing: false,
    nonce: 5,
    asked: [] as string[],
    pool: [] as string[],
    lines: new Set<Line>(),
};

function answer(method: string, params: string[]): unknown {
    if (method === 'chain_getBlockHash') return GENESIS;
    if (method === 'chain_getFinalizedHead') return `0x${'ab'.repeat(32)}`;
    if (method === 'chain_getHeader') return { number: '0x940d1c' };
    if (method === 'state_getRuntimeVersion') return { specVersion: 502, transactionVersion: 3 };
    if (method === 'system_accountNextIndex') return node.nonce;
    if (method === 'payment_queryInfo') return { weight: {}, class: 'normal', partialFee: '124000' };
    if (method === 'state_call')
        return params[0] === 'Metadata_metadata_versions'
            ? '0x040f000000'
            : toHex(mergeUint8([new Uint8Array([1]), compact.enc(v15.length), v15]));
    if (method === 'state_getStorage') {
        const data = { free: 10_000_000_000n, reserved: 0n, frozen: 0n, flags: 0n };
        const account = { nonce: node.nonce, consumers: 0, providers: 1, sufficients: 0, data };
        return toHex(parsed.builder.buildStorage('System', 'Account').value.enc(account));
    }
    if (method === 'author_submitAndWatchExtrinsic') {
        node.pool.push(params[0]);
        node.nonce++;
        return `watch${node.pool.length}`;
    }
    return 'Bittensor';
}

/** A socket to the node: what is sent while the network is down is lost, and the socket library sends it again on the next. */
class Line extends EventTarget {
    isSilent = false;
    constructor(readonly url: string) {
        super();
        node.lines.add(this);
        const isServed = url === network.rpcEndpoint;
        setTimeout(() => node.isUp && isServed && this.dispatchEvent(new Event('open')), LATENCY_MS);
    }
    send(raw: string) {
        const { id, method, params } = JSON.parse(raw);
        node.asked.push(method);
        if (method === node.lastWords) node.isUp = false;
        setTimeout(
            () => {
                if (!node.isUp || this.isSilent) return;
                const isRefused = node.isRefusing && method === 'author_submitAndWatchExtrinsic';
                const refusal = { error: { code: 1010, message: 'Invalid Transaction' } };
                const reply = isRefused ? refusal : { result: answer(method, params) };
                const data = JSON.stringify({ jsonrpc: '2.0', id, ...reply });
                this.dispatchEvent(new MessageEvent('message', { data }));
            },
            method === node.slow.method ? node.slow.ms : LATENCY_MS,
        );
    }
    close() {
        node.lines.delete(this);
        this.dispatchEvent(new Event('close'));
    }
}

const networkIsBack = () => {
    Object.assign(node, { isUp: true, lastWords: '' });
    node.lines.forEach((line) => line.close());
};

const network = { name: 'test', chainId: 'test', genesisHash: GENESIS, rpcEndpoint: 'wss://node.example' };
let ctx: any;
let onSignature: () => unknown;
const nonces: number[] = [];

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', Line);
    Object.assign(node, { isUp: true, lastWords: '', slow: {}, isRefusing: false, nonce: 5, asked: [], pool: [] });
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
        resolveAccount: () => account,
        verifyAuthForTransaction: async () => {},
        createAdapterFromUnlockedState: () => ({
            signerKind: 'software',
            signingTimeoutMs: 30_000,
            signPayload: async ({ nonce }: { nonce: string }) => {
                nonces.push(Number(nonce));
                onSignature();
                return { signature: `0x01${'11'.repeat(64)}` };
            },
        }),
        vault: {
            requireUnlockedState: () => state,
            unlockedState: state,
            requireUnlockSession: () => session,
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
const purchase = { hotkey: OTHER, netuid: 64, amountRao: '1000000000', limitPrice: '27000000', genesisHash: GENESIS };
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

describe.each(orders)('%s', (_, review) => {
    it('is sent once when the network answers', async () => {
        await ask(review);
        expect([node.pool.length, nonces]).toEqual([1, [5]]);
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

it.each([
    ['nothing was', {}, ORDER_DROPPED_ERROR],
    ['its sending was refused', { txHash: '0x1', dispatchOutcome: 'failure' }, ORDER_DROPPED_ERROR],
    ['it was', { txHash: '0x1', dispatchOutcome: 'unknown' }, SILENT_NETWORK_ERROR],
    [
        'only its second transaction was refused',
        { txHash: '0x2', dispatchOutcome: 'failure', blockHash: '0xb' },
        SILENT_NETWORK_ERROR,
    ],
] as const)('says in a record that nothing was sent when it is so: %s', async (_, known, error) => {
    const { operationId } = await ctx.createTxOperation({ kind: 'transfer', signerKind: 'software', phase: 'signing' });
    await ctx.updateTxOperation(operationId, known);
    await ctx.updateTxOperation(operationId, { phase: 'error', error: SILENT_NETWORK_ERROR });
    expect(records()).toMatchObject([{ error }]);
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
        const ask = () => papiRpcCall(network.rpcEndpoint, 'chain_getHeader', []).catch(({ message }) => message);
        const former = ask();
        closeTransport();
        const answers = Promise.all([former, ask()]);
        await seconds(1);
        expect(await answers).toEqual(['Endpoint switched during connection', { number: '0x940d1c' }]);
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
        await vi.advanceTimersByTimeAsync(LATENCY_MS * 2.5);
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
        const time = new OrderTime();
        vi.setSystemTime(Date.now() + ORDER_TIME_MS);
        expect(time.opened()).toBe(Date.now() + ORDER_TIME_MS);
        vi.setSystemTime(Date.now() + ORDER_TIME_MS);
        expect(() => time.assertAwaited()).not.toThrow();
        vi.setSystemTime(Date.now() + 1);
        for (const late of [() => time.assertAwaited(), () => time.opened()])
            expect(late).toThrow(expect.objectContaining({ i18nKey: SILENT_NETWORK_ERROR }));
        expect(time.restart()).toBe(Date.now() + ORDER_TIME_MS);
        expect(() => time.assertAwaited()).not.toThrow();
    });
});
