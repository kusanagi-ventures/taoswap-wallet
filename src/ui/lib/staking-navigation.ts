import type { StakingRouteOperation } from '../../shared/staking-transaction-routes';
import { push, switchTab } from './navigate';
import { stakingEntryIntentPrefill, stakingHotkeyPrefill, stakingNetuidPrefill } from './store';

export type StakingEntryNavigation = 'preserve-history' | 'replace-history';

export interface StakingEntryOptions {
    operation: StakingRouteOperation;
    netuid?: number | null;
    hotkey?: string | null;
    navigation: StakingEntryNavigation;
}

/** Apply staking-entry context before opening the operation's canonical screen. */
export function openStakingEntry({ operation, netuid = null, hotkey = null, navigation }: StakingEntryOptions): void {
    stakingEntryIntentPrefill.value = operation;
    stakingNetuidPrefill.value = netuid;
    stakingHotkeyPrefill.value = hotkey;
    if (navigation === 'replace-history') {
        switchTab('swap');
        return;
    }
    push('swap');
}
