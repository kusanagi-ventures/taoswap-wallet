import type { BatchEntry } from '../../../../shared/messages';
import type { VaultAccountPublicInfo } from '../../../../shared/types';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { DEFAULT_SLIPPAGE_SETTING, resetPriceSlippageOnRouteChange, type SlippageSetting } from './slippage';
import {
    type StakeSide,
    type StakingOperation,
    operationFromSides,
    sidesFromPrefill,
    stakeSidesEqual,
    defaultStakeSides,
} from './stakeSides';
import type { StakeFormPatch } from './stakeFormResolve';

export { operationFromSides } from './stakeSides';

export type Stage = 'form' | 'confirm' | 'relay-sign' | 'result';
export type StakingExecutionKind = 'direct' | 'proxy' | 'act_on_behalf';

/** Frozen quote shown on Review / used at submit — captured when entering confirm. */
export interface StakingConfirmQuote {
    estimatedOutputRao: string | null;
    priceImpact: string | null;
    destPriceImpact: string | null;
    limitPriceRao: string;
    /** The network the order was reviewed on. */
    genesisHash: string;
    /** What each validator gives up, when the order takes several positions. */
    batchEntries?: BatchEntry[];
}

export function buildConfirmQuote(
    quote: Pick<StakingConfirmQuote, 'estimatedOutputRao' | 'priceImpact' | 'destPriceImpact'>,
    resolvedLimitPriceRao: string,
    genesisHash: string,
    batchEntries?: BatchEntry[],
): StakingConfirmQuote {
    return {
        estimatedOutputRao: quote.estimatedOutputRao,
        priceImpact: quote.priceImpact,
        destPriceImpact: quote.destPriceImpact,
        limitPriceRao: resolvedLimitPriceRao,
        genesisHash,
        ...(batchEntries && { batchEntries }),
    };
}

/** Whether the amount to receive sets the order. One that sells everything is set by what it sells. */
export function isSetByOutput(
    state: Pick<StakeWizardState, 'lastEditedField' | 'unstakeAll'>,
    allPositionsMode: boolean,
): boolean {
    return state.lastEditedField === 'output' && !state.unstakeAll && !allPositionsMode;
}

/** All that a review shows and a signature sends. One that is no longer the form's when its fees arrive is not entered. */
export function orderKey(state: StakeWizardState): string {
    return JSON.stringify([
        state.source,
        state.dest,
        state.senderAccount?.address,
        state.hotkey,
        state.amountStr,
        state.outputAmountStr,
        state.lastEditedField,
        state.unstakeAll,
        state.allPositions,
        state.destHotkey,
        state.destinationColdkey,
        state.slippage,
        state.allowPartial,
        state.mevShield,
        state.relayEnabled,
        state.relayMode,
        state.compensateRelayFee,
        state.personalRelayAddress,
        state.executionKind,
        state.selectedExecutionRouteId,
    ]);
}

export interface StakeWizardState {
    source: StakeSide;
    dest: StakeSide;
    /** Prefill signal; null = open without prefill (default sides). */
    entryIntent: StakingOperation | null;
    /** User changed From/To (select or flip), or gave an amount to buy; blocks auto reconcile after positions load. */
    sidesTouched: boolean;
    /** Mount had stakingNetuidPrefill — keep that netuid through reconcile. */
    hadPrefillNetuid: boolean;
    stage: Stage;
    senderAccount: VaultAccountPublicInfo | null;

    hotkey: string;
    amountStr: string;
    outputAmountStr: string;
    lastEditedField: 'input' | 'output';
    /** The amount was typed, or emptied, by hand: the form does not fill it. */
    isAmountTyped: boolean;
    unstakeAll: boolean;
    /** Sticky user preference; effective mode also requires multiple eligible source positions. */
    allPositions: boolean;
    destHotkey: string;
    destValidatorDisplayName: string;
    destinationColdkey: string;
    validatorDisplayName: string;
    formError: string;

    slippage: SlippageSetting;
    allowPartial: boolean;
    useRecommendedValidator: boolean;
    /** One-shot buy max autofill consumed for current sender. */
    buyMaxAutofilled: boolean;
    mevShield: boolean;
    relayEnabled: boolean;
    compensateRelayFee: boolean;
    relayMode: 'external' | 'personal';
    personalRelayAddress: string | undefined;
    executionKind: StakingExecutionKind;
    selectedExecutionRouteId: string | undefined;

    feeStr: string;
    wrapperFeeStr: string;
    announcementDepositRao?: string;
    confirmQuote: StakingConfirmQuote | null;
    callJson: Record<string, unknown> | null;
    password: string;
    loading: boolean;
    activeOperationId: string | null;
    relaySignStarted: boolean;

    txHash: string;
    blockHash: string;
    innerTxHash: string;
    viaMevShield: boolean;
}

export type StakeWizardAction =
    | { type: 'SET_SENDER'; account: VaultAccountPublicInfo | null }
    | { type: 'SET_HOTKEY'; hotkey: string; displayName?: string }
    | { type: 'SET_INPUT_AMOUNT'; amount: string; isMax?: boolean }
    | { type: 'SET_OUTPUT_AMOUNT'; amount: string }
    | { type: 'SET_UNSTAKE_ALL'; enabled: boolean }
    | { type: 'SET_ALL_POSITIONS'; enabled: boolean; amountStr?: string }
    | { type: 'SET_DEST_HOTKEY'; hotkey: string; displayName?: string }
    | { type: 'SET_DESTINATION_COLDKEY'; address: string }
    | { type: 'SET_FORM_ERROR'; error: string }
    | { type: 'SET_SLIPPAGE'; setting: SlippageSetting }
    | { type: 'SET_ALLOW_PARTIAL'; enabled: boolean }
    /** Atomic form reconcile from resolveStakeFormPatch (sides/validators/amounts). */
    | { type: 'APPLY_FORM_PATCH'; patch: StakeFormPatch }
    | { type: 'SET_MEV_SHIELD'; enabled: boolean }
    | { type: 'SET_RELAY_ENABLED'; enabled: boolean }
    | { type: 'SET_RELAY_MODE'; mode: 'external' | 'personal' }
    | { type: 'SET_RELAY_ADDRESS'; address: string | undefined }
    | { type: 'SET_COMPENSATE_RELAY_FEE'; enabled: boolean }
    | { type: 'SET_EXECUTION_KIND'; kind: StakingExecutionKind; routeId?: string }
    | {
          type: 'RECONCILE_RELAY';
          relayEnabled: boolean;
          relayMode: 'external' | 'personal';
          personalRelayAddress: string | undefined;
      }
    | {
          type: 'ENTER_CONFIRM';
          /** `orderKey` of the form the fees were asked for. */
          order: string;
          /** The amount an order typed by its output comes to. */
          amountStr?: string;
          feeStr: string;
          wrapperFeeStr: string;
          announcementDepositRao?: string;
          confirmQuote: StakingConfirmQuote;
          callJson?: Record<string, unknown> | null;
      }
    | { type: 'SET_STAGE'; stage: Stage }
    | { type: 'SET_PASSWORD'; password: string }
    | { type: 'SET_LOADING'; loading: boolean }
    | { type: 'SET_OPERATION_ID'; id: string | null }
    | { type: 'SET_RELAY_SIGN_STARTED'; started: boolean }
    | {
          type: 'SET_TX_RESULT';
          txHash: string;
          blockHash: string;
          innerTxHash?: string;
          viaMevShield?: boolean;
      }
    | { type: 'GO_BACK_TO_FORM' }
    | { type: 'RETURN_TO_STAKING_FORM' };

export interface InitialPrefs {
    entryIntent?: StakingOperation | null;
    netuid?: number | null;
    hotkey?: string;
    mevShield?: boolean;
    relayEnabled?: boolean;
    relayMode?: 'external' | 'personal';
    personalRelayAddress?: string;
    compensateRelayFee?: boolean;
}

function resolveEntryIntent(prefs?: InitialPrefs): StakingOperation | null {
    if (prefs && 'entryIntent' in prefs) return prefs.entryIntent ?? null;
    return 'stake';
}

function resolveSides(
    entryIntent: StakingOperation | null,
    netuid: number | null | undefined,
): { source: StakeSide; dest: StakeSide } {
    if (entryIntent === null) return defaultStakeSides();
    return sidesFromPrefill(entryIntent, netuid ?? null);
}

export function createInitialState(prefs?: InitialPrefs): StakeWizardState {
    const entryIntent = resolveEntryIntent(prefs);
    const sides = resolveSides(entryIntent, prefs?.netuid);
    const hasPrefilledHotkey = Boolean(prefs?.hotkey);
    const hadPrefillNetuid = prefs?.netuid != null;
    return {
        source: sides.source,
        dest: sides.dest,
        entryIntent,
        sidesTouched: false,
        hadPrefillNetuid,
        stage: 'form',
        senderAccount: null,

        hotkey: prefs?.hotkey ?? '',
        amountStr: '',
        outputAmountStr: '',
        lastEditedField: 'input',
        isAmountTyped: false,
        unstakeAll: false,
        allPositions: true,
        destHotkey: '',
        destValidatorDisplayName: '',
        destinationColdkey: '',
        validatorDisplayName: '',
        formError: '',

        slippage: DEFAULT_SLIPPAGE_SETTING,
        allowPartial: false,
        useRecommendedValidator: hasPrefilledHotkey ? false : true,
        buyMaxAutofilled: false,
        mevShield: prefs?.mevShield ?? DEFAULT_STAKING_PREFERENCES.mevShield,
        relayEnabled: prefs?.relayEnabled ?? DEFAULT_STAKING_PREFERENCES.relayEnabled,
        compensateRelayFee: prefs?.compensateRelayFee ?? DEFAULT_STAKING_PREFERENCES.compensateRelayFee,
        relayMode: prefs?.relayMode ?? DEFAULT_STAKING_PREFERENCES.relayMode,
        personalRelayAddress: prefs?.personalRelayAddress,
        executionKind: 'direct',
        selectedExecutionRouteId: undefined,

        feeStr: '',
        wrapperFeeStr: '',
        confirmQuote: null,
        callJson: null,
        password: '',
        loading: false,
        activeOperationId: null,
        relaySignStarted: false,

        txHash: '',
        blockHash: '',
        innerTxHash: '',
        viaMevShield: false,
    };
}

function applyFormPatch(state: StakeWizardState, patch: StakeFormPatch): StakeWizardState {
    if (Object.keys(patch).length === 0) return state;

    const sidesChanged =
        (patch.source !== undefined && !stakeSidesEqual(state.source, patch.source)) ||
        (patch.dest !== undefined && !stakeSidesEqual(state.dest, patch.dest));
    const validationInputChanged =
        sidesChanged ||
        (patch.hotkey !== undefined && patch.hotkey !== state.hotkey) ||
        (patch.destHotkey !== undefined && patch.destHotkey !== state.destHotkey) ||
        (patch.allPositions !== undefined && patch.allPositions !== state.allPositions) ||
        (patch.amountStr !== undefined && patch.amountStr !== state.amountStr) ||
        (patch.outputAmountStr !== undefined && patch.outputAmountStr !== state.outputAmountStr) ||
        (patch.unstakeAll !== undefined && patch.unstakeAll !== state.unstakeAll) ||
        (patch.useRecommendedValidator !== undefined &&
            patch.useRecommendedValidator !== state.useRecommendedValidator);

    return {
        ...state,
        ...(patch.source !== undefined ? { source: patch.source } : {}),
        ...(patch.dest !== undefined ? { dest: patch.dest } : {}),
        ...(patch.sidesTouched !== undefined ? { sidesTouched: patch.sidesTouched } : {}),
        ...(patch.hadPrefillNetuid !== undefined ? { hadPrefillNetuid: patch.hadPrefillNetuid } : {}),
        ...(patch.hotkey !== undefined ? { hotkey: patch.hotkey } : {}),
        ...(patch.validatorDisplayName !== undefined ? { validatorDisplayName: patch.validatorDisplayName } : {}),
        ...(patch.destHotkey !== undefined ? { destHotkey: patch.destHotkey } : {}),
        ...(patch.destValidatorDisplayName !== undefined
            ? { destValidatorDisplayName: patch.destValidatorDisplayName }
            : {}),
        ...(patch.allPositions !== undefined ? { allPositions: patch.allPositions } : {}),
        ...(patch.amountStr !== undefined ? { amountStr: patch.amountStr } : {}),
        ...(patch.outputAmountStr !== undefined ? { outputAmountStr: patch.outputAmountStr } : {}),
        ...(patch.lastEditedField !== undefined ? { lastEditedField: patch.lastEditedField } : {}),
        ...(patch.isAmountTyped !== undefined ? { isAmountTyped: patch.isAmountTyped } : {}),
        ...(patch.unstakeAll !== undefined ? { unstakeAll: patch.unstakeAll } : {}),
        ...(patch.useRecommendedValidator !== undefined
            ? { useRecommendedValidator: patch.useRecommendedValidator }
            : {}),
        ...(patch.buyMaxAutofilled !== undefined ? { buyMaxAutofilled: patch.buyMaxAutofilled } : {}),
        ...(patch.formError !== undefined
            ? { formError: patch.formError }
            : validationInputChanged
              ? { formError: '' }
              : {}),
        ...(sidesChanged ? { slippage: resetPriceSlippageOnRouteChange(state.slippage) } : {}),
    };
}

function clearExecution(): Pick<StakeWizardState, 'executionKind' | 'selectedExecutionRouteId'> {
    return {
        executionKind: 'direct',
        selectedExecutionRouteId: undefined,
    };
}

/** A purchase that is given an amount stays one, whatever positions are read after it. */
function keepsSides(state: StakeWizardState): boolean {
    return state.sidesTouched || operationFromSides(state.source, state.dest, state.entryIntent) === 'stake';
}

export function stakeReducer(state: StakeWizardState, action: StakeWizardAction): StakeWizardState {
    switch (action.type) {
        case 'SET_SENDER': {
            const clearRelay = action.account && state.personalRelayAddress === action.account.address;
            const isInitialSelection = state.senderAccount === null;
            if (isInitialSelection) {
                return {
                    ...state,
                    senderAccount: action.account,
                    unstakeAll: false,
                    formError: '',
                    ...clearExecution(),
                    personalRelayAddress: clearRelay ? undefined : state.personalRelayAddress,
                };
            }
            return {
                ...state,
                senderAccount: action.account,
                // Keep source/dest (product decision); clear amounts/hotkeys/execution.
                hadPrefillNetuid: false,
                hotkey: '',
                validatorDisplayName: '',
                destHotkey: '',
                destValidatorDisplayName: '',
                destinationColdkey: '',
                amountStr: '',
                outputAmountStr: '',
                lastEditedField: 'input',
                isAmountTyped: false,
                unstakeAll: false,
                buyMaxAutofilled: false,
                formError: '',
                slippage: resetPriceSlippageOnRouteChange(state.slippage),
                ...clearExecution(),
                personalRelayAddress: clearRelay ? undefined : state.personalRelayAddress,
            };
        }

        case 'APPLY_FORM_PATCH':
            return applyFormPatch(state, action.patch);

        case 'SET_HOTKEY': {
            const op = operationFromSides(state.source, state.dest, state.entryIntent);
            const hotkeyChanged = action.hotkey !== state.hotkey;
            const nextDisplayName = action.displayName ?? state.validatorDisplayName;
            const nextAllPositions = action.hotkey.trim() ? false : state.allPositions;
            const clearSellAmount = hotkeyChanged && !state.isAmountTyped && (op === 'unstake' || op === 'swap');
            if (
                !hotkeyChanged &&
                nextDisplayName === state.validatorDisplayName &&
                nextAllPositions === state.allPositions &&
                !clearSellAmount
            ) {
                return state;
            }
            return {
                ...state,
                hotkey: action.hotkey,
                validatorDisplayName: nextDisplayName,
                formError: '',
                // User (or picker) pin — leave allPositions mode.
                ...(action.hotkey.trim() ? { allPositions: false } : {}),
                // Clear so the form-resolve effect can refill from the new position.
                ...(clearSellAmount
                    ? {
                          amountStr: '',
                          outputAmountStr: '',
                          lastEditedField: 'input' as const,
                          unstakeAll: false,
                      }
                    : {}),
            };
        }

        case 'SET_INPUT_AMOUNT':
            return {
                ...state,
                amountStr: action.amount,
                lastEditedField: 'input',
                isAmountTyped: !action.isMax,
                sidesTouched: keepsSides(state),
                unstakeAll: false,
                buyMaxAutofilled: state.buyMaxAutofilled || state.source.kind === 'freeTao',
                formError: '',
            };

        case 'SET_OUTPUT_AMOUNT':
            return {
                ...state,
                outputAmountStr: action.amount,
                lastEditedField: 'output',
                isAmountTyped: true,
                sidesTouched: keepsSides(state),
                unstakeAll: false,
                formError: '',
            };

        case 'SET_UNSTAKE_ALL':
            return { ...state, unstakeAll: action.enabled, formError: '' };

        case 'SET_ALL_POSITIONS':
            return {
                ...state,
                allPositions: action.enabled,
                isAmountTyped: false,
                formError: '',
                ...(action.enabled
                    ? {
                          hotkey: '',
                          validatorDisplayName: '',
                          lastEditedField: 'input' as const,
                          outputAmountStr: '',
                      }
                    : {
                          amountStr: '',
                          outputAmountStr: '',
                          unstakeAll: false,
                          lastEditedField: 'input' as const,
                      }),
            };

        case 'SET_DEST_HOTKEY': {
            const displayName = action.displayName ?? state.destValidatorDisplayName;
            if (state.destHotkey === action.hotkey && state.destValidatorDisplayName === displayName) return state;
            return {
                ...state,
                destHotkey: action.hotkey,
                destValidatorDisplayName: displayName,
                formError: '',
            };
        }

        case 'SET_DESTINATION_COLDKEY':
            return { ...state, destinationColdkey: action.address, formError: '' };

        case 'SET_FORM_ERROR':
            return { ...state, formError: action.error };

        case 'SET_SLIPPAGE':
            return { ...state, slippage: action.setting };

        case 'SET_ALLOW_PARTIAL':
            return { ...state, allowPartial: action.enabled };

        case 'SET_MEV_SHIELD':
            return { ...state, mevShield: action.enabled };

        case 'SET_RELAY_ENABLED':
            return { ...state, relayEnabled: action.enabled };

        case 'SET_RELAY_MODE':
            return { ...state, relayMode: action.mode };

        case 'SET_RELAY_ADDRESS':
            return { ...state, personalRelayAddress: action.address };

        case 'SET_COMPENSATE_RELAY_FEE':
            return { ...state, compensateRelayFee: action.enabled };

        case 'SET_EXECUTION_KIND': {
            const selectedExecutionRouteId = action.kind === 'direct' ? undefined : action.routeId;
            if (state.executionKind === action.kind && state.selectedExecutionRouteId === selectedExecutionRouteId) {
                return state;
            }
            return {
                ...state,
                executionKind: action.kind,
                selectedExecutionRouteId,
                formError: '',
            };
        }

        case 'RECONCILE_RELAY':
            if (
                state.relayEnabled === action.relayEnabled &&
                state.relayMode === action.relayMode &&
                state.personalRelayAddress === action.personalRelayAddress
            ) {
                return state;
            }
            return {
                ...state,
                relayEnabled: action.relayEnabled,
                relayMode: action.relayMode,
                personalRelayAddress: action.personalRelayAddress,
            };

        case 'ENTER_CONFIRM':
            if (action.order !== orderKey(state)) return state;
            return {
                ...state,
                ...(action.amountStr !== undefined && { amountStr: action.amountStr, lastEditedField: 'input' }),
                stage: 'confirm',
                feeStr: action.feeStr,
                wrapperFeeStr: action.wrapperFeeStr,
                announcementDepositRao: action.announcementDepositRao,
                confirmQuote: action.confirmQuote,
                callJson: action.callJson ?? null,
            };

        case 'SET_STAGE':
            return { ...state, stage: action.stage };

        case 'SET_PASSWORD':
            return { ...state, password: action.password };

        case 'SET_LOADING':
            return { ...state, loading: action.loading };

        case 'SET_OPERATION_ID':
            return { ...state, activeOperationId: action.id };

        case 'SET_RELAY_SIGN_STARTED':
            return { ...state, relaySignStarted: action.started };

        case 'SET_TX_RESULT':
            return {
                ...state,
                stage: 'result',
                loading: false,
                txHash: action.txHash,
                blockHash: action.blockHash,
                innerTxHash: action.innerTxHash ?? '',
                viaMevShield: action.viaMevShield ?? false,
            };

        case 'GO_BACK_TO_FORM':
            return {
                ...state,
                stage: 'form',
                password: '',
                loading: false,
                confirmQuote: null,
                feeStr: '',
                wrapperFeeStr: '',
            };

        case 'RETURN_TO_STAKING_FORM':
            return {
                ...state,
                stage: 'form',
                confirmQuote: null,
                feeStr: '',
                wrapperFeeStr: '',
                loading: false,
            };

        default:
            return state;
    }
}
