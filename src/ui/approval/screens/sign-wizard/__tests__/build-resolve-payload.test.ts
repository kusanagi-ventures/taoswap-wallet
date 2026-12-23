/**
 * Unit tests for buildResolvePayload pure function.
 */
import { describe, expect, it } from 'vitest';
import { KIND } from '../../../../../shared/types';
import type { ProxySigningPlan } from '../../../../../domain/proxy-signing-plan';
import type { WizardSelections } from '../types';
import { buildResolvePayload } from '../buildResolvePayload';

function emptySelections(overrides?: Partial<WizardSelections>): WizardSelections {
    return {
        selectedPureProxy: null,
        selectedSignatory: null,
        multisigSigningMode: 'signatory',
        selectedMultisigProxy: null,
        selectedMultisigPureProxy: null,
        selectedMultisigDelegate: null,
        realDelegateEnabled: false,
        selectedRealDelegate: null,
        selectedMultisigDelegateEntry: null,
        selectedMultisigDelegateSignatory: null,
        delegateForRealEnabled: false,
        selectedProxiedAccount: null,
        ...overrides,
    };
}

describe('buildResolvePayload', () => {
    it('returns only requestId when no proxy plan', () => {
        const result = buildResolvePayload('req1', null, emptySelections());
        expect(result).toEqual({ requestId: 'req1' });
    });

    it('direct plan: returns only requestId', () => {
        const plan: ProxySigningPlan = { kind: KIND.direct, feePayerAddress: '5abc' };
        const result = buildResolvePayload('req2', plan, emptySelections());
        expect(result).toEqual({ requestId: 'req2' });
    });

    it('pure plan: sets proxyFor from selectedPureProxy', () => {
        const plan = {
            kind: KIND.pure,
            feePayerAddress: '5ctrl',
            controllerAddress: '5ctrl',
            proxyFor: { realAddress: '5pure', proxyType: 'Any', delay: 0 },
            proxyDelay: 0,
            eligiblePureProxies: [],
        } as ProxySigningPlan;
        const sel = emptySelections({
            selectedPureProxy: {
                controllerAddress: '5ctrl',
                proxyFor: { realAddress: '5pure', proxyType: 'Staking', delay: 5 },
                delay: 5,
                relationshipId: 'r1',
                realPaysFee: false,
            },
        });
        const result = buildResolvePayload('req3', plan, sel);
        expect(result).toEqual({
            requestId: 'req3',
            proxyFor: { realAddress: '5pure', proxyType: 'Staking', delay: 5 },
            delegateAddress: '5ctrl',
        });
    });

    it('pure plan: falls back to plan proxyFor when no selection', () => {
        const plan = {
            kind: KIND.pure,
            feePayerAddress: '5ctrl',
            controllerAddress: '5ctrl',
            proxyFor: { realAddress: '5pure', proxyType: 'Any', delay: 0 },
            proxyDelay: 0,
            eligiblePureProxies: [],
        } as ProxySigningPlan;
        const result = buildResolvePayload('req4', plan, emptySelections());
        expect(result).toEqual({
            requestId: 'req4',
            proxyFor: { realAddress: '5pure', proxyType: 'Any', delay: 0 },
            delegateAddress: '5ctrl',
        });
    });

    it('multisig signatory mode: sets signatoryAddress', () => {
        const plan = {
            kind: KIND.multisig,
            feePayerAddress: '5sig',
            multisigAddress: '5ms',
            signatoryAddress: '5sig',
            threshold: 2,
            allSignatories: ['5sig', '5sig2'],
            eligibleSignatories: [],
            proxies: [],
            pureProxies: [],
            ownDelegates: [],
            bestOwnDelegate: null,
        } as ProxySigningPlan;
        const sel = emptySelections({
            multisigSigningMode: 'signatory',
            selectedSignatory: {
                id: 's1',
                label: 'S1',
                address: '5sig2',
                createdAt: '',
                signer: { kind: KIND.software },
            } as any,
        });
        const result = buildResolvePayload('req5', plan, sel);
        expect(result).toEqual({
            requestId: 'req5',
            signatoryAddress: '5sig2',
        });
    });

    it('multisig delegate mode: sets proxyFor + delegateAddress, no signatoryAddress', () => {
        const plan = {
            kind: KIND.multisig,
            feePayerAddress: '5sig',
            multisigAddress: '5ms',
            signatoryAddress: '5sig',
            threshold: 2,
            allSignatories: ['5sig'],
            eligibleSignatories: [],
            proxies: [],
            pureProxies: [],
            ownDelegates: [],
            bestOwnDelegate: null,
        } as ProxySigningPlan;
        const sel = emptySelections({
            multisigSigningMode: 'delegate',
            selectedMultisigDelegate: {
                id: 'del1',
                kind: KIND.proxy,
                delegateAddress: '5del',
                realAddress: '5ms',
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            } as any,
        });
        const result = buildResolvePayload('req6', plan, sel);
        expect(result).toEqual({
            requestId: 'req6',
            proxyFor: { realAddress: '5ms', proxyType: 'Any', delay: 0 },
            delegateAddress: '5del',
        });
        expect(result.signatoryAddress).toBeUndefined();
    });

    it('multisig proxy mode: sets signatoryAddress + proxyFor', () => {
        const plan = {
            kind: KIND.multisig,
            feePayerAddress: '5sig',
            multisigAddress: '5ms',
            signatoryAddress: '5sig',
            threshold: 2,
            allSignatories: ['5sig'],
            eligibleSignatories: [],
            proxies: [],
            pureProxies: [],
            ownDelegates: [],
            bestOwnDelegate: null,
        } as ProxySigningPlan;
        const sel = emptySelections({
            multisigSigningMode: 'proxy',
            selectedMultisigProxy: {
                id: 'px1',
                kind: KIND.proxy,
                delegateAddress: '5ms',
                realAddress: '5real',
                proxyType: 'Staking',
                delay: 10,
                createdAt: '',
                realPaysFee: false,
            } as any,
        });
        const result = buildResolvePayload('req7', plan, sel);
        expect(result).toEqual({
            requestId: 'req7',
            signatoryAddress: '5sig',
            proxyFor: { realAddress: '5real', proxyType: 'Staking', delay: 10 },
        });
    });

    it('delegate_for_reals: sets proxyFor when enabled', () => {
        const plan = {
            kind: 'delegate_for_reals',
            feePayerAddress: '5del',
            proxiedAccounts: [],
            bestProxied: { realAddress: '5real', proxyType: 'Any', delay: 0 },
        } as ProxySigningPlan;
        const sel = emptySelections({
            delegateForRealEnabled: true,
            selectedProxiedAccount: {
                id: 'pa1',
                kind: KIND.proxy,
                delegateAddress: '5del',
                realAddress: '5real',
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            } as any,
        });
        const result = buildResolvePayload('req8', plan, sel);
        expect(result).toEqual({
            requestId: 'req8',
            proxyFor: { realAddress: '5real', proxyType: 'Any', delay: 0 },
        });
        expect(result.delegateAddress).toBeUndefined();
    });

    it('delegate_for_reals: no proxyFor when disabled', () => {
        const plan = {
            kind: 'delegate_for_reals',
            feePayerAddress: '5del',
            proxiedAccounts: [],
            bestProxied: { realAddress: '5real', proxyType: 'Any', delay: 0 },
        } as ProxySigningPlan;
        const result = buildResolvePayload('req9', plan, emptySelections());
        expect(result).toEqual({ requestId: 'req9' });
    });

    it('regular_proxy_options: act on behalf sets proxyFor when enabled', () => {
        const plan = {
            kind: 'regular_proxy_options',
            feePayerAddress: '5real',
            executeViaDelegate: { bestDelegate: null, allDelegates: [], multisigDelegates: [] },
            actOnBehalf: {
                proxiedAccounts: [],
                bestProxied: { realAddress: '5other', proxyType: 'Any', delay: 0 },
            },
        } as ProxySigningPlan;
        const sel = emptySelections({
            delegateForRealEnabled: true,
            selectedProxiedAccount: {
                id: 'pa1',
                kind: KIND.proxy,
                delegateAddress: '5real',
                realAddress: '5other',
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            } as any,
        });
        const result = buildResolvePayload('req-regular-behalf', plan, sel);
        expect(result).toEqual({
            requestId: 'req-regular-behalf',
            proxyFor: { realAddress: '5other', proxyType: 'Any', delay: 0 },
        });
    });

    it('regular_proxy_options: execute via delegate sets delegateAddress when enabled', () => {
        const plan = {
            kind: 'regular_proxy_options',
            feePayerAddress: '5real',
            executeViaDelegate: {
                bestDelegate: {
                    delegateAddress: '5del',
                    proxyFor: { realAddress: '5real', proxyType: 'Any', delay: 0 },
                    delay: 0,
                },
                allDelegates: [],
                multisigDelegates: [],
            },
            actOnBehalf: { proxiedAccounts: [], bestProxied: null },
        } as ProxySigningPlan;
        const sel = emptySelections({
            realDelegateEnabled: true,
            selectedRealDelegate: {
                id: 'rd1',
                kind: KIND.proxy,
                delegateAddress: '5del',
                realAddress: '5real',
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            } as any,
        });
        const result = buildResolvePayload('req-regular-exec', plan, sel);
        expect(result).toEqual({
            requestId: 'req-regular-exec',
            proxyFor: { realAddress: '5real', proxyType: 'Any', delay: 0 },
            delegateAddress: '5del',
        });
    });

    it('real_with_delegates: sets proxyFor + delegateAddress when enabled', () => {
        const plan = {
            kind: 'real_with_delegates',
            feePayerAddress: '5real',
            bestDelegate: {
                delegateAddress: '5del',
                proxyFor: { realAddress: '5real', proxyType: 'Any', delay: 0 },
                delay: 0,
            },
            allDelegates: [],
            multisigDelegates: [],
        } as ProxySigningPlan;
        const sel = emptySelections({
            realDelegateEnabled: true,
            selectedRealDelegate: {
                id: 'rd1',
                kind: KIND.proxy,
                delegateAddress: '5del',
                realAddress: '5real',
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            } as any,
        });
        const result = buildResolvePayload('req10', plan, sel);
        expect(result).toEqual({
            requestId: 'req10',
            proxyFor: { realAddress: '5real', proxyType: 'Any', delay: 0 },
            delegateAddress: '5del',
        });
    });

    it('real_with_delegates + multisig delegate: sets signatoryAddress, no delegateAddress', () => {
        const plan = {
            kind: 'real_with_delegates',
            feePayerAddress: '5real',
            bestDelegate: null,
            allDelegates: [],
            multisigDelegates: [],
        } as ProxySigningPlan;
        const sel = emptySelections({
            realDelegateEnabled: true,
            selectedRealDelegate: {
                id: 'rd1',
                kind: KIND.proxy,
                delegateAddress: '5ms',
                realAddress: '5real',
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            } as any,
            selectedMultisigDelegateSignatory: {
                id: 's1',
                label: 'Sig',
                address: '5sig',
                createdAt: '',
                signer: { kind: KIND.software },
            } as any,
        });
        const result = buildResolvePayload('req11', plan, sel);
        expect(result).toEqual({
            requestId: 'req11',
            proxyFor: { realAddress: '5real', proxyType: 'Any', delay: 0 },
            signatoryAddress: '5sig',
            delegateAddress: '5ms',
        });
    });

    it('real_with_delegates + regular delegate: sets delegateAddress, no signatoryAddress', () => {
        const plan = {
            kind: 'real_with_delegates',
            feePayerAddress: '5real',
            bestDelegate: {
                delegateAddress: '5del',
                proxyFor: { realAddress: '5real', proxyType: 'Any', delay: 0 },
                delay: 0,
            },
            allDelegates: [],
            multisigDelegates: [],
        } as ProxySigningPlan;
        const sel = emptySelections({
            realDelegateEnabled: true,
            selectedRealDelegate: {
                id: 'rd1',
                kind: KIND.proxy,
                delegateAddress: '5del',
                realAddress: '5real',
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            } as any,
            selectedMultisigDelegateSignatory: null,
        });
        const result = buildResolvePayload('req12', plan, sel);
        expect(result).toEqual({
            requestId: 'req12',
            proxyFor: { realAddress: '5real', proxyType: 'Any', delay: 0 },
            delegateAddress: '5del',
        });
        expect(result.signatoryAddress).toBeUndefined();
    });
});
