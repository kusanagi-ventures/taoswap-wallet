import { KIND } from '../../../../shared/types';
import type { ProxySigningPlan, ProxyForPayload } from '../../../../domain/proxy-signing-plan';
import type { WizardSelections } from './types';

/**
 * Pure function: maps wizard selections to the proxy/multisig fields of ResolveRequestPayload.
 * Auth fields (password, passkey, rememberPassword) are NOT included — added by StepConfirm.
 */
export function buildResolvePayload(
    requestId: string,
    proxyPlan: ProxySigningPlan | null,
    selections: WizardSelections,
): {
    requestId: string;
    proxyFor?: ProxyForPayload;
    signatoryAddress?: string;
    delegateAddress?: string;
} {
    const result: {
        requestId: string;
        proxyFor?: ProxyForPayload;
        signatoryAddress?: string;
        delegateAddress?: string;
    } = { requestId };

    if (!proxyPlan) return result;

    if (proxyPlan.kind === KIND.pure) {
        result.proxyFor = selections.selectedPureProxy?.proxyFor ?? proxyPlan.proxyFor;
        result.delegateAddress = proxyPlan.controllerAddress;
    } else if (proxyPlan.kind === 'pure_via_multisig') {
        result.proxyFor = selections.selectedPureProxy?.proxyFor ?? proxyPlan.proxyFor;
        result.delegateAddress = proxyPlan.multisigAddress;
        result.signatoryAddress = selections.selectedSignatory?.address ?? proxyPlan.signatoryAddress;
    } else if (proxyPlan.kind === KIND.multisig) {
        if (selections.multisigSigningMode === 'delegate' && selections.selectedMultisigDelegate) {
            result.proxyFor = {
                realAddress: selections.selectedMultisigDelegate.realAddress,
                proxyType: selections.selectedMultisigDelegate.proxyType,
                delay: selections.selectedMultisigDelegate.delay,
            };
            result.delegateAddress = selections.selectedMultisigDelegate.delegateAddress;
        } else {
            result.signatoryAddress = selections.selectedSignatory?.address ?? proxyPlan.signatoryAddress;
            if (selections.multisigSigningMode === 'pure_proxy' && selections.selectedMultisigPureProxy) {
                result.proxyFor = selections.selectedMultisigPureProxy.proxyFor;
            } else if (selections.multisigSigningMode === 'proxy' && selections.selectedMultisigProxy) {
                result.proxyFor = {
                    realAddress: selections.selectedMultisigProxy.realAddress,
                    proxyType: selections.selectedMultisigProxy.proxyType,
                    delay: selections.selectedMultisigProxy.delay,
                };
            }
        }
    } else if (
        (proxyPlan.kind === 'real_with_delegates' || proxyPlan.kind === 'regular_proxy_options') &&
        selections.realDelegateEnabled &&
        selections.selectedRealDelegate
    ) {
        result.proxyFor = {
            realAddress: selections.selectedRealDelegate.realAddress,
            proxyType: selections.selectedRealDelegate.proxyType,
            delay: selections.selectedRealDelegate.delay,
        };
        result.delegateAddress = selections.selectedRealDelegate.delegateAddress;
        if (selections.selectedMultisigDelegateSignatory) {
            result.signatoryAddress = selections.selectedMultisigDelegateSignatory.address;
        }
    } else if (
        (proxyPlan.kind === 'delegate_for_reals' || proxyPlan.kind === 'regular_proxy_options') &&
        selections.delegateForRealEnabled &&
        selections.selectedProxiedAccount
    ) {
        result.proxyFor = {
            realAddress: selections.selectedProxiedAccount.realAddress,
            proxyType: selections.selectedProxiedAccount.proxyType,
            delay: selections.selectedProxiedAccount.delay,
        };
    }

    return result;
}
