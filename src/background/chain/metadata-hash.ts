/**
 * The digest of a metadata and the proofs against it (RFC-0078), for every signer.
 *
 * Always hashed as TAO with 9 decimals, as subtensor's `build.rs` does (`enable_metadata_hash("TAO", 9)`), whatever the
 * chain properties say: testnet reports another symbol.
 */
import { merkleizeMetadata } from '@polkadot-api/merkleize-metadata';
import { fromHex, toHex } from '@polkadot-api/utils';
import { METADATA_HASH_TOKEN_SYMBOL, METADATA_HASH_DECIMALS } from '../../shared/constants';

type Merkleized = ReturnType<typeof merkleizeMetadata>;

let latest: { metadataHex: string; merkleized: Merkleized } | null = null;

export function createMerkleized(metadataBytes: Uint8Array): Merkleized {
    return merkleizeMetadata(metadataBytes, {
        decimals: METADATA_HASH_DECIMALS,
        tokenSymbol: METADATA_HASH_TOKEN_SYMBOL,
    });
}

/** Kept for the last metadata hashed, and for that one alone: a payload names the metadata it was laid out with. */
export function getOrComputeMerkleized(metadataHex: string): Merkleized {
    if (latest?.metadataHex !== metadataHex) {
        latest = { metadataHex, merkleized: createMerkleized(fromHex(metadataHex)) };
    }
    return latest.merkleized;
}

export function computeMetadataHash(metadataHex: string): string {
    return toHex(getOrComputeMerkleized(metadataHex).digest());
}
