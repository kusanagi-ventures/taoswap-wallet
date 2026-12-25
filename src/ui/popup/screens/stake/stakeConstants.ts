import { i18n } from '../../../../i18n';
import { MAX_SLIPPAGE_PERCENT, MIN_SLIPPAGE_PERCENT, RAO_PER_TAO } from '../../../../shared/constants';
import { raoToTaoString } from '../../../../shared/utils';
import type { StakingOperation } from './stakeSides';
import type { RecommendedValidatorResolution } from './recommendedValidator';
import { limitPriceRange, type LimitPriceDescriptor, type SlippageRefusal, type SlippageSetting } from './slippage';

export const STAKING_SWAP_TRANSLATION_KEY = 'staking:tab.swap';

export const COPY = {
    get loadingValidators() {
        return i18n.t('staking:cta.loadingValidators');
    },
    get loadValidatorsFailed() {
        return i18n.t('staking:picker.loadValidatorsFailed');
    },
    get noValidators() {
        return i18n.t('staking:picker.noValidators');
    },
    get retry() {
        return i18n.t('staking:picker.retry');
    },
    get chooseValidatorManually() {
        return i18n.t('staking:picker.chooseValidatorManually');
    },
    get title() {
        return i18n.t(STAKING_SWAP_TRANSLATION_KEY);
    },
    get validatorLabel() {
        return i18n.t('staking:form.validatorLabel');
    },
    get validatorPlaceholder() {
        return i18n.t('staking:form.validatorPlaceholder');
    },
    get amountLabel() {
        return i18n.t('staking:form.amountLabel');
    },
    get sourceAmountLabel() {
        return i18n.t('staking:form.sourceAmountLabel');
    },
    get destinationAmountLabel() {
        return i18n.t('staking:form.destinationAmountLabel');
    },
    get amountPlaceholder() {
        return i18n.t('staking:form.amountPlaceholder');
    },
    get maxButton() {
        return i18n.t('common:max');
    },
    get balanceLabelStaked() {
        return i18n.t('staking:form.balanceLabelStaked');
    },
    get availableTao() {
        return i18n.t('staking:form.availableTao');
    },
    get flipSidesAria() {
        return i18n.t('staking:form.flipSidesAria');
    },
    balanceOnBehalfTip: (name: string) => i18n.t('staking:form.balanceOnBehalfTip', { name }),
    stakedOnBehalfTip: (name: string) => i18n.t('staking:form.stakedOnBehalfTip', { name }),
    get allPositionsLabel() {
        return i18n.t('staking:form.allPositionsLabel');
    },
    get useAllPositions() {
        return i18n.t('staking:picker.useAllPositions');
    },
    get useAllPositionsTip() {
        return i18n.t('staking:picker.useAllPositionsTip');
    },
    get validatorsCountSuffix() {
        return i18n.t('staking:form.validatorsCountSuffix');
    },
    get positionsCountSuffix() {
        return i18n.t('staking:form.positionsCountSuffix');
    },
    get confirm() {
        return i18n.t('common:confirm');
    },
    get tabBuy() {
        return i18n.t('staking:tab.buy');
    },
    get tabSell() {
        return i18n.t('staking:tab.sell');
    },
    get tabSwap() {
        return i18n.t(STAKING_SWAP_TRANSLATION_KEY);
    },
    get tabTransfer() {
        return i18n.t('staking:tab.transfer');
    },
    get back() {
        return i18n.t('common:back');
    },
    get done() {
        return i18n.t('common:operationResult.doneLabel');
    },
    get errorNoAccount() {
        return i18n.t('staking:error.noAccount');
    },
    get errorInvalidHotkey() {
        return i18n.t('staking:error.invalidHotkey');
    },
    get errorInvalidDestHotkey() {
        return i18n.t('staking:error.invalidDestHotkey');
    },
    get errorInvalidDestinationColdkey() {
        return i18n.t('staking:error.invalidDestinationColdkey');
    },
    get errorSameDestinationColdkey() {
        return i18n.t('staking:error.sameDestinationColdkey');
    },
    get errorInvalidAmount() {
        return i18n.t('staking:error.invalidAmount');
    },
    get selectSubnetPlaceholder() {
        return i18n.t('staking:form.selectSubnetPlaceholder');
    },
    get errorSelectSubnet() {
        return i18n.t('staking:error.selectSubnet');
    },
    get errorSelectPosition() {
        return i18n.t('staking:error.selectPosition');
    },
    get errorSelectDest() {
        return i18n.t('staking:error.selectDest');
    },
    get selectDestValidator() {
        return i18n.t('staking:cta.selectDestValidator');
    },
    get noEligiblePositionsToSell() {
        return i18n.t('staking:error.noEligiblePositionsToSell');
    },
    get noEligiblePositionsToSwap() {
        return i18n.t('staking:error.noEligiblePositionsToSwap');
    },
    get feeLabel() {
        return i18n.t('common:labelNetworkFee');
    },
    get feePayerBalanceLabel() {
        return i18n.t('staking:confirm.feePayerBalanceLabel');
    },
    get resultTitle() {
        return i18n.t('common:operationResult.doneLabel');
    },
    get resultAnnouncedTitle() {
        return i18n.t('staking:result.announcedTitle');
    },
    get selectPosition() {
        return i18n.t('staking:form.selectPosition');
    },
    get selectPositionTitle() {
        return i18n.t('staking:form.selectPositionTitle');
    },
    get failedTitle() {
        return i18n.t('staking:result.failedTitle');
    },
    get signerLabel() {
        return i18n.t('common:labelSender');
    },
    get relayAccountLabel() {
        return i18n.t('staking:form.relayAccountLabel');
    },
    get subnetLabel() {
        return i18n.t('staking:form.subnetLabel');
    },
    get sourceSubnetLabel() {
        return i18n.t('staking:form.sourceSubnetLabel');
    },
    get destSubnetLabel() {
        return i18n.t('staking:form.destSubnetLabel');
    },
    get sourceValidatorLabel() {
        return i18n.t('staking:form.sourceValidatorLabel');
    },
    get destValidatorLabel() {
        return i18n.t('staking:form.destValidatorLabel');
    },
    get destinationColdkeyLabel() {
        return i18n.t('staking:form.destinationColdkeyLabel');
    },
    get destinationColdkeyPlaceholder() {
        return i18n.t('staking:form.destinationColdkeyPlaceholder');
    },
    get selectDestinationColdkeyTitle() {
        return i18n.t('staking:form.selectDestinationColdkeyTitle');
    },
    get validatorConfirmLabel() {
        return i18n.t('staking:form.validatorConfirmLabel');
    },
    get operationDetailsLabel() {
        return i18n.t('staking:confirm.operationDetails');
    },
    get requestDetailsTooltip() {
        return i18n.t('staking:details.sheetTitle');
    },
    get payingLabel() {
        return i18n.t('staking:confirm.payingLabel');
    },
    get relayFeeLabel() {
        return i18n.t('staking:confirm.relayFeeLabel');
    },
    get networkFeeDesc() {
        return i18n.t('fee.networkFee', { ns: 'common' });
    },
    get relayNetworkFeeDesc() {
        return i18n.t('fee.relayWrapper', { ns: 'common' });
    },
    get relayFeeDesc() {
        return i18n.t('fee.relayCompensation', { ns: 'common' });
    },
    get advanced() {
        return i18n.t('staking:confirm.advanced');
    },
    get advancedSheetTitle() {
        return i18n.t('staking:confirm.advancedSheetTitle');
    },
    get relaySignTitle() {
        return i18n.t('staking:confirm.relaySignTitle');
    },
    get shieldSignTitle() {
        return i18n.t('staking:confirm.shieldSignTitle');
    },
    get relaySignDesc() {
        return i18n.t('staking:confirm.relaySignDesc');
    },
    get transferLockedAlphaWarning() {
        return i18n.t('staking:warning.transferLockedAlpha');
    },
    get confirmSign() {
        return i18n.t('staking:confirm.confirmSign');
    },
    get confirmSend() {
        return i18n.t('staking:confirm.confirmSend');
    },
    get relayDeviceWarning() {
        return i18n.t('staking:confirm.relayDeviceWarning');
    },
    get applyAdvanced() {
        return i18n.t('staking:confirm.applyAdvanced');
    },
    get passwordRequired() {
        return i18n.t('staking:error.passwordRequired');
    },
    get feeEstimationFailed() {
        return i18n.t('staking:error.feeEstimationFailed');
    },
    get quoteFailed() {
        return i18n.t('staking:error.quoteFailed');
    },
    get limitPriceNotReady() {
        return i18n.t('staking:error.limitPriceNotReady');
    },
    get confirmSnapshotMissing() {
        return i18n.t('staking:error.confirmSnapshotMissing');
    },
    get stakingFailed() {
        return i18n.t('staking:error.stakingFailed');
    },
    get accountLabel() {
        return i18n.t('staking:form.accountLabel');
    },
    get selectAccountTitle() {
        return i18n.t('common:selectAccountSheetTitle');
    },
    get executionDirect() {
        return i18n.t('common:execution.direct');
    },
    get executionModeLabel() {
        return i18n.t('common:execution.modeLabel');
    },
    get executeViaProxy() {
        return i18n.t('common:execution.executeAsProxy');
    },
    /** Mode-picker labels: one segment is a fifth of a 380px popup, so the phrase does not fit. */
    get executionModeProxy() {
        return i18n.t('common:execution.modeProxy');
    },
    get executionModeOnBehalf() {
        return i18n.t('common:execution.modeOnBehalf');
    },
    get executeViaProxyDesc() {
        return i18n.t('common:execution.executeViaStakingDelegateDesc');
    },
    get actOnBehalfOf() {
        return i18n.t('common:execution.actOnBehalfOf');
    },
    get actOnBehalfOfDesc() {
        return i18n.t('common:execution.actOnBehalfOfStakingTooltip');
    },
    get selectActOnBehalfAccount() {
        return i18n.t('common:execution.selectProxiedAccountSheetTitle');
    },
    get selectDelegateSheetTitle() {
        return i18n.t('common:execution.selectDelegateSheetTitle');
    },
    get multisigProxyChoiceTitle() {
        return i18n.t('common:multisigAccountTitle');
    },
    get multisigProxyChoiceDescription() {
        return i18n.t('staking:multisig.proxyChoiceDescription');
    },
    get multisigRedirectDescriptionDirect() {
        return i18n.t('staking:multisig.redirectDescriptionDirect');
    },
    multisigRedirectDescriptionPureProxy: (label: string) =>
        i18n.t('staking:multisig.redirectDescriptionPureProxy', { label }),
    multisigRedirectDescriptionProxy: (label: string) => i18n.t('staking:multisig.redirectDescriptionProxy', { label }),
    get multisigProxyChoiceCreateOperation() {
        return i18n.t('common:createOperation');
    },
    get onBehalfOfLabel() {
        return i18n.t('common:execution.onBehalfOfLabel');
    },
    get signingAsLabel() {
        return i18n.t('common:execution.signingAsLabel');
    },
    get transactionWarningsTitle() {
        return i18n.t('staking:confirm.transactionWarningsTitle');
    },
    get reviewRoute() {
        return i18n.t('staking:review.route');
    },
    get reviewNoValue() {
        return i18n.t('staking:review.noValue');
    },
    subnetFallback: (netuid: number) => i18n.t('staking:review.subnetFallback', { netuid }),
    get processing() {
        return i18n.t('common:announcement.processing');
    },
    get wizardStaking() {
        return i18n.t('staking:wizard.staking');
    },
    get wizardReview() {
        return i18n.t('staking:wizard.review');
    },
    get wizardRelaySign() {
        return i18n.t('staking:wizard.relaySign');
    },
    get wizardShieldSign() {
        return i18n.t('staking:wizard.shieldSign');
    },
    get wizardDone() {
        return i18n.t('common:operationResult.doneLabel');
    },
    get sellingLabel() {
        return i18n.t('staking:confirm.sellingLabel');
    },
    get buyingLabel() {
        return i18n.t('staking:confirm.buyingLabel');
    },
    get allPositionsDust() {
        return i18n.t('staking:warning.allPositionsDust');
    },
    get sameValidatorBlocked() {
        return i18n.t('staking:warning.sameValidatorBlocked');
    },
    get mevRelayServiceFee() {
        return i18n.t('staking:confirm.mevRelayServiceFee');
    },
    get mevShieldFee() {
        return i18n.t('staking:confirm.mevShieldFee');
    },
    get mevShieldFeeDesc() {
        return i18n.t('fee.mevShieldWrapper', { ns: 'common' });
    },
    get alphaFeeNote() {
        return i18n.t('staking:confirm.alphaFeeNote');
    },
    get alphaFeeNoteTooltip() {
        return i18n.t('staking:confirm.alphaFeeNoteTooltip');
    },
    get errorUnableToCalcInput() {
        return i18n.t('staking:error.unableToCalcInput');
    },
};

export function recommendedValidatorBlockingMessage(resolution: RecommendedValidatorResolution): string | null {
    if (resolution.status === 'loading') return COPY.loadingValidators;
    if (resolution.status !== 'unavailable') return null;
    return resolution.reason === 'load_failed' ? COPY.loadValidatorsFailed : COPY.noValidators;
}

/** Why the form places no order with a setting, in the prices of its market. */
export function slippageRefusalMessage(
    refusal: SlippageRefusal,
    setting: SlippageSetting,
    { currentRate, direction }: LimitPriceDescriptor,
): string {
    const percents = { min: MIN_SLIPPAGE_PERCENT, max: MAX_SLIPPAGE_PERCENT };
    if (setting.mode === 'percent') return i18n.t('staking:slippage.percentRange', percents);
    if (!currentRate) return COPY.limitPriceNotReady;
    const isCeiling = direction === 'ceiling';
    if (refusal === 'crossed') {
        const market = raoToTaoString(BigInt(Math.round(currentRate * RAO_PER_TAO)));
        return i18n.t(isCeiling ? 'staking:slippage.notAbove' : 'staking:slippage.notBelow', { market });
    }
    // Six figures, rounded inward: every price between the two that are named is taken.
    const [least, most] = limitPriceRange(currentRate, direction);
    const step = (rao: bigint) => 10n ** BigInt(Math.max(0, String(rao).length - 6));
    const from = raoToTaoString(((least + step(least) - 1n) / step(least)) * step(least));
    const to = raoToTaoString((most / step(most)) * step(most));
    return i18n.t(isCeiling ? 'staking:slippage.rangeAbove' : 'staking:slippage.rangeBelow', { from, to, ...percents });
}

export const COPY_ROWS = {
    get priceImpact() {
        return i18n.t('staking:confirm.priceImpact');
    },
    get sourcePriceImpact() {
        return i18n.t('staking:confirm.sourcePriceImpact');
    },
    get destPriceImpact() {
        return i18n.t('staking:confirm.destPriceImpact');
    },
    get slippage() {
        return i18n.t('staking:summary.slippage');
    },
};

export function dustSwapBlocked(minTao: string): string {
    return i18n.t('staking:warning.dustSwapBlocked', { minTao });
}

export function dustSellWarning(minTao: string): string {
    return i18n.t('staking:warning.dustSellWarning', { minTao });
}

export function validatorLabel(operation: StakingOperation): string {
    if (operation === 'swap') return COPY.sourceValidatorLabel;
    return COPY.validatorConfirmLabel;
}
