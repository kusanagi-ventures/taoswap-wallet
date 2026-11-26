// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { KIND, type VaultAccountPublicInfo } from '../../../shared/types';
import { HOME_FIRST_ACCOUNT_TOUR } from '../tourRegistry';
import { markProductTourSeen, productTourPendingStorageKey } from '../tourStorage';
import {
    clearHomeFirstAccountTourPending,
    isHomeFirstAccountTourPending,
    markHomeFirstAccountTourPendingIfNeeded,
} from '../tourTriggers';

const ACCOUNT: VaultAccountPublicInfo = {
    id: 'account-1',
    label: 'Main',
    address: '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

describe('tourTriggers', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('marks the home tour pending when the first account has just been added', () => {
        markHomeFirstAccountTourPendingIfNeeded(0, [ACCOUNT]);

        expect(isHomeFirstAccountTourPending()).toBe(true);
        expect(localStorage.getItem(productTourPendingStorageKey(HOME_FIRST_ACCOUNT_TOUR))).toBe('pending');
    });

    it('does not mark the home tour pending for existing users or empty account snapshots', () => {
        markHomeFirstAccountTourPendingIfNeeded(1, [ACCOUNT]);
        expect(isHomeFirstAccountTourPending()).toBe(false);

        markHomeFirstAccountTourPendingIfNeeded(0, []);
        expect(isHomeFirstAccountTourPending()).toBe(false);
    });

    it('clears stale pending state after the tour has already been seen', () => {
        markHomeFirstAccountTourPendingIfNeeded(0, [ACCOUNT]);
        markProductTourSeen(HOME_FIRST_ACCOUNT_TOUR);

        expect(isHomeFirstAccountTourPending()).toBe(false);
        expect(localStorage.getItem(productTourPendingStorageKey(HOME_FIRST_ACCOUNT_TOUR))).toBeNull();
    });

    it('clears the home tour pending flag explicitly', () => {
        markHomeFirstAccountTourPendingIfNeeded(0, [ACCOUNT]);

        clearHomeFirstAccountTourPending();

        expect(isHomeFirstAccountTourPending()).toBe(false);
    });
});
