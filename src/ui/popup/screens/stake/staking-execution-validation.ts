import type { StakingExecutionKind } from './stakeReducer';

export function resolveStakingExecutionSelectionError(params: {
    modelUnavailableReason: string | null;
    executionKind: StakingExecutionKind;
    proxyRequired?: boolean;
    hasProxyRoute: boolean;
    hasActOnBehalfRoute: boolean;
    selectDelegateRequired: string;
    selectProxiedAccountRequired: string;
}): string | null {
    if (params.modelUnavailableReason) return params.modelUnavailableReason;
    if ((params.executionKind === 'proxy' || params.proxyRequired) && !params.hasProxyRoute) {
        return params.selectDelegateRequired;
    }
    if (params.executionKind === 'act_on_behalf' && !params.hasActOnBehalfRoute) {
        return params.selectProxiedAccountRequired;
    }
    return null;
}
