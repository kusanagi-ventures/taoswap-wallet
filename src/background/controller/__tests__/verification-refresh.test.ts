import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blake2b } from '@noble/hashes/blake2b';
import { fromHex, toHex } from '@polkadot-api/utils';
import metadataFixture from '../../../platform/subtensor-crypto/__fixtures__/metadata.json';
import transactions from '../../../platform/subtensor-crypto/__fixtures__/native-transactions.json';
import { SerialTaskQueue } from '../../concurrency';
import type { TxOperationStatus } from '../../../shared/types';
import { INNER_NOT_INCLUDED_ERROR } from '../../../shared/tx-messages';
import { getTxOperationStatus, updateTxOperation, type TxOpsControllerContext } from '../tx-ops';

const UNKNOWN = 'accounts:messageAuthority.verificationUnknown';

const mocks = vi.hoisted(() => ({ pinned: vi.fn(), verify: vi.fn(), scan: vi.fn(), persist: vi.fn() }));
vi.mock('../../chain', async () => ({
    withPinnedChainHandle: mocks.pinned,
    RPC_METHODS: (await import('../../chain/consts')).RPC_METHODS,
}));
vi.mock('../../mev-verify', () => ({ verifyInnerTransaction: mocks.verify, scanRecentBlocks: mocks.scan }));
vi.mock('../../../platform/storage', () => ({
    setSessionStorageValue: mocks.persist,
    getLocalStorageValue: async () => null,
    setLocalStorageValue: async () => {},
    removeLocalStorageValue: async () => {},
}));
vi.mock('../approval', () => ({ pruneBlockedPlanTracking: vi.fn() }));

function context(patch: Partial<TxOperationStatus> = {}) {
    const queue = new SerialTaskQueue();
    const operation: TxOperationStatus = {
        operationId: 'saved',
        kind: 'transfer',
        signerKind: 'software',
        phase: 'error',
        txHash: 'outer',
        blockHash: 'included',
        blockNumber: '100',
        dispatchOutcome: 'unknown',
        finalizationStatus: 'in_block',
        verificationContext: { genesisHash: 'original', rpcEndpoint: 'wss://original.invalid' },
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...patch,
    };
    return {
        requireInitialized: vi.fn(),
        lastTxOperationCleanupAt: Date.now(),
        txOperations: { saved: operation },
        txOperationByRequestId: {},
        txOperationByTxHash: {},
        runTxOperationExclusive: <T>(run: () => Promise<T>) => queue.run(run),
        lastNetwork: { genesisHash: 'switched', rpcEndpoint: 'wss://switched.invalid' },
    } as unknown as TxOpsControllerContext;
}
beforeEach(() => {
    vi.resetAllMocks();
    mocks.persist.mockResolvedValue(undefined);
    mocks.pinned.mockImplementation(async (_endpoint, _genesis, _block, read) => read({}));
    mocks.verify.mockResolvedValue({
        found: true,
        success: true,
        dispatchOutcome: 'success',
        blockHash: 'included',
        blockNumber: '100',
    });
    mocks.scan.mockResolvedValue({ found: false, success: false });
});
describe('explicit verification-only operation refresh', () => {
    it.each([false, true])('recovers lost inclusion at N after restart at N+20, MEV=%s', async (mev) => {
        const actual = await vi.importActual<typeof import('../../mev-verify')>('../../mev-verify');
        mocks.scan.mockImplementation(actual.scanRecentBlocks);
        mocks.verify.mockImplementation(actual.verifyInnerTransaction);
        const outer = `0x${transactions[0].signedTransaction}`;
        const inner = `0x${transactions[2].signedTransaction}`;
        const hash = (bytes: string) => toHex(blake2b(fromHex(bytes), { dkLen: 32 }));
        const request = vi.fn(async (method: string, params: unknown[]) => {
            if (method === 'chain_getFinalizedHead') return 'canonical-120';
            if (method === 'chain_getHeader') return { number: '120' };
            if (method === 'chain_getBlockHash') return `canonical-${Number(params[0])}`;
            if (method === 'chain_getBlock') {
                const number = Number(String(params[0]).split('-')[1]);
                return {
                    block: {
                        header: { number: String(number) },
                        extrinsics: number === 100 ? [outer] : mev && number === 102 ? [inner] : [],
                    },
                };
            }
            throw new Error(`Unexpected RPC ${method}`);
        });
        const chain = {
            request,
            getMetadataAtBlock: vi.fn(async () => metadataFixture.hex),
            getBlockEvents: vi.fn(async () => [
                {
                    phase: { isApplyExtrinsic: true, asApplyExtrinsic: 0 },
                    event: { section: 'system', method: 'ExtrinsicSuccess', data: { length: 0 } },
                },
            ]),
        };
        mocks.pinned.mockImplementation(async (_endpoint, _genesis, _block, read) => read(chain));
        const window = { fromBlock: 98, toBlock: mev ? 105 : 161 };
        const ctx = context({
            blockHash: undefined,
            blockNumber: undefined,
            txHash: hash(outer),
            innerTxHash: mev ? hash(inner) : undefined,
            submissionWindow: window,
        });
        const result = await getTxOperationStatus(ctx, { operationId: 'saved', refresh: true });
        expect(mocks.pinned).toHaveBeenCalledWith(
            'wss://original.invalid',
            'original',
            undefined,
            expect.any(Function),
        );
        expect(result).toMatchObject({
            phase: 'done',
            dispatchOutcome: 'success',
            blockHash: 'canonical-100',
            finalizationStatus: 'finalized',
            submissionWindow: window,
        });
        expect(request, 'no block past the final head').toHaveBeenCalledWith('chain_getFinalizedHead', []);
        const queried = request.mock.calls.filter(([method]) => method === 'chain_getBlock').map(([, args]) => args[0]);
        expect(queried).toContain('canonical-100');
        expect(queried).toEqual([98, 99, 100, ...(mev ? [100, 101, 102] : [])].map((number) => `canonical-${number}`));
        if (mev) expect(chain.getBlockEvents).toHaveBeenCalledWith('canonical-102');
        // No unlocked vault, signer, submission method, or active-network transport exists in this context.
        expect(mocks.persist).toHaveBeenCalledOnce();
    });
    it('keeps the bounded legacy fallback for a receipt without a submission checkpoint', async () => {
        const ctx = context({ blockHash: undefined, blockNumber: undefined });
        const result = await getTxOperationStatus(ctx, { operationId: 'saved', refresh: true });
        expect(mocks.scan).toHaveBeenCalledWith({}, 'outer', 3, true);
        expect(result?.submissionWindow).toBeUndefined();
        expect(result?.dispatchOutcome).toBe('unknown');
    });
    it.each([
        { fromBlock: -1, toBlock: 4 },
        { fromBlock: 100, toBlock: 99 },
        { fromBlock: 100, toBlock: 164 },
        { fromBlock: 0.5, toBlock: 4 },
        { fromBlock: 100, toBlock: Number.MAX_SAFE_INTEGER + 1 },
        { fromBlock: '100', toBlock: 107 },
    ])('rejects malformed persisted search bounds %j without scanning', async (submissionWindow) => {
        const ctx = context({
            blockHash: undefined,
            blockNumber: undefined,
            submissionWindow: submissionWindow as TxOperationStatus['submissionWindow'],
        });
        const result = await getTxOperationStatus(ctx, { operationId: 'saved', refresh: true });
        expect(result).toMatchObject({ phase: 'error', dispatchOutcome: 'unknown', txHash: 'outer', submissionWindow });
        expect(mocks.scan).not.toHaveBeenCalled();
        expect(mocks.verify).not.toHaveBeenCalled();
    });

    it('keeps ordinary polling and old rows as stored reads', async () => {
        const ctx = context();
        expect(await getTxOperationStatus(ctx, { operationId: 'saved' })).toBe(ctx.txOperations.saved);
        const old = context({ verificationContext: undefined });
        expect(await getTxOperationStatus(old, { operationId: 'saved', refresh: true })).toBe(old.txOperations.saved);
        expect(mocks.pinned).not.toHaveBeenCalled();
    });
    it('survives restart/network switch using only the persisted endpoint and finalized evidence', async () => {
        const restarted = context();
        const result = await getTxOperationStatus(restarted, { operationId: 'saved', refresh: true });
        expect(mocks.pinned).toHaveBeenCalledWith(
            'wss://original.invalid',
            'original',
            'included',
            expect.any(Function),
        );
        expect(mocks.verify).toHaveBeenCalledWith({}, 'included', 'outer', true);
        expect(result).toMatchObject({
            phase: 'done',
            dispatchOutcome: 'success',
            message: 'accounts:messageAuthority.verifiedSuccess',
            finalizationStatus: 'finalized',
            txHash: 'outer',
            blockHash: 'included',
        });
        // This context has no signer, submission API, unlocked vault, or current-network transport.
        expect(mocks.persist).toHaveBeenCalledOnce();
    });
    it('coalesces concurrent refreshes through the same durable update', async () => {
        const ctx = context();
        let release!: () => void;
        mocks.verify.mockImplementation(async () => {
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return { found: true, success: true, dispatchOutcome: 'success' };
        });
        const first = getTxOperationStatus(ctx, { operationId: 'saved', refresh: true });
        const second = getTxOperationStatus(ctx, { operationId: 'saved', refresh: true });
        await vi.waitFor(() => expect(mocks.verify).toHaveBeenCalledOnce());
        release();
        const results = await Promise.all([first, second]);
        expect(results[0]).toBe(results[1]);
        expect(mocks.persist).toHaveBeenCalledOnce();
    });
    it.each(['failure', 'unknown'] as const)(
        'preserves receipt evidence for %s and subsequent controller catch patches',
        async (outcome) => {
            const ctx = context();
            mocks.verify.mockResolvedValue({
                found: true,
                success: false,
                dispatchOutcome: outcome,
                error: 'inner evidence',
                blockHash: 'included',
                blockNumber: '100',
            });
            const result = await getTxOperationStatus(ctx, { operationId: 'saved', refresh: true });
            expect(result).toMatchObject({
                phase: 'error',
                dispatchOutcome: outcome,
                txHash: 'outer',
                blockHash: 'included',
                error: 'inner evidence',
            });
            await updateTxOperation(ctx, 'saved', { finalizationStatus: 'failed', phase: 'error' });
            expect(ctx.txOperations.saved.finalizationStatus).toBe('finalized');
        },
    );
    it.each([
        ['whose watch was lost', { dispatchOutcome: 'unknown', finalizationStatus: 'submitted' }, 'submitted'],
        ['the node refused', { dispatchOutcome: 'failure', finalizationStatus: 'submitted' }, 'failed'],
        ['that never left', { dispatchOutcome: undefined, finalizationStatus: undefined }, 'failed'],
    ] as const)('reads the end of a transaction %s', async (_, record, status) => {
        const ctx = context({ ...record, blockHash: undefined });
        await updateTxOperation(ctx, 'saved', { finalizationStatus: 'failed', phase: 'error', error: 'stopped' });
        expect(ctx.txOperations.saved).toMatchObject({ phase: 'error', error: 'stopped', finalizationStatus: status });
    });
    it('keeps unknown and the saved receipt when the pinned endpoint rejects its genesis', async () => {
        const ctx = context();
        mocks.pinned.mockRejectedValue(new Error('Network mismatch'));
        const result = await getTxOperationStatus(ctx, { operationId: 'saved', refresh: true });
        expect(result).toMatchObject({
            phase: 'error',
            dispatchOutcome: 'unknown',
            txHash: 'outer',
            blockHash: 'included',
            verificationContext: ctx.txOperations.saved.verificationContext,
        });
        expect(mocks.verify).not.toHaveBeenCalled();
    });
    it('requires both MEV outcomes and searches the original decryption window after a late restart', async () => {
        const ctx = context({ innerTxHash: 'inner' });
        mocks.scan.mockResolvedValue({
            found: true,
            success: false,
            dispatchOutcome: 'failure',
            error: 'ProxyExecuted failed',
        });
        const result = await getTxOperationStatus(ctx, { operationId: 'saved', refresh: true });
        expect(mocks.scan).toHaveBeenCalledExactlyOnceWith({}, 'inner', 15, true, 115, 100);
        expect(result).toMatchObject({
            phase: 'error',
            dispatchOutcome: 'failure',
            txHash: 'outer',
            blockHash: 'included',
        });
    });
    it.each([
        ['none of its blocks holds it', {}, 'failure', INNER_NOT_INCLUDED_ERROR],
        ['one of its blocks was not read', { error: UNKNOWN }, 'unknown', UNKNOWN],
    ])('says what became of the content of an envelope when %s', async (_, scanned, dispatchOutcome, error) => {
        mocks.scan.mockResolvedValue({ found: false, success: false, ...scanned });
        const ctx = context({ innerTxHash: 'inner' });
        const result = await getTxOperationStatus(ctx, { operationId: 'saved', refresh: true });
        expect(result).toMatchObject({ phase: 'error', dispatchOutcome, error, txHash: 'outer' });
    });
});
