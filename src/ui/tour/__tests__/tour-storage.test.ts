// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { FIRST_LAUNCH_TOUR } from '../tourRegistry';
import {
    clearProductTourPending,
    hasPendingProductTour,
    hasSeenProductTour,
    markProductTourPending,
    markProductTourSeen,
    productTourPendingStorageKey,
    productTourStorageKey,
} from '../tourStorage';

describe('tourStorage', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('stores tour completion under a versioned key', () => {
        expect(hasSeenProductTour(FIRST_LAUNCH_TOUR)).toBe(false);

        markProductTourSeen(FIRST_LAUNCH_TOUR);

        expect(hasSeenProductTour(FIRST_LAUNCH_TOUR)).toBe(true);
        expect(localStorage.getItem(productTourStorageKey(FIRST_LAUNCH_TOUR))).toBe('seen');
        expect(productTourStorageKey({ id: 'firstLaunch', version: 2 })).not.toBe(
            productTourStorageKey(FIRST_LAUNCH_TOUR),
        );
    });

    it('stores pending state separately from completion state', () => {
        expect(hasPendingProductTour(FIRST_LAUNCH_TOUR)).toBe(false);

        markProductTourPending(FIRST_LAUNCH_TOUR);

        expect(hasPendingProductTour(FIRST_LAUNCH_TOUR)).toBe(true);
        expect(hasSeenProductTour(FIRST_LAUNCH_TOUR)).toBe(false);
        expect(localStorage.getItem(productTourPendingStorageKey(FIRST_LAUNCH_TOUR))).toBe('pending');

        markProductTourSeen(FIRST_LAUNCH_TOUR);

        expect(hasPendingProductTour(FIRST_LAUNCH_TOUR)).toBe(false);
        expect(hasSeenProductTour(FIRST_LAUNCH_TOUR)).toBe(true);

        clearProductTourPending(FIRST_LAUNCH_TOUR);

        expect(hasPendingProductTour(FIRST_LAUNCH_TOUR)).toBe(false);
    });
});
