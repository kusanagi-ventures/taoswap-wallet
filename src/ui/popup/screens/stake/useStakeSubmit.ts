import { sendMessage } from '../../../lib/api';
import { goBackOrHome } from '../../../lib/navigate';
import { resetReviewPromptProgress } from '../../../lib/review-prompt';
import { updateState } from '../../../lib/store';
import { i18n } from '../../../../i18n';
import { debug, errDetail, catchDebug } from '../../../../shared/logger';
import type { EstimateStakeFeeResult } from '../../../../shared/messages';
import { RAO_PER_TAO } from '../../../../shared/constants';
import { WRAPPER_RETRY_SESSION_EXPIRED } from '../../../../shared/tx-messages';
import { accountAddressesEqual } from '../../../../shared/identity';
import { isValidSS58Address } from '../../../../shared/utils';
import { taoStringToRao, raoToTaoString } from '../../../../shared/utils';
import { safeTaoStringToRao } from '../../../lib/input-filters';
import { buildBatchEntries, isDustPosition } from './stakeHelpers';
import { COPY, dustSwapBlocked, recommendedValidatorBlockingMessage } from './stakeConstants';
import { effectiveAllowPartial, stakingRouteSupportsLimitPrice } from './stakingSafety';
import {
    buildStakingRouteFromWizard,
    isSwapMoveStakeRoute,
    resolveStakingLimitPriceRao,
    STAKING_LIMIT_PRICE_NONE,
    type StakingWizardRouteInput,
} from './stakeLimitPrice';
import { buildConfirmQuote, type StakeWizardState, type StakeWizardAction } from './stakeReducer';
import { toWizardRouteInput } from './stakeSides';
import type { StakeData } from './useStakeData';
import type { StakingQuote } from './useStakingQuote';
import type { AuthResult } from '../../../components/AuthConfirm';
import type { LedgerErrorCode } from '../../../../shared/ledger-errors';
import type { VaultAccountPublicInfo } from '../../../../shared/types';
import type { StakingProxyRoute } from '../../../../domain/staking-proxy-routes';
import type { RecommendedValidatorResolution } from './recommendedValidator';
import {
    buildStakingFeeContext,
    buildStakingRelayMessageFields,
    type StakingFeeWizardSnapshot,
} from './stake-fee-context';

interface DerivedStakeValues {
    skipAuth: boolean;
    isWrapperLedger: boolean;
    swapExcludeHotkey: string | undefined;
    executionSignerAccount: VaultAccountPublicInfo | null;
    stakingAccountAddress: string | null;
    selectedExecutionRouteId: string | undefined;
    selectedExecutionRoute: StakingProxyRoute | undefined;
    viaProxy: boolean;
    proxyDelay: number;
    proxyExecutionMode: 'direct' | 'optional_proxy' | 'forced_proxy' | 'unavailable';
    stakingUnavailableReason?: string | null;
    slippagePercent: number;
    limitPriceRaoOverride: string | null;
    recommendedValidatorResolution: RecommendedValidatorResolution;
    allPositionsMode: boolean;
    relayReady: boolean;
}

export interface UseStakeSubmitParams {
    state: StakeWizardState;
    dispatch: (action: StakeWizardAction) => void;
    data: StakeData;
    quote: StakingQuote;
    derived: DerivedStakeValues;
    minStakeRao: string | null;
    setDeviceError: (errorOrMsg: unknown, isLedgerSigner?: boolean) => LedgerErrorCode | null;
    clearDeviceError: () => void;
    showQrFlow: boolean;
    dismissQrFlow: () => void;
    resetForRetry: () => void;
}

export interface StakeSubmitActions {
    handleContinue: () => Promise<void>;
    handleSubmit: (auth?: AuthResult) => Promise<void>;
    handleRelaySign: () => Promise<void>;
    handleRelaySignBack: () => void;
    handleRelaySignRetry: () => Promise<void>;
    handleRelaySignDismiss: () => void;
    savePreferences: () => void;
}

function wizardRouteInput(state: StakeWizardState, allPositionsMode: boolean): StakingWizardRouteInput {
    return toWizardRouteInput({
        source: state.source,
        dest: state.dest,
        hotkey: state.hotkey,
        destHotkey: state.destHotkey,
        unstakeAll: state.unstakeAll,
        allPositions: allPositionsMode,
        entryIntent: state.entryIntent,
    });
}

function swapDestinationHotkey(state: StakeWizardState, allPositionsMode: boolean): string | undefined {
    const input = wizardRouteInput(state, allPositionsMode);
    return isSwapMoveStakeRoute(input.operation, state.hotkey, state.destHotkey) ? state.destHotkey.trim() : undefined;
}

export function useStakeSubmit(params: UseStakeSubmitParams): StakeSubmitActions {
    const {
        state,
        dispatch,
        data,
        quote,
        derived,
        minStakeRao,
        setDeviceError,
        clearDeviceError,
        showQrFlow,
        dismissQrFlow,
    } = params;

    const stakingRouteSelectionFields = () => ({
        selectedExecutionRouteId: derived.selectedExecutionRouteId,
    });

    const executionFromAddress = () => {
        const address = derived.executionSignerAccount?.address ?? state.senderAccount?.address;
        if (!address) throw new Error(COPY.errorNoAccount);
        return address;
    };

    const buildFeeSnapshot = (): StakingFeeWizardSnapshot => ({
        state: {
            source: state.source,
            dest: state.dest,
            entryIntent: state.entryIntent,
            mevShield: state.mevShield,
            relayEnabled: state.relayEnabled,
            relayMode: state.relayMode,
            compensateRelayFee: state.compensateRelayFee,
            personalRelayAddress: state.personalRelayAddress,
            feeStr: '',
            wrapperFeeStr: '',
        },
        stakingAccountAddress: derived.stakingAccountAddress ?? state.senderAccount?.address ?? '',
        executionSignerAddress: derived.executionSignerAccount?.address ?? state.senderAccount?.address ?? '',
        selectedExecutionRoute: derived.selectedExecutionRoute,
        alphaFeeAvailable: false,
        data: { innerFeeEstimateRao: null, wrapperFeeEstimateRao: null },
    });

    const buildEffectiveMevRelayPayload = () => {
        const snapshot = buildFeeSnapshot();
        const ctx = buildStakingFeeContext(snapshot, 'form');
        return {
            mevShield: ctx.mevShield,
            ...buildStakingRelayMessageFields(snapshot),
        };
    };

    const handleContinue = async () => {
        dispatch({ type: 'SET_FORM_ERROR', error: '' });
        if (state.entryIntent === 'transfer' && !derived.relayReady) {
            dispatch({ type: 'SET_FORM_ERROR', error: i18n.t('staking:picker.selectRelayAccount') });
            return;
        }
        if (!quote.isCurrent) {
            dispatch({
                type: 'SET_FORM_ERROR',
                error: state.entryIntent === 'transfer' ? COPY.quoteFailed : COPY.limitPriceNotReady,
            });
            return;
        }
        if (!state.senderAccount) {
            dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorNoAccount });
            return;
        }
        if (derived.stakingUnavailableReason) {
            dispatch({ type: 'SET_FORM_ERROR', error: i18n.t(derived.stakingUnavailableReason) });
            return;
        }
        const recommendedValidatorError = recommendedValidatorBlockingMessage(derived.recommendedValidatorResolution);
        if (recommendedValidatorError) {
            dispatch({ type: 'SET_FORM_ERROR', error: recommendedValidatorError });
            return;
        }

        let prices = data.alphaPrices;
        try {
            const fresh = await sendMessage('get_alpha_prices', {});
            prices = (fresh as { prices: Record<string, number> }).prices;
            data.setAlphaPrices(prices);
        } catch (err) {
            debug('[useStakeSubmit]', 'refresh prices failed', errDetail(err));
        }

        const effectiveAmountRao =
            state.lastEditedField === 'input'
                ? safeTaoStringToRao(state.amountStr)
                : BigInt(quote.estimatedInputRao ?? '0');

        if (state.lastEditedField === 'output' && !quote.estimatedInputRao) {
            dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorUnableToCalcInput });
            return;
        }

        const routeInput = wizardRouteInput(state, derived.allPositionsMode);
        const allPositionsMode = routeInput.allPositions;

        if (routeInput.operation === 'stake') {
            if (routeInput.selectedNetuid === null) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorSelectSubnet });
                return;
            }
            if (!state.hotkey.trim() || !isValidSS58Address(state.hotkey.trim())) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorInvalidHotkey });
                return;
            }
            if (effectiveAmountRao <= 0n) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorInvalidAmount });
                return;
            }

            const route = buildStakingRouteFromWizard(routeInput);
            const resolvedLimitPriceRao = resolveStakingLimitPriceRao({
                ...routeInput,
                slippagePercent: derived.slippagePercent,
                quoteLimitPriceRao: quote.limitPriceRao,
                alphaPrices: prices,
                limitPriceRaoOverride: derived.limitPriceRaoOverride,
            });
            if (stakingRouteSupportsLimitPrice(route) && resolvedLimitPriceRao === STAKING_LIMIT_PRICE_NONE) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.limitPriceNotReady });
                return;
            }
            const allowPartial = effectiveAllowPartial(route, state.allowPartial);

            if (state.lastEditedField === 'output') {
                dispatch({ type: 'SET_INPUT_AMOUNT', amount: raoToTaoString(effectiveAmountRao) });
            }

            dispatch({ type: 'SET_LOADING', loading: true });
            try {
                const res = await sendMessage('estimate_stake_fee', {
                    fromAddress: executionFromAddress(),
                    ...stakingRouteSelectionFields(),
                    hotkey: state.hotkey.trim(),
                    netuid: routeInput.selectedNetuid,
                    amountRao: effectiveAmountRao.toString(),
                    operation: 'stake',
                    limitPrice: resolvedLimitPriceRao,
                    allowPartial,
                    ...buildEffectiveMevRelayPayload(),
                });
                const r = res as EstimateStakeFeeResult;
                dispatch({
                    type: 'ENTER_CONFIRM',
                    feeStr: r.estimatedFeeRao,
                    wrapperFeeStr: r.estimatedWrapperFeeRao ?? '',
                    confirmQuote: buildConfirmQuote(quote, resolvedLimitPriceRao),
                    callJson: r.callJson,
                });
            } catch (err) {
                debug('[useStakeSubmit]', 'fee estimation failed', errDetail(err));
                dispatch({
                    type: 'SET_FORM_ERROR',
                    error: err instanceof Error ? err.message : COPY.feeEstimationFailed,
                });
            } finally {
                dispatch({ type: 'SET_LOADING', loading: false });
            }
        } else if (routeInput.operation === 'unstake') {
            if (routeInput.selectedNetuid === null || (!allPositionsMode && !state.hotkey.trim())) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorSelectPosition });
                return;
            }
            if (!allPositionsMode && !state.unstakeAll && effectiveAmountRao <= 0n) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorInvalidAmount });
                return;
            }
            if (allPositionsMode) {
                const entries = buildBatchEntries(data.positions, routeInput.selectedNetuid!, minStakeRao);
                if (entries.length === 0) {
                    dispatch({ type: 'SET_FORM_ERROR', error: COPY.allPositionsDust });
                    return;
                }
            }

            const route = buildStakingRouteFromWizard(routeInput);
            const resolvedLimitPriceRao = resolveStakingLimitPriceRao({
                ...routeInput,
                slippagePercent: derived.slippagePercent,
                quoteLimitPriceRao: quote.limitPriceRao,
                alphaPrices: prices,
                limitPriceRaoOverride: derived.limitPriceRaoOverride,
            });
            if (stakingRouteSupportsLimitPrice(route) && resolvedLimitPriceRao === STAKING_LIMIT_PRICE_NONE) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.limitPriceNotReady });
                return;
            }
            const allowPartial = effectiveAllowPartial(route, state.allowPartial);

            if (state.lastEditedField === 'output' && !allPositionsMode && !state.unstakeAll) {
                dispatch({ type: 'SET_INPUT_AMOUNT', amount: raoToTaoString(effectiveAmountRao) });
            }

            dispatch({ type: 'SET_LOADING', loading: true });
            try {
                const res = allPositionsMode
                    ? await sendMessage('estimate_stake_fee', {
                          fromAddress: executionFromAddress(),
                          ...stakingRouteSelectionFields(),
                          netuid: routeInput.selectedNetuid,
                          amountRao: '0',
                          operation: 'unstake',
                          batchEntries: buildBatchEntries(data.positions, routeInput.selectedNetuid!, minStakeRao),
                          limitPrice: resolvedLimitPriceRao,
                          allowPartial,
                          ...buildEffectiveMevRelayPayload(),
                      })
                    : await sendMessage('estimate_stake_fee', {
                          fromAddress: executionFromAddress(),
                          ...stakingRouteSelectionFields(),
                          hotkey: state.hotkey.trim(),
                          netuid: routeInput.selectedNetuid,
                          amountRao: effectiveAmountRao.toString(),
                          operation: 'unstake',
                          limitPrice: resolvedLimitPriceRao,
                          unstakeAll: state.unstakeAll,
                          allowPartial,
                          ...buildEffectiveMevRelayPayload(),
                      });
                const r = res as EstimateStakeFeeResult;
                dispatch({
                    type: 'ENTER_CONFIRM',
                    feeStr: r.estimatedFeeRao,
                    wrapperFeeStr: r.estimatedWrapperFeeRao ?? '',
                    confirmQuote: buildConfirmQuote(quote, resolvedLimitPriceRao),
                    callJson: r.callJson,
                });
            } catch (err) {
                debug('[useStakeSubmit]', 'fee estimation failed', errDetail(err));
                dispatch({
                    type: 'SET_FORM_ERROR',
                    error: err instanceof Error ? err.message : COPY.feeEstimationFailed,
                });
            } finally {
                dispatch({ type: 'SET_LOADING', loading: false });
            }
        } else if (routeInput.operation === 'transfer') {
            if (routeInput.selectedNetuid === null || !state.hotkey.trim()) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorSelectPosition });
                return;
            }
            if (routeInput.destNetuid === null) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorSelectDest });
                return;
            }
            if (!isValidSS58Address(state.hotkey.trim())) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorInvalidHotkey });
                return;
            }
            const destinationColdkey = state.destinationColdkey.trim();
            if (!isValidSS58Address(destinationColdkey)) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorInvalidDestinationColdkey });
                return;
            }
            if (
                derived.stakingAccountAddress &&
                accountAddressesEqual(destinationColdkey, derived.stakingAccountAddress)
            ) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorSameDestinationColdkey });
                return;
            }
            if (effectiveAmountRao <= 0n) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorInvalidAmount });
                return;
            }

            if (state.lastEditedField === 'output') {
                dispatch({ type: 'SET_INPUT_AMOUNT', amount: raoToTaoString(effectiveAmountRao) });
            }
            dispatch({ type: 'SET_LOADING', loading: true });
            try {
                const res = await sendMessage('estimate_transfer_stake_fee', {
                    fromAddress: executionFromAddress(),
                    ...stakingRouteSelectionFields(),
                    destinationColdkey,
                    hotkey: state.hotkey.trim(),
                    originNetuid: routeInput.selectedNetuid,
                    destinationNetuid: routeInput.destNetuid,
                    amountRao: effectiveAmountRao.toString(),
                    ...buildEffectiveMevRelayPayload(),
                });
                const result = res as EstimateStakeFeeResult;
                dispatch({
                    type: 'ENTER_CONFIRM',
                    feeStr: result.estimatedFeeRao,
                    wrapperFeeStr: result.estimatedWrapperFeeRao ?? '',
                    confirmQuote: buildConfirmQuote(quote, STAKING_LIMIT_PRICE_NONE),
                    callJson: result.callJson,
                });
            } catch (err) {
                debug('[useStakeSubmit]', 'transfer fee estimation failed', errDetail(err));
                dispatch({
                    type: 'SET_FORM_ERROR',
                    error: err instanceof Error ? err.message : COPY.feeEstimationFailed,
                });
            } finally {
                dispatch({ type: 'SET_LOADING', loading: false });
            }
        } else {
            // swap
            if (routeInput.selectedNetuid === null || (!allPositionsMode && !state.hotkey.trim())) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorSelectPosition });
                return;
            }
            if (routeInput.destNetuid === null) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorSelectDest });
                return;
            }
            if (!state.destHotkey.trim()) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.selectDestValidator });
                return;
            }
            if (!isValidSS58Address(state.destHotkey.trim())) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorInvalidDestHotkey });
                return;
            }
            if (!allPositionsMode && effectiveAmountRao <= 0n) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorInvalidAmount });
                return;
            }
            if (allPositionsMode) {
                const entries = buildBatchEntries(
                    data.positions,
                    routeInput.selectedNetuid!,
                    minStakeRao,
                    derived.swapExcludeHotkey,
                );
                if (entries.length === 0) {
                    dispatch({ type: 'SET_FORM_ERROR', error: COPY.allPositionsDust });
                    return;
                }
            }
            if (!allPositionsMode && state.hotkey) {
                const pos = data.positions.find(
                    (p) => p.netuid === routeInput.selectedNetuid && p.hotkey === state.hotkey.trim(),
                );
                if (pos && isDustPosition(pos, minStakeRao)) {
                    const minTao = minStakeRao !== null ? (Number(minStakeRao) / RAO_PER_TAO).toString() : '?';
                    dispatch({ type: 'SET_FORM_ERROR', error: dustSwapBlocked(minTao) });
                    return;
                }
            }
            if (
                !allPositionsMode &&
                routeInput.selectedNetuid === routeInput.destNetuid &&
                state.hotkey.trim() &&
                state.destHotkey.trim() &&
                state.destHotkey.trim() === state.hotkey.trim()
            ) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.sameValidatorBlocked });
                return;
            }

            const route = buildStakingRouteFromWizard(routeInput);
            const resolvedLimitPriceRao = resolveStakingLimitPriceRao({
                ...routeInput,
                slippagePercent: derived.slippagePercent,
                quoteLimitPriceRao: quote.limitPriceRao,
                alphaPrices: prices,
                limitPriceRaoOverride: derived.limitPriceRaoOverride,
            });
            if (stakingRouteSupportsLimitPrice(route) && resolvedLimitPriceRao === STAKING_LIMIT_PRICE_NONE) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.limitPriceNotReady });
                return;
            }
            const allowPartial = effectiveAllowPartial(route, state.allowPartial);
            const destinationHotkey = swapDestinationHotkey(state, derived.allPositionsMode);

            if (state.lastEditedField === 'output' && !allPositionsMode) {
                dispatch({ type: 'SET_INPUT_AMOUNT', amount: raoToTaoString(effectiveAmountRao) });
            }

            dispatch({ type: 'SET_LOADING', loading: true });
            try {
                const res = allPositionsMode
                    ? await sendMessage('estimate_swap_stake_fee', {
                          fromAddress: executionFromAddress(),
                          ...stakingRouteSelectionFields(),
                          originNetuid: routeInput.selectedNetuid,
                          destinationNetuid: routeInput.destNetuid,
                          amountRao: '0',
                          batchEntries: buildBatchEntries(
                              data.positions,
                              routeInput.selectedNetuid!,
                              minStakeRao,
                              derived.swapExcludeHotkey,
                          ),
                          destinationHotkey,
                          limitPrice: resolvedLimitPriceRao,
                          allowPartial,
                          ...buildEffectiveMevRelayPayload(),
                      })
                    : await sendMessage('estimate_swap_stake_fee', {
                          fromAddress: executionFromAddress(),
                          ...stakingRouteSelectionFields(),
                          hotkey: state.hotkey.trim(),
                          destinationHotkey,
                          originNetuid: routeInput.selectedNetuid,
                          destinationNetuid: routeInput.destNetuid,
                          amountRao: effectiveAmountRao.toString(),
                          limitPrice: resolvedLimitPriceRao,
                          allowPartial,
                          ...buildEffectiveMevRelayPayload(),
                      });
                const r = res as EstimateStakeFeeResult;
                dispatch({
                    type: 'ENTER_CONFIRM',
                    feeStr: r.estimatedFeeRao,
                    wrapperFeeStr: r.estimatedWrapperFeeRao ?? '',
                    confirmQuote: buildConfirmQuote(quote, resolvedLimitPriceRao),
                    callJson: r.callJson,
                });
            } catch (err) {
                debug('[useStakeSubmit]', 'fee estimation failed', errDetail(err));
                dispatch({
                    type: 'SET_FORM_ERROR',
                    error: err instanceof Error ? err.message : COPY.feeEstimationFailed,
                });
            } finally {
                dispatch({ type: 'SET_LOADING', loading: false });
            }
        }
    };

    const handleSubmit = async (auth?: AuthResult) => {
        if (!state.senderAccount) return;
        if (state.entryIntent === 'transfer' && !derived.relayReady) {
            dispatch({ type: 'GO_BACK_TO_FORM' });
            dispatch({ type: 'SET_FORM_ERROR', error: i18n.t('staking:picker.selectRelayAccount') });
            return;
        }
        if (derived.stakingUnavailableReason) {
            dispatch({ type: 'SET_FORM_ERROR', error: i18n.t(derived.stakingUnavailableReason) });
            return;
        }
        const recommendedValidatorError = recommendedValidatorBlockingMessage(derived.recommendedValidatorResolution);
        if (recommendedValidatorError) {
            dispatch({ type: 'GO_BACK_TO_FORM' });
            dispatch({ type: 'SET_FORM_ERROR', error: recommendedValidatorError });
            return;
        }
        if (!derived.skipAuth && !state.password && !auth?.passkeyPrfOutput) {
            dispatch({ type: 'SET_FORM_ERROR', error: COPY.passwordRequired });
            return;
        }
        if (state.stage !== 'confirm' || !state.confirmQuote) {
            debug('[useStakeSubmit]', 'submit requires confirm snapshot', { stage: state.stage });
            dispatch({ type: 'SET_FORM_ERROR', error: COPY.confirmSnapshotMissing });
            return;
        }
        dispatch({ type: 'SET_LOADING', loading: true });
        clearDeviceError();

        try {
            const baseAuth = derived.skipAuth
                ? {}
                : { password: auth?.password ?? state.password, passkeyPrfOutput: auth?.passkeyPrfOutput };
            let result: { operationId: string };

            const confirmQuote = state.confirmQuote;
            const routeInput = wizardRouteInput(state, derived.allPositionsMode);
            const allPositionsMode = routeInput.allPositions;

            if (routeInput.operation === 'stake') {
                const route = buildStakingRouteFromWizard(routeInput);
                const limitPrice = !stakingRouteSupportsLimitPrice(route)
                    ? STAKING_LIMIT_PRICE_NONE
                    : confirmQuote.limitPriceRao;
                if (stakingRouteSupportsLimitPrice(route) && limitPrice === STAKING_LIMIT_PRICE_NONE) {
                    dispatch({ type: 'SET_FORM_ERROR', error: COPY.limitPriceNotReady });
                    dispatch({ type: 'SET_LOADING', loading: false });
                    return;
                }
                const allowPartial = effectiveAllowPartial(route, state.allowPartial);
                const mevRelayPayload = buildEffectiveMevRelayPayload();
                result = (await sendMessage('start_stake', {
                    fromAddress: executionFromAddress(),
                    ...stakingRouteSelectionFields(),
                    hotkey: state.hotkey.trim(),
                    netuid: routeInput.selectedNetuid!,
                    amountRao: taoStringToRao(state.amountStr).toString(),
                    limitPrice,
                    allowPartial,
                    ...mevRelayPayload,
                    ...baseAuth,
                })) as { operationId: string };
            } else if (routeInput.operation === 'unstake') {
                if (allPositionsMode) {
                    const entries = buildBatchEntries(data.positions, routeInput.selectedNetuid!, minStakeRao);
                    if (entries.length === 0) {
                        debug('[useStakeSubmit]', 'all positions are dust, aborting submit', undefined);
                        dispatch({ type: 'SET_FORM_ERROR', error: COPY.allPositionsDust });
                        dispatch({ type: 'SET_LOADING', loading: false });
                        return;
                    }
                }
                const route = buildStakingRouteFromWizard(routeInput);
                const limitPrice = !stakingRouteSupportsLimitPrice(route)
                    ? STAKING_LIMIT_PRICE_NONE
                    : confirmQuote.limitPriceRao;
                if (stakingRouteSupportsLimitPrice(route) && limitPrice === STAKING_LIMIT_PRICE_NONE) {
                    dispatch({ type: 'SET_FORM_ERROR', error: COPY.limitPriceNotReady });
                    dispatch({ type: 'SET_LOADING', loading: false });
                    return;
                }
                const allowPartial = effectiveAllowPartial(route, state.allowPartial);
                const amountRao = taoStringToRao(state.amountStr).toString();
                const mevRelayPayload = buildEffectiveMevRelayPayload();
                result = (
                    allPositionsMode
                        ? await sendMessage('start_unstake', {
                              fromAddress: executionFromAddress(),
                              ...stakingRouteSelectionFields(),
                              netuid: routeInput.selectedNetuid!,
                              amountRao: '0',
                              batchEntries: buildBatchEntries(data.positions, routeInput.selectedNetuid!, minStakeRao),
                              limitPrice,
                              allowPartial,
                              ...mevRelayPayload,
                              ...baseAuth,
                          })
                        : await sendMessage('start_unstake', {
                              fromAddress: executionFromAddress(),
                              ...stakingRouteSelectionFields(),
                              hotkey: state.hotkey.trim(),
                              netuid: routeInput.selectedNetuid!,
                              amountRao,
                              unstakeAll: state.unstakeAll,
                              limitPrice,
                              allowPartial,
                              ...mevRelayPayload,
                              ...baseAuth,
                          })
                ) as { operationId: string };
            } else if (routeInput.operation === 'transfer') {
                result = (await sendMessage('start_transfer_stake', {
                    fromAddress: executionFromAddress(),
                    ...stakingRouteSelectionFields(),
                    destinationColdkey: state.destinationColdkey.trim(),
                    hotkey: state.hotkey.trim(),
                    originNetuid: routeInput.selectedNetuid!,
                    destinationNetuid: routeInput.destNetuid!,
                    amountRao: taoStringToRao(state.amountStr).toString(),
                    ...buildEffectiveMevRelayPayload(),
                    ...baseAuth,
                })) as { operationId: string };
            } else {
                if (allPositionsMode) {
                    const entries = buildBatchEntries(
                        data.positions,
                        routeInput.selectedNetuid!,
                        minStakeRao,
                        derived.swapExcludeHotkey,
                    );
                    if (entries.length === 0) {
                        debug('[useStakeSubmit]', 'all positions are dust, aborting swap submit', undefined);
                        dispatch({ type: 'SET_FORM_ERROR', error: COPY.allPositionsDust });
                        dispatch({ type: 'SET_LOADING', loading: false });
                        return;
                    }
                }
                if (!allPositionsMode && state.hotkey) {
                    const pos = data.positions.find(
                        (p) => p.netuid === routeInput.selectedNetuid && p.hotkey === state.hotkey.trim(),
                    );
                    if (pos && isDustPosition(pos, minStakeRao)) {
                        debug('[useStakeSubmit]', 'dust position swap blocked in submit', undefined);
                        const minTao = minStakeRao !== null ? (Number(minStakeRao) / RAO_PER_TAO).toString() : '?';
                        dispatch({ type: 'SET_FORM_ERROR', error: dustSwapBlocked(minTao) });
                        dispatch({ type: 'SET_LOADING', loading: false });
                        return;
                    }
                }
                const route = buildStakingRouteFromWizard(routeInput);
                const limitPrice = !stakingRouteSupportsLimitPrice(route)
                    ? STAKING_LIMIT_PRICE_NONE
                    : confirmQuote.limitPriceRao;
                if (stakingRouteSupportsLimitPrice(route) && limitPrice === STAKING_LIMIT_PRICE_NONE) {
                    dispatch({ type: 'SET_FORM_ERROR', error: COPY.limitPriceNotReady });
                    dispatch({ type: 'SET_LOADING', loading: false });
                    return;
                }
                const allowPartial = effectiveAllowPartial(route, state.allowPartial);
                const destinationHotkey = swapDestinationHotkey(state, derived.allPositionsMode);
                const mevRelayPayload = buildEffectiveMevRelayPayload();
                result = (
                    allPositionsMode
                        ? await sendMessage('start_swap_stake', {
                              fromAddress: executionFromAddress(),
                              ...stakingRouteSelectionFields(),
                              originNetuid: routeInput.selectedNetuid!,
                              destinationNetuid: routeInput.destNetuid!,
                              amountRao: '0',
                              batchEntries: buildBatchEntries(
                                  data.positions,
                                  routeInput.selectedNetuid!,
                                  minStakeRao,
                                  derived.swapExcludeHotkey,
                              ),
                              destinationHotkey,
                              limitPrice,
                              allowPartial,
                              ...mevRelayPayload,
                              ...baseAuth,
                          })
                        : await sendMessage('start_swap_stake', {
                              fromAddress: executionFromAddress(),
                              ...stakingRouteSelectionFields(),
                              hotkey: state.hotkey.trim(),
                              destinationHotkey,
                              originNetuid: routeInput.selectedNetuid!,
                              destinationNetuid: routeInput.destNetuid!,
                              amountRao: taoStringToRao(state.amountStr).toString(),
                              limitPrice,
                              allowPartial,
                              ...mevRelayPayload,
                              ...baseAuth,
                          })
                ) as { operationId: string };
            }
            dispatch({ type: 'SET_OPERATION_ID', id: result.operationId });
        } catch (err) {
            debug('[useStakeSubmit]', 'submit error', errDetail(err));
            if (wizardRouteInput(state, derived.allPositionsMode).operation === 'swap') resetReviewPromptProgress();
            setDeviceError(err instanceof Error ? err.message : COPY.stakingFailed);
            dispatch({ type: 'SET_LOADING', loading: false });
        }
    };

    const handleRelaySign = async () => {
        if (!state.activeOperationId) return;
        dispatch({ type: 'SET_RELAY_SIGN_STARTED', started: true });
        try {
            await sendMessage('relay_sign_ready', { operationId: state.activeOperationId });
        } catch (err) {
            debug('[useStakeSubmit]', 'relay_sign_ready failed', errDetail(err));
        }
    };

    const handleRelaySignBack = () => {
        if (state.activeOperationId && derived.isWrapperLedger) {
            void sendMessage('cancel_relay_signing', { operationId: state.activeOperationId });
        }
        if (showQrFlow) dismissQrFlow();
        dispatch({ type: 'SET_OPERATION_ID', id: null });
        dispatch({ type: 'SET_RELAY_SIGN_STARTED', started: false });
        dispatch({ type: 'SET_STAGE', stage: 'confirm' });
        dispatch({ type: 'SET_LOADING', loading: false });
    };

    const handleRelaySignRetry = async () => {
        clearDeviceError();
        dispatch({ type: 'SET_RELAY_SIGN_STARTED', started: false });
        if (!state.activeOperationId) return;
        try {
            const result = (await sendMessage('retry_wrapper_signing', {
                operationId: state.activeOperationId,
            })) as { fallbackToConfirm?: boolean };
            if (result.fallbackToConfirm) {
                dispatch({ type: 'SET_OPERATION_ID', id: null });
                dispatch({ type: 'SET_STAGE', stage: 'confirm' });
                dispatch({ type: 'SET_LOADING', loading: false });
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : '';
            if (msg === WRAPPER_RETRY_SESSION_EXPIRED) {
                debug('[useStakeSubmit]', 'retry wrapper signing session expired', errDetail(err));
                dispatch({ type: 'SET_OPERATION_ID', id: null });
                dispatch({ type: 'SET_STAGE', stage: 'confirm' });
                dispatch({ type: 'SET_LOADING', loading: false });
                return;
            }
            debug('[useStakeSubmit]', 'retry_wrapper_signing failed', errDetail(err));
        }
    };

    const handleRelaySignDismiss = () => {
        clearDeviceError();
        if (state.activeOperationId && derived.isWrapperLedger) {
            void sendMessage('cancel_relay_signing', { operationId: state.activeOperationId });
        }
        if (showQrFlow) dismissQrFlow();
        dispatch({ type: 'SET_OPERATION_ID', id: null });
        dispatch({ type: 'SET_RELAY_SIGN_STARTED', started: false });
        dispatch({ type: 'SET_LOADING', loading: false });
        goBackOrHome();
    };

    const savePreferences = () => {
        sendMessage('save_staking_preferences', {
            preferences: {
                mevShield: state.mevShield,
                relayEnabled: state.relayEnabled,
                relayMode: state.relayMode,
                personalRelayAddress: state.personalRelayAddress,
                compensateRelayFee: state.compensateRelayFee,
            },
        })
            .then(updateState)
            .catch(catchDebug('[useStakeSubmit]', 'save staking preferences failed'));
    };

    return {
        handleContinue,
        handleSubmit,
        handleRelaySign,
        handleRelaySignBack,
        handleRelaySignRetry,
        handleRelaySignDismiss,
        savePreferences,
    };
}
