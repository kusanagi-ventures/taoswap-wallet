/**
 * Tx signing pipeline: dev.
 */
import { deriveDevKeyPair, signPayloadWithKey, signRawWithKey } from '../../domain/accounts';
import type { AccountSigningKey, NetworkConfig, SignPayloadRequest, SignRawRequest } from '../../shared/types';
import { SOFTWARE_SIGNING_TIMEOUT_MS } from '../../shared/constants';
import { buildSignedExtrinsic, buildSignedExtrinsicParamsFromRequest } from './build-extrinsic';
import type { SignerAdapter, SignPayloadResult } from './types';

export class DevSignerAdapter implements SignerAdapter {
    readonly isHardware = false;
    readonly signerKind = 'software' as const;
    readonly signingTimeoutMs = SOFTWARE_SIGNING_TIMEOUT_MS;
    assertActive?: () => void;

    constructor(
        private devName: string,
        private cachedKey?: AccountSigningKey,
    ) {}

    private getKey(): AccountSigningKey {
        if (this.cachedKey) return this.cachedKey;
        return deriveDevKeyPair(this.devName);
    }

    async signPayload(request: SignPayloadRequest, network: NetworkConfig): Promise<SignPayloadResult> {
        this.assertActive?.();
        const key = this.getKey();
        const ephemeral = !this.cachedKey;
        try {
            const signature = await signPayloadWithKey(key, request, network);
            let signedTransaction: string | undefined;
            if (request.withSignedTransaction) {
                signedTransaction = await buildSignedExtrinsic(
                    buildSignedExtrinsicParamsFromRequest(request, signature, request.mode, request.metadataHash),
                    network.rpcEndpoint,
                );
            }
            return { signature, signedTransaction };
        } finally {
            if (ephemeral) {
                key.secretKey.fill(0);
                key.publicKey.fill(0);
            }
        }
    }

    async signRaw(request: SignRawRequest, _network: NetworkConfig): Promise<string> {
        this.assertActive?.();
        const key = this.getKey();
        const ephemeral = !this.cachedKey;
        try {
            return await signRawWithKey(key, request);
        } finally {
            if (ephemeral) {
                key.secretKey.fill(0);
                key.publicKey.fill(0);
            }
        }
    }
}
