/**
 * Versioned product tour completion storage.
 */
import type { ProductTourDefinition } from './tourTypes';
import { debug, errDetail } from '../../shared/logger';

const PRODUCT_TOUR_STORAGE_PREFIX = 'tao_wallet_product_tour';
const PRODUCT_TOUR_SEEN_VALUE = 'seen';
const PRODUCT_TOUR_PENDING_VALUE = 'pending';

export function productTourStorageKey(tour: Pick<ProductTourDefinition, 'id' | 'version'>): string {
    return `${PRODUCT_TOUR_STORAGE_PREFIX}_${tour.id}_v${tour.version}`;
}

export function hasSeenProductTour(tour: ProductTourDefinition): boolean {
    try {
        return localStorage.getItem(productTourStorageKey(tour)) === PRODUCT_TOUR_SEEN_VALUE;
    } catch (err) {
        debug('[product-tour]', 'read tour state failed', errDetail(err));
        return true;
    }
}

export function markProductTourSeen(tour: ProductTourDefinition): void {
    try {
        localStorage.setItem(productTourStorageKey(tour), PRODUCT_TOUR_SEEN_VALUE);
        localStorage.removeItem(productTourPendingStorageKey(tour));
    } catch (err) {
        debug('[product-tour]', 'write tour state failed', errDetail(err));
    }
}

export function productTourPendingStorageKey(tour: Pick<ProductTourDefinition, 'id' | 'version'>): string {
    return `${productTourStorageKey(tour)}_pending`;
}

export function hasPendingProductTour(tour: ProductTourDefinition): boolean {
    try {
        return localStorage.getItem(productTourPendingStorageKey(tour)) === PRODUCT_TOUR_PENDING_VALUE;
    } catch (err) {
        debug('[product-tour]', 'read pending tour state failed', errDetail(err));
        return false;
    }
}

export function markProductTourPending(tour: ProductTourDefinition): void {
    try {
        localStorage.setItem(productTourPendingStorageKey(tour), PRODUCT_TOUR_PENDING_VALUE);
    } catch (err) {
        debug('[product-tour]', 'write pending tour state failed', errDetail(err));
    }
}

export function clearProductTourPending(tour: ProductTourDefinition): void {
    try {
        localStorage.removeItem(productTourPendingStorageKey(tour));
    } catch (err) {
        debug('[product-tour]', 'clear pending tour state failed', errDetail(err));
    }
}
