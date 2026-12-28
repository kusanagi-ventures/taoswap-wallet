import { encodeAddress } from '@polkadot/util-crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../shared/storage-keys';
import {
    EARLIER_MAY_BE_DONE_ERROR,
    EARLIER_SETTLING_ERROR,
    OTHER_ACCOUNT_SETTLING_ERROR,
} from '../../../shared/tx-messages';
import type { OtherNode } from '../../../shared/constants';
import { sleep } from '../../../shared/utils';
import { verifyInnerTransaction } from '../../mev-verify';
import type { SentOrder } from '../open-orders';
import type { RawDecodedCall } from '../types';

const disk = vi.hoisted(() => ({ held: new Map<string, unknown>(), isThere: true }));
vi.mock('../../../platform/storage', () => {
    const at = async <T>(read: () => T): Promise<T> => {
        if (!disk.isThere) throw new Error('No disk.');
        return read();
    };
    return {
        getLocalStorageValue: (key: string) => at(() => structuredClone(disk.held.get(key) ?? null)),
        setLocalStorageValue: (key: string, value: unknown) =>
            at(() => void disk.held.set(key, structuredClone(value))),
        removeLocalStorageValue: (key: string) => at(() => void disk.held.delete(key)),
    };
});

vi.mock('../../mev-verify', () => ({ verifyInnerTransaction: vi.fn() }));

const [ALICE, BOB] = [1, 2].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
const genesisHash = `0x${'2f'.repeat(32)}`;
const sent = (more: Partial<SentOrder> = {}): SentOrder => ({
    genesisHash,
    address: ALICE,
    hash: '0xone',
    nonce: 5,
    era: 64,
    lastBlock: 1_000,
    ...more,
});
const call = (palletName: string, methodName: string, innerCalls?: RawDecodedCall[]): RawDecodedCall => ({
    palletName,
    methodName,
    args: {},
    innerCalls,
});
/** A chain that counts `next` for its accounts and spent `spent`, and on which the next order asks for `asked`. */
const chain = (next: number, spent = next, asked = call('Balances', 'transfer_keep_alive')) => ({
    genesisHash,
    request: vi.fn(async () => next),
    getStorage: vi.fn(async () => ({ nonce: spent })),
    decodeCallRecursive: () => asked,
    getMetadataHex: () => '0x',
    otherNode: null as OtherNode | null,
    onOtherNode: vi.fn(),
});
const order = { callData: new Uint8Array([1]) };
const inBlock = (dispatchOutcome: 'success' | 'failure') => ({ dispatchOutcome, blockHash: '0xblock' });

/** A worker, which knows of the former one what is on disk. */
const startWorker = () => {
    vi.resetModules();
    return import('../open-orders');
};

let worker: Awaited<ReturnType<typeof startWorker>>;
beforeEach(async () => {
    Object.assign(disk, { held: new Map(), isThere: true });
    worker = await startWorker();
});
const lose = async (more: Partial<SentOrder> = {}) => {
    await worker.ordersOpened([sent(more)]);
    await worker.ordersEnded([sent(more)]);
};

describe('an order that left', () => {
    it.each([
        ['ended without its block', true],
        ['was followed by a worker that stopped', false],
    ])('keeps its nonce from one worker to the next when it %s', async (_, isEnded) => {
        await worker.ordersOpened([sent()]);
        expect(disk.held.size, 'on disk before its bytes leave').toBe(1);
        if (isEnded) await worker.ordersEnded([sent()]);
        worker = await startWorker();
        expect(await worker.nextNonce(chain(6, 5), ALICE, order)).toBe(5);
        await expect(worker.nextNonce(chain(6), ALICE, order)).rejects.toMatchObject({
            i18nKey: EARLIER_MAY_BE_DONE_ERROR,
        });
        worker = await startWorker();
        expect(await worker.nextNonce(chain(6), ALICE, order), 'said once').toBe(6);
    });

    it.each([
        ['a block did it', () => worker.orderRan(chain(6), '0xone', inBlock('success'))],
        ['a block refused it, on a chain of one node', () => worker.orderRan(chain(6), '0xone', inBlock('failure'))],
        ['it stayed in the wallet', () => worker.ordersDropped([sent()])],
        ['the wallet is deleted', () => worker.forgetOrders()],
    ])('leaves nothing on disk once %s', async (_, ends) => {
        await worker.ordersOpened([sent()]);
        await ends();
        expect(disk.held.has(STORAGE_KEYS.signedOrders)).toBe(false);
        expect(await worker.nextNonce(chain(6), ALICE, order)).toBe(6);
    });

    it('stays when its block does not tell its outcome', async () => {
        await lose();
        await worker.orderRan(chain(6), '0xone', { blockHash: '0xblock' });
        expect(await worker.nextNonce(chain(6, 5), ALICE, order)).toBe(5);
    });

    it('keeps its nonce as long as the worker lives when the disk refuses it', async () => {
        disk.isThere = false;
        worker = await startWorker();
        await lose();
        expect(await worker.nextNonce(chain(6, 5), ALICE, order)).toBe(5);
    });

    it('is known again once the disk that failed the first time answers, and is not written over meanwhile', async () => {
        await lose();
        worker = await startWorker();
        disk.isThere = false;
        const early = sent({ hash: '0xearly', address: BOB });
        await worker.ordersOpened([early]);
        disk.isThere = true;
        expect(await worker.nextNonce(chain(6, 5), ALICE, order)).toBe(5);
        await worker.ordersEnded([early]);
        worker = await startWorker();
        expect([
            await worker.nextNonce(chain(6, 5), ALICE, order),
            await worker.nextNonce(chain(6, 5), BOB, order),
        ]).toEqual([5, 5]);
    });

    it('is read of an account by any of its addresses', async () => {
        await lose({ address: encodeAddress(new Uint8Array(32).fill(1), 0) });
        expect(await worker.nextNonce(chain(6, 5), ALICE, order)).toBe(5);
    });
});

describe('another node of the chain', () => {
    const said = vi.mocked(verifyInnerTransaction);
    const next = (node: ReturnType<typeof chain>) =>
        worker.nextNonce(node, ALICE, order).catch(({ i18nKey }) => i18nKey);
    /** A chain whose other node finds the order at the look `at`, with this outcome, or does not answer. */
    const beside = (node: ReturnType<typeof chain>, { isThere = true, isSameOperator = true } = {}) => ({
        ...node,
        otherNode: { endpoint: 'wss://other.example', isSameOperator },
        onOtherNode: vi.fn(async (read: (other: never) => unknown) => {
            if (!isThere) throw new Error('No answer.');
            return read(otherNode as never);
        }) as never,
    });
    const otherNode = { request: vi.fn(), getStorage: vi.fn() };
    beforeEach(() => {
        vi.useFakeTimers();
        said.mockReset();
    });
    afterEach(() => vi.useRealTimers());
    const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1_000);

    it('frees the nonce of a refused order once it says so too, a block late', async () => {
        said.mockResolvedValueOnce({ found: false, success: false });
        said.mockResolvedValue({ found: true, success: false, dispatchOutcome: 'failure' });
        await lose();
        await worker.orderRan(beside(chain(6)), '0xone', inBlock('failure'));
        expect(disk.held.size).toBe(1);
        await seconds(6);
        expect(said).toHaveBeenLastCalledWith(expect.anything(), '0xblock', '0xone', true);
        expect([disk.held.size, await next(chain(6))]).toEqual([0, 6]);
    });

    it.each([
        ['says that it was done', true, 'success'],
        ['cannot tell', true, 'unknown'],
        ['does not find it', true, undefined],
        ['does not answer', false, undefined],
    ] as const)('leaves a refused order its nonce when it %s', async (_, isThere, outcome) => {
        said.mockResolvedValue({ found: !!outcome, success: outcome === 'success', dispatchOutcome: outcome });
        await lose();
        await worker.orderRan(beside(chain(6), { isThere }), '0xone', inBlock('failure'));
        await seconds(18);
        expect([await next(chain(6)), await next(chain(6))]).toEqual([EARLIER_MAY_BE_DONE_ERROR, 6]);
    });

    it('is asked which of two orders at a nonce was done, and of none that is alone', async () => {
        said.mockResolvedValue({ found: false, success: false });
        await lose();
        const node = beside(chain(6));
        await worker.orderRan(node, '0xone', inBlock('success'));
        expect(node.onOtherNode).not.toHaveBeenCalled();
        expect(disk.held.size).toBe(0);
        await lose();
        await lose({ hash: '0xagain' });
        await worker.orderRan(node, '0xagain', inBlock('success'));
        await seconds(18);
        expect([await next(chain(6)), await next(chain(6))]).toEqual([EARLIER_MAY_BE_DONE_ERROR, 6]);
    });

    it('is asked so by a new worker whose first word on orders is that one of them was done', async () => {
        said.mockResolvedValue({ found: false, success: false });
        await lose();
        await lose({ hash: '0xagain' });
        worker = await startWorker();
        const node = beside(chain(6));
        await worker.orderRan(node, '0xagain', inBlock('success'));
        await seconds(18);
        expect(node.onOtherNode).toHaveBeenCalledOnce();
        expect(await next(chain(6))).toBe(EARLIER_MAY_BE_DONE_ERROR);
    });

    it('is waited for by the next order, for 5 s at most', async () => {
        const answers = async (ms: number) => {
            await sleep(ms);
            return { found: true, success: false, dispatchOutcome: 'failure' as const };
        };
        said.mockImplementation(() => answers(3_000));
        await lose();
        await worker.orderRan(beside(chain(6)), '0xone', inBlock('failure'));
        const soon = next(chain(6));
        await seconds(3);
        expect(await soon).toBe(6);
        said.mockImplementation(() => answers(20_000));
        await lose({ nonce: 6 });
        await worker.orderRan(beside(chain(7)), '0xone', inBlock('failure'));
        const late = next(chain(7));
        await seconds(5);
        expect(await late).toBe(EARLIER_MAY_BE_DONE_ERROR);
    });

    it.each([
        ['as soon as it holds its last block as final', 1_001, 5, 5],
        ['while its last block may still come', 1_000, 5, EARLIER_SETTLING_ERROR],
        ['once its nonce was spent', 1_001, 6, EARLIER_SETTLING_ERROR],
    ])('is asked whether an earlier order expired, before a wait: %s', async (_, finalized, nonce, expected) => {
        otherNode.request.mockImplementation(async (method: string) =>
            method === 'chain_getHeader' ? { number: `0x${finalized.toString(16)}` } : '0xhead',
        );
        otherNode.getStorage.mockResolvedValue({ nonce });
        await lose();
        vi.setSystemTime(Date.now() + 64 * 12_000);
        const shielded = { ...order, isEnvelope: true };
        const taken = worker.nextNonce(beside(chain(5)), ALICE, shielded).catch(({ i18nKey }) => i18nKey);
        expect(await taken).toBe(expected);
        expect(otherNode.getStorage).toHaveBeenLastCalledWith('System', 'Account', [ALICE], '0xhead');
    });

    it('holds the next order for 5 s at most, and its late answer serves the one after', async () => {
        otherNode.request.mockImplementation(async (method: string) => {
            if (method === 'chain_getFinalizedHead') await sleep(8_000);
            return method === 'chain_getHeader' ? { number: '0x3e9' } : '0xhead';
        });
        otherNode.getStorage.mockResolvedValue({ nonce: 5 });
        await lose();
        vi.setSystemTime(Date.now() + 64 * 12_000);
        const node = beside(chain(5));
        const ask = () => worker.nextNonce(node, ALICE, { ...order, isEnvelope: true }).catch(({ i18nKey }) => i18nKey);
        const first = ask();
        await seconds(5);
        expect(await first).toBe(EARLIER_SETTLING_ERROR);
        const second = ask();
        await seconds(3);
        expect(await second).toBe(5);
        expect(node.onOtherNode).toHaveBeenCalledOnce();
    });

    it('is not asked of an order that is still followed', async () => {
        await worker.ordersOpened([sent({ inner: '0xinner' })]);
        const node = beside(chain(6));
        expect(await next(node)).toBe(EARLIER_SETTLING_ERROR);
        expect(node.onOtherNode).not.toHaveBeenCalled();
    });

    it.each([
        ['does not answer', { isThere: false }],
        ['is run by someone else, who would see the account', { isSameOperator: false }],
    ])('leaves the wait as it is when it %s', async (_, other) => {
        await lose();
        const shielded = { ...order, isEnvelope: true };
        await expect(worker.nextNonce(beside(chain(5), other), ALICE, shielded)).rejects.toMatchObject({
            i18nKey: EARLIER_SETTLING_ERROR,
        });
    });
});

it('gives its nonce to the next step of what was pressed, and keeps what there is to say for the next press', async () => {
    const step = { ...order, isNextStep: true };
    const [node, takesAll] = [chain(6), chain(3, 3, call('Balances', 'transfer_all'))];
    await lose({ paysOthers: true });
    expect([await worker.nextNonce(node, ALICE, step), await worker.nextNonce(takesAll, BOB, step)]).toEqual([6, 3]);
    await expect(worker.nextNonce(node, ALICE, order)).rejects.toMatchObject({ i18nKey: EARLIER_MAY_BE_DONE_ERROR });
    await lose({ paysOthers: true });
    await worker.nextNonce(takesAll, BOB, step);
    await expect(worker.nextNonce(takesAll, BOB, order)).rejects.toMatchObject({
        i18nKey: OTHER_ACCOUNT_SETTLING_ERROR,
    });
});

it('counts the time of an order from when it was written, and says that no block took it only past that time', async () => {
    vi.useFakeTimers();
    const [since, blocks] = [Date.now(), 16];
    vi.setSystemTime(since + 60_000);
    const inner = { hash: '0xinner', nonce: 6, era: blocks, isSealed: true };
    await lose({ ...inner, since });
    const open = () =>
        Object.values(disk.held.get(STORAGE_KEYS.signedOrders) as Record<string, { until: number }[]>).flat();
    expect(open()[0].until).toBe(since + blocks * 24_000);
    const absent = worker.orderAbsent('0xinner');
    await vi.advanceTimersByTimeAsync(blocks * 12_000 - 60_000 - 1);
    expect(open()[0].until).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(1);
    await absent;
    expect(open()[0].until).toBe(0);
    vi.useRealTimers();
});

it('reads what the account spent only when an earlier order is open', async () => {
    const node = chain(6);
    await worker.nextNonce(node, ALICE, order);
    expect(node.getStorage).not.toHaveBeenCalled();
    await lose();
    await worker.nextNonce(node, ALICE);
    expect(node.getStorage).toHaveBeenCalledWith('System', 'Account', [ALICE]);
});

it('gives a review the nonce that its order will take, and tells nothing yet', async () => {
    await lose();
    expect([await worker.nextNonce(chain(6, 5), ALICE), await worker.nextNonce(chain(6), ALICE)]).toEqual([5, 6]);
    await expect(worker.nextNonce(chain(6), ALICE, order)).rejects.toMatchObject({
        i18nKey: EARLIER_MAY_BE_DONE_ERROR,
    });
});

describe('an order of another account', () => {
    const everything = call('Balances', 'transfer_all');
    const pays = (asked: RawDecodedCall) => worker.paysOthers(asked);
    const next = (asked: RawDecodedCall) =>
        worker.nextNonce(chain(3, 3, asked), BOB, order).catch(({ i18nKey }) => i18nKey);

    it.each([
        ['all of a balance', everything],
        ['all of a position', call('SubtensorModule', 'remove_stake_full_limit')],
        ['every position', call('SubtensorModule', 'unstake_all')],
        ['every position on subnets', call('SubtensorModule', 'unstake_all_alpha')],
        ['all, through a proxy', call('Proxy', 'proxy', [call('Utility', 'batch_all', [everything])])],
    ])('that may pay this one is told once before a call that takes %s', async (_, asked) => {
        await lose({ paysOthers: true });
        expect(await next(call('Balances', 'transfer_keep_alive'))).toBe(3);
        expect([await next(asked), await next(asked)]).toEqual([OTHER_ACCOUNT_SETTLING_ERROR, 3]);
    });

    it('is not told when it pays its own account alone', async () => {
        await lose({ paysOthers: false });
        expect(await next(everything)).toBe(3);
    });

    it('pays others by a transfer, a change of coldkey or a call run for another account', () => {
        const paying = [
            call('Balances', 'transfer_keep_alive'),
            call('SubtensorModule', 'transfer_stake'),
            call('SubtensorModule', 'swap_coldkey_announced'),
            call('Proxy', 'proxy', [call('SubtensorModule', 'add_stake_limit')]),
            call('Utility', 'batch_all', [call('SubtensorModule', 'add_stake'), everything]),
        ];
        const own = [
            call('SubtensorModule', 'add_stake_limit'),
            call('SubtensorModule', 'swap_stake_limit'),
            call('Lending', 'close_short'),
            call('LimitOrders', 'authorize_order'),
            call('MevShield', 'submit_encrypted'),
            call('Utility', 'batch_all', [call('SubtensorModule', 'claim_root_with_hotkey')]),
        ];
        expect(paying.map(pays)).toEqual(paying.map(() => true));
        expect(own.map(pays)).toEqual(own.map(() => false));
    });
});
