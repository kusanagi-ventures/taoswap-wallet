import type { AccountHoldings } from './types';

/**
 * All an account holds. Null without its free TAO or its stake, since a smaller figure would pass for the whole; any
 * other part that could not be read is left out, its own line saying so.
 */
export function accountTotalTao({ available, reserved, staked, rewards, lending }: AccountHoldings): number | null {
    if (available === null || staked === null) return null;
    const lent = (lending ?? []).reduce((sum, { taoValue }) => sum + (taoValue ?? 0), 0);
    return available + (reserved ?? 0) + staked + (rewards ?? 0) + lent;
}
