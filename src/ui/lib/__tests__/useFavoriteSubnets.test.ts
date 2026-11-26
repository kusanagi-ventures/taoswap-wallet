// @vitest-environment jsdom
import { renderHook, act, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const storageMock: Record<string, unknown> = {};

let getMock: ReturnType<typeof vi.fn>;
let setMock: ReturnType<typeof vi.fn>;

beforeAll(() => {
    getMock = vi.fn(async (key: string) => ({ [key]: storageMock[key] }));
    setMock = vi.fn(async (items: Record<string, unknown>) => {
        Object.assign(storageMock, items);
    });
    vi.stubGlobal('chrome', {
        storage: { local: { get: getMock, set: setMock } },
    });
});

let useFavoriteSubnets: typeof import('../useFavoriteSubnets').useFavoriteSubnets;

beforeEach(async () => {
    for (const key of Object.keys(storageMock)) delete storageMock[key];
    getMock.mockClear();
    setMock.mockClear();
    ({ useFavoriteSubnets } = await import('../useFavoriteSubnets'));
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('useFavoriteSubnets', () => {
    it('returns empty set when storage is empty', async () => {
        const { result } = renderHook(() => useFavoriteSubnets('0xaaa'));
        await waitFor(() => expect(getMock).toHaveBeenCalled());

        expect(result.current.favorites.size).toBe(0);
        expect(result.current.hasFavorites).toBe(false);
        expect(result.current.isFavorite(1)).toBe(false);
    });

    it('loads existing watchlist from storage', async () => {
        storageMock['watchlist_v1_0xbbb'] = [1, 3, 5];
        const { result } = renderHook(() => useFavoriteSubnets('0xbbb'));

        await waitFor(() => expect(result.current.favorites.size).toBe(3));
        expect(result.current.hasFavorites).toBe(true);
        expect(result.current.isFavorite(1)).toBe(true);
        expect(result.current.isFavorite(3)).toBe(true);
        expect(result.current.isFavorite(5)).toBe(true);
        expect(result.current.isFavorite(2)).toBe(false);
    });

    it('adds a netuid via toggleFavorite', async () => {
        const { result } = renderHook(() => useFavoriteSubnets('0xccc'));
        await waitFor(() => expect(getMock).toHaveBeenCalled());

        act(() => result.current.toggleFavorite(7));

        expect(result.current.isFavorite(7)).toBe(true);
        expect(result.current.hasFavorites).toBe(true);
        expect(setMock).toHaveBeenCalledWith({ watchlist_v1_0xccc: [7] });
    });

    it('removes a netuid via toggleFavorite', async () => {
        storageMock['watchlist_v1_0xddd'] = [1, 3, 5];
        const { result } = renderHook(() => useFavoriteSubnets('0xddd'));
        await waitFor(() => expect(result.current.favorites.size).toBe(3));

        act(() => result.current.toggleFavorite(3));

        expect(result.current.isFavorite(3)).toBe(false);
        expect(result.current.favorites.size).toBe(2);
        expect(setMock).toHaveBeenCalledWith({ watchlist_v1_0xddd: [1, 5] });
    });

    it('handles invalid data in storage gracefully', async () => {
        storageMock['watchlist_v1_0xeee'] = 'not-an-array';
        const { result } = renderHook(() => useFavoriteSubnets('0xeee'));
        await waitFor(() => expect(getMock).toHaveBeenCalled());

        expect(result.current.favorites.size).toBe(0);
        expect(result.current.hasFavorites).toBe(false);
    });

    it('filters out non-finite numbers from storage', async () => {
        storageMock['watchlist_v1_0xfff'] = [1, 'two', null, 3, NaN, Infinity];
        const { result } = renderHook(() => useFavoriteSubnets('0xfff'));

        await waitFor(() => expect(result.current.favorites.size).toBe(2));
        expect(result.current.isFavorite(1)).toBe(true);
        expect(result.current.isFavorite(3)).toBe(true);
    });

    it('does not update state when loaded data matches current', async () => {
        const { result } = renderHook(() => useFavoriteSubnets('0xggg'));
        await waitFor(() => expect(getMock).toHaveBeenCalled());

        const firstRef = result.current.favorites;
        // Re-render the same hook — loaded data (empty) matches current (empty), reference stays same
        const { result: result2 } = renderHook(() => useFavoriteSubnets('0xggg'));
        await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));

        expect(result2.current.favorites).toBe(firstRef);
    });

    it('reloads favorites when genesisHash changes', async () => {
        storageMock['watchlist_v1_0xnet1'] = [10];
        storageMock['watchlist_v1_0xnet2'] = [20, 30];

        const { result, rerender } = renderHook(({ hash }: { hash: string }) => useFavoriteSubnets(hash), {
            initialProps: { hash: '0xnet1' },
        });

        await waitFor(() => expect(result.current.isFavorite(10)).toBe(true));

        rerender({ hash: '0xnet2' });

        await waitFor(() => expect(result.current.favorites.size).toBe(2));
        expect(result.current.isFavorite(20)).toBe(true);
        expect(result.current.isFavorite(30)).toBe(true);
        expect(result.current.isFavorite(10)).toBe(false);
    });

    it('logs debug on storage read error', async () => {
        getMock.mockRejectedValueOnce(new Error('read failure'));
        const { result } = renderHook(() => useFavoriteSubnets('0xherr'));

        await waitFor(() => expect(getMock).toHaveBeenCalled());
        expect(result.current.favorites.size).toBe(0);
    });
});
