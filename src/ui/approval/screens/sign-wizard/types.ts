import type { ProxyRelationship, VaultAccountPublicInfo } from '../../../../shared/types';
import type { MultisigDelegateEntry, PureProxyEntry } from '../../../../domain/proxy-signing-plan';

export type { TransactionDescription, DecodedTransferInfo, DecodedStakingInfo } from '../../../../shared/types';

export enum WizardStep {
    REVIEW = 'review',
    SIGN_AS = 'sign_as',
    CONFIRM = 'confirm',
}

export type MultisigSigningMode = 'signatory' | 'proxy' | 'pure_proxy' | 'delegate';

export interface WizardSelections {
    selectedPureProxy: PureProxyEntry | null;
    selectedSignatory: VaultAccountPublicInfo | null;
    multisigSigningMode: MultisigSigningMode;
    selectedMultisigProxy: ProxyRelationship | null;
    selectedMultisigPureProxy: PureProxyEntry | null;
    selectedMultisigDelegate: ProxyRelationship | null;
    realDelegateEnabled: boolean;
    selectedRealDelegate: ProxyRelationship | null;
    selectedMultisigDelegateEntry: MultisigDelegateEntry | null;
    selectedMultisigDelegateSignatory: VaultAccountPublicInfo | null;
    delegateForRealEnabled: boolean;
    selectedProxiedAccount: ProxyRelationship | null;
}
