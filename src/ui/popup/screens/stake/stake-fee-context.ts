import { resolveStakingMevRelayFlags } from '../../../../domain/relay-policy';
import { isEffectiveMevShield } from '../../../../domain/mev-policy';
import type { StakingRoute } from '../../../../shared/staking-transaction-routes';
import {
    type StakingFeeContext,
    type StakingMevRelayFlags,
    type StakingRelayMode,
} from '../../../../domain/staking-fee-lines';
import type { StakingProxyRoute } from '../../../../domain/staking-proxy-routes';
import type { StakeData } from './useStakeData';
import type { StakeWizardState } from './stakeReducer';
import { getSelectedNetuid, operationFromSides, routeDestNetuid } from './stakeSides';

export interface StakingFeeWizardSnapshot {
    state: Pick<
        StakeWizardState,
        | 'source'
        | 'dest'
        | 'entryIntent'
        | 'mevShield'
        | 'relayEnabled'
        | 'relayMode'
        | 'compensateRelayFee'
        | 'personalRelayAddress'
        | 'feeStr'
        | 'wrapperFeeStr'
    >;
    stakingAccountAddress: string;
    executionSignerAddress: string;
    selectedExecutionRoute: StakingProxyRoute | undefined;
    alphaFeeAvailable: boolean;
    data: Pick<StakeData, 'innerFeeEstimateRao' | 'wrapperFeeEstimateRao'>;
    confirmAmountRao?: string | null;
    priceImpact?: string | null;
    destPriceImpact?: string | null;
}

function stakingRouteFromSnapshot(snapshot: StakingFeeWizardSnapshot): StakingRoute {
    const operation = operationFromSides(snapshot.state.source, snapshot.state.dest, snapshot.state.entryIntent);
    return {
        operation,
        selectedNetuid: getSelectedNetuid(snapshot.state.source, snapshot.state.dest, operation),
        destinationNetuid: routeDestNetuid(snapshot.state.source, snapshot.state.dest),
    };
}

export function buildStakingFeeContext(
    snapshot: StakingFeeWizardSnapshot,
    phase: 'form' | 'confirm',
): StakingFeeContext {
    const viaProxy = Boolean(snapshot.selectedExecutionRoute);
    const route = stakingRouteFromSnapshot(snapshot);
    return {
        operation: route.operation,
        innerFeeRao: phase === 'confirm' ? snapshot.state.feeStr : (snapshot.data.innerFeeEstimateRao ?? null),
        wrapperFeeRao:
            phase === 'confirm' ? snapshot.state.wrapperFeeStr : (snapshot.data.wrapperFeeEstimateRao ?? null),
        mevShield: isEffectiveMevShield(snapshot.state.mevShield, route),
        relayEnabled: snapshot.state.relayEnabled,
        relayMode: snapshot.state.relayMode as StakingRelayMode,
        compensateRelayFee: snapshot.state.compensateRelayFee,
        viaProxy,
        proxyDelay: snapshot.selectedExecutionRoute?.delay ?? 0,
        realPaysFee: snapshot.selectedExecutionRoute?.realPaysFee ?? false,
        stakingAccountAddress: snapshot.stakingAccountAddress,
        executionSignerAddress: snapshot.executionSignerAddress,
        personalRelayAddress: snapshot.state.personalRelayAddress,
        alphaFeeAvailable: snapshot.alphaFeeAvailable,
        confirmAmountRao: snapshot.confirmAmountRao,
        priceImpact: snapshot.priceImpact,
        destPriceImpact: snapshot.destPriceImpact,
    };
}

export function buildStakingRelayMessageFields(snapshot: StakingFeeWizardSnapshot): StakingMevRelayFlags {
    return resolveStakingMevRelayFlags(buildStakingFeeContext(snapshot, 'form'));
}
