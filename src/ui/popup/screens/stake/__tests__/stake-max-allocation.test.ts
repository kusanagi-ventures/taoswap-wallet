// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FEE_RESERVE_FALLBACK_RAO } from '../../../../../shared/constants';
import { computeFeeReserveAllocation } from '../../../../../domain/staking-fee-lines';
import { raoToTaoString } from '../../../../../shared/utils';
import { computeMaxStakeInputRao } from '../stakeHelpers';

const STAKING = '5Staking';

describe('stake Max allocation', () => {
    it('subtracts payer-aware reserve from staking balance', () => {
        const balanceRao = '5000000000';
        const allocation = computeFeeReserveAllocation({
            operation: 'stake',
            innerFeeRao: '250000000',
            wrapperFeeRao: null,
            mevShield: false,
            relayEnabled: false,
            relayMode: 'external',
            compensateRelayFee: false,
            viaProxy: false,
            proxyDelay: 0,
            realPaysFee: false,
            stakingAccountAddress: STAKING,
            executionSignerAddress: STAKING,
        });

        expect(allocation[STAKING]).toBe(250000000n);
        expect(computeMaxStakeInputRao(balanceRao, STAKING, allocation)).toBe(4750000000n);
        expect(raoToTaoString(computeMaxStakeInputRao(balanceRao, STAKING, allocation))).toBe('4.75');
    });

    it('uses fallback reserve when allocation missing staking entry', () => {
        const balanceRao = '3000000000';
        const available = computeMaxStakeInputRao(balanceRao, STAKING, {});
        expect(available).toBe(BigInt(balanceRao) - BigInt(FEE_RESERVE_FALLBACK_RAO));
    });

    it('returns 0 when balance is 0 so Max can clear the input', () => {
        expect(computeMaxStakeInputRao('0', STAKING, {})).toBe(0n);
        expect(raoToTaoString(0n)).toBe('0');
    });
});
