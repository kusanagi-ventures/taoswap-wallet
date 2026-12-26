/**
 * Canonical account identity utilities.
 *
 * SS58 addresses are representations of a 32-byte public key (AccountId).
 * The same AccountId can be encoded with any SS58 prefix, producing a
 * different string while referring to the same on-chain identity.
 *
 * All internal lookups must compare AccountIds, not address strings, so
 * that dApp-provided addresses in a different network prefix still resolve
 * to the correct vault account.
 */
import { getSs58AddressInfo } from '@polkadot-api/substrate-bindings';
import { toHex } from '@polkadot-api/utils';
import { BITTENSOR_SS58_PREFIX } from './constants';
import type { CanonicalAccountId } from './types';

const SUBSTRATE_ACCOUNT_ID_LENGTH = 32;
const CANONICAL_ACCOUNT_ID_RE = /^0x[0-9a-f]{64}$/;
const BITTENSOR_ADDRESS_RE = /^5[1-9A-HJ-NP-Za-km-z]{47}$/;

/** Whether `address` names an account under Bittensor's prefix, its checksum included. */
export function isValidSS58Address(address: string): boolean {
    const trimmed = address.trim();
    // Prefixes 41 to 49 begin with 5 too.
    const info = BITTENSOR_ADDRESS_RE.test(trimmed) && getSs58AddressInfo(trimmed);
    return info && info.isValid && info.ss58Format === BITTENSOR_SS58_PREFIX;
}

export function isCanonicalAccountId(value: unknown): value is CanonicalAccountId {
    return typeof value === 'string' && CANONICAL_ACCOUNT_ID_RE.test(value);
}

/**
 * Extracts the canonical AccountId (hex-encoded 32-byte public key) from any
 * valid SS58 address, regardless of network prefix.
 * Returns null for invalid, empty, or hex (non-SS58) input.
 */
export function canonicalizeAccountAddress(address: string): CanonicalAccountId | null {
    const normalized = address.trim();
    if (!normalized || normalized.startsWith('0x')) return null;

    const result = getSs58AddressInfo(normalized);
    if (!result.isValid || result.publicKey.length !== SUBSTRATE_ACCOUNT_ID_LENGTH) return null;
    return toHex(result.publicKey) as CanonicalAccountId;
}

/**
 * Finds the first account whose address matches the given address string.
 *
 * Resolution order:
 * 1. Exact string match (fast path — covers all vault-internal addresses).
 * 2. Canonical AccountId match (fallback — covers dApp addresses in a
 *    different SS58 prefix encoding the same public key).
 *
 * Returns undefined when no account matches or when the address is invalid.
 */
export function findAccountByAddress<T extends { address: string }>(
    accounts: readonly T[],
    address: string,
): T | undefined {
    const exact = accounts.find((item) => item.address === address);
    if (exact) return exact;

    const targetId = canonicalizeAccountAddress(address);
    if (!targetId) return undefined;

    return accounts.find((item) => canonicalizeAccountAddress(item.address) === targetId);
}

/** Compares two SS58 representations by their canonical AccountId. */
export function accountAddressesEqual(left: string, right: string): boolean {
    if (left === right) return true;
    const leftId = canonicalizeAccountAddress(left);
    return leftId !== null && leftId === canonicalizeAccountAddress(right);
}
