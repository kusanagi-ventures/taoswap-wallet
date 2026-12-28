// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMessage } = vi.hoisted(() => ({ sendMessage: vi.fn() }));
vi.mock('../api', () => ({ sendMessage }));

import { READ_AGAIN_MS } from '../../../shared/constants';
import { walletState } from '../store';
import { useBalance, useBalances } from '../useBalances';

const wait = (ms = 0) =>
    act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });
const asked = () => sendMessage.mock.calls.map(([, { addresses }]) => addresses);
let held: Record<string, string | null>;

beforeEach(() => {
    vi.useFakeTimers();
    held = { A: '1', B: '0', C: '3' };
    sendMessage
        .mockReset()
        .mockImplementation(async (_: string, { addresses }: { addresses: string[] }) =>
            Object.fromEntries(addresses.map((address) => [address, held[address]])),
        );
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('useBalances', () => {
    it('reads the accounts together, each once', async () => {
        const { result } = renderHook(() => useBalances(['A', null, 'B', undefined, 'A']));
        expect(result.current).toEqual({});
        await wait();
        expect(result.current).toEqual({ A: '1', B: '0' });
        await wait(10 * READ_AGAIN_MS);
        expect(asked()).toEqual([['A', 'B']]);
    });

    it('keeps what it read of an account while another one is added', async () => {
        const { result, rerender } = renderHook(({ list }) => useBalances(list), { initialProps: { list: ['A'] } });
        await wait();
        rerender({ list: ['A', 'C'] });
        expect(result.current).toEqual({ A: '1' });
        await wait();
        expect(result.current).toEqual({ A: '1', C: '3' });
    });

    it('reads anew an account that comes back', async () => {
        const { result, rerender } = renderHook(({ address }) => useBalance(address), {
            initialProps: { address: 'A' as string | null },
        });
        await wait();
        expect(result.current).toBe('1');
        rerender({ address: null });
        await wait();
        held.A = '2';
        rerender({ address: 'A' });
        expect(result.current).toBeUndefined();
        await wait();
        expect(result.current).toBe('2');
    });

    it.each([
        ['fails', () => sendMessage.mockRejectedValueOnce(new Error('no line'))],
        ['gives nothing', () => sendMessage.mockResolvedValueOnce({ A: null })],
    ])('asks again when a read %s', async (_, breaks) => {
        breaks();
        const { result } = renderHook(() => useBalance('A'));
        expect(result.current).toBeUndefined();
        await wait();
        expect(result.current).toBeNull();
        await wait(READ_AGAIN_MS);
        expect(result.current).toBe('1');
        await wait(10 * READ_AGAIN_MS);
        expect(sendMessage).toHaveBeenCalledTimes(2);
    });

    it('gives those of the network shown alone', async () => {
        const { result } = renderHook(() => useBalance('A'));
        await wait();
        held.A = '2';
        act(() => {
            walletState.value = {
                ...walletState.value,
                network: { ...walletState.value.network, genesisHash: '0xother' },
            };
        });
        expect(result.current).toBeUndefined();
        await wait();
        expect(result.current).toBe('2');
    });

    it('asks nothing without an account', async () => {
        const { result } = renderHook(() => useBalance(null));
        await wait(10 * READ_AGAIN_MS);
        expect(result.current).toBeUndefined();
        expect(sendMessage).not.toHaveBeenCalled();
    });
});
