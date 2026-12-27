import { useMemo, useRef, useState } from 'preact/hooks';
import { KIND } from '../../../../shared/types';
import type { CallDecodeStatus } from '../../../../shared/types';
import type { ProxySigningPlan, PureProxyEntry } from '../../../../domain/proxy-signing-plan';
import { WizardStep } from './types';

export function useWizardNavigation(
    proxyPlan: ProxySigningPlan | null,
    isRaw: boolean,
    eligiblePureProxies: PureProxyEntry[],
    callDecodeStatus?: CallDecodeStatus,
) {
    const [stepIndex, setStepIndex] = useState(0);

    const { steps, hasSignAsStep, isBlocked, isPlanPending } = useMemo(() => {
        const decodeBlocked = !isRaw && callDecodeStatus !== 'ok';
        // The backend always attaches a plan to a decoded payload, so a missing one means the
        // signing options are still being computed. Treating that as a direct sign would hide
        // every proxy route the request actually has.
        const planPending = !isRaw && callDecodeStatus === 'ok' && !proxyPlan;
        const blocked =
            decodeBlocked ||
            planPending ||
            proxyPlan?.kind === 'pure_incomplete' ||
            proxyPlan?.kind === 'multisig_incomplete';

        if (blocked) {
            return {
                steps: [WizardStep.REVIEW],
                hasSignAsStep: false,
                isBlocked: true,
                isPlanPending: planPending,
                isDirect: false,
            };
        }

        let needsSignAs = false;
        if (proxyPlan) {
            if (proxyPlan.kind === KIND.multisig) needsSignAs = true;
            if (proxyPlan.kind === KIND.pure) needsSignAs = true;
            if (proxyPlan.kind === 'pure_via_multisig') needsSignAs = true;
            if (proxyPlan.kind === 'regular_proxy_options') needsSignAs = true;
            if (proxyPlan.kind === 'real_with_delegates') needsSignAs = true;
            if (proxyPlan.kind === 'delegate_for_reals') needsSignAs = true;
        }

        const s: WizardStep[] = [WizardStep.REVIEW];
        if (needsSignAs) s.push(WizardStep.SIGN_AS);
        s.push(WizardStep.CONFIRM);

        const isDirect = !needsSignAs && !blocked;

        return { steps: s, hasSignAsStep: needsSignAs, isBlocked: false, isPlanPending: false, isDirect };
    }, [proxyPlan, isRaw, eligiblePureProxies.length, callDecodeStatus]);

    const hadSignAsStep = useRef(false);
    if (hasSignAsStep) hadSignAsStep.current = true;

    const clampedIndex = Math.min(stepIndex, steps.length - 1);
    const step = steps[clampedIndex];

    const goNext = () => {
        setStepIndex((i) => Math.min(i + 1, steps.length - 1));
    };

    const goBack = () => {
        setStepIndex(Math.max(clampedIndex - 1, 0));
    };

    return {
        step,
        steps,
        stepIndex: clampedIndex,
        totalSteps: steps.length,
        goNext,
        goBack,
        hasSignAsStep,
        isBlocked,
        isPlanPending,
        // Its steps stay apart once there was a pick to make: merged, it would put an approval under the finger.
        isDirect: !hasSignAsStep && !isBlocked && !hadSignAsStep.current,
    };
}
