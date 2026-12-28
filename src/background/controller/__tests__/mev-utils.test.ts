import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn(async () => 'mock-chain'),
}));

vi.mock('../../mev-verify', () => ({
    verifyInnerTransaction: vi.fn(),
    scanRecentBlocks: vi.fn(),
    waitAndVerifyInnerTransaction: vi.fn(),
}));

vi.mock('../../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../shared/constants')>()),
    INNER_TX_SCAN_BLOCKS: 5,
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: (e: unknown) => String(e),
}));

import { verifyInnerTx } from '../mev-utils';
import { getChainHandle } from '../../chain';
import { verifyInnerTransaction, scanRecentBlocks, waitAndVerifyInnerTransaction } from '../../mev-verify';
import type { TxLifecycleEvent } from '../../signing';

describe('verifyInnerTx', () => {
    let progressCb: ReturnType<typeof vi.fn<(event: TxLifecycleEvent) => void>>;

    beforeEach(() => {
        vi.clearAllMocks();
        progressCb = vi.fn();
    });

    it('no-ops when innerTxHash is undefined', async () => {
        await verifyInnerTx('wss://rpc', '0xblock', undefined, progressCb);

        expect(progressCb).not.toHaveBeenCalled();
        expect(getChainHandle).not.toHaveBeenCalled();
    });

    it('calls progressCb with verifying_inner phase', async () => {
        vi.mocked(verifyInnerTransaction).mockResolvedValue({ found: true, success: true, dispatchOutcome: 'success' });

        await verifyInnerTx('wss://rpc', '0xblock', '0xinner', progressCb);

        expect(progressCb).toHaveBeenNthCalledWith(1, {
            phase: 'verifying_inner',
            innerTxHash: '0xinner',
            dispatchOutcome: 'unknown',
        });
        expect(progressCb).toHaveBeenNthCalledWith(2, {
            phase: 'verifying_inner',
            innerTxHash: '0xinner',
            dispatchOutcome: 'success',
        });
    });

    it('resolves when verifyInnerTransaction finds and succeeds', async () => {
        vi.mocked(verifyInnerTransaction).mockResolvedValue({ found: true, success: true, dispatchOutcome: 'success' });

        await expect(verifyInnerTx('wss://rpc', '0xblock', '0xinner', progressCb)).resolves.toBeUndefined();

        expect(verifyInnerTransaction).toHaveBeenCalledWith('mock-chain', '0xblock', '0xinner');
        expect(scanRecentBlocks).not.toHaveBeenCalled();
        expect(waitAndVerifyInnerTransaction).not.toHaveBeenCalled();
    });

    it('falls back to scanRecentBlocks when verifyInnerTransaction returns found: false', async () => {
        vi.mocked(verifyInnerTransaction).mockResolvedValue({ found: false, success: false });
        vi.mocked(scanRecentBlocks).mockResolvedValue({ found: true, success: true, dispatchOutcome: 'success' });

        await expect(verifyInnerTx('wss://rpc', '0xblock', '0xinner', progressCb)).resolves.toBeUndefined();

        expect(scanRecentBlocks).toHaveBeenCalledWith('mock-chain', '0xinner', 5);
        expect(waitAndVerifyInnerTransaction).not.toHaveBeenCalled();
    });

    it('falls back to waitAndVerifyInnerTransaction when scanRecentBlocks returns found: false', async () => {
        vi.mocked(verifyInnerTransaction).mockResolvedValue({ found: false, success: false });
        vi.mocked(scanRecentBlocks).mockResolvedValue({ found: false, success: false });
        vi.mocked(waitAndVerifyInnerTransaction).mockResolvedValue({
            found: true,
            success: true,
            dispatchOutcome: 'success',
        });

        await expect(verifyInnerTx('wss://rpc', '0xblock', '0xinner', progressCb)).resolves.toBeUndefined();

        expect(waitAndVerifyInnerTransaction).toHaveBeenCalledWith('mock-chain', '0xinner', 5);
    });

    it('throws when all verification attempts return success: false', async () => {
        vi.mocked(verifyInnerTransaction).mockResolvedValue({ found: false, success: false });
        vi.mocked(scanRecentBlocks).mockResolvedValue({ found: false, success: false });
        vi.mocked(waitAndVerifyInnerTransaction).mockResolvedValue({
            found: true,
            success: false,
            error: 'ExtrinsicFailed',
        });

        await expect(verifyInnerTx('wss://rpc', '0xblock', '0xinner', progressCb)).rejects.toThrow('ExtrinsicFailed');
    });

    it('throws with default message when error is undefined', async () => {
        vi.mocked(verifyInnerTransaction).mockResolvedValue({ found: false, success: false });
        vi.mocked(scanRecentBlocks).mockResolvedValue({ found: false, success: false });
        vi.mocked(waitAndVerifyInnerTransaction).mockResolvedValue({ found: false, success: false });

        await expect(verifyInnerTx('wss://rpc', '0xblock', '0xinner', progressCb)).rejects.toThrow(
            'Inner transaction was not included or failed',
        );
    });

    it('skips verifyInnerTransaction and starts with { found: false } when blockHash is undefined', async () => {
        vi.mocked(scanRecentBlocks).mockResolvedValue({ found: true, success: true, dispatchOutcome: 'success' });

        await expect(verifyInnerTx('wss://rpc', undefined, '0xinner', progressCb)).resolves.toBeUndefined();

        expect(verifyInnerTransaction).not.toHaveBeenCalled();
        expect(scanRecentBlocks).toHaveBeenCalledWith('mock-chain', '0xinner', 5);
    });
});
