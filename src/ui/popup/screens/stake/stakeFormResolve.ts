/**
 * Single pure pipeline for staking form derived slots (sides → validators → amounts).
 * Replaces Effect A/B/C/F/G/H domain logic.
 */
import { RECOMMENDED_VALIDATOR, RECOMMENDED_VALIDATOR_LABEL } from '../../../../shared/constants';
import type { StakePositionEntry } from '../../../../shared/types';
import {
    getEligiblePositionCountForNetuid,
    getEligibleStakePositionsForNetuid,
    getStakeForHotkey,
    isDustPosition,
} from './stakeHelpers';
import {
    resolveRecommendedValidator,
    type DestinationValidatorQuery,
    type DestinationValidatorResource,
} from './recommendedValidator';
import {
    type StakeSide,
    type StakingOperation,
    applyStakeSideSelection,
    getDestNetuid,
    getSelectedNetuid,
    getSourceNetuid,
    isAllPositionsMode,
    operationFromSides,
    reconcileSidesAfterLoad,
    reconcileSidesAfterSenderPositions,
    smartFlipSides,
    stakeSidesEqual,
} from './stakeSides';

type FormResolveReason = 'select_side' | 'flip' | 'positions' | 'recommended';

const IDLE_DESTINATION_VALIDATOR_RESOURCE: DestinationValidatorResource = { status: 'idle' };

export interface StakeFormResolveState {
    source: StakeSide;
    dest: StakeSide;
    entryIntent: StakingOperation | null;
    sidesTouched: boolean;
    hadPrefillNetuid: boolean;
    hotkey: string;
    validatorDisplayName: string;
    destHotkey: string;
    destValidatorDisplayName: string;
    allPositions: boolean;
    amountStr: string;
    outputAmountStr: string;
    lastEditedField: 'input' | 'output';
    isAmountTyped: boolean;
    unstakeAll: boolean;
    useRecommendedValidator: boolean;
    /** One-shot buy max autofill consumed for current sender. */
    buyMaxAutofilled: boolean;
}

export interface StakeFormPatch {
    source?: StakeSide;
    dest?: StakeSide;
    sidesTouched?: boolean;
    hadPrefillNetuid?: boolean;
    hotkey?: string;
    validatorDisplayName?: string;
    destHotkey?: string;
    destValidatorDisplayName?: string;
    allPositions?: boolean;
    amountStr?: string;
    outputAmountStr?: string;
    lastEditedField?: 'input' | 'output';
    isAmountTyped?: boolean;
    unstakeAll?: boolean;
    useRecommendedValidator?: boolean;
    buyMaxAutofilled?: boolean;
    formError?: string;
}

interface ResolveStakeFormPatchInput {
    state: StakeFormResolveState;
    reason: FormResolveReason;
    positions: readonly StakePositionEntry[];
    positionsLoaded: boolean;
    minStakeRao: string | null;
    isFinney: boolean;
    validatorNames: Record<string, string>;
    /** After SELECT_SIDE / FLIP — sides already computed. */
    nextSides?: { source: StakeSide; dest: StakeSide };
    /** The amount is that of a sale by another account than the one that sells now. */
    isFormerSale?: boolean;
    /** A proxy with a delay announces each position by itself: they are sold one at a time, each with its own limit. */
    sellsOneByOne?: boolean;
    destinationValidatorQuery?: DestinationValidatorQuery | null;
    destinationValidatorResource?: DestinationValidatorResource;
    /** Buy-max: fee-reserve-aware available input in TAO string. */
    buyMaxAmountStr?: string;
    /** What it was at the last pass: an amount still equal to it moves with the balance and the fees. */
    lastBuyMaxAmountStr?: string;
    /** Buy-max ready: balance + fee estimate present. */
    buyMaxReady?: boolean;
    /** Liquid Available TAO for smart flip (senderBalanceRao > 0). */
    hasFreeTao?: boolean;
    /**
     * Desired recommended flag for reason='recommended'.
     * Must be passed separately — do not pre-mutate state.useRecommendedValidator,
     * or patchFromDiff will drop the flag change.
     */
    recommendedEnabled?: boolean;
}

function nameFor(hotkey: string, names: Record<string, string>): string {
    if (hotkey === RECOMMENDED_VALIDATOR) return RECOMMENDED_VALIDATOR_LABEL;
    return names[hotkey] || '';
}

interface ValidatorSlotsResult {
    hotkey: string;
    validatorDisplayName: string;
    destHotkey: string;
    destValidatorDisplayName: string;
    allPositions: boolean;
}

/**
 * Invalidate + refill validator slots for the current operation.
 */
export function resolveValidatorSlots(args: {
    prev: StakeFormResolveState;
    source: StakeSide;
    dest: StakeSide;
    entryIntent: StakingOperation | null;
    positions: readonly StakePositionEntry[];
    positionsLoaded: boolean;
    minStakeRao: string | null;
    validatorNames: Record<string, string>;
    useRecommendedValidator: boolean;
    isFinney: boolean;
    destinationValidatorQuery?: DestinationValidatorQuery | null;
    destinationValidatorResource?: DestinationValidatorResource;
    /** What is sold comes from one position, whose validator is picked. */
    isForOne?: boolean;
    /** When true, force invalidate both slots (flip / sender). */
    forceInvalidateBoth?: boolean;
    /** Sides before this transition (for invalidate). Defaults to prev. */
    prevSource?: StakeSide;
    prevDest?: StakeSide;
}): ValidatorSlotsResult {
    const op = operationFromSides(args.source, args.dest, args.entryIntent);
    const prevSource = args.prevSource ?? args.prev.source;
    const prevDest = args.prevDest ?? args.prev.dest;
    const prevOp = operationFromSides(prevSource, prevDest, args.prev.entryIntent);
    const sourceChanged = !stakeSidesEqual(prevSource, args.source);
    const destChanged = !stakeSidesEqual(prevDest, args.dest);
    const opChanged = prevOp !== op;

    const clearHotkey = args.forceInvalidateBoth || opChanged || sourceChanged || (op === 'stake' && destChanged);
    const clearDestHotkey = args.forceInvalidateBoth || opChanged || destChanged;

    let hotkey = clearHotkey ? '' : args.prev.hotkey;
    let validatorDisplayName = clearHotkey ? '' : args.prev.validatorDisplayName;
    let destHotkey = clearDestHotkey ? '' : args.prev.destHotkey;
    let destValidatorDisplayName = clearDestHotkey ? '' : args.prev.destValidatorDisplayName;
    // Preference sticky across flip/select; sell/swap consumers use isAllPositionsMode.
    let allPositions = args.prev.allPositions;

    const useRecommended = args.useRecommendedValidator;
    const destinationNetuid = op === 'stake' || op === 'swap' ? getDestNetuid(args.dest) : null;
    const resolveDestinationDefault = (sourceHotkey: string): { hotkey: string; label: string } => {
        // Subnet selection always resolves through the same policy helper:
        // Kusanagi on Finney, first eligible chain validator elsewhere.
        const resolved = resolveRecommendedValidator({
            enabled: true,
            isFinney: args.isFinney,
            operation: op,
            sourceNetuid: getSourceNetuid(args.source),
            destinationNetuid,
            sourceHotkey,
            query: args.destinationValidatorQuery ?? null,
            resource: args.destinationValidatorResource ?? IDLE_DESTINATION_VALIDATOR_RESOURCE,
            validatorNames: args.validatorNames,
        });
        return resolved.status === 'resolved'
            ? { hotkey: resolved.hotkey, label: resolved.label }
            : { hotkey: '', label: '' };
    };
    // --- Refill stake dest (hotkey) ---
    if (op === 'stake') {
        if (destinationNetuid !== null && (useRecommended || clearHotkey || !hotkey.trim())) {
            const resolved = resolveDestinationDefault('');
            hotkey = resolved.hotkey;
            validatorDisplayName = resolved.label;
        } else if (clearHotkey) {
            hotkey = '';
            validatorDisplayName = '';
        }
        return { hotkey, validatorDisplayName, destHotkey: '', destValidatorDisplayName: '', allPositions };
    }

    // --- Source position slot (unstake/swap) ---
    const selectedNetuid = getSelectedNetuid(args.source, args.dest, op);
    if (!args.positionsLoaded || selectedNetuid === null) {
        return { hotkey, validatorDisplayName, destHotkey, destValidatorDisplayName, allPositions };
    }

    // Match Effect B: eligible source positions; exclude swap dest hotkey on same netuid.
    const destNetuidForExclude = getDestNetuid(args.dest);
    const sourceExcludeHotkey =
        op === 'swap' && destNetuidForExclude !== null && selectedNetuid === destNetuidForExclude && destHotkey.trim()
            ? destHotkey.trim()
            : undefined;
    const held = getEligibleStakePositionsForNetuid([...args.positions], selectedNetuid, null, sourceExcludeHotkey);
    const aboveMinimum = held.filter((p) => !isDustPosition(p, args.minStakeRao));
    const isHeldIn = (entries: StakePositionEntry[]) => entries.some((p) => p.hotkey === hotkey);
    // The chain asks no minimum of a sale that empties a position: dust sells when picked, or when nothing else is held.
    const sellsDust = op === 'unstake' && (aboveMinimum.length === 0 || (!isHeldIn(aboveMinimum) && isHeldIn(held)));
    const sourceEligible = op === 'transfer' || sellsDust ? held : aboveMinimum;

    if (sourceEligible.length === 1) {
        const only = sourceEligible[0];
        hotkey = only.hotkey;
        validatorDisplayName = nameFor(only.hotkey, args.validatorNames);
        // Keep preference sticky; consumers gate via isAllPositionsMode.
    } else if (sourceEligible.length > 1) {
        if (args.isForOne) allPositions = false;
        const stillEligible = sourceEligible.some((p) => p.hotkey === hotkey);
        if (allPositions && hotkey) {
            hotkey = '';
            validatorDisplayName = '';
        } else if (!allPositions && hotkey && !stillEligible) {
            // Leave allPositions false — user must re-pick or enable Use all.
            hotkey = '';
            validatorDisplayName = '';
        } else if (clearHotkey) {
            hotkey = '';
            validatorDisplayName = '';
        }
    } else {
        hotkey = '';
        validatorDisplayName = '';
    }

    // --- Swap dest slot ---
    if (op === 'swap') {
        if (destinationNetuid !== null && (useRecommended || clearDestHotkey || !destHotkey.trim())) {
            const resolved = resolveDestinationDefault(hotkey);
            destHotkey = resolved.hotkey;
            destValidatorDisplayName = resolved.label;
        } else if (clearDestHotkey) {
            destHotkey = '';
            destValidatorDisplayName = '';
        }
    } else {
        destHotkey = '';
        destValidatorDisplayName = '';
    }

    return { hotkey, validatorDisplayName, destHotkey, destValidatorDisplayName, allPositions };
}

interface AmountSlotsResult {
    amountStr: string;
    unstakeAll: boolean;
    buyMaxAutofilled?: boolean;
}

export function resolveAmountSlots(args: {
    operation: StakingOperation;
    source: StakeSide;
    dest: StakeSide;
    hotkey: string;
    destHotkey?: string;
    allPositions: boolean;
    amountStr: string;
    unstakeAll: boolean;
    positions: readonly StakePositionEntry[];
    minStakeRao: string | null;
    buyMaxAutofilled: boolean;
    buyMaxReady?: boolean;
    buyMaxAmountStr?: string;
    lastBuyMaxAmountStr?: string;
    /** When false, keep a non-empty user amount for single-hotkey sell/swap. */
    syncSellAmount?: boolean;
}): AmountSlotsResult {
    const selectedNetuid = getSelectedNetuid(args.source, args.dest, args.operation);
    const destNetuid = getDestNetuid(args.dest);
    const swapExclude =
        args.operation === 'swap' &&
        selectedNetuid !== null &&
        destNetuid !== null &&
        selectedNetuid === destNetuid &&
        (args.destHotkey ?? '').trim()
            ? (args.destHotkey ?? '').trim()
            : undefined;
    let amountStr = args.amountStr;
    let unstakeAll = args.unstakeAll;
    let buyMaxAutofilled = args.buyMaxAutofilled;
    const syncSellAmount = args.syncSellAmount !== false;

    if (args.allPositions && selectedNetuid !== null && (args.operation === 'unstake' || args.operation === 'swap')) {
        const eligible = getEligibleStakePositionsForNetuid(
            [...args.positions],
            selectedNetuid,
            args.minStakeRao,
            swapExclude,
        );
        const sum = eligible.reduce((s, p) => s + p.alphaAmount, 0);
        if (sum > 0) {
            amountStr = sum.toFixed(9);
            if (args.operation === 'unstake') unstakeAll = true;
        } else if (args.operation === 'swap' && swapExclude) {
            amountStr = '0';
        }
    } else if (
        syncSellAmount &&
        !args.allPositions &&
        args.hotkey &&
        selectedNetuid !== null &&
        (args.operation === 'unstake' || args.operation === 'swap')
    ) {
        const stake = getStakeForHotkey(selectedNetuid, args.hotkey, [...args.positions]);
        if (stake > 0) {
            amountStr = stake.toFixed(9);
            const position = args.positions.find((p) => p.netuid === selectedNetuid && p.hotkey === args.hotkey);
            if (args.operation === 'unstake' && isDustPosition(position!, args.minStakeRao)) unstakeAll = true;
        }
    }

    // Buy max autofill (once per sender until reset), then kept at the maximum until another amount is typed
    const isEmpty = !amountStr.trim();
    if (
        args.operation === 'stake' &&
        (isEmpty ? !args.buyMaxAutofilled : amountStr === args.lastBuyMaxAmountStr) &&
        args.buyMaxReady &&
        args.buyMaxAmountStr !== undefined &&
        args.buyMaxAmountStr !== ''
    ) {
        amountStr = args.buyMaxAmountStr;
        buyMaxAutofilled = true;
    }

    return { amountStr, unstakeAll, buyMaxAutofilled };
}

function patchFromDiff(before: StakeFormResolveState, after: StakeFormResolveState): StakeFormPatch | null {
    const patch: StakeFormPatch = {};
    if (!stakeSidesEqual(before.source, after.source)) patch.source = after.source;
    if (!stakeSidesEqual(before.dest, after.dest)) patch.dest = after.dest;
    if (before.sidesTouched !== after.sidesTouched) patch.sidesTouched = after.sidesTouched;
    if (before.hadPrefillNetuid !== after.hadPrefillNetuid) patch.hadPrefillNetuid = after.hadPrefillNetuid;
    if (before.hotkey !== after.hotkey) patch.hotkey = after.hotkey;
    if (before.validatorDisplayName !== after.validatorDisplayName)
        patch.validatorDisplayName = after.validatorDisplayName;
    if (before.destHotkey !== after.destHotkey) patch.destHotkey = after.destHotkey;
    if (before.destValidatorDisplayName !== after.destValidatorDisplayName)
        patch.destValidatorDisplayName = after.destValidatorDisplayName;
    if (before.allPositions !== after.allPositions) patch.allPositions = after.allPositions;
    if (before.amountStr !== after.amountStr) patch.amountStr = after.amountStr;
    if (before.outputAmountStr !== after.outputAmountStr) patch.outputAmountStr = after.outputAmountStr;
    if (before.lastEditedField !== after.lastEditedField) patch.lastEditedField = after.lastEditedField;
    if (before.isAmountTyped !== after.isAmountTyped) patch.isAmountTyped = after.isAmountTyped;
    if (before.unstakeAll !== after.unstakeAll) patch.unstakeAll = after.unstakeAll;
    if (before.useRecommendedValidator !== after.useRecommendedValidator)
        patch.useRecommendedValidator = after.useRecommendedValidator;
    if (before.buyMaxAutofilled !== after.buyMaxAutofilled) patch.buyMaxAutofilled = after.buyMaxAutofilled;
    return Object.keys(patch).length === 0 ? null : patch;
}

/**
 * Full form reconcile pipeline. Returns null when nothing changes.
 */
export function resolveStakeFormPatch(input: ResolveStakeFormPatchInput): StakeFormPatch | null {
    const { state, reason } = input;
    let source = state.source;
    let dest = state.dest;
    let sidesTouched = state.sidesTouched;
    let hadPrefillNetuid = state.hadPrefillNetuid;
    let useRecommended = state.useRecommendedValidator;
    let amountStr = state.amountStr;
    let outputAmountStr = state.outputAmountStr;
    let lastEditedField = state.lastEditedField;
    let isAmountTyped = state.isAmountTyped;
    let unstakeAll = state.unstakeAll;
    let buyMaxAutofilled = state.buyMaxAutofilled;

    const prevSource = state.source;
    const prevDest = state.dest;

    // 1) Sides
    if (reason === 'select_side' && input.nextSides) {
        source = input.nextSides.source;
        dest = input.nextSides.dest;
        sidesTouched = true;
        hadPrefillNetuid = false;
        // Clear amounts on route change except stake dest-only (preserve input)
        const op = operationFromSides(source, dest, state.entryIntent);
        const sourceChanged = !stakeSidesEqual(prevSource, source);
        if (!(op === 'stake' && !sourceChanged)) {
            amountStr = '';
            outputAmountStr = '';
            lastEditedField = 'input';
            isAmountTyped = false;
            unstakeAll = false;
        }
        unstakeAll = false;
    } else if (reason === 'flip' && input.nextSides) {
        source = input.nextSides.source;
        dest = input.nextSides.dest;
        sidesTouched = true;
        hadPrefillNetuid = false;
        if (!stakeSidesEqual(prevSource, source)) {
            amountStr = state.outputAmountStr;
            outputAmountStr = state.amountStr;
            lastEditedField = state.lastEditedField === 'input' ? 'output' : 'input';
        } else if (lastEditedField === 'output') {
            // The amount to receive was one of another token.
            amountStr = '';
            outputAmountStr = '';
            lastEditedField = 'input';
            isAmountTyped = false;
        }
        unstakeAll = false;
        buyMaxAutofilled = isAmountTyped;
    } else if (reason === 'positions') {
        const afterLoad = reconcileSidesAfterLoad({
            entryIntent: state.entryIntent,
            source,
            dest,
            sidesTouched,
            positions: input.positions,
            positionsLoaded: input.positionsLoaded,
            hadPrefillNetuid,
        });
        if (afterLoad) {
            source = afterLoad.source;
            dest = afterLoad.dest;
        }
        const afterSender = reconcileSidesAfterSenderPositions({
            source,
            dest,
            positions: input.positions,
            positionsLoaded: input.positionsLoaded,
            hadPrefillNetuid,
        });
        if (afterSender) {
            source = afterSender.source;
            dest = afterSender.dest;
        }
        if (afterLoad || afterSender || input.isFormerSale) {
            amountStr = '';
            outputAmountStr = '';
            lastEditedField = 'input';
            // Typed for other sides, it is not replaced by the whole of these.
            isAmountTyped = isAmountTyped && !input.isFormerSale;
            unstakeAll = false;
        }
        if (afterLoad) buyMaxAutofilled = false;
        if ((afterLoad || afterSender) && isAmountTyped) buyMaxAutofilled = true;
    }

    // 2) Recommended gate — compare against prior SSOT in `state`, never pre-mutate it.
    // Recommended selects Kusanagi on Finney and the first chain-returned validator elsewhere.
    if (reason === 'recommended') {
        useRecommended = input.recommendedEnabled ?? state.useRecommendedValidator;
    }
    const forceInvalidateBoth = reason === 'flip';

    // 3) Validators
    const validators = resolveValidatorSlots({
        prev: {
            ...state,
            useRecommendedValidator: useRecommended,
        },
        source,
        dest,
        entryIntent: state.entryIntent,
        positions: input.positions,
        positionsLoaded: input.positionsLoaded,
        minStakeRao: input.minStakeRao,
        validatorNames: input.validatorNames,
        useRecommendedValidator: useRecommended,
        isFinney: input.isFinney,
        destinationValidatorQuery: input.destinationValidatorQuery,
        destinationValidatorResource: input.destinationValidatorResource,
        // Every one of them would be sold whole, whatever was typed.
        isForOne: isAmountTyped || input.sellsOneByOne,
        forceInvalidateBoth,
        prevSource,
        prevDest,
    });

    const hotkey = validators.hotkey;
    const validatorDisplayName = validators.validatorDisplayName;
    const destHotkey = validators.destHotkey;
    const destValidatorDisplayName = validators.destValidatorDisplayName;
    const allPositions = validators.allPositions;

    const operation = operationFromSides(source, dest, state.entryIntent);
    const selectedNetuid = getSelectedNetuid(source, dest, operation);
    const destNetuid = getDestNetuid(dest);
    const swapExcludeHotkey =
        operation === 'swap' &&
        selectedNetuid !== null &&
        destNetuid !== null &&
        selectedNetuid === destNetuid &&
        destHotkey.trim()
            ? destHotkey.trim()
            : undefined;
    const eligiblePositionCount = input.positionsLoaded
        ? getEligiblePositionCountForNetuid([...input.positions], selectedNetuid, input.minStakeRao, swapExcludeHotkey)
        : 0;
    const allPositionsMode = isAllPositionsMode(operation, allPositions, eligiblePositionCount);
    const isSale = operation === 'unstake' || operation === 'swap';
    if (isSale && input.positionsLoaded && !hotkey && !allPositionsMode && !isAmountTyped) {
        // An amount that nobody typed is that of a position, and none is picked.
        amountStr = '';
        outputAmountStr = '';
        lastEditedField = 'input';
        unstakeAll = false;
    }

    // 4) Amounts — single-hotkey fill only when route/hotkey changes or amount empty (Effect H once-key), never over
    // what was typed.
    const syncSellAmount =
        allPositionsMode ||
        (!isAmountTyped &&
            (!amountStr.trim() ||
                hotkey !== state.hotkey ||
                allPositions !== state.allPositions ||
                reason === 'select_side' ||
                reason === 'flip'));

    const amounts = resolveAmountSlots({
        operation,
        source,
        dest,
        hotkey,
        destHotkey,
        allPositions: allPositionsMode,
        amountStr,
        unstakeAll,
        positions: input.positions,
        minStakeRao: input.minStakeRao,
        buyMaxAutofilled,
        buyMaxReady: input.buyMaxReady && lastEditedField === 'input',
        buyMaxAmountStr: input.buyMaxAmountStr,
        lastBuyMaxAmountStr: input.lastBuyMaxAmountStr,
        syncSellAmount,
    });

    const after: StakeFormResolveState = {
        ...state,
        source,
        dest,
        sidesTouched,
        hadPrefillNetuid,
        hotkey,
        validatorDisplayName,
        destHotkey,
        destValidatorDisplayName,
        allPositions,
        amountStr: amounts.amountStr,
        outputAmountStr,
        lastEditedField,
        isAmountTyped,
        unstakeAll: amounts.unstakeAll,
        useRecommendedValidator: useRecommended,
        buyMaxAutofilled: amounts.buyMaxAutofilled ?? buyMaxAutofilled,
    };

    return patchFromDiff(state, after);
}

/** Apply side selection then resolve full patch. */
export function resolveAfterSelectSide(
    input: Omit<ResolveStakeFormPatchInput, 'reason' | 'nextSides'> & {
        which: 'source' | 'dest';
        side: StakeSide;
    },
): StakeFormPatch | null {
    const nextSides = applyStakeSideSelection(
        { source: input.state.source, dest: input.state.dest },
        input.which,
        input.side,
    );
    if (stakeSidesEqual(input.state.source, nextSides.source) && stakeSidesEqual(input.state.dest, nextSides.dest)) {
        if (input.state.sidesTouched) return null;
        return { sidesTouched: true };
    }
    return resolveStakeFormPatch({
        ...input,
        reason: 'select_side',
        nextSides,
    });
}

export function resolveAfterFlip(
    input: Omit<ResolveStakeFormPatchInput, 'reason' | 'nextSides'>,
): StakeFormPatch | null {
    const nextSides = smartFlipSides({
        source: input.state.source,
        dest: input.state.dest,
        positions: input.positions,
        hasFreeTao: Boolean(input.hasFreeTao),
    });
    if (stakeSidesEqual(input.state.source, nextSides.source) && stakeSidesEqual(input.state.dest, nextSides.dest)) {
        return null;
    }
    return resolveStakeFormPatch({
        ...input,
        reason: 'flip',
        nextSides,
    });
}

/** Toggle recommended validator; `state` must still hold the prior SSOT flag. */
export function resolveAfterRecommended(
    input: Omit<ResolveStakeFormPatchInput, 'reason' | 'recommendedEnabled'> & { enabled: boolean },
): StakeFormPatch | null {
    return resolveStakeFormPatch({
        ...input,
        reason: 'recommended',
        recommendedEnabled: input.enabled,
    });
}

/** Project wizard/reducer state into the resolve input slice. */
export function toFormResolveState(state: StakeFormResolveState): StakeFormResolveState {
    return {
        source: state.source,
        dest: state.dest,
        entryIntent: state.entryIntent,
        sidesTouched: state.sidesTouched,
        hadPrefillNetuid: state.hadPrefillNetuid,
        hotkey: state.hotkey,
        validatorDisplayName: state.validatorDisplayName,
        destHotkey: state.destHotkey,
        destValidatorDisplayName: state.destValidatorDisplayName,
        allPositions: state.allPositions,
        amountStr: state.amountStr,
        outputAmountStr: state.outputAmountStr,
        lastEditedField: state.lastEditedField,
        isAmountTyped: state.isAmountTyped,
        unstakeAll: state.unstakeAll,
        useRecommendedValidator: state.useRecommendedValidator,
        buyMaxAutofilled: state.buyMaxAutofilled,
    };
}
