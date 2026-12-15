/**
 * Relay client: submit encrypted MEV Shield transactions via HTTP POST.
 * Ported from TAOApp frontend/lib/relay-client.ts.
 */
import { EXTERNAL_RELAY } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';

export interface RelaySubmissionResult {
    success: boolean;
    submissionId?: string;
    blockHash?: string;
    error?: string;
}

/**
 * Submit an encrypted MEV Shield transaction via the relay service.
 * @param author - SS58 address of the transaction author
 * @param ciphertextHex - Hex-encoded ciphertext (0x-prefixed)
 */
export async function submitViaRelay(author: string, ciphertextHex: string): Promise<RelaySubmissionResult> {
    const relay = EXTERNAL_RELAY;
    if (!relay) return { success: false, error: 'No relay service is available.' };
    try {
        const response = await fetch(relay.submitUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ author, ciphertext: ciphertextHex }),
        });

        const result = await response.json();

        if (!response.ok) {
            debug('[relay]', 'submission failed', {
                status: response.status,
                detail: result.detail ?? result.error ?? result,
            });
            return { success: false, error: 'Transaction submission via relay failed.' };
        }

        if (!result.submission_id) {
            debug('[relay]', 'relay returned success but no submission_id', { result });
            return { success: false, error: 'Relay returned no submission ID.' };
        }

        return {
            success: true,
            submissionId: result.submission_id,
            blockHash: result.block_hash,
        };
    } catch (err) {
        debug('[relay]', 'relay submission error', errDetail(err));
        return { success: false, error: 'Network error submitting to relay.' };
    }
}
