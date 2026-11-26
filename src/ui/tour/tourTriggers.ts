/**
 * Product tour trigger helpers.
 */
import type { VaultAccountPublicInfo } from '../../shared/types';
import { HOME_FIRST_ACCOUNT_TOUR } from './tourRegistry';
import {
    clearProductTourPending,
    hasPendingProductTour,
    hasSeenProductTour,
    markProductTourPending,
} from './tourStorage';

export function markHomeFirstAccountTourPendingIfNeeded(
    previousAccountCount: number,
    accounts: VaultAccountPublicInfo[],
): void {
    if (previousAccountCount !== 0 || accounts.length === 0 || hasSeenProductTour(HOME_FIRST_ACCOUNT_TOUR)) {
        return;
    }
    markProductTourPending(HOME_FIRST_ACCOUNT_TOUR);
}

export function isHomeFirstAccountTourPending(): boolean {
    return !hasSeenProductTour(HOME_FIRST_ACCOUNT_TOUR) && hasPendingProductTour(HOME_FIRST_ACCOUNT_TOUR);
}

export function clearHomeFirstAccountTourPending(): void {
    clearProductTourPending(HOME_FIRST_ACCOUNT_TOUR);
}
