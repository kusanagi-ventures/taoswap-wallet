import { encodeAddress } from '@polkadot/util-crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../shared/storage-keys';
import { EARLIER_MAY_BE_DONE_ERROR, OTHER_ACCOUNT_SETTLING_ERROR } from '../../../shared/tx-messages';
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

const [ALICE, BOB] = [1, 2].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
const genesisHash = `0x${'2f'.repeat(32)}`;
const sent = (more: Partial<SentOrder> = {}): SentOrder => ({
    genesisHash,
    address: ALICE,
    hash: '0xone',
    nonce: 5,
    era: 64,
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
});
const order = { callData: new Uint8Array([1]) };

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
        ['a block did it', () => worker.orderRan('0xone', 'success')],
        ['a block refused it', () => worker.orderRan('0xone', 'failure')],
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
        await worker.orderRan('0xone');
        expect(await worker.nextNonce(chain(6, 5), ALICE, order)).toBe(5);
    });

    it('keeps its nonce as long as the worker lives when the disk refuses it', async () => {
        disk.isThere = false;
        worker = await startWorker();
        await lose();
        expect(await worker.nextNonce(chain(6, 5), ALICE, order)).toBe(5);
    });

    it('is read of an account by any of its addresses', async () => {
        await lose({ address: encodeAddress(new Uint8Array(32).fill(1), 0) });
        expect(await worker.nextNonce(chain(6, 5), ALICE, order)).toBe(5);
    });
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
