import { lendingValueTao } from './lending';
import type { AccountHoldings } from './types';

/**
 * All an account holds. Null without its free TAO, its stake or its lending positions, since a smaller figure would pass
 * for the whole; any other part that could not be read is left out, its own line saying so.
 */
export function accountTotalTao({ available, reserved, staked, rewards, lending }: AccountHoldings): number | null {
    const lent = lendingValueTao(lending);
    if (available === null || staked === null || lent === null) return null;
    return available + (reserved ?? 0) + staked + (rewards ?? 0) + lent;
}
