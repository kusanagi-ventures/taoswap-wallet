/**
 * Unit tests for the single staking-entry navigation policy.
 */
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { navDirection, screenStack } from '../navigate';
import { openStakingEntry } from '../staking-navigation';
import { stakingEntryIntentPrefill, stakingHotkeyPrefill, stakingNetuidPrefill } from '../store';

function resetState(): void {
    screenStack.value = ['home'];
    navDirection.value = 'none';
    stakingEntryIntentPrefill.value = null;
    stakingNetuidPrefill.value = null;
    stakingHotkeyPrefill.value = null;
}

describe('openStakingEntry', () => {
    beforeEach(resetState);

    it.each(['stake', 'unstake', 'swap', 'transfer'] as const)(
        'opens %s with preserved history and clears omitted position context',
        (operation) => {
            stakingNetuidPrefill.value = 42;
            stakingHotkeyPrefill.value = '5StaleHotkey';

            openStakingEntry({ operation, navigation: 'preserve-history' });

            expect(stakingEntryIntentPrefill.value).toBe(operation);
            expect(stakingNetuidPrefill.value).toBeNull();
            expect(stakingHotkeyPrefill.value).toBeNull();
            expect(screenStack.value).toEqual(['home', 'swap']);
            expect(navDirection.value).toBe('forward');
        },
    );

    it.each(['stake', 'unstake', 'swap', 'transfer'] as const)(
        'opens contextual %s with preserved history without losing position context',
        (operation) => {
            openStakingEntry({
                operation,
                netuid: 5,
                hotkey: '5PositionHotkey',
                navigation: 'preserve-history',
            });

            expect(stakingEntryIntentPrefill.value).toBe(operation);
            expect(stakingNetuidPrefill.value).toBe(5);
            expect(stakingHotkeyPrefill.value).toBe('5PositionHotkey');
            expect(screenStack.value).toEqual(['home', 'swap']);
            expect(navDirection.value).toBe('forward');
        },
    );

    it('opens the navbar entry without preserving history', () => {
        openStakingEntry({ operation: 'swap', navigation: 'replace-history' });

        expect(stakingEntryIntentPrefill.value).toBe('swap');
        expect(stakingNetuidPrefill.value).toBeNull();
        expect(stakingHotkeyPrefill.value).toBeNull();
        expect(screenStack.value).toEqual(['swap']);
        expect(navDirection.value).toBe('none');
    });
});
