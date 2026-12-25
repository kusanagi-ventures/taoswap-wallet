import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { TransactionDescription } from '../../../../../shared/types';
import { setupI18nForTests } from '../../../../../i18n/test-setup';
import { getReviewHeading } from '../StepReview';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    i18n: { getUILanguage: () => 'en' },
});

beforeAll(async () => {
    await setupI18nForTests();
});

function stakingDescription(callName: string, label: string): TransactionDescription {
    return {
        transfer: null,
        staking: {
            callName,
            label,
            amountTao: '1',
            amountRao: '1000000000',
            hotkeyAddress: '5DZmXqC4MQB9kgJi5mJMtNfHY2vJTDwXGLgAhUcT6dfYsFqp',
            netuid: 18,
        },
        lending: [],
        mevShield: false,
        batchLabel: null,
    };
}

describe('getReviewHeading', () => {
    it.each([
        ['addStake', 'Confirm stake'],
        ['addStakeBurn', 'Confirm stake'],
        ['addStakeLimit', 'Confirm stake'],
        ['removeStake', 'Confirm unstake'],
        ['removeStakeLimit', 'Confirm unstake'],
        ['removeStakeFullLimit', 'Confirm unstake'],
        ['swapStake', 'Confirm swap'],
        ['swapStakeLimit', 'Confirm swap'],
        ['moveStake', 'Confirm move'],
        ['moveStakeLimit', 'Confirm move'],
        ['transferStake', 'Confirm transfer'],
    ] as const)('classifies %s from callName rather than display copy', (callName, expected) => {
        expect(getReviewHeading(stakingDescription(callName, 'Localized label'), false)).toBe(expected);
    });

    it.each(['recycleAlpha', 'burnAlpha'] as const)(
        'uses the neutral review heading for non-staking %s',
        (callName) => {
            expect(getReviewHeading(stakingDescription(callName, 'Localized label'), false)).toBe('Review transaction');
        },
    );
});
