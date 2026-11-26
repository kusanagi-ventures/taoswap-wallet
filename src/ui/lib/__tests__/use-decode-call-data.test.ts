// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/preact';

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

vi.mock('../api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((e: unknown) => String(e)),
    catchDebug: vi.fn((_ctx: string, _msg: string, cb?: (err: unknown) => void) => (err: unknown) => {
        cb?.(err);
    }),
}));

import { useDecodeCallData } from '../useDecodeCallData';

afterEach(() => {
    sendMessageMock.mockReset();
    cleanup();
});

describe('useDecodeCallData', () => {
    it('does not fetch when hex is null', () => {
        const { result } = renderHook(() => useDecodeCallData(null, 'error'));
        expect(result.current.data).toBeNull();
        expect(result.current.loading).toBe(false);
        expect(result.current.error).toBeNull();
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    it('sets loading true then resolves data', async () => {
        const decoded = { section: 'balances', method: 'transfer', args: [] };
        sendMessageMock.mockResolvedValue(decoded);

        const { result } = renderHook(() => useDecodeCallData('0xaabb', 'fail'));

        await waitFor(() => {
            expect(result.current.data).toEqual(decoded);
            expect(result.current.loading).toBe(false);
            expect(result.current.error).toBeNull();
        });

        expect(sendMessageMock).toHaveBeenCalledWith('decode_call_data', { hex: '0xaabb' });
    });

    it('sets error when result is falsy', async () => {
        sendMessageMock.mockResolvedValue(undefined);

        const { result } = renderHook(() => useDecodeCallData('0xaabb', 'decode failed'));

        await waitFor(() => {
            expect(result.current.error).toBe('decode failed');
            expect(result.current.data).toBeNull();
            expect(result.current.loading).toBe(false);
        });
    });

    it('sets error when sendMessage throws', async () => {
        sendMessageMock.mockRejectedValue(new Error('Network error'));

        const { result } = renderHook(() => useDecodeCallData('0xaabb', 'request error'));

        await waitFor(() => {
            expect(result.current.error).toBe('request error');
            expect(result.current.data).toBeNull();
            expect(result.current.loading).toBe(false);
        });
    });

    it('re-fetches when hex changes', async () => {
        const first = { section: 'a', method: 'b', args: [] };
        const second = { section: 'c', method: 'd', args: [] };
        sendMessageMock.mockResolvedValueOnce(first).mockResolvedValueOnce(second);

        const { result, rerender } = renderHook(({ hex }) => useDecodeCallData(hex, 'err'), {
            initialProps: { hex: '0x01' as string | null },
        });

        await waitFor(() => expect(result.current.data).toEqual(first));

        rerender({ hex: '0x02' });

        await waitFor(() => expect(result.current.data).toEqual(second));
        expect(sendMessageMock).toHaveBeenCalledTimes(2);
    });

    it('ignores stale responses on unmount', async () => {
        let resolve: (v: unknown) => void;
        sendMessageMock.mockReturnValue(
            new Promise((r) => {
                resolve = r;
            }),
        );

        const { result, unmount } = renderHook(() => useDecodeCallData('0xaabb', 'err'));

        expect(result.current.loading).toBe(true);
        unmount();
        resolve!({ section: 'a', method: 'b', args: [] });

        await new Promise((r) => setTimeout(r, 50));
        expect(result.current.data).toBeNull();
    });
});
