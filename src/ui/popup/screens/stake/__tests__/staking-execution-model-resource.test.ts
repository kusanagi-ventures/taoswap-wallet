import { describe, expect, it } from 'vitest';
import type { StakingExecutionModel } from '../../../../../domain/staking-proxy-routes';
import {
    resolveCurrentStakingExecutionResource,
    stakingExecutionQueriesEqual,
    toStakingExecutionModelRequest,
    type StakingExecutionModelQuery,
    type StakingExecutionModelResource,
} from '../stakingExecutionModelResource';

const BASE_QUERY: StakingExecutionModelQuery = {
    operation: 'swap',
    selectedNetuid: 1,
    destinationNetuid: 2,
    unstakeAll: false,
    usesMoveStake: false,
    allPositions: false,
    selectedAccountAddress: '5Alice',
    selectedExecutionRouteId: 'route-a',
    proxyRelationshipsFingerprint: 'relationships-a',
};

const MODEL = { effectiveExecution: { kind: 'proxy' } } as unknown as StakingExecutionModel;

describe('staking execution model resource', () => {
    it('reuses a ready model only for the exact current query', () => {
        const ready: StakingExecutionModelResource = { status: 'ready', query: BASE_QUERY, model: MODEL };

        expect(resolveCurrentStakingExecutionResource(ready, BASE_QUERY)).toBe(ready);
    });

    it('immediately hides a model that belongs to a previous account or route', () => {
        const ready: StakingExecutionModelResource = { status: 'ready', query: BASE_QUERY, model: MODEL };
        const currentQuery = {
            ...BASE_QUERY,
            selectedAccountAddress: '5Bob',
            selectedExecutionRouteId: undefined,
        };

        expect(resolveCurrentStakingExecutionResource(ready, currentQuery)).toEqual({
            status: 'loading',
            query: currentQuery,
        });
    });

    it('treats proxy relationship changes as a new query', () => {
        expect(
            stakingExecutionQueriesEqual(BASE_QUERY, {
                ...BASE_QUERY,
                proxyRelationshipsFingerprint: 'relationships-b',
            }),
        ).toBe(false);
    });

    it.each([
        ['operation', { operation: 'stake' as const }],
        ['selected subnet', { selectedNetuid: 3 }],
        ['destination subnet', { destinationNetuid: 4 }],
        ['unstake all', { unstakeAll: true }],
        ['move stake capability', { usesMoveStake: true }],
        ['all positions', { allPositions: true }],
        ['account', { selectedAccountAddress: '5Bob' }],
        ['route', { selectedExecutionRouteId: 'route-b' }],
    ])('treats a changed %s as a new query', (_field, patch) => {
        expect(stakingExecutionQueriesEqual(BASE_QUERY, { ...BASE_QUERY, ...patch })).toBe(false);
    });

    it('omits the local relationship fingerprint from the background request', () => {
        expect(toStakingExecutionModelRequest(BASE_QUERY)).toEqual({
            operation: BASE_QUERY.operation,
            selectedNetuid: BASE_QUERY.selectedNetuid,
            destinationNetuid: BASE_QUERY.destinationNetuid,
            unstakeAll: BASE_QUERY.unstakeAll,
            usesMoveStake: BASE_QUERY.usesMoveStake,
            allPositions: BASE_QUERY.allPositions,
            selectedAccountAddress: BASE_QUERY.selectedAccountAddress,
            selectedExecutionRouteId: BASE_QUERY.selectedExecutionRouteId,
        });
    });
});
