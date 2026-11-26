/**
 * Account identity helpers for the permissions layer.
 *
 * Core canonicalization utilities live in src/shared/identity.ts so they can
 * be imported from both domain/ and background/ without layering violations.
 * This module re-exports them alongside higher-level permission-specific helpers.
 */
import { canonicalizeAccountAddress } from '../../shared/identity';
import type { CanonicalAccountId } from '../../shared/types';

export type { CanonicalAccountId } from '../../shared/types';
export { canonicalizeAccountAddress, findAccountByAddress, isCanonicalAccountId } from '../../shared/identity';

export type AccountIdentityResult =
    | { status: 'found'; accountId: CanonicalAccountId }
    | { status: 'invalid' }
    | { status: 'not_found' }
    | { status: 'ambiguous' };

export interface AddressedAccount {
    address: string;
}

export function resolveAccountIdentity(address: string, accounts: readonly AddressedAccount[]): AccountIdentityResult {
    const requestedAccountId = canonicalizeAccountAddress(address);
    if (!requestedAccountId) return { status: 'invalid' };

    const matches = accounts.filter((account) => canonicalizeAccountAddress(account.address) === requestedAccountId);
    if (matches.length === 0) return { status: 'not_found' };
    if (matches.length > 1) return { status: 'ambiguous' };
    return { status: 'found', accountId: requestedAccountId };
}
