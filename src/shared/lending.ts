/**
 * The calls of the chain's Lending pallet that move a holder's position, and the amounts they carry: one call mixes
 * TAO and alpha. Root's setters are left out.
 */
import type { LendingPosition } from './types';

/** A short, a long bought with borrowed TAO, or TAO borrowed against alpha. */
export type LendingSide = 'short' | 'long' | 'borrow';

/** The pallet's section in a decoded call. */
export const LENDING_SECTION = 'lending';

/** Each amount by the runtime's argument name, with its unit and what the signer reads it as. */
export const LENDING_AMOUNTS = {
    collateral: { unit: 'TAO', label: 'approval:sign.lendingCollateral' },
    collateral_alpha: { unit: 'Alpha', label: 'approval:sign.lendingCollateral' },
    q: { unit: 'Alpha', label: 'approval:sign.lendingAlphaBorrowed' },
    lifted_tao: { unit: 'TAO', label: 'approval:sign.lendingTaoBorrowed' },
    min_tao_out: { unit: 'TAO', label: 'approval:sign.lendingMinTaoOut' },
    min_alpha_out: { unit: 'Alpha', label: 'approval:sign.lendingMinAlphaOut' },
    max_tao_in: { unit: 'TAO', label: 'approval:sign.lendingMaxTaoIn' },
} as const;

export type LendingAmountName = keyof typeof LENDING_AMOUNTS;

/** Every argument beside the subnet: a runtime that changes them leaves the call to the generic card. */
export interface LendingCall {
    side: LendingSide;
    opens: boolean;
    /** The collateral of an open comes first. */
    amounts: readonly LendingAmountName[];
    /** Its collateral sits on a hotkey the call names. */
    onHotkey: boolean;
}

export const LENDING_CALLS = {
    openShort: { side: 'short', opens: true, amounts: ['collateral', 'q', 'min_tao_out'], onHotkey: false },
    openShortWithRootStake: { side: 'short', opens: true, amounts: ['collateral', 'q', 'min_tao_out'], onHotkey: true },
    closeShort: { side: 'short', opens: false, amounts: ['max_tao_in'], onHotkey: false },
    openBuyLong: {
        side: 'long',
        opens: true,
        amounts: ['collateral_alpha', 'lifted_tao', 'min_alpha_out'],
        onHotkey: true,
    },
    closeBuyLong: { side: 'long', opens: false, amounts: [], onHotkey: false },
    openLong: { side: 'borrow', opens: true, amounts: ['collateral_alpha', 'lifted_tao'], onHotkey: true },
    closeLong: { side: 'borrow', opens: false, amounts: [], onHotkey: false },
} as const satisfies Record<string, LendingCall>;

export type LendingCallName = keyof typeof LENDING_CALLS;

export function isLendingCallName(name: string): name is LendingCallName {
    return Object.hasOwn(LENDING_CALLS, name);
}

/** Whether there are positions to show, or some that could not be read. */
export function mayHoldLending(positions: readonly LendingPosition[] | null | undefined): boolean {
    return positions === null || Boolean(positions?.length);
}

/** What the positions are worth together, null when they, or the price of one of them, could not be read. */
export function lendingValueTao(positions: readonly LendingPosition[] | null): number | null {
    if (!positions) return null;
    let total = 0;
    for (const { taoValue } of positions) {
        if (taoValue === null) return null;
        total += taoValue;
    }
    return total;
}

/**
 * What the positions add to an account's total: every value known, but for a short on root stake while that stake is
 * not, since its value is only a gain or a loss on it.
 */
export function lendingInTotal(positions: readonly LendingPosition[] | null, stakedTao: number | null): number {
    return (positions ?? []).reduce(
        (sum, { taoValue, rootBacked }) => (rootBacked && stakedTao === null ? sum : sum + (taoValue ?? 0)),
        0,
    );
}
