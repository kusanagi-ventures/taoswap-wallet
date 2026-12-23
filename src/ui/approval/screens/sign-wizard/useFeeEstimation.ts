import { useEffect, useMemo, useState } from 'preact/hooks';
import { KIND } from '../../../../shared/types';
import type { ProxySigningPlan, ProxyForPayload, MultisigForPayload } from '../../../../domain/proxy-signing-plan';
import { i18n } from '../../../../i18n/index';
import { sendMessage } from '../../../lib/api';
import { debug, errDetail } from '../../../../shared/logger';
import type { WizardSelections } from './types';

interface Costs {
    estimatedFee: string | null;
    multisigDepositRao: string | null;
    announcementDepositRao: string | null;
}

const NO_COSTS: Costs = { estimatedFee: null, multisigDepositRao: null, announcementDepositRao: null };

export function useFeeEstimation(
    isRaw: boolean,
    methodHex: string,
    proxyPlan: ProxySigningPlan | null,
    selections: WizardSelections,
    signingAddress: string,
) {
    const {
        selectedPureProxy,
        selectedSignatory,
        multisigSigningMode,
        selectedMultisigProxy,
        selectedMultisigPureProxy,
        selectedMultisigDelegate,
        realDelegateEnabled,
        selectedRealDelegate,
        selectedMultisigDelegateEntry,
        selectedMultisigDelegateSignatory,
        delegateForRealEnabled,
        selectedProxiedAccount,
    } = selections;

    const feeFromAddress = useMemo(() => {
        if (isRaw || !methodHex || !proxyPlan) return signingAddress;
        if (proxyPlan.kind === KIND.pure) {
            const elig = proxyPlan.eligiblePureProxies;
            const activePure = (selectedPureProxy ?? elig[0]) as (typeof elig)[number] | undefined;
            return activePure?.realPaysFee ? signingAddress : proxyPlan.controllerAddress;
        }
        if (proxyPlan.kind === KIND.multisig || proxyPlan.kind === 'pure_via_multisig') {
            if (proxyPlan.kind === KIND.multisig && multisigSigningMode === 'delegate' && selectedMultisigDelegate) {
                return selectedMultisigDelegate.delegateAddress;
            }
            return selectedSignatory?.address ?? proxyPlan.signatoryAddress;
        }
        if (proxyPlan.kind === 'real_with_delegates' || proxyPlan.kind === 'regular_proxy_options') {
            if (realDelegateEnabled && selectedMultisigDelegateSignatory) {
                return selectedMultisigDelegateSignatory.address;
            }
            return realDelegateEnabled && selectedRealDelegate ? selectedRealDelegate.delegateAddress : signingAddress;
        }
        return signingAddress;
    }, [
        isRaw,
        methodHex,
        proxyPlan,
        signingAddress,
        selectedSignatory,
        selectedPureProxy,
        realDelegateEnabled,
        selectedRealDelegate,
        selectedMultisigDelegateSignatory,
        multisigSigningMode,
        selectedMultisigDelegate,
    ]);

    const effectiveProxyForFee = useMemo((): ProxyForPayload | undefined => {
        if (isRaw || !methodHex || !proxyPlan) return undefined;
        if (proxyPlan.kind === KIND.pure) return selectedPureProxy?.proxyFor ?? proxyPlan.proxyFor;
        if (proxyPlan.kind === 'pure_via_multisig') return selectedPureProxy?.proxyFor ?? proxyPlan.proxyFor;
        if (proxyPlan.kind === KIND.multisig && multisigSigningMode === 'delegate' && selectedMultisigDelegate) {
            return {
                realAddress: selectedMultisigDelegate.realAddress,
                proxyType: selectedMultisigDelegate.proxyType,
                delay: selectedMultisigDelegate.delay,
            };
        }
        if (proxyPlan.kind === KIND.multisig && multisigSigningMode === 'pure_proxy' && selectedMultisigPureProxy) {
            return selectedMultisigPureProxy.proxyFor;
        }
        if (proxyPlan.kind === KIND.multisig && multisigSigningMode === 'proxy' && selectedMultisigProxy) {
            return {
                realAddress: selectedMultisigProxy.realAddress,
                proxyType: selectedMultisigProxy.proxyType,
                delay: selectedMultisigProxy.delay,
            };
        }
        if (
            (proxyPlan.kind === 'real_with_delegates' || proxyPlan.kind === 'regular_proxy_options') &&
            realDelegateEnabled &&
            selectedRealDelegate
        ) {
            return {
                realAddress: selectedRealDelegate.realAddress,
                proxyType: selectedRealDelegate.proxyType,
                delay: selectedRealDelegate.delay,
            };
        }
        if (
            (proxyPlan.kind === 'delegate_for_reals' || proxyPlan.kind === 'regular_proxy_options') &&
            delegateForRealEnabled &&
            selectedProxiedAccount
        ) {
            return {
                realAddress: selectedProxiedAccount.realAddress,
                proxyType: selectedProxiedAccount.proxyType,
                delay: selectedProxiedAccount.delay,
            };
        }
        return undefined;
    }, [
        isRaw,
        methodHex,
        proxyPlan,
        selectedPureProxy,
        multisigSigningMode,
        selectedMultisigProxy,
        selectedMultisigPureProxy,
        selectedMultisigDelegate,
        realDelegateEnabled,
        selectedRealDelegate,
        delegateForRealEnabled,
        selectedProxiedAccount,
    ]);

    const multisigForFee = useMemo((): MultisigForPayload | undefined => {
        if (
            (proxyPlan?.kind === 'real_with_delegates' || proxyPlan?.kind === 'regular_proxy_options') &&
            selectedMultisigDelegateEntry &&
            selectedMultisigDelegateSignatory
        ) {
            return {
                multisigAddress: selectedMultisigDelegateEntry.multisigAddress,
                threshold: selectedMultisigDelegateEntry.threshold,
                allSignatories: selectedMultisigDelegateEntry.allSignatoryAddresses,
                signatoryAddress: selectedMultisigDelegateSignatory.address,
            };
        }
        if (!proxyPlan || (proxyPlan.kind !== KIND.multisig && proxyPlan.kind !== 'pure_via_multisig'))
            return undefined;
        if (proxyPlan.kind === KIND.multisig && multisigSigningMode === 'delegate') return undefined;
        return {
            multisigAddress: proxyPlan.multisigAddress,
            threshold: proxyPlan.threshold,
            allSignatories: proxyPlan.allSignatories,
            signatoryAddress: selectedSignatory?.address ?? proxyPlan.signatoryAddress,
        };
    }, [
        proxyPlan,
        selectedSignatory,
        multisigSigningMode,
        selectedMultisigDelegateEntry,
        selectedMultisigDelegateSignatory,
    ]);

    const delegateAddress = proxyPlan?.kind === KIND.pure ? proxyPlan.controllerAddress : undefined;

    const [costs, setCosts] = useState(NO_COSTS);
    const [feeUnavailable, setFeeUnavailable] = useState(false);

    // The numbers already on screen stay there while a new estimate is on its way: the window polls
    // for as long as the request lives, and blanking the fee on every pass would make it flicker.
    // The flag drops a late answer once a newer estimate has been asked for.
    useEffect(() => {
        if (isRaw || !methodHex) return;
        let superseded = false;
        sendMessage('estimate_sign_request_fee', {
            fromAddress: feeFromAddress,
            callDataHex: methodHex,
            proxyFor: effectiveProxyForFee,
            multisigFor: multisigForFee,
            delegateAddress,
        })
            .then((r) => {
                if (superseded) return;
                setCosts({
                    estimatedFee: r.estimatedFeeRao,
                    multisigDepositRao: r.multisigDepositRao ?? null,
                    announcementDepositRao: r.announcementDepositRao ?? null,
                });
                setFeeUnavailable(false);
            })
            .catch((err) => {
                debug('[FeeEstimation]', 'estimate_sign_request_fee failed', errDetail(err));
                if (superseded) return;
                setCosts(NO_COSTS);
                setFeeUnavailable(true);
            });
        return () => {
            superseded = true;
        };
    }, [isRaw, methodHex, feeFromAddress, effectiveProxyForFee, multisigForFee, delegateAddress]);

    const feeTooltipText = useMemo(() => {
        const t = (key: string) => i18n.t(`approval:sign.${key}`);
        if (proxyPlan?.kind === KIND.pure) {
            return selectedPureProxy?.realPaysFee ? t('feeTooltipRealPays') : t('feeTooltipDelegatePays');
        }
        if (proxyPlan?.kind === KIND.multisig && multisigSigningMode === 'delegate') {
            return t('feeTooltipDelegateViaReal');
        }
        if (
            (proxyPlan?.kind === 'real_with_delegates' || proxyPlan?.kind === 'regular_proxy_options') &&
            realDelegateEnabled &&
            selectedMultisigDelegateEntry
        ) {
            return t('feeTooltipMultisigDelegate');
        }
        if (
            (proxyPlan?.kind === 'real_with_delegates' || proxyPlan?.kind === 'regular_proxy_options') &&
            realDelegateEnabled
        ) {
            return t('feeTooltipDelegateViaReal');
        }
        if (
            (proxyPlan?.kind === 'delegate_for_reals' || proxyPlan?.kind === 'regular_proxy_options') &&
            delegateForRealEnabled
        ) {
            return t('feeTooltipDelegateViaReal');
        }
        return t('feeTooltipDefault');
    }, [
        proxyPlan?.kind,
        selectedPureProxy?.realPaysFee,
        realDelegateEnabled,
        selectedMultisigDelegateEntry,
        multisigSigningMode,
        delegateForRealEnabled,
    ]);

    return { ...costs, feeUnavailable, feeTooltipText };
}
