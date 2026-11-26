/**
 * Popup client utilities: account filters.
 */
import { signal } from '@preact/signals';

export const accountFilter = signal<Set<string>>(new Set());
export const accountSearch = signal('');

export function toggleFilter(key: string) {
    const next = new Set(accountFilter.value);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    accountFilter.value = next;
}

export function clearFilters() {
    accountFilter.value = new Set();
    accountSearch.value = '';
}
