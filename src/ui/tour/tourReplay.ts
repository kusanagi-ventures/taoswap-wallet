/**
 * In-memory request signal for replaying a wallet product tour.
 */
import { signal } from '@preact/signals';
import type { ProductTourId } from './tourTypes';

export interface ProductTourReplayRequest {
    tourId: Exclude<ProductTourId, 'firstLaunch'>;
    token: number;
}

let nextReplayToken = 0;

export const productTourReplayRequest = signal<ProductTourReplayRequest | null>(null);

export function requestProductTourReplay(tourId: ProductTourReplayRequest['tourId']): void {
    nextReplayToken += 1;
    productTourReplayRequest.value = { tourId, token: nextReplayToken };
}

export function consumeProductTourReplayRequest(request: ProductTourReplayRequest): void {
    if (productTourReplayRequest.value?.token !== request.token) return;
    productTourReplayRequest.value = null;
}
