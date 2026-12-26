/**
 * Tx signing pipeline: index.
 */
export * from './types';
export { SoftwareSignerAdapter } from './software';
export { DevSignerAdapter } from './dev';
export { LedgerSignerAdapter } from '../ledger/adapter';
export { QrSignerAdapter } from '../qr-signer/adapter';

import type { SignPayloadRequest, NetworkConfig } from '../../shared/types';
import type { SignerAdapter, SignPayloadResult } from './types';

export async function signPayloadUnified(
    request: SignPayloadRequest,
    adapter: SignerAdapter,
    network: NetworkConfig,
): Promise<SignPayloadResult> {
    return adapter.signPayload(request, network);
}

export { verifyDispatchOutcome } from './dispatch';
