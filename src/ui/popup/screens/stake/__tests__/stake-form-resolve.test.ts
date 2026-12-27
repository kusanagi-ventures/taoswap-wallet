import { describe, expect, it } from 'vitest';
import { ROOT_SUBNET, RECOMMENDED_VALIDATOR, RECOMMENDED_VALIDATOR_LABEL } from '../../../../../shared/constants';
import type { StakePositionEntry } from '../../../../../shared/types';
import {
    type StakeFormResolveState,
    resolveAfterFlip,
    resolveAfterRecommended,
    resolveAfterSelectSide,
    resolveAmountSlots,
    resolveStakeFormPatch,
    resolveValidatorSlots,
} from '../stakeFormResolve';
import { FREE_TAO_SIDE, netuidSide, operationFromSides, defaultStakeSides, toWizardRouteInput } from '../stakeSides';
import type { DestinationValidatorQuery } from '../recommendedValidator';

const TAO = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';
const ROOT_QUERY: DestinationValidatorQuery = {
    netuid: ROOT_SUBNET.netuid,
    networkGenesisHash: '0xnetwork',
    rpcEndpoint: 'wss://network',
};

function pos(netuid: number, hotkey: string, alpha = 10): StakePositionEntry {
    return {
        netuid,
        hotkey,
        alphaAmount: alpha,
        taoValue: alpha,
        alphaAmountRao: String(alpha * 1e9),
    };
}

function baseState(over: Partial<StakeFormResolveState> = {}): StakeFormResolveState {
    const defaults = defaultStakeSides();
    return {
        source: defaults.source,
        dest: defaults.dest,
        entryIntent: 'stake',
        sidesTouched: false,
        hadPrefillNetuid: false,
        hotkey: '',
        validatorDisplayName: '',
        destHotkey: '',
        destValidatorDisplayName: '',
        allPositions: false,
        amountStr: '',
        outputAmountStr: '',
        lastEditedField: 'input',
        isAmountTyped: false,
        unstakeAll: false,
        useRecommendedValidator: true,
        buyMaxAutofilled: false,
        ...over,
    };
}

describe('resolveValidatorSlots', () => {
    it('V1: swap changing only From preserves destHotkey', () => {
        const prev = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(7),
            hotkey: '5Src',
            destHotkey: '5Dst',
            destValidatorDisplayName: 'Dst',
            allPositions: false,
        });
        const result = resolveValidatorSlots({
            prev,
            source: netuidSide(9),
            dest: netuidSide(7),
            entryIntent: 'swap',
            positions: [pos(9, '5Only', 5)],
            positionsLoaded: true,
            minStakeRao: null,
            validatorNames: {},
            useRecommendedValidator: false,
            isFinney: true,
            prevSource: prev.source,
            prevDest: prev.dest,
        });
        expect(result.destHotkey).toBe('5Dst');
        expect(result.hotkey).toBe('5Only');
        expect(result.allPositions).toBe(false);
    });

    it('V2: swap changing To selects Kusanagi on Finney without waiting for RPC', () => {
        const prev = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(7),
            hotkey: '5Src',
            destHotkey: '5Dst',
            allPositions: false,
        });
        const result = resolveValidatorSlots({
            prev,
            source: netuidSide(5),
            dest: netuidSide(8),
            entryIntent: 'swap',
            positions: [pos(5, '5Src')],
            positionsLoaded: true,
            minStakeRao: null,
            validatorNames: {},
            useRecommendedValidator: false,
            isFinney: true,
            prevSource: prev.source,
            prevDest: prev.dest,
        });
        expect(result.hotkey).toBe('5Src');
        expect(result.destHotkey).toBe(RECOMMENDED_VALIDATOR);
        expect(result.destValidatorDisplayName).toBe(RECOMMENDED_VALIDATOR_LABEL);
    });

    it('V3: stake recommended fills Kusanagi on dest change', () => {
        const prev = baseState({
            hotkey: '5Old',
            useRecommendedValidator: true,
            dest: netuidSide(5),
        });
        const result = resolveValidatorSlots({
            prev,
            source: FREE_TAO_SIDE,
            dest: netuidSide(7),
            entryIntent: 'stake',
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            validatorNames: {},
            useRecommendedValidator: true,
            isFinney: true,
            prevSource: prev.source,
            prevDest: prev.dest,
        });
        expect(result.hotkey).toBe(RECOMMENDED_VALIDATOR);
        expect(result.validatorDisplayName).toBe(RECOMMENDED_VALIDATOR_LABEL);
    });

    it('keeps allPositions preference when resolving stake slots', () => {
        const prev = baseState({
            entryIntent: 'unstake',
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            allPositions: true,
        });
        const result = resolveValidatorSlots({
            prev,
            source: FREE_TAO_SIDE,
            dest: netuidSide(5),
            entryIntent: 'stake',
            positions: [pos(5, '5A'), pos(5, '5B')],
            positionsLoaded: true,
            minStakeRao: null,
            validatorNames: {},
            useRecommendedValidator: true,
            isFinney: true,
            forceInvalidateBoth: true,
            prevSource: prev.source,
            prevDest: prev.dest,
        });
        expect(result.allPositions).toBe(true);
        expect(result.hotkey).toBe(RECOMMENDED_VALIDATOR);
    });

    it('V5: single eligible auto-selects hotkey and keeps allPositions preference', () => {
        const prev = baseState({
            entryIntent: 'unstake',
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            allPositions: true,
        });
        const result = resolveValidatorSlots({
            prev,
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            entryIntent: 'unstake',
            positions: [pos(5, '5Only')],
            positionsLoaded: true,
            minStakeRao: null,
            validatorNames: { '5Only': 'Only' },
            useRecommendedValidator: false,
            isFinney: true,
            forceInvalidateBoth: true,
            prevSource: prev.source,
            prevDest: prev.dest,
        });
        expect(result.hotkey).toBe('5Only');
        // Preference is sticky; effective mode also requires multiple eligible positions.
        expect(result.allPositions).toBe(true);
        expect(result.validatorDisplayName).toBe('Only');
    });

    it('V5b: single eligible with preference off still auto-selects and keeps preference off', () => {
        const prev = baseState({
            entryIntent: 'unstake',
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            allPositions: false,
        });
        const result = resolveValidatorSlots({
            prev,
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            entryIntent: 'unstake',
            positions: [pos(5, '5Only')],
            positionsLoaded: true,
            minStakeRao: null,
            validatorNames: { '5Only': 'Only' },
            useRecommendedValidator: false,
            isFinney: true,
            forceInvalidateBoth: true,
            prevSource: prev.source,
            prevDest: prev.dest,
        });
        expect(result.hotkey).toBe('5Only');
        expect(result.allPositions).toBe(false);
    });

    it('keeps a transfer source that is below the staking dust threshold', () => {
        const prev = baseState({
            entryIntent: 'transfer',
            source: netuidSide(5),
            dest: netuidSide(5),
            hotkey: '5Transferable',
            allPositions: false,
        });
        const result = resolveValidatorSlots({
            prev,
            source: netuidSide(5),
            dest: netuidSide(5),
            entryIntent: 'transfer',
            positions: [pos(5, '5Transferable', 0.001)],
            positionsLoaded: true,
            minStakeRao: '2000000',
            validatorNames: { '5Transferable': 'Transferable' },
            useRecommendedValidator: false,
            isFinney: true,
        });

        expect(result.hotkey).toBe('5Transferable');
        expect(result.validatorDisplayName).toBe('Transferable');
    });

    it('V6: many positions + clearHotkey preserves prev allPositions false', () => {
        const prev = baseState({
            entryIntent: 'unstake',
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            allPositions: false,
        });
        const result = resolveValidatorSlots({
            prev,
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            entryIntent: 'unstake',
            positions: [pos(5, '5A'), pos(5, '5B')],
            positionsLoaded: true,
            minStakeRao: null,
            validatorNames: {},
            useRecommendedValidator: false,
            isFinney: true,
            forceInvalidateBoth: true,
            prevSource: prev.source,
            prevDest: prev.dest,
        });
        expect(result.allPositions).toBe(false);
        expect(result.hotkey).toBe('');
    });

    it('V6b: many positions + clearHotkey preserves prev allPositions true', () => {
        const prev = baseState({
            entryIntent: 'unstake',
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            allPositions: true,
            hotkey: '5Stale',
        });
        const result = resolveValidatorSlots({
            prev,
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            entryIntent: 'unstake',
            positions: [pos(5, '5A'), pos(5, '5B')],
            positionsLoaded: true,
            minStakeRao: null,
            validatorNames: {},
            useRecommendedValidator: false,
            isFinney: true,
            forceInvalidateBoth: true,
            prevSource: prev.source,
            prevDest: prev.dest,
        });
        expect(result.allPositions).toBe(true);
        expect(result.hotkey).toBe('');
    });
});

describe('resolveAfterSelectSide', () => {
    it('keeps destination-first transfer selection incomplete until a source position is selected', () => {
        const state = baseState({
            entryIntent: 'transfer',
            source: FREE_TAO_SIDE,
            dest: netuidSide(ROOT_SUBNET.netuid),
            hotkey: '',
            sidesTouched: false,
        });
        const patch = resolveAfterSelectSide({
            state,
            which: 'dest',
            side: netuidSide(7),
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
        });
        const next = { ...state, ...patch };

        expect(next).toMatchObject({ source: FREE_TAO_SIDE, dest: netuidSide(7), sidesTouched: true, hotkey: '' });
        expect(operationFromSides(next.source, next.dest, next.entryIntent)).toBe('transfer');
        expect(
            toWizardRouteInput({
                source: next.source,
                dest: next.dest,
                entryIntent: next.entryIntent,
                hotkey: next.hotkey,
                destHotkey: next.destHotkey,
                unstakeAll: next.unstakeAll,
                allPositions: next.allPositions,
            }),
        ).toMatchObject({ operation: 'transfer', selectedNetuid: null, destNetuid: null });
    });

    it('selects Kusanagi when a Finney stake destination subnet is selected with Recommended off', () => {
        const state = baseState({
            source: FREE_TAO_SIDE,
            dest: netuidSide(0),
            hotkey: '5PreviousManualValidator',
            validatorDisplayName: 'Previous',
            useRecommendedValidator: false,
            sidesTouched: true,
        });
        const patch = resolveAfterSelectSide({
            state,
            which: 'dest',
            side: netuidSide(9),
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
        });

        expect({ ...state, ...patch }).toMatchObject({
            dest: netuidSide(9),
            hotkey: RECOMMENDED_VALIDATOR,
            validatorDisplayName: RECOMMENDED_VALIDATOR_LABEL,
            useRecommendedValidator: false,
        });
    });

    it('selects Kusanagi when a Finney swap destination subnet is selected with Recommended off', () => {
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(6),
            hotkey: '5Source',
            destHotkey: '5PreviousManualValidator',
            destValidatorDisplayName: 'Previous',
            allPositions: false,
            useRecommendedValidator: false,
            sidesTouched: true,
        });
        const patch = resolveAfterSelectSide({
            state,
            which: 'dest',
            side: netuidSide(9),
            positions: [pos(5, '5Source')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: { '5Source': 'Source' },
        });

        expect({ ...state, ...patch }).toMatchObject({
            dest: netuidSide(9),
            hotkey: '5Source',
            destHotkey: RECOMMENDED_VALIDATOR,
            destValidatorDisplayName: RECOMMENDED_VALIDATOR_LABEL,
            useRecommendedValidator: false,
        });
    });

    it('selects the first chain validator when a non-Finney stake destination subnet is selected', () => {
        const query: DestinationValidatorQuery = {
            ...ROOT_QUERY,
            netuid: 9,
            networkGenesisHash: '0xnon-finney',
        };
        const state = baseState({
            source: FREE_TAO_SIDE,
            dest: netuidSide(0),
            hotkey: '',
            useRecommendedValidator: false,
            sidesTouched: true,
        });
        const patch = resolveAfterSelectSide({
            state,
            which: 'dest',
            side: netuidSide(9),
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: false,
            validatorNames: { '5FirstAvailable': 'First available' },
            destinationValidatorQuery: query,
            destinationValidatorResource: {
                status: 'ready',
                query,
                validators: ['5FirstAvailable', '5SecondAvailable'],
            },
        });

        expect({ ...state, ...patch }).toMatchObject({
            dest: netuidSide(9),
            hotkey: '5FirstAvailable',
            validatorDisplayName: 'First available',
            useRecommendedValidator: false,
        });
    });

    it('selects the first chain validator after a non-Finney swap validator list finishes loading', () => {
        const query: DestinationValidatorQuery = {
            ...ROOT_QUERY,
            netuid: 9,
            networkGenesisHash: '0xnon-finney',
        };
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(6),
            hotkey: '5Source',
            destHotkey: '',
            allPositions: false,
            useRecommendedValidator: false,
            sidesTouched: true,
        });
        const selectPatch = resolveAfterSelectSide({
            state,
            which: 'dest',
            side: netuidSide(9),
            positions: [pos(5, '5Source')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: false,
            validatorNames: {},
            destinationValidatorQuery: query,
            destinationValidatorResource: { status: 'loading', query },
        });
        const loadingState = { ...state, ...selectPatch };

        expect(loadingState.destHotkey).toBe('');

        const readyPatch = resolveStakeFormPatch({
            state: loadingState,
            reason: 'positions',
            positions: [pos(5, '5Source')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: false,
            validatorNames: { '5FirstAvailable': 'First available' },
            destinationValidatorQuery: query,
            destinationValidatorResource: {
                status: 'ready',
                query,
                validators: ['5FirstAvailable', '5SecondAvailable'],
            },
        });

        expect({ ...loadingState, ...readyPatch }).toMatchObject({
            destHotkey: '5FirstAvailable',
            destValidatorDisplayName: 'First available',
            useRecommendedValidator: false,
        });
    });

    it('proposes the whole of the position picked after an amount was typed for another', () => {
        const state = baseState({
            entryIntent: 'unstake',
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            hotkey: '5A',
            amountStr: '3',
            isAmountTyped: true,
        });
        const patch = resolveAfterSelectSide({
            state,
            positions: [pos(5, '5A'), pos(9, '5B', 20)],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
            which: 'source',
            side: netuidSide(9),
        });
        expect(patch).toMatchObject({ hotkey: '5B', amountStr: '20.000000000', isAmountTyped: false });
    });

    it('swap From change does not clear destHotkey', () => {
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(0),
            hotkey: '',
            destHotkey: '5Keep',
            destValidatorDisplayName: 'Keep',
            allPositions: true,
            useRecommendedValidator: false,
            sidesTouched: true,
        });
        const patch = resolveAfterSelectSide({
            state,
            which: 'source',
            side: netuidSide(9),
            positions: [pos(9, '5Solo')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: false,
            validatorNames: {},
        });
        expect(patch?.source).toEqual(netuidSide(9));
        expect(patch?.destHotkey).toBeUndefined();
        expect(patch?.hotkey).toBe('5Solo');
    });
});

describe('resolveStakeFormPatch positions', () => {
    it('upgrades Sell mount default to largest → Available TAO', () => {
        const defaults = defaultStakeSides();
        const state = baseState({
            entryIntent: 'unstake',
            ...defaults,
            useRecommendedValidator: false,
        });
        const patch = resolveStakeFormPatch({
            state,
            reason: 'positions',
            positions: [pos(3, '5A', 1), pos(9, '5B', 99)],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
        });
        expect(patch?.source).toEqual(netuidSide(9));
        expect(patch?.dest).toEqual(FREE_TAO_SIDE);
        expect(patch?.hotkey).toBe('5B');
    });

    it.each([
        { entryIntent: 'unstake' as const, expectedDest: FREE_TAO_SIDE },
        { entryIntent: 'swap' as const, expectedDest: netuidSide(ROOT_SUBNET.netuid) },
    ])(
        'replaces transient Buy Max when $entryIntent resolves to a single position',
        ({ entryIntent, expectedDest }) => {
            const defaults = defaultStakeSides();
            const state = baseState({
                entryIntent,
                ...defaults,
                hotkey: RECOMMENDED_VALIDATOR,
                validatorDisplayName: RECOMMENDED_VALIDATOR_LABEL,
                allPositions: true,
                amountStr: '1.250000000',
                outputAmountStr: '99',
                buyMaxAutofilled: true,
            });

            const patch = resolveStakeFormPatch({
                state,
                reason: 'positions',
                positions: [pos(5, RECOMMENDED_VALIDATOR, 7)],
                positionsLoaded: true,
                minStakeRao: null,
                isFinney: true,
                validatorNames: { [RECOMMENDED_VALIDATOR]: RECOMMENDED_VALIDATOR_LABEL },
            });
            const resolved = { ...state, ...patch };

            expect(resolved.source).toEqual(netuidSide(5));
            expect(resolved.dest).toEqual(expectedDest);
            expect(resolved.amountStr).toBe('7.000000000');
            expect(resolved.outputAmountStr).toBe('');
            expect(resolved.lastEditedField).toBe('input');
            expect(resolved.unstakeAll).toBe(false);
            expect(resolved.buyMaxAutofilled).toBe(false);
        },
    );

    it('replaces transient Buy Max with the all-positions sum after Swap resolves', () => {
        const defaults = defaultStakeSides();
        const state = baseState({
            entryIntent: 'swap',
            ...defaults,
            hotkey: RECOMMENDED_VALIDATOR,
            validatorDisplayName: RECOMMENDED_VALIDATOR_LABEL,
            allPositions: true,
            amountStr: '1.250000000',
            outputAmountStr: '99',
            buyMaxAutofilled: true,
        });

        const patch = resolveStakeFormPatch({
            state,
            reason: 'positions',
            positions: [pos(5, RECOMMENDED_VALIDATOR, 3), pos(5, '5Other', 7)],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: { [RECOMMENDED_VALIDATOR]: RECOMMENDED_VALIDATOR_LABEL },
        });
        const resolved = { ...state, ...patch };

        expect(resolved.source).toEqual(netuidSide(5));
        expect(resolved.dest).toEqual(netuidSide(ROOT_SUBNET.netuid));
        expect(resolved.hotkey).toBe('');
        expect(resolved.amountStr).toBe('10.000000000');
        expect(resolved.outputAmountStr).toBe('');
        expect(resolved.buyMaxAutofilled).toBe(false);
    });

    it('keeps Sell/Swap Stakes prefill while positions are unloading', () => {
        for (const entryIntent of ['unstake', 'swap'] as const) {
            const state = baseState({
                entryIntent,
                source: netuidSide(5),
                dest: entryIntent === 'unstake' ? FREE_TAO_SIDE : netuidSide(0),
                hadPrefillNetuid: true,
                allPositions: true,
                useRecommendedValidator: false,
            });
            const patch = resolveStakeFormPatch({
                state,
                reason: 'positions',
                positions: [],
                positionsLoaded: false,
                minStakeRao: null,
                isFinney: true,
                validatorNames: {},
            });
            expect(patch?.source).toBeUndefined();
            expect(patch?.dest).toBeUndefined();
        }
    });

    it('keeps Sell/Swap Stakes prefill when loaded positions omit the netuid', () => {
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(0),
            hadPrefillNetuid: true,
            allPositions: true,
            useRecommendedValidator: false,
        });
        const patch = resolveStakeFormPatch({
            state,
            reason: 'positions',
            positions: [pos(9, '5Other', 10)],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
        });
        expect(patch?.source).toBeUndefined();
        expect(patch?.dest).toBeUndefined();
    });
});

describe('resolveAmountSlots', () => {
    it('fills allPositions sell sum', () => {
        const r = resolveAmountSlots({
            operation: 'unstake',
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            hotkey: '',
            allPositions: true,
            amountStr: '',
            unstakeAll: false,
            positions: [pos(5, '5A', 3), pos(5, '5B', 7)],
            minStakeRao: null,
            buyMaxAutofilled: false,
        });
        expect(r.amountStr).toBe((10).toFixed(9));
        expect(r.unstakeAll).toBe(true);
    });

    it('keeps a user-entered amount editable when only one source position is eligible', () => {
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(6),
            hotkey: '5Only',
            allPositions: true,
            amountStr: '4.25',
        });
        const patch = resolveStakeFormPatch({
            state,
            reason: 'positions',
            positions: [pos(5, '5Only', 10)],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: { '5Only': 'Only' },
        });

        expect(patch?.amountStr).toBeUndefined();
        expect({ ...state, ...patch }.amountStr).toBe('4.25');
    });

    it('does not activate batch mode from stale positions while the current account is loading', () => {
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(6),
            hotkey: '5Only',
            allPositions: true,
            amountStr: '4.25',
        });
        const patch = resolveStakeFormPatch({
            state,
            reason: 'positions',
            positions: [pos(5, '5OldA', 10), pos(5, '5OldB', 10)],
            positionsLoaded: false,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
        });

        expect(patch?.amountStr).toBeUndefined();
        expect({ ...state, ...patch }.amountStr).toBe('4.25');
    });

    it('buy max autofills once', () => {
        const r = resolveAmountSlots({
            operation: 'stake',
            source: FREE_TAO_SIDE,
            dest: netuidSide(ROOT_SUBNET.netuid),
            hotkey: TAO,
            allPositions: false,
            amountStr: '',
            unstakeAll: false,
            positions: [],
            minStakeRao: null,
            buyMaxAutofilled: false,
            buyMaxReady: true,
            buyMaxAmountStr: '1.5',
        });
        expect(r.amountStr).toBe('1.5');
        expect(r.buyMaxAutofilled).toBe(true);
    });
});

describe('a position worth less than the minimum', () => {
    const small = pos(5, '5Small', 0.001);
    const large = pos(5, '5Large', 10);
    const resolve = (over: Partial<StakeFormResolveState>, positions: StakePositionEntry[]) => {
        const state = baseState({
            entryIntent: 'unstake',
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            hadPrefillNetuid: true,
            allPositions: true,
            ...over,
        });
        const patch = resolveStakeFormPatch({
            state,
            reason: 'positions',
            positions,
            positionsLoaded: true,
            minStakeRao: '2000000',
            isFinney: true,
            validatorNames: {},
        });
        return { ...state, ...patch };
    };

    it.each([
        ['held alone', { hotkey: '' }, [small]],
        ['opened from its own row', { hotkey: '5Small' }, [small]],
        ['picked beside a larger one', { hotkey: '5Small', allPositions: false }, [small, large]],
        ['picked beside two larger ones', { hotkey: '5Small', allPositions: false }, [small, large, pos(5, '5Other')]],
        [
            'picked beside another small one',
            { hotkey: '5Small', allPositions: false },
            [small, pos(5, '5Tiny', 0.0005)],
        ],
    ])('is sold whole when %s', (_, over, positions) => {
        expect(resolve(over, positions)).toMatchObject({
            hotkey: '5Small',
            amountStr: '0.001000000',
            unstakeAll: true,
        });
    });

    it('is not the one a sale proposes beside a larger one', () => {
        expect(resolve({}, [small, large])).toMatchObject({ hotkey: '5Large', unstakeAll: false });
    });

    it('stays out of a swap', () => {
        const swap = { entryIntent: 'swap' as const, dest: netuidSide(7), hotkey: '5Small', allPositions: false };
        expect(resolve(swap, [small]).hotkey).toBe('');
        expect(resolve(swap, [small, large]).hotkey).toBe('5Large');
    });
});

describe('the maximum of a purchase', () => {
    const buy = (
        over: Partial<StakeFormResolveState>,
        max: { buyMaxAmountStr?: string; lastBuyMaxAmountStr?: string },
    ) => {
        const state = baseState({ dest: netuidSide(9), hotkey: TAO, buyMaxAutofilled: true, ...over });
        const patch = resolveStakeFormPatch({
            state,
            reason: 'positions',
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
            buyMaxReady: max.buyMaxAmountStr !== undefined,
            ...max,
        });
        return { ...state, ...patch }.amountStr;
    };

    it('follows the fees of the subnet picked after it was filled', () => {
        expect(buy({ amountStr: '1.5' }, { buyMaxAmountStr: '1.4', lastBuyMaxAmountStr: '1.5' })).toBe('1.4');
        expect(buy({ amountStr: '1.4' }, { buyMaxAmountStr: '1.5', lastBuyMaxAmountStr: '1.4' })).toBe('1.5');
    });

    it('leaves an amount the user typed, or emptied', () => {
        expect(buy({ amountStr: '1' }, { buyMaxAmountStr: '0.9', lastBuyMaxAmountStr: '1.5' })).toBe('1');
        expect(buy({ amountStr: '' }, { buyMaxAmountStr: '1.4', lastBuyMaxAmountStr: '1.5' })).toBe('');
    });

    it('waits for the fees to be read', () => {
        expect(buy({ amountStr: '1.5' }, { lastBuyMaxAmountStr: '1.5' })).toBe('1.5');
    });

    it('is not filled under an amount typed to receive', () => {
        const typed = { outputAmountStr: '1', lastEditedField: 'output', buyMaxAutofilled: false } as const;
        expect(buy(typed, { buyMaxAmountStr: '1.4' })).toBe('');
        expect(buy({ ...typed, lastEditedField: 'input' }, { buyMaxAmountStr: '1.4' })).toBe('1.4');
    });
});

describe('resolveAfterRecommended', () => {
    it('disables automatic recommendations without clearing the selected Finney validator', () => {
        const state = baseState({
            source: FREE_TAO_SIDE,
            dest: netuidSide(0),
            hotkey: RECOMMENDED_VALIDATOR,
            validatorDisplayName: RECOMMENDED_VALIDATOR_LABEL,
            useRecommendedValidator: true,
        });
        const patch = resolveAfterRecommended({
            state,
            enabled: false,
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
        });
        expect(patch?.useRecommendedValidator).toBe(false);
        expect(patch?.hotkey).toBeUndefined();
        expect(patch?.validatorDisplayName).toBeUndefined();
        expect({ ...state, ...patch }).toMatchObject({
            hotkey: RECOMMENDED_VALIDATOR,
            validatorDisplayName: RECOMMENDED_VALIDATOR_LABEL,
        });
    });

    it('keeps Kusanagi selected for a Finney swap until the user chooses another validator', () => {
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(6),
            hotkey: '5Source',
            destHotkey: RECOMMENDED_VALIDATOR,
            destValidatorDisplayName: RECOMMENDED_VALIDATOR_LABEL,
            useRecommendedValidator: true,
        });
        const patch = resolveAfterRecommended({
            state,
            enabled: false,
            positions: [pos(5, '5Source')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: { '5Source': 'Source' },
        });

        expect(patch?.useRecommendedValidator).toBe(false);
        expect(patch?.destHotkey).toBeUndefined();
        expect(patch?.destValidatorDisplayName).toBeUndefined();
        expect({ ...state, ...patch }).toMatchObject({
            destHotkey: RECOMMENDED_VALIDATOR,
            destValidatorDisplayName: RECOMMENDED_VALIDATOR_LABEL,
        });
    });

    it('preserves a manually selected Finney swap validator during positions reconcile', () => {
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(6),
            hotkey: '5Source',
            destHotkey: '5ManualDestination',
            destValidatorDisplayName: 'Manual destination',
            allPositions: false,
            useRecommendedValidator: false,
        });
        const patch = resolveStakeFormPatch({
            state,
            reason: 'positions',
            positions: [pos(5, '5Source')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {
                '5Source': 'Source',
                '5ManualDestination': 'Manual destination',
            },
        });

        expect(patch?.destHotkey).toBeUndefined();
        expect(patch?.destValidatorDisplayName).toBeUndefined();
        expect({ ...state, ...patch }).toMatchObject({
            destHotkey: '5ManualDestination',
            destValidatorDisplayName: 'Manual destination',
        });
    });

    it('commits useRecommendedValidator:true and selects the first RPC validator outside Finney', () => {
        const state = baseState({
            source: FREE_TAO_SIDE,
            dest: netuidSide(0),
            hotkey: '5Other',
            useRecommendedValidator: false,
        });
        const patch = resolveAfterRecommended({
            state,
            enabled: true,
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: false,
            validatorNames: {},
            destinationValidatorQuery: ROOT_QUERY,
            destinationValidatorResource: {
                status: 'ready',
                query: ROOT_QUERY,
                validators: ['5FirstAvailable', '5SecondAvailable'],
            },
        });
        expect(patch?.useRecommendedValidator).toBe(true);
        expect(patch?.hotkey).toBe('5FirstAvailable');
        expect({ ...state, ...patch }.validatorDisplayName).toBe('');
    });

    it('writes the first non-source candidate to destHotkey for a same-subnet swap outside Finney', () => {
        const query: DestinationValidatorQuery = {
            ...ROOT_QUERY,
            netuid: 7,
        };
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(7),
            dest: netuidSide(7),
            hotkey: '5SourceValidator',
            destHotkey: '',
            useRecommendedValidator: false,
        });

        const patch = resolveAfterRecommended({
            state,
            enabled: true,
            positions: [pos(7, '5SourceValidator')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: false,
            validatorNames: { '5DestinationValidator': 'Destination' },
            destinationValidatorQuery: query,
            destinationValidatorResource: {
                status: 'ready',
                query,
                validators: ['5SourceValidator', '5DestinationValidator'],
            },
        });

        expect(patch?.useRecommendedValidator).toBe(true);
        expect(patch?.hotkey).toBeUndefined();
        expect(patch?.destHotkey).toBe('5DestinationValidator');
        expect(patch?.destValidatorDisplayName).toBe('Destination');
    });

    it('selects Kusanagi for Recommended on Finney even when the RPC list is empty', () => {
        const state = baseState({
            source: FREE_TAO_SIDE,
            dest: netuidSide(0),
            hotkey: '5Other',
            useRecommendedValidator: false,
        });
        const patch = resolveAfterRecommended({
            state,
            enabled: true,
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
            destinationValidatorQuery: ROOT_QUERY,
            destinationValidatorResource: { status: 'ready', query: ROOT_QUERY, validators: [] },
        });

        expect(patch?.useRecommendedValidator).toBe(true);
        expect(patch?.hotkey).toBe(RECOMMENDED_VALIDATOR);
        expect(patch?.validatorDisplayName).toBe(RECOMMENDED_VALIDATOR_LABEL);
    });

    it('keeps recommended ON across positions reconcile on non-Finney', () => {
        const state = baseState({
            source: FREE_TAO_SIDE,
            dest: netuidSide(0),
            hotkey: '5FirstAvailable',
            validatorDisplayName: 'First',
            useRecommendedValidator: true,
        });
        const patch = resolveStakeFormPatch({
            state,
            reason: 'positions',
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: false,
            validatorNames: { '5FirstAvailable': 'First' },
            destinationValidatorQuery: ROOT_QUERY,
            destinationValidatorResource: {
                status: 'ready',
                query: ROOT_QUERY,
                validators: ['5FirstAvailable', '5SecondAvailable'],
            },
        });
        expect(patch?.useRecommendedValidator).toBeUndefined();
        expect(patch?.hotkey).toBeUndefined();
    });

    it('selects the first available validator outside Finney when Recommended is OFF', () => {
        const state = baseState({
            source: FREE_TAO_SIDE,
            dest: netuidSide(0),
            hotkey: '',
            useRecommendedValidator: false,
        });
        const patch = resolveStakeFormPatch({
            state,
            reason: 'positions',
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: false,
            validatorNames: {},
            destinationValidatorQuery: ROOT_QUERY,
            destinationValidatorResource: {
                status: 'ready',
                query: ROOT_QUERY,
                validators: ['5OtherAAAAAAAAAAAAAAA111111111111111111111111'],
            },
        });
        expect(patch?.hotkey).toBe('5OtherAAAAAAAAAAAAAAA111111111111111111111111');
        expect({ ...state, ...patch }.hotkey).toBe('5OtherAAAAAAAAAAAAAAA111111111111111111111111');
    });

    it('regression: pre-mutating state drops the flag from the patch', () => {
        const state = baseState({
            hotkey: RECOMMENDED_VALIDATOR,
            useRecommendedValidator: true,
        });
        // Broken call-site pattern — flag already false in input state.
        const patch = resolveStakeFormPatch({
            state: { ...state, useRecommendedValidator: false },
            reason: 'recommended',
            recommendedEnabled: false,
            positions: [],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
        });
        // With recommendedEnabled the desired value is applied, but patchFromDiff
        // still won't emit the flag if before/after both already false.
        expect(patch?.useRecommendedValidator).toBeUndefined();
    });
});

describe('resolveAfterFlip', () => {
    it('swaps sides and clears validators for refill', () => {
        const state = baseState({
            source: FREE_TAO_SIDE,
            dest: netuidSide(5),
            hotkey: RECOMMENDED_VALIDATOR,
            amountStr: '10',
            outputAmountStr: '20',
            useRecommendedValidator: true,
        });
        const patch = resolveAfterFlip({
            state,
            positions: [pos(5, '5A')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
            hasFreeTao: true,
        });
        expect(patch?.source).toEqual(netuidSide(5));
        expect(patch?.dest).toEqual(FREE_TAO_SIDE);
        // Flip swaps amounts, then sell auto-fill replaces input with position stake.
        expect(patch?.amountStr).toBe('10.000000000');
        expect(patch?.outputAmountStr).toBe('10');
        expect(patch?.hotkey).toBe('5A');
    });

    it('smart-flips Buy Root with no Root stake to largest Sell', () => {
        const state = baseState({
            source: FREE_TAO_SIDE,
            dest: netuidSide(ROOT_SUBNET.netuid),
            hotkey: RECOMMENDED_VALIDATOR,
            useRecommendedValidator: true,
        });
        const patch = resolveAfterFlip({
            state,
            positions: [pos(5, '5A', 10)],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
            hasFreeTao: true,
        });
        expect(patch?.source).toEqual(netuidSide(5));
        expect(patch?.dest).toEqual(FREE_TAO_SIDE);
        expect(patch?.hotkey).toBe('5A');
    });

    it('does not auto-enable allPositions on flip clearHotkey with multi positions', () => {
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(10),
            allPositions: false,
            hotkey: '5A',
            useRecommendedValidator: false,
            sidesTouched: true,
        });
        const patch = resolveAfterFlip({
            state,
            positions: [pos(5, '5A'), pos(5, '5B'), pos(10, '5C')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
            hasFreeTao: true,
        });
        expect(patch?.allPositions === true).toBe(false);
        expect(patch?.hadPrefillNetuid === false || patch?.hadPrefillNetuid === undefined).toBe(true);
    });

    it('keeps allPositions true on swap flip when still multi-eligible', () => {
        const state = baseState({
            entryIntent: 'swap',
            source: netuidSide(5),
            dest: netuidSide(10),
            allPositions: true,
            hadPrefillNetuid: true,
            useRecommendedValidator: false,
            sidesTouched: true,
        });
        const patch = resolveAfterFlip({
            state,
            positions: [pos(5, '5A'), pos(5, '5B'), pos(10, '5C'), pos(10, '5D')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
            hasFreeTao: true,
        });
        // Flip 5→10 becomes From=10; multi on 10 → preference stays true (undefined patch = unchanged).
        expect(patch?.allPositions).toBeUndefined();
        expect(patch?.hadPrefillNetuid).toBe(false);
    });

    it('preserves allPositions preference across Sell → Buy flip', () => {
        const state = baseState({
            entryIntent: 'unstake',
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            allPositions: true,
            useRecommendedValidator: false,
            sidesTouched: true,
        });
        const toBuy = resolveAfterFlip({
            state,
            positions: [pos(5, '5A'), pos(5, '5B')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
            hasFreeTao: true,
        });
        expect(toBuy?.source).toEqual(FREE_TAO_SIDE);
        expect(toBuy?.allPositions).toBeUndefined(); // preference stays true

        const afterBuy = { ...state, ...toBuy, allPositions: toBuy?.allPositions ?? state.allPositions };
        expect(afterBuy.allPositions).toBe(true);

        const backToSell = resolveAfterFlip({
            state: afterBuy,
            positions: [pos(5, '5A'), pos(5, '5B')],
            positionsLoaded: true,
            minStakeRao: null,
            isFinney: true,
            validatorNames: {},
            hasFreeTao: true,
        });
        expect(backToSell?.source).toEqual(netuidSide(5));
        expect(backToSell?.allPositions === false).toBe(false);
    });

    it.each([
        ['every position', [pos(9, '5A', 7), pos(9, '5B', 5)]],
        ['a position under the minimum', [pos(9, '5A', 0.01)]],
    ])('gives a purchase back as it was after a sale of %s', (_, positions) => {
        const input = {
            positions,
            positionsLoaded: true,
            minStakeRao: String(1e9),
            isFinney: true,
            validatorNames: {},
            hasFreeTao: true,
        };
        const purchase = baseState({ dest: netuidSide(9), hotkey: TAO, allPositions: true, amountStr: '0.3' });
        const sale = { ...purchase, ...resolveAfterFlip({ ...input, state: purchase }) };
        expect(sale).toMatchObject({ source: netuidSide(9), dest: FREE_TAO_SIDE, unstakeAll: true });
        const back = { ...sale, ...resolveAfterFlip({ ...input, state: sale }) };
        expect(back).toMatchObject({
            source: FREE_TAO_SIDE,
            dest: netuidSide(9),
            amountStr: '0.3',
            lastEditedField: 'input',
            unstakeAll: false,
        });
    });

    describe('moves the amounts', () => {
        const press = (state: StakeFormResolveState, positions = [pos(9, '5A', 20)]): StakeFormResolveState => ({
            ...state,
            ...resolveAfterFlip({
                state,
                positions,
                positionsLoaded: true,
                minStakeRao: null,
                isFinney: true,
                validatorNames: {},
                hasFreeTao: true,
            }),
        });
        const toRoot = (over: Partial<StakeFormResolveState>) =>
            baseState({ entryIntent: 'swap', source: netuidSide(9), dest: netuidSide(0), hotkey: '5A', ...over });
        const sameSubnet = { source: netuidSide(9), dest: netuidSide(9), lastEditedField: 'input' };

        it.each([
            ['the whole of a position', { amountStr: '20.000000000' }, '20.000000000'],
            ['an amount that was typed', { amountStr: '3', isAmountTyped: true }, '3'],
        ])('with their token only: %s is still what leaves the same subnet', (_, amounts, amountStr) => {
            const after = press(toRoot(amounts));
            expect(after).toMatchObject({ ...sameSubnet, amountStr, outputAmountStr: '' });
        });

        it.each([
            ['the whole of the position picked goes with it', { amountStr: '20.000000000' }, ''],
            ['an amount that was typed is for the one picked next', { amountStr: '3', isAmountTyped: true }, '3'],
        ])('with their token only, when several are held: %s', (_, amounts, amountStr) => {
            const after = press(toRoot({ ...amounts, allPositions: false }), [pos(9, '5A', 20), pos(9, '5B', 30)]);
            expect(after).toMatchObject({ ...sameSubnet, hotkey: '', amountStr, outputAmountStr: '' });
        });

        it('with their token only: what was to be received of another one is forgotten', () => {
            const typed = { outputAmountStr: '3', lastEditedField: 'output', isAmountTyped: true } as const;
            const whole = { amountStr: '20.000000000', outputAmountStr: '', isAmountTyped: false };
            expect(press(toRoot(typed))).toMatchObject({ ...sameSubnet, ...whole });
        });

        it.each([1, 2])('so that a purchase of what was typed comes back as it was, with %i validators', (count) => {
            const positions = [pos(9, '5A', 20), pos(9, '5B', 30)].slice(0, count);
            const purchase = baseState({
                dest: netuidSide(9),
                hotkey: TAO,
                allPositions: true,
                outputAmountStr: '7',
                lastEditedField: 'output',
                isAmountTyped: true,
            });
            const sale = press(purchase, positions);
            expect(sale).toMatchObject({ source: netuidSide(9), dest: FREE_TAO_SIDE, unstakeAll: false });
            expect(sale).toMatchObject({ amountStr: '7', lastEditedField: 'input', hotkey: count === 1 ? '5A' : '' });
            const back = { source: FREE_TAO_SIDE, outputAmountStr: '7', lastEditedField: 'output' };
            expect(press(sale, positions)).toMatchObject(back);
        });

        it.each([
            ['a purchase at its maximum', { hotkey: TAO, amountStr: '4.9', buyMaxAutofilled: true }],
            [
                'a swap of a whole position',
                { entryIntent: 'swap', source: netuidSide(5), hotkey: '5C', amountStr: '75.000000000' },
            ],
        ] as const)('so that %s comes back whole from a subnet where none is picked', (_, set) => {
            const positions = [pos(5, '5C', 75), pos(9, '5A', 20), pos(9, '5B', 30)];
            const settled = (state: StakeFormResolveState): StakeFormResolveState => ({
                ...state,
                ...resolveStakeFormPatch({
                    state,
                    reason: 'positions',
                    positions,
                    positionsLoaded: true,
                    minStakeRao: null,
                    isFinney: true,
                    validatorNames: {},
                    buyMaxReady: state.source.kind === 'freeTao',
                    buyMaxAmountStr: '4.9',
                    lastBuyMaxAmountStr: '4.9',
                }),
            });
            const before = settled(baseState({ dest: netuidSide(9), allPositions: false, ...set }));
            expect(before).toMatchObject({ amountStr: set.amountStr, lastEditedField: 'input' });
            const sale = settled(press(before, positions));
            expect(sale).toMatchObject({ source: netuidSide(9), hotkey: '', amountStr: '' });
            const { source, dest, amountStr, lastEditedField } = before;
            expect(settled(press(sale, positions))).toMatchObject({ source, dest, amountStr, lastEditedField });
        });
    });

    it('returns null when smart flip is a no-op', () => {
        const state = baseState({
            source: FREE_TAO_SIDE,
            dest: netuidSide(0),
        });
        expect(
            resolveAfterFlip({
                state,
                positions: [],
                positionsLoaded: true,
                minStakeRao: null,
                isFinney: true,
                validatorNames: {},
                hasFreeTao: false,
            }),
        ).toBeNull();
    });
});
