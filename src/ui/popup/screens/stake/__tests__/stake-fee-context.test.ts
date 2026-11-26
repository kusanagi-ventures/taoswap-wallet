// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildStakingRelayMessageFields } from '../stake-fee-context';
import { minimalProxyRoute } from './staking-action-proxy-fixtures';

describe('buildStakingRelayMessageFields', () => {
    const baseSnapshot = {
        state: {
            source: { kind: 'freeTao' as const },
            dest: { kind: 'netuid' as const, netuid: 1 },
            entryIntent: 'stake' as const,
            mevShield: true,
            relayEnabled: true,
            relayMode: 'personal' as const,
            compensateRelayFee: true,
            personalRelayAddress: '5Relay',
            feeStr: '',
            wrapperFeeStr: '',
        },
        stakingAccountAddress: '5Alice',
        executionSignerAddress: '5Alice',
        selectedExecutionRoute: undefined,
        alphaFeeAvailable: false,
        data: { innerFeeEstimateRao: null, wrapperFeeEstimateRao: null },
    };

    it('direct personal relay with compensateRelayFee includes full relay flags', () => {
        expect(buildStakingRelayMessageFields(baseSnapshot)).toEqual({
            useRelay: true,
            relayAddress: '5Relay',
            compensateRelayFee: true,
        });
    });

    it('via proxy blocks relay entirely regardless of personal relay state', () => {
        const route = minimalProxyRoute({
            stakingAccountAddress: '5Alice',
            executionSignerAddress: '5Delegate',
            delay: 0,
            realPaysFee: false,
        });
        expect(
            buildStakingRelayMessageFields({
                ...baseSnapshot,
                selectedExecutionRoute: route,
            }),
        ).toEqual({ useRelay: false });
    });

    it('gates mev and relay off on root subnet stake', () => {
        expect(
            buildStakingRelayMessageFields({
                ...baseSnapshot,
                state: { ...baseSnapshot.state, dest: { kind: 'netuid' as const, netuid: 0 } },
            }),
        ).toEqual({ useRelay: false });
    });
});
