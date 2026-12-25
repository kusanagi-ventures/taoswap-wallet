/**
 * Ledger transport layer in the service worker: signing.
 *
 * PAPI-only: uses ChainHandle for metadata fetching and
 * bytesToSign for payload serialization.
 */
import type { merkleizeMetadata } from '@polkadot-api/merkleize-metadata';
import { fromHex, toHex } from '@polkadot-api/utils';
import { RPC_TIMEOUT_MS } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import type { NetworkConfig, SignPayloadRequest } from '../../shared/types';
import { bytesToSign } from '../../domain/signed-payload';
import type { SignerPayloadJSON } from '../chain/types';
import { getChainHandle } from '../chain';
import { createMerkleized, getOrComputeMerkleized } from '../../domain/metadata-hash';
import { withTimeout } from '../utils';

const BLOCK_HASH_REGEX = /^0x[0-9a-fA-F]{64}$/;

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

/**
 * Enriches a SignPayloadRequest with Ledger-specific metadata fields.
 * Uses bytesToSign to compute the payload bytes for Ledger signing.
 */
export async function enrichLedgerPayloadRequest(
    metadataRpc: string,
    payload: SignerPayloadJSON,
    request: SignPayloadRequest,
): Promise<void> {
    try {
        request.metadataBytesHex = metadataRpc;
        request.payloadToSignHex = toHex(bytesToSign(metadataRpc, payload).bytes);
    } catch (err) {
        debug('[ledger-signing]', 'enrichLedgerPayloadRequest failed', errDetail(err));
        throw err;
    }
}

export async function createLedgerSigningPayload(
    request: SignPayloadRequest,
    network: NetworkConfig,
): Promise<{ payloadToSign: Uint8Array; metadataProof: Uint8Array }> {
    // A request that carries its metadata is laid out, named and proved by that one alone.
    if (request.metadataBytesHex) {
        const merkleized = getOrComputeMerkleized(request.metadataBytesHex);
        const payloadToSign = request.payloadToSignHex
            ? fromHex(request.payloadToSignHex)
            : bytesToSign(request.metadataBytesHex, normalizeSignerPayload(request)).bytes;
        const digestHex = toHex(merkleized.digest());
        if (request.mode === 1 && request.metadataHash && request.metadataHash.toLowerCase() !== digestHex) {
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
            payloadToSign = bytesToSign(chain.getMetadataHex(), normalizeSignerPayload(request)).bytes;
        }
        const metadataProof = selected.merkleized.getProofForExtrinsicPayload(toHex(payloadToSign));

        return { payloadToSign, metadataProof };
    } catch (err) {
        debug('[ledger-signing]', 'createLedgerSigningPayload failed', errDetail(err));
        throw err;
    }
}
