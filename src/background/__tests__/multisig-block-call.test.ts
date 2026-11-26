import { beforeEach, describe, expect, it, vi } from 'vitest';

const { wsRpcCall, withArchiveConnection } = vi.hoisted(() => ({
    wsRpcCall: vi.fn(),
    withArchiveConnection: vi.fn(),
}));
vi.mock('../rpc', () => ({ wsRpcCall }));
vi.mock('../archive-rpc', () => ({ withArchiveConnection }));
vi.mock('../../shared/logger', () => ({ debug: vi.fn(), errDetail: (e: unknown) => e }));

import { findOperationCallInBlock, resetLookedForCalls } from '../multisig-block-call';
import { FINNEY_GENESIS_HASH, TESTNET_GENESIS_HASH } from '../../shared/constants';

const OPENED =
    '0x0d048400ee3eb232a97232689b52a0307237fd397829c22958980649a96f3880f1aae04b01ae076e6110f7ca3b688c89d27a6ecec693831cbf73f3ec4d77ed5c819709ff45b288a003e1d32cf6cd13ba71c8b9756e9d970caaf9a45748a4bce02913b427815401550300000d010200080668cb3d398af44edf86c7bd98ec84a788120a735ee5a0f3d9c7155754b3ec7b98b5e72d1758bd4f590f4d3eb253048d55976baafa93032365790f1410be7a2c001000000ec49a06c71124155084983d2512fb8c8e3ee065d39868fb8704f6e9b1dac4e4010005030098b5e72d1758bd4f590f4d3eb253048d55976baafa93032365790f1410be7a2c821a060002286bee82841e00';
const OPENED_HASH = '0x7853d26f6c2c881c0c63db5c59e16c284d42508baf860e78c1729930be6ac1ee';
const OPENED_CALL =
    '0x1000000ec49a06c71124155084983d2512fb8c8e3ee065d39868fb8704f6e9b1dac4e4010005030098b5e72d1758bd4f590f4d3eb253048d55976baafa93032365790f1410be7a2c821a0600';
const DEPOSITOR = '5HT5su1qsrUwpAxmJANLjgmqzUajvqQvS3kFQaHaQWi4tsAr';
const op = { callHash: OPENED_HASH, when: { height: 7_502_044, index: 1 }, depositor: DEPOSITOR };
const input = (genesisHash: string) => ({
    rpcEndpoint: 'wss://node',
    genesisHash,
    multisigAddress: '5DvaJcwwH8GnHAXTm9iTBXvkSBgFHP7yzSitmg1kyS6qjPF1',
    threshold: 2,
    signatories: [
        DEPOSITOR,
        '5CD7GtYfxdQYFwWtdEhoYW6bfGNa6vwBVZmwvWxBMFwY8w5C',
        '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu',
    ],
    op,
});
/** A node answering for the opening block: its body, or none when it does not serve it. */
const node = (body: string[] | null) => async (method: string) =>
    method === 'chain_getBlockHash' ? '0xblock' : body === null ? null : { block: { extrinsics: body } };

beforeEach(() => {
    vi.clearAllMocks();
    resetLookedForCalls();
});

describe("an operation's call looked for in the block that opened it", () => {
    it('is found in the body the current node serves, and asked of nothing else', async () => {
        wsRpcCall.mockImplementation(async (_endpoint: string, method: string) => node(['0x00', OPENED])(method));
        await expect(findOperationCallInBlock(input(TESTNET_GENESIS_HASH))).resolves.toBe(OPENED_CALL);
        expect(wsRpcCall).toHaveBeenCalledWith('wss://node', 'chain_getBlockHash', [7_502_044]);
        expect(withArchiveConnection).not.toHaveBeenCalled();
    });

    it('on Finney, a body the node does not serve is asked of the archive', async () => {
        wsRpcCall.mockImplementation(async (_endpoint: string, method: string) => node(null)(method));
        withArchiveConnection.mockImplementation(async (_endpoint: string, run: (send: unknown) => unknown) =>
            run(node(['0x00', OPENED])),
        );
        await expect(findOperationCallInBlock(input(FINNEY_GENESIS_HASH))).resolves.toBe(OPENED_CALL);
        expect(withArchiveConnection).toHaveBeenCalledTimes(1);
    });

    it('another network has no archive here: nothing is found, the archive not asked', async () => {
        wsRpcCall.mockImplementation(async (_endpoint: string, method: string) => node(null)(method));
        await expect(findOperationCallInBlock(input(TESTNET_GENESIS_HASH))).resolves.toBeNull();
        expect(withArchiveConnection).not.toHaveBeenCalled();
    });

    it('a body served without the call (opened by its hash) is not asked of the archive', async () => {
        wsRpcCall.mockImplementation(async (_endpoint: string, method: string) => node(['0x00', '0x0400'])(method));
        await expect(findOperationCallInBlock(input(FINNEY_GENESIS_HASH))).resolves.toBeNull();
        expect(withArchiveConnection).not.toHaveBeenCalled();
    });

    it("on Finney, a body served without the operation's own extrinsic is asked of the archive", async () => {
        wsRpcCall.mockImplementation(async (_endpoint: string, method: string) => node(['0x00'])(method));
        withArchiveConnection.mockImplementation(async (_endpoint: string, run: (send: unknown) => unknown) =>
            run(node(['0x00', OPENED])),
        );
        await expect(findOperationCallInBlock(input(FINNEY_GENESIS_HASH))).resolves.toBe(OPENED_CALL);
        expect(withArchiveConnection).toHaveBeenCalledTimes(1);
    });

    it('a second ask while the block is read waits for the same answer', async () => {
        let serve!: () => void;
        const served = new Promise<void>((resolve) => (serve = resolve));
        wsRpcCall.mockImplementation(async (_endpoint: string, method: string) => {
            await served;
            return node(['0x00', OPENED])(method);
        });
        const first = findOperationCallInBlock(input(TESTNET_GENESIS_HASH));
        const second = findOperationCallInBlock(input(TESTNET_GENESIS_HASH));
        serve();
        await expect(Promise.all([first, second])).resolves.toEqual([OPENED_CALL, OPENED_CALL]);
        expect(wsRpcCall).toHaveBeenCalledTimes(2); // one look: the block hash, then its body
    });

    it('a call found is given again without asking the node', async () => {
        wsRpcCall.mockImplementation(async (_endpoint: string, method: string) => node(['0x00', OPENED])(method));
        await findOperationCallInBlock(input(TESTNET_GENESIS_HASH));
        wsRpcCall.mockClear();
        await expect(findOperationCallInBlock(input(TESTNET_GENESIS_HASH))).resolves.toBe(OPENED_CALL);
        expect(wsRpcCall).not.toHaveBeenCalled();
    });

    it('is looked for again at most once a minute per operation and network', async () => {
        vi.useFakeTimers({ now: 1_000_000 });
        try {
            wsRpcCall.mockImplementation(async (_endpoint: string, method: string) => node(null)(method));
            await findOperationCallInBlock(input(TESTNET_GENESIS_HASH));
            await findOperationCallInBlock(input(TESTNET_GENESIS_HASH));
            expect(wsRpcCall).toHaveBeenCalledTimes(2); // one look: the block hash, then its body
            // Another network's operation is its own.
            wsRpcCall.mockImplementation(async (_endpoint: string, method: string) => node(null)(method));
            await findOperationCallInBlock(input('0xother'));
            expect(wsRpcCall).toHaveBeenCalledTimes(4);
            vi.setSystemTime(1_000_000 + 60_000);
            await findOperationCallInBlock(input(TESTNET_GENESIS_HASH));
            expect(wsRpcCall).toHaveBeenCalledTimes(6);
        } finally {
            vi.useRealTimers();
        }
    });
});
