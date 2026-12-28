/**
 * How long an order is awaited, over the real transport, chain handle, engine and records: only the vault and the node are
 * played. The network that drops, or a computer that sleeps, leaves an order either sent in its time or never; one whose end
 * no block showed keeps its nonce for the next one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import {
    DEFAULT_ARCHIVE_ENDPOINT,
    FINNEY_GENESIS_HASH,
    DEFAULT_BLOCK_TIME_SECONDS,
    INNER_ERA_PERIOD,
    INNER_TX_LOOK_MS,
    ORDER_TIME_MS,
    OTHER_NODE_WAIT_MS,
    POPUP_ANSWER_TIMEOUT_MS,
    RPC_TIMEOUT_MS,
    TX_INCLUSION_TIMEOUT_MS,
    WS_CONNECT_TIMEOUT_MS,
} from '../../shared/constants';
import {
    EARLIER_MAY_BE_DONE_ERROR,
    EARLIER_SETTLING_ERROR,
    INNER_NOT_INCLUDED_ERROR,
    NODE_REFUSED_ERROR,
    ORDER_CHANGED_ERROR,
    ORDER_DROPPED_ERROR,
    OTHER_ACCOUNT_SETTLING_ERROR,
    REVIEW_CHANGED_ERROR,
    SILENT_NETWORK_ERROR,
    WALLET_LOCKED_ERROR,
} from '../../shared/tx-messages';
import type { TxOperationStatus } from '../../shared/types';
import { orderTime } from '../../test-helpers/order-clock';
import { network } from '../../test-helpers/played-network';
import {
    closeBlock,
    LATENCY_MS,
    Line,
    networkIsBack,
    node,
    openEnvelope,
    resetNode,
    tell,
} from '../../test-helpers/played-node';
import { getChainHandle, invalidateChainHandle } from '../chain';
import { forgetOrders } from '../chain/open-orders';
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

beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', Line);
    resetNode();
    await forgetOrders();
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

describe.each(orders)('%s asked after another one', (_, review) => {
    const said = () => records().at(-1)!;
    /** How the first one ends without its block. */
    const endings: [string, () => unknown][] = [
        ['the node refused', () => void (node.isRefusing = false)],
        ['the node called invalid', () => tell(0, 'invalid')],
        ['the node dropped', () => tell(0, 'dropped')],
        ['nobody followed to its block', () => seconds(TX_INCLUSION_TIMEOUT_MS / 1_000)],
    ];
    const sendFirst = async (ending: string, ends: () => unknown) => {
        node.isRefusing = ending === 'the node refused';
        await ask(review);
        await ends();
        await seconds(1);
        node.nonce = 6;
        expect(said()).toMatchObject({ phase: 'error', txHash: expect.any(String) });
    };

    it.each(endings)('takes the nonce of one that %s, whatever the node counts', async (ending, ends) => {
        await sendFirst(ending, ends);
        await ask(review);
        expect([nonces, said().phase]).toEqual([[5, 5], 'submitting']);
    });

    it.each(endings)('says once that one that %s may be done, when the chain spent its nonce', async (ending, ends) => {
        await sendFirst(ending, ends);
        node.spent = 6;
        await ask(review);
        expect([nonces, said()]).toMatchObject([[5], { phase: 'error', error: EARLIER_MAY_BE_DONE_ERROR }]);
        await ask(review);
        expect([nonces, said().phase]).toEqual([[5, 6], 'submitting']);
    });

    it.each([
        ['done', false, { phase: 'done' }],
        ['refused', true, { phase: 'error', dispatchOutcome: 'failure' }],
    ])('goes after one that a block shows as %s', async (_outcome, isRefused, record) => {
        await ask(review);
        closeBlock({ on: [0], isRefused });
        await seconds(1);
        expect(said()).toMatchObject(record);
        await ask(review);
        expect([nonces, said().phase]).toEqual([[5, 6], 'submitting']);
    });

    it('may still go through when the one before it holds its place in the pool', async () => {
        await sendFirst('is slow', () => seconds(TX_INCLUSION_TIMEOUT_MS / 1_000));
        node.refusal = { code: 1014, message: 'Priority is too low: (1 vs 1)' };
        node.isRefusing = true;
        await ask(review);
        expect(said()).toMatchObject({ phase: 'error', error: NODE_REFUSED_ERROR, dispatchOutcome: 'unknown' });
    });
});

describe('a shielded purchase whose envelope is in a block', () => {
    const shielded = async () => () =>
        startStake(ctx, { ...purchase, fromAddress: SENDER, password, mevShield: true } as never);
    const last = () => records().at(-1)!;
    /** Asks for it, closes the block of its envelope, and gives where its content is in the pool. */
    async function sendEnvelope() {
        await ask(shielded);
        closeBlock({ on: [0] });
        await seconds(1);
        expect([nonces, last()]).toMatchObject([[6, 5], { phase: 'submitting', viaMevShield: true }]);
        return openEnvelope(0);
    }
    const blocksPass = (count: number) => Array.from({ length: count }, () => closeBlock());

    it.each([
        ['in the next block', () => {}, 0],
        ['while the computer sleeps', () => void vi.setSystemTime(Date.now() + 2 * 3_600_000), 600],
    ])('is done when what it opens on goes through %s', async (_, passes, blocks) => {
        const inner = await sendEnvelope();
        passes();
        closeBlock({ on: [inner] });
        blocksPass(blocks);
        await seconds(INNER_TX_LOOK_MS / 1_000 + 1);
        expect(last()).toMatchObject({ phase: 'done', dispatchOutcome: 'success' });
        await ask(orders[0][1]);
        expect(nonces).toEqual([6, 5, 7]);
    });

    it('is done when what it opens on goes through while the node is silent', async () => {
        const inner = await sendEnvelope();
        node.isUp = false;
        await seconds(45);
        closeBlock({ on: [inner] });
        blocksPass(5);
        networkIsBack();
        await seconds(10);
        expect(last()).toMatchObject({ phase: 'done', dispatchOutcome: 'success' });
    });

    it('has an unknown outcome when a block that may hold it could not be read', async () => {
        const inner = await sendEnvelope();
        node.lostBlock = closeBlock({ on: [inner] }).hash;
        blocksPass(INNER_ERA_PERIOD);
        await seconds(INNER_TX_LOOK_MS / 1_000 + 1);
        const error = 'accounts:messageAuthority.verificationUnknown';
        expect(last()).toMatchObject({ phase: 'error', dispatchOutcome: 'unknown', error });
        await ask(orders[0][1]);
        expect([nonces, last().error]).toEqual([[6, 5], EARLIER_MAY_BE_DONE_ERROR]);
    });

    it.each([
        ['a transfer', orders[0][1], [6]],
        ['a shielded purchase', shielded, [7, 6]],
    ])(
        'did not go through once no block of its time holds it, and leaves its nonce at once to %s',
        async (_, next, taken) => {
            await sendEnvelope();
            blocksPass(INNER_ERA_PERIOD);
            await seconds(INNER_ERA_PERIOD * DEFAULT_BLOCK_TIME_SECONDS - 10);
            await ask(next);
            expect([nonces, last().error], 'while the clock leaves it some time').toEqual([
                [6, 5],
                EARLIER_SETTLING_ERROR,
            ]);
            await seconds(10);
            const [order] = records();
            expect(order).toMatchObject({
                phase: 'error',
                dispatchOutcome: 'failure',
                error: INNER_NOT_INCLUDED_ERROR,
            });
            await ask(next);
            expect([nonces, last().phase]).toEqual([[6, 5, ...taken], 'submitting']);
        },
    );

    it('has its time counted by the clock of the wallet, whichever block its envelope is said to be in', async () => {
        await ask(shielded);
        blocksPass(INNER_ERA_PERIOD - 2);
        closeBlock({ on: [0] });
        blocksPass(3);
        await seconds(INNER_TX_LOOK_MS / 1_000 + 1);
        Object.assign(node, { nonce: 5, spent: 5 });
        await ask(orders[0][1]);
        expect([nonces, last().error]).toEqual([[6, 5], EARLIER_SETTLING_ERROR]);
    });
});

describe('a transfer that its block refused, as the node says', () => {
    const [, review] = orders[1];
    const { genesisHash } = network;
    beforeEach(() => void (network.genesisHash = FINNEY_GENESIS_HASH));
    afterEach(() => void (network.genesisHash = genesisHash));
    const last = () => records().at(-1)!;

    it.each([
        ['as another node says too', [DEFAULT_ARCHIVE_ENDPOINT], true, [5, 6], 'submitting'],
        ['but for another node', [DEFAULT_ARCHIVE_ENDPOINT], false, [5], 'error'],
        ['while no other node answers', [], true, [5], 'error'],
    ])('is asked again, %s', async (_, others, isRefusedElsewhere, signed, phase) => {
        node.others = others;
        await ask(review);
        closeBlock({ on: [0], isRefused: true, isRefusedElsewhere });
        await seconds(1);
        expect(last()).toMatchObject({ phase: 'error', dispatchOutcome: 'failure' });
        await ask(review);
        await seconds(OTHER_NODE_WAIT_MS / 1_000);
        expect([nonces, last().phase]).toEqual([signed, phase]);
        if (phase === 'submitting') return;
        expect(last().error).toBe(EARLIER_MAY_BE_DONE_ERROR);
        await ask(review);
        await seconds(OTHER_NODE_WAIT_MS / 1_000);
        expect([nonces, last().phase]).toEqual([[5, 6], 'submitting']);
    });
});

it('reads each node by the metadata of its own runtime', async () => {
    const { genesisHash } = network;
    const [, review] = orders[1];
    network.genesisHash = FINNEY_GENESIS_HASH;
    node.others = [DEFAULT_ARCHIVE_ENDPOINT];
    node.isOnOtherRuntime = true;
    invalidateChainHandle();
    await ask(review);
    closeBlock({ on: [0] });
    await seconds(1);
    expect(records().at(-1), 'by the node in use').toMatchObject({ phase: 'error', dispatchOutcome: 'failure' });
    await ask(review);
    await seconds(OTHER_NODE_WAIT_MS / 1_000);
    expect([nonces, records().at(-1)!.error]).toEqual([[5], EARLIER_MAY_BE_DONE_ERROR]);
    network.genesisHash = genesisHash;
});

it('tells once, before an account sends all it holds, that a payment of another one may still go through', async () => {
    const { accounts } = ctx.vault.unlockedState;
    accounts.push({ ...accounts[0], id: 'b', address: OTHER });
    const [, transferOne] = orders[1];
    await ask(transferOne);
    await seconds(TX_INCLUSION_TIMEOUT_MS / 1_000);
    node.nonce = 3;
    const sendsAll = async () => {
        const all = { fromAddress: OTHER, toAddress: SENDER, amountRao: '1', isMaxSend: true };
        const { transferQuote } = await estimateFee(ctx, all);
        return () => startSendTao(ctx, { ...all, transferQuote, password });
    };
    await ask(sendsAll);
    expect(records().at(-1)).toMatchObject({ phase: 'error', error: OTHER_ACCOUNT_SETTLING_ERROR });
    await ask(sendsAll);
    expect([nonces, records().at(-1)!.phase]).toEqual([[5, 3], 'submitting']);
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
        expect(errors()).toEqual(['submitting', NODE_REFUSED_ERROR]);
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
