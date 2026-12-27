/**
 * The orders whose end this window has read, or whose sheet it has closed, since the wallet was last opened.
 */
import { signal } from '@preact/signals';

export const toldOrders = signal<readonly string[]>([]);

/** An order signed again under its id is to be told again. */
export function markTold(operationId: string, isTold = true): void {
    const { value } = toldOrders;
    if (value.includes(operationId) === isTold) return;
    toldOrders.value = isTold ? [...value, operationId] : value.filter((id) => id !== operationId);
}
