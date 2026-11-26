/**
 * Cross-screen product tour suppression state.
 */
import { signal } from '@preact/signals';

export const productTourSuppressed = signal(false);

export function setProductTourSuppressed(suppressed: boolean): void {
    if (productTourSuppressed.value === suppressed) return;
    productTourSuppressed.value = suppressed;
}
