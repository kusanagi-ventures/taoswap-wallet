import {
    effectiveAllowPartial,
    getStakingRouteCapabilities,
    type StakingChainCall,
    type StakingRoute,
} from '../../../../shared/staking-transaction-routes';

export interface StakingConfirmDetailsItem {
    label: string;
    value: string;
    copyValue?: string;
    mono?: boolean;
    badge?: string;
}

export interface StakingConfirmDetailsGroup {
    title: string;
    items: StakingConfirmDetailsItem[];
}

export interface StakingConfirmDetailsInput {
    groups: StakingConfirmDetailsGroup[];
}

interface OperationDetailsRelayInput {
    label: string;
    relayValue: string;
    effectiveRelayActive: boolean;
    relayMode: string;
    relayAccountDetail: { label: string; address: string } | null;
}

export interface StakingConfirmRoutePresentation {
    chainCall: StakingChainCall | null;
    showPricing: boolean;
    showAllowPartial: boolean;
    allowPartial: boolean;
}

export function resolveStakingConfirmRoutePresentation(
    route: StakingRoute,
    allowPartial: boolean,
): StakingConfirmRoutePresentation {
    const capabilities = getStakingRouteCapabilities(route);
    return {
        chainCall: capabilities.chainCall,
        showPricing: capabilities.supportsLimitPrice,
        showAllowPartial: capabilities.supportsAllowPartial,
        allowPartial: effectiveAllowPartial(route, allowPartial),
    };
}

export function buildStakingConfirmDetailsViewModel(input: StakingConfirmDetailsInput): StakingConfirmDetailsGroup[] {
    return input.groups.filter((group) => group.items.length > 0);
}

export function buildOperationDetailsRelayItem(input: OperationDetailsRelayInput): StakingConfirmDetailsItem {
    if (input.effectiveRelayActive && input.relayMode === 'personal' && input.relayAccountDetail) {
        return {
            label: input.label,
            value: input.relayAccountDetail.label,
            copyValue: input.relayAccountDetail.address,
        };
    }

    return {
        label: input.label,
        value: input.relayValue,
    };
}
