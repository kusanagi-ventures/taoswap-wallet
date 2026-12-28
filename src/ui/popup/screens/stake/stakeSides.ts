import { ROOT_SUBNET } from '../../../../shared/constants';
import type { StakingFormOperation } from '../../../../shared/staking-transaction-routes';
import type { StakingWizardRouteInput } from './stakeLimitPrice';

/** Derived staking operation — same axis as StakingRoute.operation. */
export type StakingOperation = StakingFormOperation;

/**
 * One side of the unified From/To staking form.
 * `freeTao` is liquid Available TAO — not Root stake (netuid 0).
 * Committed sides are always concrete — never `netuid: null`.
 */
export type StakeSide = { kind: 'freeTao' } | { kind: 'netuid'; netuid: number };

export const FREE_TAO_SIDE: StakeSide = { kind: 'freeTao' };

export function netuidSide(netuid: number): StakeSide {
    return { kind: 'netuid', netuid };
}

export function deriveOperation(source: StakeSide, dest: StakeSide): StakingOperation | null {
    if (source.kind === 'freeTao' && dest.kind === 'netuid') return 'stake';
    if (source.kind === 'netuid' && dest.kind === 'freeTao') return 'unstake';
    if (source.kind === 'netuid' && dest.kind === 'netuid') return 'swap';
    return null;
}

/**
 * Resolve operation from concrete sides, falling back to entryIntent when sides are
 * under-specified (mount).
 */
export function operationFromSides(
    source: StakeSide,
    dest: StakeSide,
    entryIntent: StakingOperation | null,
): StakingOperation {
    if (
        entryIntent === 'transfer' &&
        ((source.kind === 'freeTao' && dest.kind === 'netuid') || (source.kind === 'netuid' && dest.kind === 'netuid'))
    ) {
        return 'transfer';
    }
    return deriveOperation(source, dest) ?? entryIntent ?? 'stake';
}

/** Whether the sticky preference requests all-position handling for this operation. */
export function isAllPositionsRequested(operation: StakingOperation, allPositions: boolean): boolean {
    return (operation === 'unstake' || operation === 'swap') && allPositions;
}

/** Effective batch mode — requires more than one eligible source position. */
export function isAllPositionsMode(
    operation: StakingOperation,
    allPositions: boolean,
    eligiblePositionCount: number,
): boolean {
    return isAllPositionsRequested(operation, allPositions) && eligiblePositionCount > 1;
}

export function getSourceNetuid(source: StakeSide): number | null {
    return source.kind === 'netuid' ? source.netuid : null;
}

export function getDestNetuid(dest: StakeSide): number | null {
    return dest.kind === 'netuid' ? dest.netuid : null;
}

/** Primary netuid for StakingRoute.selectedNetuid (stake=dest, unstake/swap=source). */
export function getSelectedNetuid(
    source: StakeSide,
    dest: StakeSide,
    operation: StakingOperation | null = deriveOperation(source, dest),
): number | null {
    if (operation === 'stake') return getDestNetuid(dest);
    if (operation === 'unstake' || operation === 'swap' || operation === 'transfer') return getSourceNetuid(source);
    return null;
}

/** Open-without-prefill / empty-portfolio default: Available TAO → Root. */
export function defaultStakeSides(): { source: StakeSide; dest: StakeSide } {
    return {
        source: FREE_TAO_SIDE,
        dest: netuidSide(ROOT_SUBNET.netuid),
    };
}

/** Default swap destination: Root (concrete; Root→Root is allowed moveStake). */
export function defaultSwapDest(): StakeSide {
    return netuidSide(ROOT_SUBNET.netuid);
}

export function stakeSidesEqual(a: StakeSide, b: StakeSide): boolean {
    if (a.kind !== b.kind) return false;
    if (a.kind === 'freeTao') return true;
    return a.netuid === (b as { kind: 'netuid'; netuid: number }).netuid;
}

/**
 * Mount sides from entry intent + optional netuid prefill.
 * Never returns an empty (null) netuid side.
 */
export function sidesFromPrefill(
    intent: StakingOperation,
    netuid: number | null | undefined,
): { source: StakeSide; dest: StakeSide } {
    if (intent === 'stake') {
        return {
            source: FREE_TAO_SIDE,
            dest: netuidSide(netuid ?? ROOT_SUBNET.netuid),
        };
    }
    if (intent === 'unstake') {
        if (netuid == null) return defaultStakeSides();
        return { source: netuidSide(netuid), dest: FREE_TAO_SIDE };
    }
    if (intent === 'transfer') {
        if (netuid == null) return defaultStakeSides();
        return { source: netuidSide(netuid), dest: netuidSide(netuid) };
    }
    // swap
    if (netuid == null) return defaultStakeSides();
    return { source: netuidSide(netuid), dest: defaultSwapDest() };
}

/**
 * Apply From/To token selection (wallet-native, not a 1:1 tao.app lite clone).
 * - freeTao↔freeTao collision → displace the other side with the previous value.
 * - same netuid on both sides → allowed (moveStake); no displace.
 */
export function applyStakeSideSelection(
    sides: { source: StakeSide; dest: StakeSide },
    which: 'source' | 'dest',
    next: StakeSide,
): { source: StakeSide; dest: StakeSide } {
    if (which === 'source' && stakeSidesEqual(sides.source, next)) return sides;
    if (which === 'dest' && stakeSidesEqual(sides.dest, next)) return sides;

    let source = sides.source;
    let dest = sides.dest;
    if (which === 'source') {
        const displaced = source;
        source = next;
        if (stakeSidesEqual(source, dest) && source.kind === 'freeTao') {
            dest = displaced;
        }
    } else {
        const displaced = dest;
        dest = next;
        if (stakeSidesEqual(source, dest) && dest.kind === 'freeTao') {
            source = displaced;
        }
    }
    return { source, dest };
}

export function flipSides(source: StakeSide, dest: StakeSide): { source: StakeSide; dest: StakeSide } {
    return { source: dest, dest: source };
}

interface PositionStakeLike {
    netuid: number;
    alphaAmount: number;
}

/** Largest aggregated stake netuid; null when positions empty. */
export function largestPositionNetuid(positions: readonly PositionStakeLike[]): number | null {
    if (positions.length === 0) return null;
    const byStake = new Map<number, number>();
    for (const p of positions) {
        byStake.set(p.netuid, (byStake.get(p.netuid) ?? 0) + p.alphaAmount);
    }
    let bestNetuid = positions[0].netuid;
    let bestAmount = -1;
    for (const [n, amt] of byStake) {
        if (amt > bestAmount) {
            bestNetuid = n;
            bestAmount = amt;
        }
    }
    return bestNetuid;
}

/** Netuids with stake, largest aggregated amount first. */
function positionNetuidsByStakeDesc(positions: readonly PositionStakeLike[]): number[] {
    const byStake = new Map<number, number>();
    for (const p of positions) {
        byStake.set(p.netuid, (byStake.get(p.netuid) ?? 0) + p.alphaAmount);
    }
    return [...byStake.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([netuid]) => netuid);
}

function sideHasSourceLiquidity(
    side: StakeSide,
    positions: readonly PositionStakeLike[],
    hasFreeTao: boolean,
): boolean {
    if (side.kind === 'freeTao') return hasFreeTao;
    return positions.some((p) => p.netuid === side.netuid);
}

function destForFlipCandidate(from: StakeSide, previousSource: StakeSide, previousDest: StakeSide): StakeSide {
    let to = previousSource;
    if (stakeSidesEqual(from, to) && from.kind === 'freeTao') {
        to = previousDest.kind === 'netuid' ? previousDest : netuidSide(ROOT_SUBNET.netuid);
    }
    return to;
}

/**
 * Flip From/To with fallback when the exact reverse From has no liquidity.
 * Prefers naive reverse; else largest-position From (then Available TAO) with To = previous source.
 * Returns current sides when no viable flip exists (no-op).
 */
export function smartFlipSides(args: {
    source: StakeSide;
    dest: StakeSide;
    positions: readonly PositionStakeLike[];
    hasFreeTao: boolean;
}): { source: StakeSide; dest: StakeSide } {
    const { source, dest, positions, hasFreeTao } = args;
    const naive = flipSides(source, dest);
    if (sideHasSourceLiquidity(naive.source, positions, hasFreeTao)) {
        return naive;
    }

    const candidates: StakeSide[] = positionNetuidsByStakeDesc(positions).map(netuidSide);
    if (hasFreeTao) candidates.push(FREE_TAO_SIDE);

    for (const from of candidates) {
        const to = destForFlipCandidate(from, source, dest);
        if (deriveOperation(from, to) === null) continue;
        if (stakeSidesEqual(from, source) && stakeSidesEqual(to, dest)) continue;
        return { source: from, dest: to };
    }

    return { source, dest };
}

interface ReconcileSidesAfterLoadArgs {
    entryIntent: StakingOperation | null;
    source: StakeSide;
    dest: StakeSide;
    sidesTouched: boolean;
    positions: readonly PositionStakeLike[];
    /** False until the first positions fetch for the current sender settles. */
    positionsLoaded: boolean;
    /** True when stakingNetuidPrefill was set at mount. */
    hadPrefillNetuid: boolean;
}

/**
 * Whether the positions still to be read choose the sides: a form opened to sell or swap, without a subnet. One that the node
 * did not give them to takes a purchase meanwhile, which needs none; a transfer has nothing else to offer.
 */
export function sidesAwaitPositions(
    args: Omit<ReconcileSidesAfterLoadArgs, 'positions'> & { positionsFailed: boolean },
): boolean {
    const defaults = defaultStakeSides();
    return (
        !args.positionsLoaded &&
        !(args.positionsFailed && args.entryIntent !== 'transfer') &&
        !args.sidesTouched &&
        !args.hadPrefillNetuid &&
        args.entryIntent !== null &&
        args.entryIntent !== 'stake' &&
        stakeSidesEqual(args.source, defaults.source) &&
        stakeSidesEqual(args.dest, defaults.dest)
    );
}

/**
 * After positions load: upgrade Sell/Swap open-without-netuid defaults to largest position,
 * or fall back to the default sides when a netuid From has no positions left.
 * Returns null when no change.
 */
export function reconcileSidesAfterLoad(
    args: ReconcileSidesAfterLoadArgs,
): { source: StakeSide; dest: StakeSide } | null {
    if (args.sidesTouched) return null;
    if (args.entryIntent === null || args.entryIntent === 'stake') return null;
    if (!args.positionsLoaded) return null;
    // Stakes → Sell/Swap prefill must survive empty/loading races and missing-netuid noise.
    if (args.hadPrefillNetuid) return null;

    if (args.positions.length === 0) {
        if (args.source.kind === 'freeTao') return null;
        return defaultStakeSides();
    }

    // Open Sell/Swap without netuid mounts as Available TAO → Root; upgrade From to largest.
    const defaults = defaultStakeSides();
    const isMountDefault = stakeSidesEqual(args.source, defaults.source) && stakeSidesEqual(args.dest, defaults.dest);
    if (!isMountDefault) return null;

    const largest = largestPositionNetuid(args.positions);
    if (largest == null) return null;

    if (args.entryIntent === 'unstake') {
        return { source: netuidSide(largest), dest: FREE_TAO_SIDE };
    }
    if (args.entryIntent === 'transfer') {
        return { source: netuidSide(largest), dest: netuidSide(largest) };
    }
    return { source: netuidSide(largest), dest: defaultSwapDest() };
}

/**
 * After sender change + positions load: if From is a netuid with no stake left, reset to default.
 */
export function reconcileSidesAfterSenderPositions(args: {
    source: StakeSide;
    dest: StakeSide;
    positions: readonly PositionStakeLike[];
    positionsLoaded: boolean;
    /** When true, keep Stakes prefill From even if the netuid is absent from positions. */
    hadPrefillNetuid: boolean;
}): { source: StakeSide; dest: StakeSide } | null {
    if (!args.positionsLoaded) return null;
    if (args.hadPrefillNetuid) return null;
    const source = args.source;
    if (source.kind !== 'netuid') return null;
    const hasSource = args.positions.some((p) => p.netuid === source.netuid);
    if (hasSource) return null;
    return defaultStakeSides();
}

interface ToWizardRouteInputArgs {
    source: StakeSide;
    dest: StakeSide;
    hotkey: string;
    destHotkey: string;
    unstakeAll: boolean;
    allPositions: boolean;
    entryIntent?: StakingOperation | null;
}

/**
 * Map sides → StakingWizardRouteInput for route / limit-price builders.
 */
export function toWizardRouteInput(args: ToWizardRouteInputArgs): StakingWizardRouteInput {
    const operation = operationFromSides(args.source, args.dest, args.entryIntent ?? null);
    if (operation === null) {
        return {
            operation: 'stake',
            selectedNetuid: null,
            destNetuid: null,
            hotkey: args.hotkey,
            destHotkey: '',
            unstakeAll: false,
            allPositions: false,
        };
    }
    if (operation === 'stake') {
        return {
            operation: 'stake',
            selectedNetuid: getDestNetuid(args.dest),
            destNetuid: null,
            hotkey: args.hotkey,
            destHotkey: '',
            unstakeAll: false,
            allPositions: false,
        };
    }
    if (operation === 'unstake') {
        return {
            operation: 'unstake',
            selectedNetuid: getSourceNetuid(args.source),
            destNetuid: null,
            hotkey: args.hotkey,
            destHotkey: '',
            unstakeAll: args.unstakeAll,
            allPositions: args.allPositions,
        };
    }
    if (operation === 'transfer') {
        const selectedNetuid = getSourceNetuid(args.source);
        return {
            operation: 'transfer',
            selectedNetuid,
            destNetuid: selectedNetuid === null ? null : getDestNetuid(args.dest),
            hotkey: args.hotkey,
            destHotkey: '',
            unstakeAll: false,
            allPositions: false,
        };
    }
    return {
        operation: 'swap',
        selectedNetuid: getSourceNetuid(args.source),
        destNetuid: getDestNetuid(args.dest),
        hotkey: args.hotkey,
        destHotkey: args.destHotkey,
        unstakeAll: false,
        allPositions: args.allPositions,
    };
}

type MultisigStakingOperationType = 'stake' | 'unstake' | 'swapStake' | 'transferStake';

export function operationTypeForMultisig(operation: StakingOperation): MultisigStakingOperationType {
    if (operation === 'transfer') return 'transferStake';
    return operation === 'swap' ? 'swapStake' : operation;
}

/** Wizard destNetuid for route builders: only populated for swap. */
export function routeDestNetuid(source: StakeSide, dest: StakeSide): number | null {
    return deriveOperation(source, dest) === 'swap' ? getDestNetuid(dest) : null;
}

/** Build sides from (operation, selectedNetuid, destNetuid) — tests & adapters. */
export function sidesFromOperationNetuids(
    operation: StakingOperation,
    selectedNetuid: number | null,
    destNetuid: number | null = null,
): { source: StakeSide; dest: StakeSide } {
    const base = sidesFromPrefill(operation, selectedNetuid);
    if ((operation === 'swap' || operation === 'transfer') && destNetuid != null) {
        return { source: base.source, dest: netuidSide(destNetuid) };
    }
    return base;
}
