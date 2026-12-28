import { sendMessage } from '../../../lib/api';
import { NOT_RESPONDING_ERROR, errorName } from '../../../lib/error-message';
import { goBackOrHome } from '../../../lib/navigate';
import { resetReviewPromptProgress } from '../../../lib/review-prompt';
import { updateState } from '../../../lib/store';
import { i18n } from '../../../../i18n';
import { debug, errDetail, catchDebug } from '../../../../shared/logger';
import type { BatchEntry, EstimateStakeFeeResult } from '../../../../shared/messages';
import { RAO_PER_TAO } from '../../../../shared/constants';
import { WRAPPER_RETRY_SESSION_EXPIRED } from '../../../../shared/tx-messages';
import { accountAddressesEqual, isValidSS58Address } from '../../../../shared/identity';
import { taoStringToRao, raoToTaoString } from '../../../../shared/utils';
import { safeTaoStringToRao } from '../../../lib/input-filters';
import { buildBatchEntries, isDustPosition } from './stakeHelpers';
import { COPY, dustSwapBlocked, recommendedValidatorBlockingMessage, slippageRefusalMessage } from './stakeConstants';
import { getLimitPriceDescriptor, slippageRefusal } from './slippage';
import { effectiveAllowPartial, stakingRouteSupportsLimitPrice } from './stakingSafety';
import {
    buildStakingRouteFromWizard,
    isSwapMoveStakeRoute,
    resolveStakingLimitPriceRao,
    STAKING_LIMIT_PRICE_NONE,
    type StakingWizardRouteInput,
} from './stakeLimitPrice';
import {
    buildConfirmQuote,
    isSetByOutput,
    orderKey,
    type StakeWizardState,
    type StakeWizardAction,
} from './stakeReducer';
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
    slippagePercent: number | null;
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
    genesisHash: string;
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
        genesisHash,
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

        const setByOutput = isSetByOutput(state, derived.allPositionsMode);
        const effectiveAmountRao = setByOutput
            ? BigInt(quote.estimatedInputRao ?? '0')
            : safeTaoStringToRao(state.amountStr);

        if (setByOutput && !quote.estimatedInputRao) {
            dispatch({ type: 'SET_FORM_ERROR', error: COPY.errorUnableToCalcInput });
            return;
        }

        const routeInput = wizardRouteInput(state, derived.allPositionsMode);
        const market = getLimitPriceDescriptor({
            ...routeInput,
            alphaPrices: prices,
            selectedTokenSymbol: '',
            destTokenSymbol: '',
        });
        const refusal = market.available ? slippageRefusal(state.slippage, market) : null;
        if (refusal) {
            dispatch({ type: 'SET_FORM_ERROR', error: slippageRefusalMessage(refusal, state.slippage, market) });
            return;
        }
        const allPositionsMode = routeInput.allPositions;
        const enterConfirm = (fees: EstimateStakeFeeResult, limitPriceRao: string, batchEntries?: BatchEntry[]) =>
            dispatch({
                type: 'ENTER_CONFIRM',
                order: orderKey(state),
                amountStr: setByOutput ? raoToTaoString(effectiveAmountRao) : undefined,
                feeStr: fees.estimatedFeeRao,
                wrapperFeeStr: fees.estimatedWrapperFeeRao ?? '',
                announcementDepositRao: fees.announcementDepositRao,
                confirmQuote: buildConfirmQuote(quote, limitPriceRao, genesisHash, batchEntries),
                callJson: fees.callJson,
            });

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
                enterConfirm(res as EstimateStakeFeeResult, resolvedLimitPriceRao);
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
            const batchEntries = allPositionsMode
                ? buildBatchEntries(data.positions, routeInput.selectedNetuid!, minStakeRao)
                : undefined;
            if (batchEntries?.length === 0) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.allPositionsDust });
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

            dispatch({ type: 'SET_LOADING', loading: true });
            try {
                const res = allPositionsMode
                    ? await sendMessage('estimate_stake_fee', {
                          fromAddress: executionFromAddress(),
                          ...stakingRouteSelectionFields(),
                          netuid: routeInput.selectedNetuid,
                          amountRao: '0',
                          operation: 'unstake',
                          batchEntries,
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
                enterConfirm(res as EstimateStakeFeeResult, resolvedLimitPriceRao, batchEntries);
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
                enterConfirm(res as EstimateStakeFeeResult, STAKING_LIMIT_PRICE_NONE);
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
            const batchEntries = allPositionsMode
                ? buildBatchEntries(data.positions, routeInput.selectedNetuid!, minStakeRao, derived.swapExcludeHotkey)
                : undefined;
            if (batchEntries?.length === 0) {
                dispatch({ type: 'SET_FORM_ERROR', error: COPY.allPositionsDust });
                return;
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

            dispatch({ type: 'SET_LOADING', loading: true });
            try {
                const res = allPositionsMode
                    ? await sendMessage('estimate_swap_stake_fee', {
                          fromAddress: executionFromAddress(),
                          ...stakingRouteSelectionFields(),
                          originNetuid: routeInput.selectedNetuid,
                          destinationNetuid: routeInput.destNetuid,
                          amountRao: '0',
                          batchEntries,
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
                enterConfirm(res as EstimateStakeFeeResult, resolvedLimitPriceRao, batchEntries);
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
            const { batchEntries } = confirmQuote;
            const routeInput = wizardRouteInput(state, batchEntries !== undefined);
            const reviewed = { genesisHash: confirmQuote.genesisHash };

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
                    ...reviewed,
                    ...baseAuth,
                })) as { operationId: string };
            } else if (routeInput.operation === 'unstake') {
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
                    batchEntries
                        ? await sendMessage('start_unstake', {
                              fromAddress: executionFromAddress(),
                              ...stakingRouteSelectionFields(),
                              netuid: routeInput.selectedNetuid!,
                              amountRao: '0',
                              batchEntries,
                              limitPrice,
                              allowPartial,
                              ...mevRelayPayload,
                              ...reviewed,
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
                              ...reviewed,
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
                    ...reviewed,
                    ...baseAuth,
                })) as { operationId: string };
            } else {
                if (!batchEntries && state.hotkey) {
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
                const destinationHotkey = swapDestinationHotkey(state, routeInput.allPositions);
                const mevRelayPayload = buildEffectiveMevRelayPayload();
                result = (
                    batchEntries
                        ? await sendMessage('start_swap_stake', {
                              fromAddress: executionFromAddress(),
                              ...stakingRouteSelectionFields(),
                              originNetuid: routeInput.selectedNetuid!,
                              destinationNetuid: routeInput.destNetuid!,
                              amountRao: '0',
                              batchEntries,
                              destinationHotkey,
                              limitPrice,
                              allowPartial,
                              ...mevRelayPayload,
                              ...reviewed,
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
                              ...reviewed,
                              ...baseAuth,
                          })
                ) as { operationId: string };
            }
            dispatch({ type: 'SET_OPERATION_ID', id: result.operationId });
        } catch (err) {
            debug('[useStakeSubmit]', 'submit error', errDetail(err));
            if (wizardRouteInput(state, false).operation === 'swap') resetReviewPromptProgress();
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
            if (errorName(err) === WRAPPER_RETRY_SESSION_EXPIRED) {
                debug('[useStakeSubmit]', 'retry wrapper signing session expired', errDetail(err));
                dispatch({ type: 'SET_OPERATION_ID', id: null });
                dispatch({ type: 'SET_STAGE', stage: 'confirm' });
                dispatch({ type: 'SET_LOADING', loading: false });
                return;
            }
            debug('[useStakeSubmit]', 'retry_wrapper_signing failed', errDetail(err));
            // A device and two final blocks can outlast the wait of the window: the status of the order tells its end.
            if (errorName(err) !== NOT_RESPONDING_ERROR) setDeviceError(err, derived.isWrapperLedger);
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
