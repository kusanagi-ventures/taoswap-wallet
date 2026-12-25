/**
 * Pure function: determines CTA button label and disabled state for StakeAction.
 * Labels resolve through i18n (SSOT in locale files).
 */
import { operationRefusesDustPosition } from './stakeHelpers';
import { i18n } from '../../../../i18n';
import type { RecommendedValidatorResolution } from './recommendedValidator';
import { COPY, recommendedValidatorBlockingMessage } from './stakeConstants';

export const CTA_COPY = {
    get selectAccount() {
        return i18n.t('common:selectAccountSheetTitle');
    },
    get enterAmount() {
        return i18n.t('staking:cta.enterAmount');
    },
    get selectSubnet() {
        return i18n.t('staking:form.selectSubnetPlaceholder');
    },
    get selectPosition() {
        return i18n.t('staking:form.selectPosition');
    },
    get selectDestination() {
        return i18n.t('staking:cta.selectDestination');
    },
    get selectDestinationColdkey() {
        return i18n.t('staking:cta.selectDestinationColdkey');
    },
    get selectRelay() {
        return i18n.t('staking:picker.selectRelayAccount');
    },
    get relayInsufficientBalance() {
        return i18n.t('staking:cta.relayBalanceLow');
    },
    get feePayerInsufficientBalance() {
        return i18n.t('staking:cta.feePayerBalanceLow');
    },
    get insufficientBalance() {
        return i18n.t('staking:picker.insufficientBalance');
    },
    /** Fallback only — prefer belowMinStakeLabel from chain minStakeRao. */
    belowMinStake: (minTao: string) => i18n.t('staking:cta.belowMinStake', { minTao }),
    get dustPosition() {
        return i18n.t('staking:cta.dustPosition');
    },
    get estimating() {
        return i18n.t('staking:cta.estimating');
    },
    get executionModelFailed() {
        return i18n.t('staking:cta.executionModelFailed');
    },
    get reviewOrder() {
        return i18n.t('staking:cta.reviewOrder');
    },
    get checkSlippage() {
        return i18n.t('staking:cta.checkSlippage');
    },
    get selectDestValidator() {
        return i18n.t('staking:cta.selectDestValidator');
    },
    get selectValidator() {
        return i18n.t('staking:cta.selectValidator');
    },
    get sameValidatorBlocked() {
        return i18n.t('staking:cta.sameValidator');
    },
    get loadingValidators() {
        return COPY.loadingValidators;
    },
    get loadValidatorsFailed() {
        return COPY.loadValidatorsFailed;
    },
    get noValidators() {
        return COPY.noValidators;
    },
};

export interface CtaState {
    label: string;
    disabled: boolean;
    danger?: boolean;
}

export interface CtaParams {
    operation: 'stake' | 'unstake' | 'swap' | 'transfer';
    loading: boolean;
    executionModelStatus?: 'loading' | 'ready' | 'error';
    quoteLoading?: boolean;
    quoteError?: boolean;
    senderAccount: unknown | null;
    selectedNetuid: number | null;
    hotkey: string;
    effectiveAmountRao: bigint;
    destNetuid: number | null;
    unstakeAll: boolean;
    relayReady: boolean;
    hotkeyInvalid: boolean;
    insufficientBalance: boolean;
    destHotkey?: string;
    destinationColdkey?: string;
    belowMinStake?: boolean;
    belowMinStakeLabel?: string;
    selectedPositionIsDust?: boolean;
    relayInsufficient?: boolean;
    feePayerInsufficient?: boolean;
    allPositions?: boolean;
    eligibleAllPositionsCount?: number;
    noEligibleSellLabel?: string;
    noEligibleSwapLabel?: string;
    sameValidatorLabel?: string;
    recommendedValidatorResolution?: RecommendedValidatorResolution;
    slippageRefused?: boolean;
}

export function getCtaState(params: CtaParams): CtaState {
    const {
        operation,
        loading,
        quoteLoading,
        senderAccount,
        selectedNetuid,
        effectiveAmountRao,
        destNetuid,
        unstakeAll,
        relayReady,
        hotkeyInvalid,
        insufficientBalance,
    } = params;

    if (params.executionModelStatus === 'loading') return { label: CTA_COPY.estimating, disabled: true };
    if (params.executionModelStatus === 'error') {
        return { label: CTA_COPY.executionModelFailed, disabled: true, danger: true };
    }
    if (!senderAccount) return { label: CTA_COPY.selectAccount, disabled: true };
    if (operation === 'transfer' && params.quoteError) {
        return { label: COPY.quoteFailed, disabled: true, danger: true };
    }

    const needsAmount = !(operation === 'unstake' && unstakeAll);
    if (
        needsAmount &&
        effectiveAmountRao <= 0n &&
        (operation !== 'transfer' || (selectedNetuid !== null && destNetuid !== null))
    )
        return { label: CTA_COPY.enterAmount, disabled: true };

    if (operation === 'stake' && selectedNetuid === null) return { label: CTA_COPY.selectSubnet, disabled: true };
    if ((operation === 'unstake' || operation === 'swap' || operation === 'transfer') && selectedNetuid === null)
        return { label: CTA_COPY.selectPosition, disabled: true };
    if (
        (operation === 'unstake' || operation === 'swap' || operation === 'transfer') &&
        !params.allPositions &&
        !params.hotkey.trim()
    )
        return { label: CTA_COPY.selectPosition, disabled: true };
    if ((operation === 'swap' || operation === 'transfer') && destNetuid === null)
        return { label: CTA_COPY.selectDestination, disabled: true };
    if (operation === 'transfer' && !params.destinationColdkey?.trim())
        return { label: CTA_COPY.selectDestinationColdkey, disabled: true };
    const recommendedValidatorMessage = params.recommendedValidatorResolution
        ? recommendedValidatorBlockingMessage(params.recommendedValidatorResolution)
        : null;
    if (recommendedValidatorMessage) {
        return {
            label: recommendedValidatorMessage,
            disabled: true,
            ...(params.recommendedValidatorResolution?.status === 'unavailable' ? { danger: true } : {}),
        };
    }
    if (operation === 'stake' && !params.hotkey.trim()) {
        return { label: CTA_COPY.selectValidator, disabled: true };
    }
    if (
        operation === 'swap' &&
        selectedNetuid !== null &&
        destNetuid !== null &&
        selectedNetuid === destNetuid &&
        !params.allPositions &&
        params.hotkey.trim() &&
        params.destHotkey?.trim() === params.hotkey.trim()
    )
        return { label: params.sameValidatorLabel ?? CTA_COPY.sameValidatorBlocked, disabled: true, danger: true };

    if (params.allPositions && params.eligibleAllPositionsCount === 0) {
        if (operation === 'unstake') {
            return {
                label: params.noEligibleSellLabel ?? CTA_COPY.dustPosition,
                disabled: true,
                danger: true,
            };
        }
        if (operation === 'swap') {
            return {
                label: params.noEligibleSwapLabel ?? CTA_COPY.dustPosition,
                disabled: true,
                danger: true,
            };
        }
    }

    if (operation === 'swap' && !params.destHotkey?.trim())
        return { label: CTA_COPY.selectDestValidator, disabled: true };

    if (hotkeyInvalid) return { label: CTA_COPY.reviewOrder, disabled: true };
    if (insufficientBalance) return { label: CTA_COPY.insufficientBalance, disabled: true, danger: true };
    if (params.belowMinStake)
        return {
            label: params.belowMinStakeLabel ?? CTA_COPY.dustPosition,
            disabled: true,
            danger: true,
        };
    if (operationRefusesDustPosition(operation) && params.selectedPositionIsDust)
        return { label: CTA_COPY.dustPosition, disabled: true, danger: true };
    if (params.relayInsufficient) return { label: CTA_COPY.relayInsufficientBalance, disabled: true, danger: true };
    if (params.feePayerInsufficient)
        return { label: CTA_COPY.feePayerInsufficientBalance, disabled: true, danger: true };
    if (!relayReady) return { label: CTA_COPY.selectRelay, disabled: true };
    if (params.slippageRefused) return { label: CTA_COPY.checkSlippage, disabled: true, danger: true };
    if (quoteLoading || loading) return { label: CTA_COPY.estimating, disabled: true };

    return { label: CTA_COPY.reviewOrder, disabled: false };
}
