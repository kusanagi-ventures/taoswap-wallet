import { useState, useEffect, useCallback } from 'preact/hooks';
import { debug, errDetail } from '../../shared/logger';

const EMPTY_FAVORITES: ReadonlySet<number> = new Set<number>();

function watchlistStorageKey(genesisHash: string): string {
    return `watchlist_v1_${genesisHash}`;
}

function parseWatchlist(raw: unknown): Set<number> {
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)));
}

function areSetsEqual(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
    if (a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false;
    return true;
}

export interface UseFavoriteSubnetsResult {
    favorites: ReadonlySet<number>;
    hasFavorites: boolean;
    isFavorite: (netuid: number) => boolean;
    toggleFavorite: (netuid: number) => void;
}

export function useFavoriteSubnets(genesisHash: string): UseFavoriteSubnetsResult {
    const [favorites, setFavorites] = useState<ReadonlySet<number>>(EMPTY_FAVORITES);

    useEffect(() => {
        let cancelled = false;
        const key = watchlistStorageKey(genesisHash);
        chrome.storage.local
            .get(key)
            .then((result) => {
                if (cancelled) return;
                const loaded = parseWatchlist(result[key]);
                setFavorites((current) => (areSetsEqual(current, loaded) ? current : loaded));
            })
            .catch((err) => debug('[Watchlist]', 'load failed', errDetail(err)));
        return () => {
            cancelled = true;
        };
    }, [genesisHash]);

    const toggleFavorite = useCallback(
        (netuid: number) => {
            setFavorites((prev) => {
                const next = new Set(prev);
                if (next.has(netuid)) {
                    next.delete(netuid);
                } else {
                    next.add(netuid);
                }
                const key = watchlistStorageKey(genesisHash);
                const sorted = Array.from(next).sort((a, b) => a - b);
                void chrome.storage.local
                    .set({ [key]: sorted })
                    .catch((err) => debug('[Watchlist]', 'save failed', errDetail(err)));
                return next;
            });
        },
        [genesisHash],
    );

    const isFavorite = useCallback((netuid: number) => favorites.has(netuid), [favorites]);

    const hasFavorites = favorites.size > 0;

    return { favorites, hasFavorites, isFavorite, toggleFavorite };
}
