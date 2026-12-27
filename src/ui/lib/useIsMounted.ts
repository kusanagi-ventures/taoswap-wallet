/**
 * Popup client utilities: useIsMounted.
 */
import { useCallback, useEffect, useRef } from 'preact/hooks';

/** Asked when a long work ends: left meanwhile, a screen must not navigate from the one opened since. */
export function useIsMounted(): () => boolean {
    const mounted = useRef(true);
    useEffect(
        () => () => {
            mounted.current = false;
        },
        [],
    );
    return useCallback(() => mounted.current, []);
}
