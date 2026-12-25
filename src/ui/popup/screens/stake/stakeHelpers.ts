/**
 * Pure helper functions for stake position aggregation.
 * Eliminates repeated positions.filter().reduce() across StakeAction.
 */
import type { StakingAccountCandidate } from '../../../../domain/staking-proxy-routes';
import type { StakingOperation } from './stakeSides';
import type { StakePositionEntry, VaultAccountPublicInfo } from '../../../../shared/types';
import { isSoftware } from '../../../../shared/types';
import { FEE_RESERVE_FALLBACK_RAO, POOL_FEE_SCALE, RAO_PER_TAO } from '../../../../shared/constants';

/** Max stake input after payer-aware fee reserve on the staking account. */
export function computeMaxStakeInputRao(
    balanceRao: string,
    stakingAccountAddress: string | null | undefined,
    feeReserveAllocation: Record<string, bigint>,
): bigint {
    const balance = BigInt(balanceRao);
    const reserve =
        stakingAccountAddress && feeReserveAllocation[stakingAccountAddress] != null
            ? feeReserveAllocation[stakingAccountAddress]!
            : BigInt(FEE_RESERVE_FALLBACK_RAO);
    return balance > reserve ? balance - reserve : 0n;
}

/** Total alpha staked on a subnet across all validators. */
export function getStakeForNetuid(netuid: number | null, positions: StakePositionEntry[]): number {
    if (netuid === null) return 0;
    return positions.filter((p) => p.netuid === netuid).reduce((sum, p) => sum + p.alphaAmount, 0);
}

/** Alpha staked on a specific (netuid, hotkey) pair. */
export function getStakeForHotkey(netuid: number | null, hotkey: string, positions: StakePositionEntry[]): number {
    if (netuid === null || !hotkey) return 0;
    return positions
        .filter((p) => p.netuid === netuid && p.hotkey === hotkey)
        .reduce((sum, p) => sum + p.alphaAmount, 0);
}

/**
 * Whether an operation refuses a position that sits below the chain's minimum stake.
 *
 * Only a swap does. Subtensor waives the minimum on a sell that empties the position, so the
 * wallet warns there rather than blocking, and a transfer answers to a lower bound of its own.
 * The CTA and the source picker both read this, so neither can offer what the other refuses.
 */
export function operationRefusesDustPosition(operation: StakingOperation): boolean {
    return operation === 'swap';
}

/**
 * Whether a position's TAO equivalent is below the chain's minimum stake threshold.
 *
 * A holding the wallet could not price is never dust. The minimum is a TAO amount — Subtensor
 * declares it as `TaoBalance` and compares it against TAO on every path that enforces it — so
 * measuring alpha against it compares two different quantities and can hide a holding of any
 * worth. Without a price there is nothing to measure, and a wallet errs by showing.
 */
export function isDustPosition(position: StakePositionEntry, minStakeRao: string | null): boolean {
    if (minStakeRao === null || position.taoValue === null) return false;
    return position.taoValue < Number(minStakeRao) / RAO_PER_TAO;
}

/**
 * The least TAO the runtime takes for an order. A purchase pays its fee first, a swap must pass the minimum, not meet
 * it, and a position sold whole only has to return enough for its fee to sell for a rao. Null when nothing is asked: a
 * stake that stays on its subnet, a transfer, a whole stake on root.
 */
export function leastOrderRao(
    order: { operation: StakingOperation; staysOnSubnet: boolean; sellsWhole: boolean },
    minStakeRao: string | null,
    feeRate: number,
): bigint | null {
    if (minStakeRao === null || order.operation === 'transfer' || order.staysOnSubnet) return null;
    if (order.sellsWhole) return feeRate > 0 ? POOL_FEE_SCALE / BigInt(feeRate) + 1n : null;
    const minimum = BigInt(minStakeRao);
    if (order.operation === 'stake') return minimum + (minimum * BigInt(feeRate)) / POOL_FEE_SCALE;
    return order.operation === 'swap' ? minimum + 1n : minimum;
}

export function getEligibleStakePositionsForNetuid(
    positions: StakePositionEntry[],
    netuid: number | null,
    minStakeRao: string | null,
    excludeHotkey?: string,
): StakePositionEntry[] {
    if (netuid === null) return [];
    return positions.filter(
        (p) => p.netuid === netuid && !isDustPosition(p, minStakeRao) && (!excludeHotkey || p.hotkey !== excludeHotkey),
    );
}

export function getEligiblePositionCountForNetuid(
    positions: StakePositionEntry[],
    netuid: number | null,
    minStakeRao: string | null,
    excludeHotkey?: string,
): number {
    return getEligibleStakePositionsForNetuid(positions, netuid, minStakeRao, excludeHotkey).length;
}

export function getEligibleStakeForNetuid(
    positions: StakePositionEntry[],
    netuid: number | null,
    minStakeRao: string | null,
    excludeHotkey?: string,
): number {
    return getEligibleStakePositionsForNetuid(positions, netuid, minStakeRao, excludeHotkey).reduce(
        (sum, p) => sum + p.alphaAmount,
        0,
    );
}

/** Build batch entries for multi-validator unstake/swap. Excludes dust positions. */
export function buildBatchEntries(
    positions: StakePositionEntry[],
    netuid: number,
    minStakeRao: string | null,
    excludeHotkey?: string,
): Array<{ hotkey: string; amountRao: string }> {
    return getEligibleStakePositionsForNetuid(positions, netuid, minStakeRao, excludeHotkey).map((p) => ({
        hotkey: p.hotkey,
        amountRao: p.alphaAmountRao,
    }));
}

export function findFallbackSoftwareStakingCandidate(params: {
    candidates: readonly StakingAccountCandidate[];
    selectedAccount: VaultAccountPublicInfo | null;
}): VaultAccountPublicInfo | null {
    const { candidates, selectedAccount } = params;
    const selectedCandidate = selectedAccount
        ? candidates.find((candidate) => candidate.account.address === selectedAccount.address)
        : undefined;
    const needsFallback = !selectedAccount || !selectedCandidate || selectedCandidate.status === 'disabled';
    if (!needsFallback) return null;

    return (
        candidates.find((candidate) => candidate.status === 'selectable' && isSoftware(candidate.account))?.account ??
        null
    );
}
