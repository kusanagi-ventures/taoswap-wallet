import type { StakingExecutionModel } from '../../../../domain/staking-proxy-routes';
import type { StakingOperation } from './stakeSides';

export interface StakingExecutionModelQuery {
    operation: StakingOperation;
    selectedNetuid: number | null;
    destinationNetuid: number | null;
    unstakeAll: boolean;
    usesMoveStake: boolean;
    allPositions: boolean;
    selectedAccountAddress: string;
    selectedExecutionRouteId: string | undefined;
    proxyRelationshipsFingerprint: string;
}

export type StakingExecutionModelResource =
    | { status: 'idle' }
    | { status: 'loading'; query: StakingExecutionModelQuery }
    | { status: 'ready'; query: StakingExecutionModelQuery; model: StakingExecutionModel }
    | { status: 'error'; query: StakingExecutionModelQuery };

export const IDLE_STAKING_EXECUTION_MODEL_RESOURCE: StakingExecutionModelResource = { status: 'idle' };

export function stakingExecutionQueriesEqual(
    left: StakingExecutionModelQuery,
    right: StakingExecutionModelQuery,
): boolean {
    return (
        left.operation === right.operation &&
        left.selectedNetuid === right.selectedNetuid &&
        left.destinationNetuid === right.destinationNetuid &&
        left.unstakeAll === right.unstakeAll &&
        left.usesMoveStake === right.usesMoveStake &&
        left.allPositions === right.allPositions &&
        left.selectedAccountAddress === right.selectedAccountAddress &&
        left.selectedExecutionRouteId === right.selectedExecutionRouteId &&
        left.proxyRelationshipsFingerprint === right.proxyRelationshipsFingerprint
    );
}

export function resolveCurrentStakingExecutionResource(
    resource: StakingExecutionModelResource,
    query: StakingExecutionModelQuery,
): StakingExecutionModelResource {
    if (resource.status !== 'idle' && stakingExecutionQueriesEqual(resource.query, query)) return resource;
    return { status: 'loading', query };
}

export function toStakingExecutionModelRequest(query: StakingExecutionModelQuery) {
    return {
        operation: query.operation,
        selectedNetuid: query.selectedNetuid,
        destinationNetuid: query.destinationNetuid,
        unstakeAll: query.unstakeAll,
        usesMoveStake: query.usesMoveStake,
        allPositions: query.allPositions,
        selectedAccountAddress: query.selectedAccountAddress,
        selectedExecutionRouteId: query.selectedExecutionRouteId,
    };
}
