/**
 * Tx signing pipeline: index.
 */
export * from './types';
export { SoftwareSignerAdapter } from './software';
export { DevSignerAdapter } from './dev';
export { LedgerSignerAdapter } from '../ledger/adapter';
export { QrSignerAdapter } from '../qr-signer/adapter';
export { getOrComputeMetadataHash, _resetMerkleizedCache as _resetMetadataHashCache } from '../ledger/signing';

import type { SignPayloadRequest, NetworkConfig } from '../../shared/types';
import type { SignerAdapter, SignPayloadResult } from './types';

export async function signPayloadUnified(
    request: SignPayloadRequest,
    adapter: SignerAdapter,
    network: NetworkConfig,
): Promise<SignPayloadResult> {
    return adapter.signPayload(request, network);
}

export { decodeDispatchResult, verifyDispatchOutcome } from './dispatch';
export type { DispatchOutcome } from './dispatch';
