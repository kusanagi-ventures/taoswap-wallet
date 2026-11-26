/**
 * Shared proxy relationship verification labels for Proxy Details and Pure Proxy Details.
 */
import type { ProxyRelationship } from '../../../shared/types';

export type ProxyChainVerificationStatus = 'verified' | 'not_found' | 'checking';

/** Maps persisted `verified` flag to UI status (matches previous ProxyDetails logic). */
export function getProxyRelationshipChainStatus(verified: ProxyRelationship['verified']): ProxyChainVerificationStatus {
    if (verified === true) return 'verified';
    if (verified === false) return 'not_found';
    return 'checking';
}

export function getVerificationLabel(status: ProxyChainVerificationStatus): {
    text: string;
    variant: 'success' | 'danger' | 'default';
} {
    switch (status) {
        case 'verified':
            return { text: 'Verified', variant: 'success' };
        case 'not_found':
            return { text: 'Not Found', variant: 'danger' };
        case 'checking':
            return { text: 'Checking\u2026', variant: 'default' };
        default:
            return { text: 'Error', variant: 'default' };
    }
}
