/**
 * Merkleize metadata -- SSOT for metadata hash computation.
 *
 * Previously duplicated in ledger/signing.ts. Now a single implementation
 * shared by Ledger, QR, and engine signing paths.
 */
import { merkleizeMetadata } from '@polkadot-api/merkleize-metadata';
import { METADATA_HASH_TOKEN_SYMBOL, METADATA_HASH_DECIMALS } from '../../shared/constants';
import type { ParsedMetadata } from './metadata';

interface MerkleizedResult {
    digest: () => Uint8Array;
    getProofForExtrinsicPayload: (payloadHex: string) => Uint8Array;
}

interface CachedMerkleized {
    cacheKey: string;
    merkleized: MerkleizedResult;
}

let merkleizedCache: CachedMerkleized | null = null;

export function createMerkleized(metadataBytes: Uint8Array): MerkleizedResult {
    return merkleizeMetadata(metadataBytes, {
        decimals: METADATA_HASH_DECIMALS,
        tokenSymbol: METADATA_HASH_TOKEN_SYMBOL,
    });
}

export function getOrComputeMerkleized(
    parsed: ParsedMetadata,
    specVersion: number,
    endpoint: string,
): MerkleizedResult {
    const cacheKey = `${endpoint}:${specVersion}`;
    if (merkleizedCache?.cacheKey === cacheKey) {
        return merkleizedCache.merkleized;
    }

    const merkleized = createMerkleized(parsed.raw);
    merkleizedCache = { cacheKey, merkleized };
    return merkleized;
}

export function computeMetadataHash(parsed: ParsedMetadata, specVersion: number, endpoint: string): string {
    const merkleized = getOrComputeMerkleized(parsed, specVersion, endpoint);
    const digest = merkleized.digest();
    return '0x' + Buffer.from(digest).toString('hex');
}

export function getProofForExtrinsicPayload(
    parsed: ParsedMetadata,
    specVersion: number,
    endpoint: string,
    payloadHex: string,
): Uint8Array {
    const merkleized = getOrComputeMerkleized(parsed, specVersion, endpoint);
    return merkleized.getProofForExtrinsicPayload(payloadHex);
}

export function _resetMerkleizedCache(): void {
    merkleizedCache = null;
}
