import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';

/** Polkadot relay-chain SS58 prefix, used to build addresses in a non-native prefix. */
export const POLKADOT_SS58_PREFIX = 0;

/**
 * Re-encodes an SS58 address under a different network prefix.
 *
 * The result is a different string for the same AccountId, which is exactly what a
 * dApp produces when it re-encodes an injected address via its own chain registry.
 */
export function reencodeSs58(address: string, prefix: number): string {
    return encodeAddress(decodeAddress(address), prefix);
}
