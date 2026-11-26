/**
 * Unit tests for useWizardNavigation hook.
 */
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { CallDecodeStatus } from '../../../../../shared/types';
import { renderHook, act } from '@testing-library/preact';
import { KIND } from '../../../../../shared/types';
import type { ProxySigningPlan, PureProxyEntry } from '../../../../../domain/proxy-signing-plan';
import { useWizardNavigation } from '../useWizardNavigation';
import { WizardStep } from '../types';

const EMPTY_PURE: PureProxyEntry[] = [];
const ONE_PURE: PureProxyEntry[] = [
    {
        controllerAddress: '5abc',
        proxyFor: { realAddress: '5xyz', proxyType: 'Any', delay: 0 },
        delay: 0,
        relationshipId: 'r1',
        realPaysFee: false,
    },
];

describe('useWizardNavigation', () => {
    it('direct plan: REVIEW → CONFIRM (no SIGN_AS step)', () => {
        const plan: ProxySigningPlan = { kind: KIND.direct, feePayerAddress: '5abc' };
        const { result } = renderHook(() => useWizardNavigation(plan, false, EMPTY_PURE, 'ok'));

        expect(result.current.steps).toEqual([WizardStep.REVIEW, WizardStep.CONFIRM]);
        expect(result.current.hasSignAsStep).toBe(false);
        expect(result.current.isBlocked).toBe(false);
        expect(result.current.isPlanPending).toBe(false);
        expect(result.current.step).toBe(WizardStep.REVIEW);
    });

    it('null plan: REVIEW only, blocked while the plan is pending', () => {
        const { result } = renderHook(() => useWizardNavigation(null, false, EMPTY_PURE, 'ok'));

        expect(result.current.steps).toEqual([WizardStep.REVIEW]);
        expect(result.current.hasSignAsStep).toBe(false);
        expect(result.current.isBlocked).toBe(true);
        expect(result.current.isPlanPending).toBe(true);
    });

    it('raw request: REVIEW → CONFIRM, never waits for a plan', () => {
        const { result } = renderHook(() => useWizardNavigation(null, true, EMPTY_PURE));

        expect(result.current.steps).toEqual([WizardStep.REVIEW, WizardStep.CONFIRM]);
        expect(result.current.hasSignAsStep).toBe(false);
        expect(result.current.isPlanPending).toBe(false);
    });

    it('raw request with an undecodable call: still not blocked', () => {
        const { result } = renderHook(() => useWizardNavigation(null, true, EMPTY_PURE, 'pallet_unknown'));

        expect(result.current.isBlocked).toBe(false);
    });

    it.each<CallDecodeStatus | undefined>([
        undefined,
        'pallet_unknown',
        'method_unknown',
        'args_failed',
        'metadata_missing',
    ])('undecodable call (%s): blocked at REVIEW rather than pending', (status) => {
        const { result } = renderHook(() => useWizardNavigation(null, false, EMPTY_PURE, status));

        expect(result.current.steps).toEqual([WizardStep.REVIEW]);
        expect(result.current.isBlocked).toBe(true);
        expect(result.current.isPlanPending).toBe(false);
    });

    it('multisig plan: REVIEW → SIGN_AS → CONFIRM', () => {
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
        const { result } = renderHook(() => useWizardNavigation(plan, false, EMPTY_PURE, 'ok'));

        expect(result.current.steps).toEqual([WizardStep.REVIEW, WizardStep.SIGN_AS, WizardStep.CONFIRM]);
        expect(result.current.hasSignAsStep).toBe(true);
        expect(result.current.isBlocked).toBe(false);
    });

    it('pure plan: always includes SIGN_AS step', () => {
        const plan = {
            kind: KIND.pure,
            feePayerAddress: '5ctrl',
            controllerAddress: '5ctrl',
            proxyFor: { realAddress: '5pure', proxyType: 'Any', delay: 0 },
            proxyDelay: 0,
            eligiblePureProxies: ONE_PURE,
        } as ProxySigningPlan;
        const { result } = renderHook(() => useWizardNavigation(plan, false, ONE_PURE, 'ok'));

        expect(result.current.steps).toEqual([WizardStep.REVIEW, WizardStep.SIGN_AS, WizardStep.CONFIRM]);
        expect(result.current.hasSignAsStep).toBe(true);
    });

    it('delegate_for_reals plan: includes SIGN_AS step', () => {
        const plan = {
            kind: 'delegate_for_reals',
            feePayerAddress: '5del',
            proxiedAccounts: [],
            bestProxied: { realAddress: '5real', proxyType: 'Any', delay: 0 },
        } as ProxySigningPlan;
        const { result } = renderHook(() => useWizardNavigation(plan, false, EMPTY_PURE, 'ok'));

        expect(result.current.steps).toEqual([WizardStep.REVIEW, WizardStep.SIGN_AS, WizardStep.CONFIRM]);
        expect(result.current.hasSignAsStep).toBe(true);
    });

    it('regular_proxy_options plan: includes SIGN_AS step', () => {
        const plan = {
            kind: 'regular_proxy_options',
            feePayerAddress: '5real',
            executeViaDelegate: { bestDelegate: null, allDelegates: [], multisigDelegates: [] },
            actOnBehalf: { proxiedAccounts: [], bestProxied: null },
        } as ProxySigningPlan;
        const { result } = renderHook(() => useWizardNavigation(plan, false, EMPTY_PURE, 'ok'));

        expect(result.current.steps).toEqual([WizardStep.REVIEW, WizardStep.SIGN_AS, WizardStep.CONFIRM]);
        expect(result.current.hasSignAsStep).toBe(true);
    });

    it('pure_incomplete: blocked, no SIGN_AS', () => {
        const plan = {
            kind: 'pure_incomplete',
            feePayerAddress: '5p',
            signingAddress: '5p',
            knownDelegates: ['5ext'],
        } as ProxySigningPlan;
        const { result } = renderHook(() => useWizardNavigation(plan, false, EMPTY_PURE, 'ok'));

        expect(result.current.steps).toEqual([WizardStep.REVIEW]);
        expect(result.current.hasSignAsStep).toBe(false);
        expect(result.current.isBlocked).toBe(true);
    });

    it('multisig_incomplete: blocked, no SIGN_AS', () => {
        const plan = {
            kind: 'multisig_incomplete',
            feePayerAddress: '5ms',
            multisigAddress: '5ms',
        } as ProxySigningPlan;
        const { result } = renderHook(() => useWizardNavigation(plan, false, EMPTY_PURE, 'ok'));

        expect(result.current.steps).toEqual([WizardStep.REVIEW]);
        expect(result.current.hasSignAsStep).toBe(false);
        expect(result.current.isBlocked).toBe(true);
    });

    it('goNext / goBack navigation', () => {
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
        const { result } = renderHook(() => useWizardNavigation(plan, false, EMPTY_PURE, 'ok'));

        expect(result.current.step).toBe(WizardStep.REVIEW);
        expect(result.current.stepIndex).toBe(0);

        act(() => result.current.goNext());
        expect(result.current.step).toBe(WizardStep.SIGN_AS);
        expect(result.current.stepIndex).toBe(1);

        act(() => result.current.goNext());
        expect(result.current.step).toBe(WizardStep.CONFIRM);
        expect(result.current.stepIndex).toBe(2);

        act(() => result.current.goNext());
        expect(result.current.step).toBe(WizardStep.CONFIRM);
        expect(result.current.stepIndex).toBe(2);

        act(() => result.current.goBack());
        expect(result.current.step).toBe(WizardStep.SIGN_AS);
        expect(result.current.stepIndex).toBe(1);

        act(() => result.current.goBack());
        expect(result.current.step).toBe(WizardStep.REVIEW);
        expect(result.current.stepIndex).toBe(0);

        act(() => result.current.goBack());
        expect(result.current.step).toBe(WizardStep.REVIEW);
        expect(result.current.stepIndex).toBe(0);
    });
});
