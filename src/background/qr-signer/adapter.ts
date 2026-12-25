/**
 * QR-based offline signer adapter (Polkadot Vault / Parity Signer).
 * Uses a Promise-based state machine: signPayload/signRaw pend until
 * submitSignature or cancel is called from the UI via message routing.
 *
 * PAPI-only: uses ChainHandle for metadata and bytesToSign for payload encoding.
 */
import { u8aConcat } from '@polkadot/util';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { toHex } from '@polkadot-api/utils';
import type { AccountType, NetworkConfig, SignPayloadRequest, SignRawRequest } from '../../shared/types';
import { QR_SIGNING_TIMEOUT_MS, QR_HASH_THRESHOLD } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { signableMessageBytes } from '../../shared/codec';
import { bytesToSign } from '../../domain/signed-payload';
import { buildSignedExtrinsic, buildSignedExtrinsicParamsFromRequest } from '../signing/build-extrinsic';
import type { SignerAdapter, SignPayloadResult } from '../signing/types';
import { getChainHandle } from '../chain';
import { getOrComputeMerkleized, computeMetadataHash } from '../../domain/metadata-hash';
import { encodeScaleCompact } from '../chain-utils';
import {
    createSignPayload,
    cryptoByteFromType,
    CMD_SIGN_TX,
    CMD_SIGN_TX_HASH,
    CMD_SIGN_MSG,
    CMD_SIGN_TX_WITH_PROOF,
} from './uos';

export class QrSigningCancelledError extends Error {
    constructor(message = 'QR signing was cancelled.') {
        super(message);
        this.name = 'QrSigningCancelledError';
    }
}

/** The metadata that a payload is laid out with, whose digest and proof go with it. */
async function metadataOf(request: SignPayloadRequest, network: NetworkConfig): Promise<string> {
    return request.metadataRpc ?? (await getChainHandle(network.rpcEndpoint)).getMetadataHex();
}

export class QrSignerAdapter implements SignerAdapter {
    readonly isHardware = false;
    readonly signerKind = 'qr_signer' as const;
    readonly signingTimeoutMs = QR_SIGNING_TIMEOUT_MS;

    pendingUosPayload: Uint8Array | null = null;
    payloadReady: Promise<void>;

    private resolvePayloadReady: (() => void) | undefined;
    private pendingResolve?: (sig: string) => void;
    private pendingReject?: (err: Error) => void;
    private signRequest?: SignPayloadRequest;
    private signNetwork?: NetworkConfig;
    /** Counts the codes asked for: only the last one, and of the signature under way, replaces the one shown. */
    private turn = 0;

    constructor(private cryptoType: AccountType) {
        this.payloadReady = new Promise<void>((resolve) => {
            this.resolvePayloadReady = resolve;
        });
    }

    private async encodeUosPayload(request: SignPayloadRequest, network: NetworkConfig): Promise<Uint8Array> {
        const cryptoByte = cryptoByteFromType(this.cryptoType);
        const isV7 = request.mode === 1;

        // Vault separates method from extensions by reading a compact length
        // prefix before the call data (cut_method_extensions), so the QR
        // payload is `compact(callData.len) ++ callData ++ extra ++ additional`.
        // The bare (unprefixed) payload is what Vault actually signs; it is
        // used for the Merkle proof input and the >256-byte blake2 hash.
        let barePayload: Uint8Array;
        let fullPayload: Uint8Array;
        const metadataHex = await metadataOf(request, network);
        try {
            const { callData, bytes } = bytesToSign(metadataHex, normalizePayloadForRegistry(request));
            barePayload = bytes;
            fullPayload = u8aConcat(encodeScaleCompact(callData.length), barePayload);
        } catch (err) {
            debug('[qr-signer]', 'encodeUosPayload failed', errDetail(err));
            throw err;
        }

        if (isV7) {
            try {
                const proof = getOrComputeMerkleized(metadataHex).getProofForExtrinsicPayload(toHex(barePayload));

                return createSignPayload(
                    request.address,
                    CMD_SIGN_TX_WITH_PROOF,
                    fullPayload,
                    request.genesisHash,
                    cryptoByte,
                    proof,
                );
            } catch (err) {
                debug('[qr-signer]', 'encodeUosPayload proof computation failed', errDetail(err));
                throw err;
            }
        }

        const isHashed = (request.method?.length ?? 0) > QR_HASH_THRESHOLD;
        const qrPayload = isHashed ? blake2AsU8a(barePayload) : fullPayload;
        const cmd = isHashed ? CMD_SIGN_TX_HASH : CMD_SIGN_TX;

        return createSignPayload(request.address, cmd, qrPayload, request.genesisHash, cryptoByte);
    }

    async signPayload(request: SignPayloadRequest, network: NetworkConfig): Promise<SignPayloadResult> {
        this.signRequest = request;
        this.signNetwork = network;

        try {
            this.pendingUosPayload = await this.encodeUosPayload(request, network);
        } finally {
            this.resolvePayloadReady?.();
        }

        const signature = await new Promise<string>((resolve, reject) => {
            this.pendingResolve = resolve;
            this.pendingReject = reject;
        });

        const activeRequest = this.signRequest;
        let signedTransaction: string | undefined;
        if (activeRequest.withSignedTransaction) {
            signedTransaction = await buildSignedExtrinsic(
                buildSignedExtrinsicParamsFromRequest(
                    activeRequest,
                    signature,
                    activeRequest.mode,
                    activeRequest.metadataHash,
                ),
                network.rpcEndpoint,
            );
        }

        this.cleanup();
        const { mode, metadataHash } = activeRequest;
        return { signature, signedTransaction, ...(mode !== request.mode && { signedMode: { mode, metadataHash } }) };
    }

    async regeneratePayload(isV7: boolean): Promise<Uint8Array> {
        // Raw-message sessions (CMD_SIGN_MSG) are mode-agnostic: the payload
        // does not depend on the v7 toggle, so return it unchanged.
        if (!this.signRequest && this.pendingUosPayload) return this.pendingUosPayload;
        if (!this.signRequest || !this.signNetwork) throw new Error('No active signing session');
        // A site that takes the signature alone puts it on the transaction it asked for, in the mode it asked for.
        if (!this.signRequest.withSignedTransaction && this.pendingUosPayload) return this.pendingUosPayload;

        const turn = ++this.turn;
        const network = this.signNetwork;
        let request = this.signRequest;
        if (isV7 && request.mode !== 1) {
            try {
                const metadataRpc = await metadataOf(request, network);
                request = { ...request, metadataRpc, mode: 1, metadataHash: computeMetadataHash(metadataRpc) };
            } catch (err) {
                debug('[qr-signer]', 'regeneratePayload v7 metadata hash failed', errDetail(err));
                throw err;
            }
        } else if (!isV7 && request.mode !== 0) {
            request = { ...request, mode: 0, metadataHash: undefined };
        }

        const uosPayload = await this.encodeUosPayload(request, network);
        if (turn === this.turn) {
            this.signRequest = request;
            this.pendingUosPayload = uosPayload;
        }
        return uosPayload;
    }

    async signRaw(request: SignRawRequest, network: NetworkConfig): Promise<string> {
        // Vault refuses unwrapped messages, so the <Bytes> wrap is mandatory.
        const data = signableMessageBytes(request.data);
        const cryptoByte = cryptoByteFromType(this.cryptoType);

        // Vault's message parser reads the trailing 32 bytes as the genesis
        // hash and resolves the network from it, so it must be real.
        this.pendingUosPayload = createSignPayload(
            request.address,
            CMD_SIGN_MSG,
            data,
            network.genesisHash,
            cryptoByte,
        );
        this.resolvePayloadReady?.();

        const signature = await new Promise<string>((resolve, reject) => {
            this.pendingResolve = resolve;
            this.pendingReject = reject;
        });

        this.cleanup();
        // The scan parser passes Vault's output through verbatim, so this is
        // already the raw 64-byte message signature dApps expect.
        return signature;
    }

    submitSignature(signature: string): void {
        if (this.pendingResolve) {
            this.pendingResolve(signature);
            this.pendingResolve = undefined;
            this.pendingReject = undefined;
        }
    }

    cancel(): void {
        this.resolvePayloadReady?.();
        if (this.pendingReject) {
            this.pendingReject(new QrSigningCancelledError());
            this.pendingResolve = undefined;
            this.pendingReject = undefined;
        }
        this.cleanup();
    }

    private cleanup(): void {
        this.turn++;
        this.pendingUosPayload = null;
        this.signRequest = undefined;
        this.signNetwork = undefined;
        this.payloadReady = new Promise<void>((resolve) => {
            this.resolvePayloadReady = resolve;
        });
    }
}

/**
 * Normalizes SignPayloadRequest fields for polkadot registry type creation.
 * Exported for reuse in QrSignerAdapter and tests.
 */
export function normalizePayloadForRegistry(request: SignPayloadRequest) {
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
        signedExtensions: request.signedExtensions,
        version: request.version,
        ...(request.assetId != null ? { assetId: request.assetId } : {}),
        ...(request.metadataHash != null ? { metadataHash: request.metadataHash } : {}),
        ...(request.mode != null ? { mode: request.mode } : {}),
    };
}
