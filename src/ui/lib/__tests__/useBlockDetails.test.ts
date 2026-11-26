// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/preact';
import type { BlockDetailsResult } from '../../../shared/messages';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));

vi.mock('../api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((e: unknown) => String(e)),
}));

import { useBlockDetails } from '../useBlockDetails';

const RESULT: BlockDetailsResult = {
    blockNumber: 42,
    blockHash: '0xblock',
    parentHash: '0xparent',
    extrinsicsRoot: '0xextroot',
    stateRoot: '0xstateroot',
    specVersion: 424,
    extrinsicsCount: 3,
    eventsCount: 9,
    finalized: true,
    extrinsics: [],
};

const QUERY = { blockHash: '0xblock', txHashes: ['0xtx'], rpcEndpoint: 'wss://node:443' };

afterEach(() => {
    sendMessageMock.mockReset();
    cleanup();
});

describe('useBlockDetails', () => {
    it('stays in error state and does not fetch when query is null', () => {
        const { result } = renderHook(() => useBlockDetails(null));
        expect(result.current.status).toBe('error');
        expect(result.current.data).toBeNull();
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    it('loads then resolves with block details', async () => {
        sendMessageMock.mockResolvedValue(RESULT);

        const { result } = renderHook(() => useBlockDetails(QUERY));

        await waitFor(() => {
            expect(result.current.status).toBe('success');
            expect(result.current.data).toEqual(RESULT);
        });
        expect(sendMessageMock).toHaveBeenCalledWith('get_block_details', QUERY);
    });

    it('surfaces the error message when the request fails', async () => {
        sendMessageMock.mockRejectedValue(new Error('RPC timeout'));

        const { result } = renderHook(() => useBlockDetails(QUERY));

        await waitFor(() => {
            expect(result.current.status).toBe('error');
            expect(result.current.error).toBe('RPC timeout');
        });
    });

    it('reload re-triggers the fetch', async () => {
        sendMessageMock.mockResolvedValue(RESULT);

        const { result } = renderHook(() => useBlockDetails(QUERY));
        await waitFor(() => expect(result.current.status).toBe('success'));

        result.current.reload();
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledTimes(2));
    });

    it('ignores a stale response after unmount', async () => {
        let resolve: (value: BlockDetailsResult) => void;
        sendMessageMock.mockReturnValue(
            new Promise<BlockDetailsResult>((r) => {
                resolve = r;
            }),
        );

        const { result, unmount } = renderHook(() => useBlockDetails(QUERY));
        expect(result.current.status).toBe('loading');
        unmount();
        resolve!(RESULT);

        await new Promise((r) => setTimeout(r, 50));
        expect(result.current.data).toBeNull();
    });
});
