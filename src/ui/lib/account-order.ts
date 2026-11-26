/**
 * Shared account list ordering for picker / suggestion UIs.
 */
import type { VaultAccountPublicInfo } from '../../shared/types';

/** Alphabetical compare by account label (locale-aware). */
export function compareAccountsByLabel(a: VaultAccountPublicInfo, b: VaultAccountPublicInfo): number {
    return a.label.localeCompare(b.label);
}

/** Returns a new array sorted by label. Does not mutate the input. */
export function sortAccountsByLabel(accounts: readonly VaultAccountPublicInfo[]): VaultAccountPublicInfo[] {
    return [...accounts].sort(compareAccountsByLabel);
}
