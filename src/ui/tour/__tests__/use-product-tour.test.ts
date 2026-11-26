// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_LAUNCH_TOUR, PENDING_TOUR, SETTINGS_TOUR } from '../tourRegistry';
import { productTourReplayRequest, requestProductTourReplay } from '../tourReplay';
import { productTourPendingStorageKey, productTourStorageKey } from '../tourStorage';
import { TOUR_INTRO_REVEAL_MS } from '../tourTiming';
import { useProductTour } from '../useProductTour';

beforeEach(() => {
    localStorage.clear();
    productTourReplayRequest.value = null;
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    cleanup();
});

describe('useProductTour', () => {
    it('keeps the intro visible until it is completed', () => {
        const { result } = renderHook(() => useProductTour('firstLaunch', true));

        expect(result.current.active).toBe(true);
        expect(result.current.isIntro).toBe(true);
        expect(result.current.currentStep).toBeNull();
        expect(result.current.introTitleKey).toBe('firstLaunch.intro.title');

        act(() => {
            vi.advanceTimersByTime(TOUR_INTRO_REVEAL_MS);
        });

        expect(result.current.isIntro).toBe(true);

        act(() => {
            result.current.completeIntro();
        });

        expect(result.current.active).toBe(true);
        expect(result.current.isIntro).toBe(false);
        expect(result.current.currentStep?.targetId).toBe('firstLaunch.preferences');
    });

    it('marks the tour as seen when skipped from the intro', () => {
        const { result } = renderHook(() => useProductTour('firstLaunch', true));

        act(() => {
            result.current.skip();
        });

        expect(result.current.active).toBe(false);
        expect(localStorage.getItem(productTourStorageKey(FIRST_LAUNCH_TOUR))).toBe('seen');
    });

    it('starts a matching request exactly once after both gates become eligible', () => {
        requestProductTourReplay('settings');
        const request = productTourReplayRequest.value;
        const { result, rerender } = renderHook(
            ({ enabled, startEligible }: { enabled: boolean; startEligible: boolean }) =>
                useProductTour('settings', enabled, startEligible),
            { initialProps: { enabled: false, startEligible: false } },
        );

        expect(result.current.active).toBe(false);
        expect(productTourReplayRequest.value).toBe(request);

        act(() => rerender({ enabled: true, startEligible: false }));
        expect(result.current.active).toBe(false);
        expect(productTourReplayRequest.value).toBe(request);

        act(() => rerender({ enabled: true, startEligible: true }));
        expect(result.current.active).toBe(true);
        expect(result.current.runMode).toBe('automatic');
        expect(productTourReplayRequest.value).toBeNull();

        act(() => result.current.skip());
        act(() => rerender({ enabled: true, startEligible: true }));
        expect(result.current.active).toBe(false);
    });

    it('accepts a request made before the matching root replaces the current root', () => {
        requestProductTourReplay('discover');
        const request = productTourReplayRequest.value;
        const { result, rerender } = renderHook(
            ({ tourId, enabled }: { tourId: 'homeFirstAccount' | 'discover'; enabled: boolean }) =>
                useProductTour(tourId, enabled, enabled),
            {
                initialProps: {
                    tourId: 'homeFirstAccount' as 'homeFirstAccount' | 'discover',
                    enabled: false,
                },
            },
        );

        expect(result.current.active).toBe(false);
        expect(productTourReplayRequest.value).toBe(request);

        act(() => rerender({ tourId: 'discover', enabled: true }));

        expect(result.current.active).toBe(true);
        expect(result.current.currentStep?.targetId).toBe('discover.overview');
        expect(productTourReplayRequest.value).toBeNull();
    });

    it('determines replay mode from seen state at acceptance time', () => {
        requestProductTourReplay('settings');
        const { result, rerender } = renderHook(
            ({ startEligible }: { startEligible: boolean }) => useProductTour('settings', true, startEligible),
            { initialProps: { startEligible: false } },
        );

        localStorage.setItem(productTourStorageKey(SETTINGS_TOUR), 'seen');
        act(() => rerender({ startEligible: true }));

        expect(result.current.active).toBe(true);
        expect(result.current.runMode).toBe('replay');
    });

    it('treats an unseen manual request as automatic and persists completion', () => {
        requestProductTourReplay('pending');
        const { result } = renderHook(() => useProductTour('pending', true, true));

        expect(result.current.active).toBe(true);
        expect(result.current.runMode).toBe('automatic');

        act(() => result.current.next());

        expect(result.current.active).toBe(false);
        expect(localStorage.getItem(productTourStorageKey(PENDING_TOUR))).toBe('seen');
    });

    it('keeps an active Pending tour running if start eligibility becomes false', () => {
        let startEligible = true;
        const { result, rerender } = renderHook(() => useProductTour('pending', true, startEligible));

        expect(result.current.active).toBe(true);
        expect(result.current.runMode).toBe('automatic');

        startEligible = false;
        act(() => rerender());

        expect(result.current.active).toBe(true);
        expect(result.current.currentStep?.targetId).toBe('pending.overview');
    });

    it.each([
        ['Done', (state: ReturnType<typeof useProductTour>) => state.next()],
        ['Skip', (state: ReturnType<typeof useProductTour>) => state.skip()],
        ['final missing target', (state: ReturnType<typeof useProductTour>) => state.skipMissingTarget()],
    ])('does not mutate storage when seen replay ends through %s', (_path, finish) => {
        const completionKey = productTourStorageKey(PENDING_TOUR);
        const pendingKey = productTourPendingStorageKey(PENDING_TOUR);
        localStorage.setItem(completionKey, 'seen');
        localStorage.setItem(pendingKey, 'pending');
        const setItem = vi.spyOn(Storage.prototype, 'setItem');
        const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
        requestProductTourReplay('pending');
        const { result } = renderHook(() => useProductTour('pending', true, true));

        expect(result.current.runMode).toBe('replay');
        act(() => finish(result.current));

        expect(result.current.active).toBe(false);
        expect(setItem).not.toHaveBeenCalled();
        expect(removeItem).not.toHaveBeenCalled();
        expect(localStorage.getItem(completionKey)).toBe('seen');
        expect(localStorage.getItem(pendingKey)).toBe('pending');
    });
});
