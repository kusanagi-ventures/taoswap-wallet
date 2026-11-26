/**
 * Ledger transport layer in the service worker: signing.
 *
 * PAPI-only: uses ChainHandle for metadata fetching and
 * getPjsTxHelper for payload serialization.
 */
import { merkleizeMetadata } from '@polkadot-api/merkleize-metadata';
import { fromHex, toHex } from '@polkadot-api/utils';
import { getPjsTxHelper } from '@polkadot-api/tx-utils';
import { METADATA_HASH_DECIMALS, METADATA_HASH_TOKEN_SYMBOL, RPC_TIMEOUT_MS } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import type { NetworkConfig, SignPayloadRequest } from '../../shared/types';
import type { SignerPayloadJSON } from '../chain/types';
import { getChainHandle } from '../chain';
import { withTimeout } from '../utils';

const BLOCK_HASH_REGEX = /^0x[0-9a-fA-F]{64}$/;

/**
 * Always uses hardcoded TAO/9 to match subtensor's `build.rs` which hardcodes
 * `enable_metadata_hash("TAO", 9)`. Chain properties may report "testTAO" on
 * testnet, but the WASM-embedded metadata hash is always computed with "TAO".
 */
export function createMerkleized(metadataBytes: Uint8Array) {
    return merkleizeMetadata(metadataBytes, {
        decimals: METADATA_HASH_DECIMALS,
        tokenSymbol: METADATA_HASH_TOKEN_SYMBOL,
    });
}

let merkleizedCache: {
    cacheKey: string;
    merkleized: ReturnType<typeof merkleizeMetadata>;
} | null = null;

/**
 * Returns a cached `MetadataMerkleizer` instance for the given endpoint.
 * Shared by engine.ts (for metadata hash) and QrSignerAdapter (for proof).
 * Cached by `rpcEndpoint:specVersion` to avoid redundant metadata RPC calls.
 */
export async function getOrComputeMerkleized(rpcEndpoint: string): Promise<ReturnType<typeof merkleizeMetadata>> {
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const specVersion = chain.specVersion.toString();
        const cacheKey = `${rpcEndpoint}:${specVersion}`;
        if (merkleizedCache?.cacheKey === cacheKey) {
            return merkleizedCache.merkleized;
        }
        const metadataHex = chain.getMetadataHex();
        const metadataBytes = fromHex(metadataHex);
        const merkleized = createMerkleized(metadataBytes);
        merkleizedCache = { cacheKey, merkleized };
        return merkleized;
    } catch (err) {
        debug('[ledger-signing]', 'getOrComputeMerkleized failed', errDetail(err));
        throw err;
    }
}

export function _resetMerkleizedCache(): void {
    merkleizedCache = null;
}

function normalizeSignerPayload(request: SignPayloadRequest) {
    return {
        address: request.address,
        blockHash: request.blockHash,
        blockNumber: request.blockNumber,
        era: request.era,
        genesisHash: request.genesisHash,
        method: request.method,
        nonce: request.nonce,
        specVersion: request.specVersion,
        tip: request.tip,
        transactionVersion: request.transactionVersion,
        version: request.version,
        signedExtensions: request.signedExtensions,
        assetId: request.assetId,
        withSignedTransaction: Boolean(request.withSignedTransaction),
        metadataHash: request.metadataHash ?? null,
        mode: request.mode ?? 0,
    };
}

function readInlineMetadataContext(request: SignPayloadRequest): {
    metadataBytes: Uint8Array;
} | null {
    if (!request.metadataBytesHex) return null;
    return { metadataBytes: fromHex(request.metadataBytesHex) };
}

type MerkleizedCandidate = {
    source: string;
    digestHex: string;
    merkleized: ReturnType<typeof merkleizeMetadata>;
};

function buildMerkleizedCandidate(source: string, metadataBytes: Uint8Array): MerkleizedCandidate {
    const merkleized = createMerkleized(metadataBytes);
    return {
        source,
        digestHex: toHex(merkleized.digest()),
        merkleized,
    };
}

async function collectMetadataCandidates(
    rpcEndpoint: string,
    request: SignPayloadRequest,
): Promise<MerkleizedCandidate[]> {
    const candidates: MerkleizedCandidate[] = [];
    const seenDigests = new Set<string>();
    const push = (candidate: MerkleizedCandidate) => {
        const digest = candidate.digestHex.toLowerCase();
        if (seenDigests.has(digest)) return;
        seenDigests.add(digest);
        candidates.push(candidate);
    };

    const chain = await getChainHandle(rpcEndpoint);

    if (BLOCK_HASH_REGEX.test(request.blockHash)) {
        try {
            const metadataAtBlockHex = await withTimeout(
                chain.getMetadataAtBlock(request.blockHash),
                RPC_TIMEOUT_MS,
                'Ledger metadata at block',
            );
            push(buildMerkleizedCandidate('block', fromHex(metadataAtBlockHex)));
        } catch (err) {
            debug('[ledger-signing]', 'metadata at block failed, using other candidates', errDetail(err));
        }
    }

    const latestMetadataHex = chain.getMetadataHex();
    push(buildMerkleizedCandidate('latest', fromHex(latestMetadataHex)));
    return candidates;
}

function selectMetadataCandidate(candidates: MerkleizedCandidate[], request: SignPayloadRequest): MerkleizedCandidate {
    const expectedDigest = (request.metadataHash ?? '').toLowerCase();
    if (request.mode === 1 && expectedDigest) {
        const matched = candidates.find((candidate) => candidate.digestHex.toLowerCase() === expectedDigest);
        if (!matched) {
            const available = candidates.map((candidate) => `${candidate.source}:${candidate.digestHex}`).join(', ');
            throw new Error(
                `Ledger metadata digest mismatch: payload=${request.metadataHash}, available=[${available}]`,
            );
        }
        return matched;
    }

    return candidates[0];
}

/** Computes the metadata hash for a given RPC endpoint (cached via getOrComputeMerkleized). */
export async function getOrComputeMetadataHash(rpcEndpoint: string): Promise<string> {
    const merkleized = await getOrComputeMerkleized(rpcEndpoint);
    return toHex(merkleized.digest());
}

/**
 * Enriches a SignPayloadRequest with Ledger-specific metadata fields.
 * Uses PAPI's getPjsTxHelper to compute the payload bytes for Ledger signing.
 */
export async function enrichLedgerPayloadRequest(
    metadataRpc: string,
    payload: SignerPayloadJSON,
    request: SignPayloadRequest,
): Promise<void> {
    try {
        request.metadataBytesHex = metadataRpc;
        const helper = getPjsTxHelper(metadataRpc);
        const txData = helper(payload as any);
        const callData = txData.callData as Uint8Array;
        const extra = txData.extra as Uint8Array;
        const additionalSigned = txData.additionalSigned as Uint8Array;
        const combined = new Uint8Array(callData.length + extra.length + additionalSigned.length);
        combined.set(callData, 0);
        combined.set(extra, callData.length);
        combined.set(additionalSigned, callData.length + extra.length);
        request.payloadToSignHex = toHex(combined);
    } catch (err) {
        debug('[ledger-signing]', 'enrichLedgerPayloadRequest failed', errDetail(err));
        throw err;
    }
}

export async function createLedgerSigningPayload(
    request: SignPayloadRequest,
    network: NetworkConfig,
): Promise<{ payloadToSign: Uint8Array; metadataProof: Uint8Array }> {
    const inlineMetadata = readInlineMetadataContext(request);
    if (inlineMetadata && request.payloadToSignHex) {
        const merkleized = createMerkleized(inlineMetadata.metadataBytes);
        const payloadToSign = fromHex(request.payloadToSignHex);
        const digestHex = toHex(merkleized.digest());
        if (request.mode === 1 && request.metadataHash && request.metadataHash !== digestHex) {
            throw new Error(`Ledger metadata digest mismatch: payload=${request.metadataHash}, runtime=${digestHex}`);
        }
        debug('[ledger-signing]', {
            event: 'inline_metadata_selected',
            mode: request.mode ?? 0,
            payloadMetadataHash: request.metadataHash ?? null,
            resolvedMetadataHash: digestHex,
        });
        const metadataProof = merkleized.getProofForExtrinsicPayload(toHex(payloadToSign));
        return { payloadToSign, metadataProof };
    }

    try {
        const candidates = await collectMetadataCandidates(network.rpcEndpoint, request);
        const selected = selectMetadataCandidate(candidates, request);
        debug('[ledger-signing]', {
            event: 'metadata_selected',
            mode: request.mode ?? 0,
            blockHash: request.blockHash,
            payloadMetadataHash: request.metadataHash ?? null,
            selectedSource: selected.source,
            selectedDigest: selected.digestHex,
            candidates: candidates.map((candidate) => ({ source: candidate.source, digest: candidate.digestHex })),
        });

        let payloadToSign: Uint8Array;
        if (request.payloadToSignHex) {
            payloadToSign = fromHex(request.payloadToSignHex);
        } else {
            const chain = await getChainHandle(network.rpcEndpoint);
            const metadataRpc = chain.getMetadataHex();
            const helper = getPjsTxHelper(metadataRpc);
            const txData = helper(normalizeSignerPayload(request) as any);
            const callData = txData.callData as Uint8Array;
            const extra = txData.extra as Uint8Array;
            const additionalSigned = txData.additionalSigned as Uint8Array;
            payloadToSign = new Uint8Array(callData.length + extra.length + additionalSigned.length);
            payloadToSign.set(callData, 0);
            payloadToSign.set(extra, callData.length);
            payloadToSign.set(additionalSigned, callData.length + extra.length);
        }
        const metadataProof = selected.merkleized.getProofForExtrinsicPayload(toHex(payloadToSign));

        return { payloadToSign, metadataProof };
    } catch (err) {
        debug('[ledger-signing]', 'createLedgerSigningPayload failed', errDetail(err));
        throw err;
    }
}
