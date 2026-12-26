/**
 * Shared proxy relationship verification labels for Proxy Details and Pure Proxy Details.
 */
import type { ProxyRelationship } from '../../../shared/types';
import { i18n } from '../../../i18n';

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
            return { text: i18n.t('accounts:proxy.import.verifiedLabel'), variant: 'success' };
        case 'not_found':
            return { text: i18n.t('accounts:proxy.status.notFound'), variant: 'danger' };
        case 'checking':
            return { text: i18n.t('accounts:proxy.status.checking'), variant: 'default' };
    }
}
