/**
 * The orders whose end this window has read, or whose sheet it has closed, since the wallet was last opened.
 */
import { signal } from '@preact/signals';

export const toldOrders = signal<readonly string[]>([]);

export function markTold(operationId: string): void {
    if (!toldOrders.value.includes(operationId)) toldOrders.value = [...toldOrders.value, operationId];
}
