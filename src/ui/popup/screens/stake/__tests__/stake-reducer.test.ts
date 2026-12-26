// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../../shared/staking-preferences';
import {
    stakeReducer,
    createInitialState,
    isSetByOutput,
    buildConfirmQuote,
    orderKey,
    type StakeWizardState,
    type StakeWizardAction,
} from '../stakeReducer';
import { FREE_TAO_SIDE, getSelectedNetuid, netuidSide, routeDestNetuid, type StakeSide } from '../stakeSides';
import { DEFAULT_SLIPPAGE_SETTING, type SlippageSetting } from '../slippage';
import { buildStakeWizardState } from './stake-state-test-utils';

const MOCK_ACCOUNT_A = {
    id: 'mock-a',
    address: '5AccountA',
    label: 'Alice',
    createdAt: '2024-01-01T00:00:00Z',
    signer: { kind: 'software' as const },
};
const MOCK_ACCOUNT_B = {
    id: 'mock-b',
    address: '5AccountB',
    label: 'Bob',
    createdAt: '2024-01-01T00:00:00Z',
    signer: { kind: 'software' as const },
};

function baseState(overrides: Parameters<typeof buildStakeWizardState>[0] = {}): StakeWizardState {
    return buildStakeWizardState(overrides);
}

function reduce(state: StakeWizardState, action: StakeWizardAction): StakeWizardState {
    return stakeReducer(state, action);
}

describe('stakeReducer', () => {
    describe('createInitialState', () => {
        it('creates state with correct defaults', () => {
            const state = createInitialState();
            expect(state.entryIntent).toBe('stake');
            expect(state.source).toEqual(FREE_TAO_SIDE);
            expect(state.dest).toEqual(netuidSide(0));
            expect(state.sidesTouched).toBe(false);
            expect(state.hadPrefillNetuid).toBe(false);
            expect(state.stage).toBe('form');
            expect(state.senderAccount).toBeNull();
            expect(getSelectedNetuid(state.source, state.dest)).toBe(0);
            expect(state.hotkey).toBe('');
            expect(state.amountStr).toBe('');
            expect(state.outputAmountStr).toBe('');
            expect(state.lastEditedField).toBe('input');
            expect(state.unstakeAll).toBe(false);
            expect(state.allPositions).toBe(true);
            expect(routeDestNetuid(state.source, state.dest)).toBeNull();
            expect(state.destHotkey).toBe('');
            expect(state.validatorDisplayName).toBe('');
            expect(state.destValidatorDisplayName).toBe('');
            expect(state.formError).toBe('');
            expect(state.slippage).toEqual(DEFAULT_SLIPPAGE_SETTING);
            expect(state.allowPartial).toBe(false);
            expect(state.useRecommendedValidator).toBe(true);
            expect(state.mevShield).toBe(DEFAULT_STAKING_PREFERENCES.mevShield);
            expect(state.relayEnabled).toBe(DEFAULT_STAKING_PREFERENCES.relayEnabled);
            expect(state.compensateRelayFee).toBe(DEFAULT_STAKING_PREFERENCES.compensateRelayFee);
            expect(state.relayMode).toBe(DEFAULT_STAKING_PREFERENCES.relayMode);
            expect(state.personalRelayAddress).toBeUndefined();
            expect(state.executionKind).toBe('direct');
            expect(state.feeStr).toBe('');
            expect(state.wrapperFeeStr).toBe('');
            expect(state.confirmQuote).toBeNull();
            expect(state.password).toBe('');
            expect(state.loading).toBe(false);
            expect(state.activeOperationId).toBeNull();
            expect(state.relaySignStarted).toBe(false);
            expect(state.txHash).toBe('');
            expect(state.blockHash).toBe('');
            expect(state.innerTxHash).toBe('');
            expect(state.viaMevShield).toBe(false);
        });

        it('accepts preference overrides', () => {
            const state = createInitialState({
                mevShield: false,
                relayEnabled: false,
                relayMode: 'personal',
                personalRelayAddress: '5Relay',
                compensateRelayFee: true,
            });
            expect(state.mevShield).toBe(false);
            expect(state.relayEnabled).toBe(false);
            expect(state.relayMode).toBe('personal');
            expect(state.personalRelayAddress).toBe('5Relay');
            expect(state.compensateRelayFee).toBe(true);
        });

        it('defaults all positions on for sell/swap without netuid', () => {
            const unstake = createInitialState({ entryIntent: 'unstake' });
            expect(unstake.source).toEqual(FREE_TAO_SIDE);
            expect(unstake.dest).toEqual(netuidSide(0));
            expect(unstake.allPositions).toBe(true);
            const swap = createInitialState({ entryIntent: 'swap' });
            expect(swap.source).toEqual(FREE_TAO_SIDE);
            expect(swap.dest).toEqual(netuidSide(0));
            expect(swap.allPositions).toBe(true);
        });

        it('defaults sell/swap with netuid prefill to all positions', () => {
            expect(createInitialState({ entryIntent: 'unstake', netuid: 5 }).allPositions).toBe(true);
            expect(createInitialState({ entryIntent: 'swap', netuid: 5 }).allPositions).toBe(true);
        });

        it('defaults all positions on even for a prefilled hotkey flow', () => {
            const state = createInitialState({ entryIntent: 'unstake', netuid: 5, hotkey: '5Prefilled' });
            expect(state.allPositions).toBe(true);
            expect(state.hotkey).toBe('5Prefilled');
            expect(state.hadPrefillNetuid).toBe(true);
        });

        it('uses the default sides when entryIntent is null', () => {
            const state = createInitialState({ entryIntent: null });
            expect(state.source).toEqual(FREE_TAO_SIDE);
            expect(state.dest).toEqual(netuidSide(0));
            expect(state.allPositions).toBe(true);
        });

        it('restores the all-positions default when the Swap page is opened again', () => {
            const currentSession = reduce(createInitialState({ entryIntent: 'swap' }), {
                type: 'SET_ALL_POSITIONS',
                enabled: false,
            });
            expect(currentSession.allPositions).toBe(false);

            const reopenedSession = createInitialState({ entryIntent: 'swap' });
            expect(reopenedSession.allPositions).toBe(true);
        });
    });

    describe('SET_SENDER', () => {
        it('keeps sides and clears amounts/hotkeys when setting new account', () => {
            const before = baseState({
                entryIntent: 'unstake',
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                senderAccount: MOCK_ACCOUNT_A,
                hotkey: '5Hot',
                validatorDisplayName: 'Val',
                amountStr: '10',
                outputAmountStr: '20',
                lastEditedField: 'output',
                unstakeAll: true,
                allPositions: true,
                executionKind: 'proxy',
                selectedExecutionRouteId: 'route_1',
                formError: 'err',
            });

            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_B });

            expect(after.senderAccount).toBe(MOCK_ACCOUNT_B);
            expect(after.source).toEqual(before.source);
            expect(after.dest).toEqual(before.dest);
            expect(after.hotkey).toBe('');
            expect(after.validatorDisplayName).toBe('');
            expect(after.amountStr).toBe('');
            expect(after.outputAmountStr).toBe('');
            expect(after.lastEditedField).toBe('input');
            expect(after.unstakeAll).toBe(false);
            expect(after.allPositions).toBe(true);
            expect(after.executionKind).toBe('direct');
            expect(after.selectedExecutionRouteId).toBeUndefined();
            expect(after.formError).toBe('');
        });

        it('preserves an all-positions opt-out while the Swap page remains open', () => {
            const before = baseState({
                entryIntent: 'swap',
                source: netuidSide(5),
                dest: netuidSide(0),
                senderAccount: MOCK_ACCOUNT_A,
                allPositions: false,
            });

            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_B });

            expect(after.allPositions).toBe(false);
        });

        it('clears hadPrefillNetuid on non-initial sender change', () => {
            const before = {
                ...createInitialState({ entryIntent: 'unstake', netuid: 5 }),
                senderAccount: MOCK_ACCOUNT_A,
            };
            expect(before.hadPrefillNetuid).toBe(true);
            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_B });
            expect(after.hadPrefillNetuid).toBe(false);
        });

        it('clears destHotkey and destValidatorDisplayName on sender change', () => {
            const before = baseState({
                senderAccount: MOCK_ACCOUNT_A,
                destHotkey: '5DestHot',
                destValidatorDisplayName: 'DestVal',
            });
            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_B });
            expect(after.destHotkey).toBe('');
            expect(after.destValidatorDisplayName).toBe('');
        });

        it('clears personalRelayAddress if it matches new sender address', () => {
            const before = baseState({
                personalRelayAddress: MOCK_ACCOUNT_B.address,
            });
            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_B });
            expect(after.personalRelayAddress).toBeUndefined();
        });

        it('keeps personalRelayAddress if it differs from new sender', () => {
            const before = baseState({
                personalRelayAddress: '5Relay',
            });
            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_B });
            expect(after.personalRelayAddress).toBe('5Relay');
        });

        it('handles null account', () => {
            const before = baseState({ senderAccount: MOCK_ACCOUNT_A });
            const after = reduce(before, { type: 'SET_SENDER', account: null });
            expect(after.senderAccount).toBeNull();
        });

        it('resets explicit proxy execution when changing account', () => {
            const before = baseState({
                senderAccount: MOCK_ACCOUNT_A,
                executionKind: 'proxy',
                selectedExecutionRouteId: 'route_1',
            });
            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_B });
            expect(after.executionKind).toBe('direct');
            expect(after.selectedExecutionRouteId).toBeUndefined();
        });

        it('preserves sides and hotkey on initial sender selection', () => {
            const before = baseState({
                senderAccount: null,
                entryIntent: 'stake',
                source: FREE_TAO_SIDE,
                dest: netuidSide(5),
                hotkey: '5Hot',
                validatorDisplayName: 'Val',
            });
            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_A });
            expect(after.senderAccount).toBe(MOCK_ACCOUNT_A);
            expect(after.dest).toEqual(netuidSide(5));
            expect(after.hotkey).toBe('5Hot');
            expect(after.validatorDisplayName).toBe('Val');
            expect(after.amountStr).toBe('');
            expect(after.formError).toBe('');
        });

        it.each<[string, StakeWizardAction]>([
            ['spend', { type: 'SET_INPUT_AMOUNT', amount: '1' }],
            ['receive', { type: 'SET_OUTPUT_AMOUNT', amount: '1' }],
        ])('keeps the amount to %s typed before the first account is known', (_, typed) => {
            const before = reduce(baseState({ senderAccount: null }), typed);
            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_A });
            expect(after).toEqual({ ...before, senderAccount: MOCK_ACCOUNT_A });
        });

        it('keeps sides and clears hotkey when changing sender', () => {
            const before = baseState({
                senderAccount: MOCK_ACCOUNT_A,
                entryIntent: 'stake',
                source: FREE_TAO_SIDE,
                dest: netuidSide(5),
                hotkey: '5Hot',
                validatorDisplayName: 'Val',
            });
            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_B });
            expect(after.senderAccount).toBe(MOCK_ACCOUNT_B);
            expect(after.dest).toEqual(netuidSide(5));
            expect(after.hotkey).toBe('');
            expect(after.validatorDisplayName).toBe('');
        });
    });

    describe('SET_EXECUTION_KIND', () => {
        it('sets proxy execution with route id', () => {
            const before = baseState({ executionKind: 'direct' });
            const after = reduce(before, { type: 'SET_EXECUTION_KIND', kind: 'proxy', routeId: 'route_1' });
            expect(after.executionKind).toBe('proxy');
            expect(after.selectedExecutionRouteId).toBe('route_1');
        });

        it('clears route id when returning to direct', () => {
            const before = baseState({ executionKind: 'proxy', selectedExecutionRouteId: 'route_1' });
            const after = reduce(before, { type: 'SET_EXECUTION_KIND', kind: 'direct' });
            expect(after.executionKind).toBe('direct');
            expect(after.selectedExecutionRouteId).toBeUndefined();
        });

        it('returns same state reference when kind and route are unchanged', () => {
            const before = baseState({ executionKind: 'proxy', selectedExecutionRouteId: 'route_1' });
            const after = reduce(before, { type: 'SET_EXECUTION_KIND', kind: 'proxy', routeId: 'route_1' });
            expect(after).toBe(before);
        });
    });

    describe('SET_INPUT_AMOUNT', () => {
        it('sets amountStr and lastEditedField to input', () => {
            const before = baseState({ lastEditedField: 'output' });
            const after = reduce(before, { type: 'SET_INPUT_AMOUNT', amount: '1.5' });
            expect(after.amountStr).toBe('1.5');
            expect(after.lastEditedField).toBe('input');
        });

        it('resets unstakeAll to false', () => {
            const before = baseState({ unstakeAll: true });
            const after = reduce(before, { type: 'SET_INPUT_AMOUNT', amount: '2' });
            expect(after.unstakeAll).toBe(false);
        });

        it('takes the place of the maximum that a purchase fills once', () => {
            const typed = (source: StakeSide, buyMaxAutofilled = false) =>
                reduce(baseState({ source, buyMaxAutofilled }), { type: 'SET_INPUT_AMOUNT', amount: '2' })
                    .buyMaxAutofilled;
            expect(typed(FREE_TAO_SIDE)).toBe(true);
            expect(typed(netuidSide(5))).toBe(false);
            expect(typed(netuidSide(5), true)).toBe(true);
        });

        it('clears a stale form error when the user changes the amount', () => {
            const after = reduce(baseState({ formError: 'Invalid amount' }), {
                type: 'SET_INPUT_AMOUNT',
                amount: '2',
            });
            expect(after.formError).toBe('');
        });
    });

    it.each<[string, StakeWizardAction, boolean]>([
        ['an amount typed to sell', { type: 'SET_INPUT_AMOUNT', amount: '2' }, true],
        ['an amount typed to receive', { type: 'SET_OUTPUT_AMOUNT', amount: '2' }, true],
        ['a box emptied by hand', { type: 'SET_INPUT_AMOUNT', amount: '' }, true],
        ['the maximum', { type: 'SET_INPUT_AMOUNT', amount: '2', isMax: true }, false],
        ['every position', { type: 'SET_ALL_POSITIONS', enabled: true }, false],
        ['every position no more', { type: 'SET_ALL_POSITIONS', enabled: false }, false],
        ['another account', { type: 'SET_SENDER', account: MOCK_ACCOUNT_B }, false],
    ])('knows whether %s was typed: %s', (_, action, isAmountTyped) => {
        const before = baseState({ senderAccount: MOCK_ACCOUNT_A, isAmountTyped: !isAmountTyped });
        expect(reduce(before, action).isAmountTyped).toBe(isAmountTyped);
    });

    describe('isSetByOutput', () => {
        it('takes the amount to receive, unless everything is sold', () => {
            const typed = reduce(baseState(), { type: 'SET_OUTPUT_AMOUNT', amount: '100' });
            expect(isSetByOutput(typed, false)).toBe(true);
            expect(isSetByOutput(typed, true)).toBe(false);
            expect(isSetByOutput({ ...typed, unstakeAll: true }, false)).toBe(false);
            expect(isSetByOutput({ ...typed, lastEditedField: 'input' }, false)).toBe(false);
        });
    });

    describe('SET_OUTPUT_AMOUNT', () => {
        it('sets outputAmountStr and lastEditedField to output', () => {
            const before = baseState();
            const after = reduce(before, { type: 'SET_OUTPUT_AMOUNT', amount: '100' });
            expect(after.outputAmountStr).toBe('100');
            expect(after.lastEditedField).toBe('output');
        });

        it('resets unstakeAll to false', () => {
            const before = baseState({ unstakeAll: true });
            const after = reduce(before, { type: 'SET_OUTPUT_AMOUNT', amount: '50' });
            expect(after.unstakeAll).toBe(false);
        });

        it('clears a stale form error when the user changes the output amount', () => {
            const after = reduce(baseState({ formError: 'Invalid amount' }), {
                type: 'SET_OUTPUT_AMOUNT',
                amount: '50',
            });
            expect(after.formError).toBe('');
        });
    });

    describe('form error invalidation', () => {
        it.each<StakeWizardAction>([
            { type: 'SET_HOTKEY', hotkey: '5NewHotkey', displayName: 'Validator' },
            { type: 'SET_DEST_HOTKEY', hotkey: '5NewDestination', displayName: 'Destination' },
            { type: 'SET_ALL_POSITIONS', enabled: false },
            { type: 'SET_UNSTAKE_ALL', enabled: true },
            { type: 'SET_EXECUTION_KIND', kind: 'proxy', routeId: 'route_1' },
        ])('clears a stale error after a validation-driving edit ($type)', (action) => {
            expect(reduce(baseState({ formError: 'Stale validation error' }), action).formError).toBe('');
        });

        it('clears a stale error when an atomic form patch changes validation inputs', () => {
            const after = reduce(baseState({ formError: 'Stale validation error' }), {
                type: 'APPLY_FORM_PATCH',
                patch: { destHotkey: '5Destination' },
            });
            expect(after.formError).toBe('');
        });

        it('keeps a form error when a patch only refreshes a display label', () => {
            const after = reduce(baseState({ formError: 'Keep this error' }), {
                type: 'APPLY_FORM_PATCH',
                patch: { validatorDisplayName: 'Updated label' },
            });
            expect(after.formError).toBe('Keep this error');
        });
    });

    describe('slippage reset on route change', () => {
        it('SET_SENDER (non-initial) resets price slippage', () => {
            const before = baseState({
                senderAccount: MOCK_ACCOUNT_A,
                slippage: { mode: 'price', price: '0.123', accepted: true } as SlippageSetting,
            });
            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_B });
            expect(after.slippage).toEqual(DEFAULT_SLIPPAGE_SETTING);
        });

        it('SET_SENDER (initial) preserves slippage', () => {
            const before = baseState({
                senderAccount: null,
                slippage: { mode: 'price', price: '0.123', accepted: true } as SlippageSetting,
            });
            const after = reduce(before, { type: 'SET_SENDER', account: MOCK_ACCOUNT_A });
            expect(after.slippage).toEqual({ mode: 'price', price: '0.123', accepted: true });
        });
    });

    describe('SET_STAGE', () => {
        it('sets stage without resetting form fields', () => {
            const before = baseState({
                amountStr: '10',
                hotkey: '5Hot',
                entryIntent: 'stake',
                source: FREE_TAO_SIDE,
                dest: netuidSide(5),
            });
            const after = reduce(before, { type: 'SET_STAGE', stage: 'confirm' });
            expect(after.stage).toBe('confirm');
            expect(after.amountStr).toBe('10');
            expect(after.hotkey).toBe('5Hot');
            expect(getSelectedNetuid(after.source, after.dest)).toBe(5);
        });
    });

    describe('GO_BACK_TO_FORM', () => {
        it('returns to form stage and clears password/loading/confirmQuote', () => {
            const before = baseState({
                stage: 'confirm',
                password: 'secret',
                loading: true,
                amountStr: '10',
                confirmQuote: {
                    estimatedOutputRao: '1',
                    priceImpact: '-0.1%',
                    destPriceImpact: null,
                    limitPriceRao: '99',
                    genesisHash: '0x16',
                },
            });
            const after = reduce(before, { type: 'GO_BACK_TO_FORM' });
            expect(after.stage).toBe('form');
            expect(after.password).toBe('');
            expect(after.loading).toBe(false);
            expect(after.confirmQuote).toBeNull();
            expect(after.feeStr).toBe('');
            expect(after.wrapperFeeStr).toBe('');
            expect(after.amountStr).toBe('10');
        });
    });

    describe('RETURN_TO_STAKING_FORM', () => {
        it('returns to form and clears snapshot/fees but preserves password', () => {
            const before = baseState({
                stage: 'confirm',
                password: 'secret',
                feeStr: '100',
                wrapperFeeStr: '50',
                confirmQuote: {
                    estimatedOutputRao: '1',
                    priceImpact: '-0.1%',
                    destPriceImpact: null,
                    limitPriceRao: '99',
                    genesisHash: '0x16',
                },
            });
            const after = reduce(before, { type: 'RETURN_TO_STAKING_FORM' });
            expect(after.stage).toBe('form');
            expect(after.password).toBe('secret');
            expect(after.confirmQuote).toBeNull();
            expect(after.feeStr).toBe('');
            expect(after.wrapperFeeStr).toBe('');
            expect(after.loading).toBe(false);
        });
    });

    describe('buildConfirmQuote', () => {
        it('stores resolved limit independent of quote limitPriceRao', () => {
            const result = buildConfirmQuote(
                {
                    estimatedOutputRao: '500000000',
                    priceImpact: '0.05',
                    destPriceImpact: null,
                },
                '42',
                '0x16',
            );
            expect(result.limitPriceRao).toBe('42');
        });
    });

    describe('ENTER_CONFIRM', () => {
        it('sets fee, frozen quote snapshot, and confirm stage atomically', () => {
            const before = baseState();
            const after = reduce(before, {
                type: 'ENTER_CONFIRM',
                order: orderKey(before),
                feeStr: '100',
                wrapperFeeStr: '50',
                confirmQuote: {
                    estimatedOutputRao: '500000000',
                    priceImpact: '-0.12%',
                    destPriceImpact: null,
                    limitPriceRao: '123456789',
                    genesisHash: '0x16',
                },
            });
            expect(after.stage).toBe('confirm');
            expect(after.feeStr).toBe('100');
            expect(after.wrapperFeeStr).toBe('50');
            expect(after.confirmQuote).toEqual({
                estimatedOutputRao: '500000000',
                priceImpact: '-0.12%',
                destPriceImpact: null,
                limitPriceRao: '123456789',
                genesisHash: '0x16',
            });
            expect(after.callJson).toBeNull();
        });

        it('stores callJson from fee estimation', () => {
            const extrinsicJson = { section: 'subtensorModule', method: 'moveStake', args: { netuid: '62' } };
            const before = baseState();
            const after = reduce(before, {
                type: 'ENTER_CONFIRM',
                order: orderKey(before),
                feeStr: '100',
                wrapperFeeStr: '',
                confirmQuote: {
                    estimatedOutputRao: '500000000',
                    priceImpact: '-0.12%',
                    destPriceImpact: null,
                    limitPriceRao: '0',
                    genesisHash: '0x16',
                },
                callJson: extrinsicJson,
            });
            expect(after.callJson).toEqual(extrinsicJson);
        });

        const enter = (order: string, amountStr?: string): StakeWizardAction => ({
            type: 'ENTER_CONFIRM',
            order,
            amountStr,
            feeStr: '100',
            wrapperFeeStr: '',
            confirmQuote: buildConfirmQuote(
                { estimatedOutputRao: '1', priceImpact: null, destPriceImpact: null },
                '0',
                '0x16',
            ),
        });

        it.each<[string, StakeWizardAction]>([
            ['amount', { type: 'SET_INPUT_AMOUNT', amount: '9' }],
            ['output', { type: 'SET_OUTPUT_AMOUNT', amount: '9' }],
            ['validator', { type: 'SET_HOTKEY', hotkey: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty' }],
            ['whole position', { type: 'SET_UNSTAKE_ALL', enabled: true }],
            ['partial fill', { type: 'SET_ALLOW_PARTIAL', enabled: true }],
            ['MEV Shield', { type: 'SET_MEV_SHIELD', enabled: false }],
            ['account that signs', { type: 'SET_EXECUTION_KIND', kind: 'proxy', routeId: 'route-1' }],
        ])('stays on the form when the %s changed while its fees loaded', (_, edit) => {
            const clicked = baseState({ amountStr: '1', mevShield: true, allowPartial: false });
            const edited = reduce(clicked, edit);
            expect(edited).not.toBe(clicked);
            expect(reduce(edited, enter(orderKey(clicked)))).toBe(edited);
            expect(reduce(edited, enter(orderKey(edited))).stage).toBe('confirm');
        });

        it('takes the amount an order typed by its output comes to', () => {
            const clicked = baseState({ outputAmountStr: '100', lastEditedField: 'output', amountStr: '7' });
            expect(reduce(clicked, enter(orderKey(clicked), '1.000703943'))).toMatchObject({
                stage: 'confirm',
                amountStr: '1.000703943',
                lastEditedField: 'input',
            });
        });
    });

    describe('SET_MEV_SHIELD', () => {
        it('sets mevShield without changing relayEnabled', () => {
            const before = baseState({ mevShield: true, relayEnabled: true });
            const after = reduce(before, { type: 'SET_MEV_SHIELD', enabled: false });
            expect(after.mevShield).toBe(false);
            expect(after.relayEnabled).toBe(true);
        });
    });

    describe('SET_TX_RESULT', () => {
        it('sets result fields and transitions to result stage', () => {
            const before = baseState({ stage: 'confirm', loading: true });
            const after = reduce(before, {
                type: 'SET_TX_RESULT',
                txHash: '0xabc',
                blockHash: '0xdef',
                innerTxHash: '0x123',
                viaMevShield: true,
            });
            expect(after.stage).toBe('result');
            expect(after.loading).toBe(false);
            expect(after.txHash).toBe('0xabc');
            expect(after.blockHash).toBe('0xdef');
            expect(after.innerTxHash).toBe('0x123');
            expect(after.viaMevShield).toBe(true);
        });

        it('defaults optional fields', () => {
            const after = reduce(baseState(), {
                type: 'SET_TX_RESULT',
                txHash: '0xabc',
                blockHash: '0xdef',
            });
            expect(after.innerTxHash).toBe('');
            expect(after.viaMevShield).toBe(false);
        });
    });

    describe('RECONCILE_RELAY', () => {
        it('updates relay settings', () => {
            const before = baseState();
            const after = reduce(before, {
                type: 'RECONCILE_RELAY',
                relayEnabled: false,
                relayMode: 'personal',
                personalRelayAddress: '5Relay',
            });
            expect(after.relayEnabled).toBe(false);
            expect(after.relayMode).toBe('personal');
            expect(after.personalRelayAddress).toBe('5Relay');
        });

        it('returns same state reference when relay fields are unchanged', () => {
            const before = baseState({
                relayEnabled: false,
                relayMode: 'personal',
                personalRelayAddress: '5Relay',
            });
            const after = reduce(before, {
                type: 'RECONCILE_RELAY',
                relayEnabled: false,
                relayMode: 'personal',
                personalRelayAddress: '5Relay',
            });
            expect(after).toBe(before);
        });
    });

    describe('SET_ALL_POSITIONS', () => {
        it('resets bidirectional fields when enabled', () => {
            const before = baseState({
                hotkey: '5Hot',
                validatorDisplayName: 'Validator',
                lastEditedField: 'output',
                outputAmountStr: '100',
            });
            const after = reduce(before, { type: 'SET_ALL_POSITIONS', enabled: true });
            expect(after.allPositions).toBe(true);
            expect(after.hotkey).toBe('');
            expect(after.validatorDisplayName).toBe('');
            expect(after.lastEditedField).toBe('input');
            expect(after.outputAmountStr).toBe('');
        });

        it('resets amount, output, unstakeAll and lastEditedField when disabled', () => {
            const before = baseState({
                allPositions: true,
                amountStr: '999.123',
                outputAmountStr: '50',
                unstakeAll: true,
                lastEditedField: 'output',
            });
            const after = reduce(before, { type: 'SET_ALL_POSITIONS', enabled: false });
            expect(after.allPositions).toBe(false);
            expect(after.amountStr).toBe('');
            expect(after.outputAmountStr).toBe('');
            expect(after.unstakeAll).toBe(false);
            expect(after.lastEditedField).toBe('input');
        });
    });

    describe('simple setters', () => {
        it('SET_HOTKEY', () => {
            const after = reduce(baseState(), { type: 'SET_HOTKEY', hotkey: '5Hot', displayName: 'Val' });
            expect(after.hotkey).toBe('5Hot');
            expect(after.validatorDisplayName).toBe('Val');
        });

        it('SET_HOTKEY returns same state reference when hotkey and name are unchanged', () => {
            const before = baseState({
                hotkey: '5Hot',
                validatorDisplayName: 'Val',
                allPositions: false,
            });
            const after = reduce(before, { type: 'SET_HOTKEY', hotkey: '5Hot', displayName: 'Val' });
            expect(after).toBe(before);
        });

        it('SET_HOTKEY pins allPositions false', () => {
            const before = baseState({
                entryIntent: 'unstake',
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                allPositions: true,
                hotkey: '',
            });
            const after = reduce(before, { type: 'SET_HOTKEY', hotkey: '5Hot', displayName: 'Val' });
            expect(after.allPositions).toBe(false);
            expect(after.hotkey).toBe('5Hot');
        });

        it('APPLY_FORM_PATCH merges fields and resets price slippage on side change', () => {
            const before = baseState({
                entryIntent: 'swap',
                source: netuidSide(5),
                dest: netuidSide(7),
                destHotkey: '5Dst',
                slippage: { mode: 'price', price: '0.999', accepted: true } as SlippageSetting,
            });
            const after = reduce(before, {
                type: 'APPLY_FORM_PATCH',
                patch: {
                    source: netuidSide(9),
                    hotkey: '5Solo',
                    allPositions: false,
                },
            });
            expect(after.source).toEqual(netuidSide(9));
            expect(after.hotkey).toBe('5Solo');
            expect(after.destHotkey).toBe('5Dst');
            expect(after.slippage).toEqual(DEFAULT_SLIPPAGE_SETTING);
        });
        it('SET_DEST_HOTKEY', () => {
            const after = reduce(baseState(), { type: 'SET_DEST_HOTKEY', hotkey: '5D', displayName: 'DV' });
            expect(after.destHotkey).toBe('5D');
            expect(after.destValidatorDisplayName).toBe('DV');
        });
        it('SET_UNSTAKE_ALL', () => {
            expect(reduce(baseState(), { type: 'SET_UNSTAKE_ALL', enabled: true }).unstakeAll).toBe(true);
        });
        it('SET_FORM_ERROR', () => {
            expect(reduce(baseState(), { type: 'SET_FORM_ERROR', error: 'err' }).formError).toBe('err');
        });
        it('SET_SLIPPAGE with percent setting', () => {
            const setting: SlippageSetting = { mode: 'percent', percent: 3 };
            expect(reduce(baseState(), { type: 'SET_SLIPPAGE', setting }).slippage).toEqual(setting);
        });
        it('SET_SLIPPAGE with price setting', () => {
            const setting: SlippageSetting = { mode: 'price', price: '0.5', accepted: true };
            expect(reduce(baseState(), { type: 'SET_SLIPPAGE', setting }).slippage).toEqual(setting);
        });
        it('SET_ALLOW_PARTIAL', () => {
            expect(reduce(baseState(), { type: 'SET_ALLOW_PARTIAL', enabled: true }).allowPartial).toBe(true);
        });
        it('SET_RELAY_ENABLED', () => {
            expect(reduce(baseState(), { type: 'SET_RELAY_ENABLED', enabled: false }).relayEnabled).toBe(false);
        });
        it('SET_RELAY_MODE', () => {
            expect(reduce(baseState(), { type: 'SET_RELAY_MODE', mode: 'personal' }).relayMode).toBe('personal');
        });
        it('SET_RELAY_ADDRESS', () => {
            expect(reduce(baseState(), { type: 'SET_RELAY_ADDRESS', address: '5R' }).personalRelayAddress).toBe('5R');
        });
        it('SET_DESTINATION_COLDKEY', () => {
            expect(
                reduce(baseState(), { type: 'SET_DESTINATION_COLDKEY', address: '5Destination' }).destinationColdkey,
            ).toBe('5Destination');
        });
        it('SET_COMPENSATE_RELAY_FEE', () => {
            expect(reduce(baseState(), { type: 'SET_COMPENSATE_RELAY_FEE', enabled: true }).compensateRelayFee).toBe(
                true,
            );
        });
        it('SET_PASSWORD', () => {
            expect(reduce(baseState(), { type: 'SET_PASSWORD', password: 'pw' }).password).toBe('pw');
        });
        it('SET_LOADING', () => {
            expect(reduce(baseState(), { type: 'SET_LOADING', loading: true }).loading).toBe(true);
        });
        it('SET_OPERATION_ID', () => {
            expect(reduce(baseState(), { type: 'SET_OPERATION_ID', id: 'op1' }).activeOperationId).toBe('op1');
        });
        it('SET_RELAY_SIGN_STARTED', () => {
            expect(reduce(baseState(), { type: 'SET_RELAY_SIGN_STARTED', started: true }).relaySignStarted).toBe(true);
        });
    });

    describe('createInitialState prefill', () => {
        it('prefills netuid and hotkey, disabling recommended validator', () => {
            const state = createInitialState({ entryIntent: 'stake', netuid: 5, hotkey: '5Abc' });
            expect(getSelectedNetuid(state.source, state.dest)).toBe(5);
            expect(state.hotkey).toBe('5Abc');
            expect(state.useRecommendedValidator).toBe(false);
        });

        it('prefills netuid only, keeping recommended validator enabled', () => {
            const state = createInitialState({ entryIntent: 'stake', netuid: 5 });
            expect(getSelectedNetuid(state.source, state.dest)).toBe(5);
            expect(state.hotkey).toBe('');
            expect(state.useRecommendedValidator).toBe(true);
        });

        it('defaults to Available TAO → Root when prefs are empty', () => {
            const state = createInitialState({});
            expect(state.source).toEqual(FREE_TAO_SIDE);
            expect(getSelectedNetuid(state.source, state.dest)).toBe(0);
            expect(state.hotkey).toBe('');
            expect(state.useRecommendedValidator).toBe(true);
        });

        it('prefills transfer as same-subnet and keeps the selected hotkey', () => {
            const state = createInitialState({ entryIntent: 'transfer', netuid: 5, hotkey: '5Hotkey' });
            expect(state.source).toEqual(netuidSide(5));
            expect(state.dest).toEqual(netuidSide(5));
            expect(state.entryIntent).toBe('transfer');
            expect(state.hotkey).toBe('5Hotkey');
            expect(state.destinationColdkey).toBe('');
        });
    });
});
