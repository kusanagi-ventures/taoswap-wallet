import { useMemo, useState, useEffect } from 'preact/hooks';
import { Header } from '../../../components/Header';
import { AuthConfirm } from '../../../components/AuthConfirm';
import { DeviceErrorSheet } from '../../../components/DeviceErrorSheet';
import { Badge, Button, Tooltip, OrbitSpinner } from '../../../components/ui';
import { FeeBreakdown } from '../../../components/FeeBreakdown';
import { TxProgressInline } from '../../../components/TxProgressInline';
import { QrSigningFlow } from '../../../components/QrSigningFlow';
import { SweptRestCallout } from '../../../components/SweptRestCallout';
import { WarningIndicator } from '../../../components/WarningIndicator';
import { WizardSteps } from '../../../components/WizardSteps';
import { OperationDetailsSheet, type DetailRowData } from '../../../components/OperationDetailsSheet';
import { ChevronRightIcon, InfoCircleIcon } from '../../../components/icons';
import { truncateMiddle } from '../../../lib/format';
import { sendMessage } from '../../../lib/api';
import { multisigReserveItems } from '../../../lib/multisig-reserve-items';
import { findAccountByAddress } from '../../../../shared/identity';
import { signerButtonVariant, signerButtonIcon } from '../../../lib/signer-ui';
import { raoToTaoString, taoStringToRao } from '../../../../shared/utils';
import { ROOT_SUBNET } from '../../../../shared/constants';
import { buildStakingFeeContext } from './stake-fee-context';
import { i18n } from '../../../../i18n';
import { useTranslation } from '../../../../i18n/useTranslation';
import { resolveTranslation } from '../../../../i18n/resolve-translation';
import { mapStakingConfirmFeeBreakdownLines, mapStakingFeeLines } from './mapStakingFeeLines';
import { formatCallLabel } from '../../../../shared/call-labels';
import {
    BUTTON_LABEL_SIGNING,
    BUTTON_LABEL_SIGN_LEDGER_TWO_STEP,
    BUTTON_LABEL_SIGN_VAULT_TWO_STEP,
    BUTTON_LABEL_SIGN_LEDGER,
    BUTTON_LABEL_CONFIRM_VAULT,
    MEV_SHIELD_TWO_STEP_HINT_LEDGER,
    MEV_SHIELD_TWO_STEP_HINT_VAULT,
} from '../../../../shared/tx-messages';
import { ALPHA_SYMBOL } from '../../../../shared/constants';
import { formatDelayedProxyConfirmWarning } from '../../../../shared/proxy-timelock';
import { COPY } from './stakeConstants';
import { useStakeWizard } from './StakeWizardContext';
import { debug, errDetail } from '../../../../shared/logger';
import type { VaultAccountPublicInfo } from '../../../../shared/types';
import { StakeReviewSummaryCard } from './StakeReviewSummaryCard';
import { buildStakeReviewSummary, formatReviewAmount, resolveStakeReviewDestinationLabel } from './stakeReviewSummary';
import { StakingConfirmDetailsSheet } from './StakingConfirmDetailsSheet';
import {
    buildOperationDetailsRelayItem,
    buildStakingConfirmDetailsViewModel,
    resolveStakingConfirmRoutePresentation,
    type StakingConfirmDetailsItem,
    type StakingConfirmRoutePresentation,
} from './stakingConfirmDetails';

export function StakeConfirmStep() {
    useTranslation();
    const {
        state,
        dispatch,
        data,
        derived,
        submit,
        accounts,
        deviceError,
        errorCode,
        clearDeviceError,
        txOperation,
        showQrFlow,
        uosPayloadHex,
        dismissQrFlow,
        regeneratePayload,
        walletState: ws,
        payloadFetchError,
        retryFetchPayload,
    } = useStakeWizard();

    const [showStakingDetailsSheet, setShowStakingDetailsSheet] = useState(false);
    const [showRequestDetailsSheet, setShowRequestDetailsSheet] = useState(false);

    const sourceColdkey = (derived.stakingAccountAddress ?? state.senderAccount?.address ?? '').trim();
    const destinationColdkey = state.destinationColdkey.trim();
    const sourceLocalName = findAccountByAddress(accounts, sourceColdkey)?.label.trim() || '';
    const destinationLocalName = findAccountByAddress(accounts, destinationColdkey)?.label.trim() || '';
    const identityQueryKey = JSON.stringify([
        derived.operation,
        ws.network?.rpcEndpoint,
        ws.network?.genesisHash,
        sourceColdkey,
        destinationColdkey,
    ]);
    const [coldkeyIdentities, setColdkeyIdentities] = useState<{
        queryKey: string;
        names: Record<string, string>;
    } | null>(null);

    useEffect(() => {
        if (derived.operation !== 'transfer') return;
        const coldkeys = [
            ...new Set(
                [!sourceLocalName ? sourceColdkey : '', !destinationLocalName ? destinationColdkey : ''].filter(
                    Boolean,
                ),
            ),
        ];
        if (coldkeys.length === 0) return;
        let cancelled = false;
        void sendMessage('get_coldkey_names', { coldkeys })
            .then((names) => {
                if (!cancelled) setColdkeyIdentities({ queryKey: identityQueryKey, names });
            })
            .catch((err) => {
                debug('[StakeConfirmStep]', 'coldkey identity resolution failed', errDetail(err));
            });
        return () => {
            cancelled = true;
        };
    }, [identityQueryKey, sourceLocalName, destinationLocalName]);

    const sourceColdkeyName =
        sourceLocalName ||
        (coldkeyIdentities?.queryKey === identityQueryKey ? coldkeyIdentities.names[sourceColdkey]?.trim() : '');
    const destinationColdkeyName =
        destinationLocalName ||
        (coldkeyIdentities?.queryKey === identityQueryKey ? coldkeyIdentities.names[destinationColdkey]?.trim() : '');

    useEffect(() => {
        if (state.stage === 'confirm' && !state.confirmQuote) {
            debug('[StakeConfirmStep]', 'confirm without snapshot, returning to form', undefined);
            dispatch({ type: 'GO_BACK_TO_FORM' });
        }
    }, [state.stage, state.confirmQuote]);

    if (state.stage === 'confirm' && !state.confirmQuote) {
        return (
            <div class="screen-body">
                <Header title={i18n.t('staking:confirm.reviewTitle')} showBack={false} />
                <div class="screen-content u-items-center u-justify-center u-text-center u-gap-3">
                    <OrbitSpinner size={48} />
                    <p class="u-text-sm u-color-2">{i18n.t('staking:confirm.refreshingQuote')}</p>
                </div>
            </div>
        );
    }

    const backBlocked = derived.operation === 'transfer' && state.loading;
    const isSameSignerMev = derived.needsWrapperSign && !derived.effectiveRelayActive;
    const defaultSubmitLabel = isSameSignerMev
        ? derived.isLedgerAccount
            ? BUTTON_LABEL_SIGN_LEDGER_TWO_STEP
            : BUTTON_LABEL_SIGN_VAULT_TWO_STEP
        : derived.isDeviceAccount
          ? COPY.confirmSign
          : COPY.confirmSend;
    const deviceConfirmLabel = derived.isLedgerAccount ? BUTTON_LABEL_SIGN_LEDGER : BUTTON_LABEL_CONFIRM_VAULT;
    const submitLabel = state.loading
        ? derived.isDeviceAccount
            ? deviceConfirmLabel
            : BUTTON_LABEL_SIGNING
        : defaultSubmitLabel;
    const twoStepHint = isSameSignerMev
        ? derived.isLedgerAccount
            ? MEV_SHIELD_TWO_STEP_HINT_LEDGER
            : MEV_SHIELD_TWO_STEP_HINT_VAULT
        : null;
    const confirmSigner = derived.executionSignerAccount ?? state.senderAccount!;
    const delayWarningMsg =
        derived.proxyDelay > 0
            ? formatDelayedProxyConfirmWarning(derived.proxyDelay, ws.blockTimeSeconds, 'staking')
            : null;
    const confirmWarningMessages = [
        ...(derived.operation === 'transfer' && derived.selectedNetuid === derived.destNetuid
            ? [COPY.transferLockedAlphaWarning]
            : []),
        ...(derived.usingDeviceRelay ? [COPY.relayDeviceWarning] : []),
        ...(delayWarningMsg ? [delayWarningMsg] : []),
        ...(twoStepHint ? [resolveTranslation(twoStepHint)] : []),
    ];

    const subnetName =
        derived.selectedNetuid !== null
            ? (derived.subnetDisplay(derived.selectedNetuid)?.name ?? COPY.subnetFallback(derived.selectedNetuid))
            : COPY.reviewNoValue;
    const batchEntries = state.confirmQuote?.batchEntries;
    const confirmAmountRao = batchEntries
        ? batchEntries.reduce((sum, { amountRao }) => sum + BigInt(amountRao), 0n).toString()
        : taoStringToRao(state.amountStr).toString();

    const partialSale =
        derived.operation === 'unstake' && derived.selectedNetuid !== null && !state.unstakeAll && !batchEntries
            ? {
                  address: sourceColdkey,
                  hotkey: state.hotkey.trim(),
                  netuid: derived.selectedNetuid,
                  amountRao: confirmAmountRao,
                  limitPriceRao: derived.confirmLimitPrice,
              }
            : null;

    const sellingTokenSymbol =
        derived.operation !== 'stake'
            ? derived.subnetDisplay(derived.selectedNetuid)?.tokenSymbol || ALPHA_SYMBOL
            : undefined;
    const buyingTokenSymbol = (() => {
        if (derived.operation === 'stake')
            return derived.subnetDisplay(derived.selectedNetuid)?.tokenSymbol || ALPHA_SYMBOL;
        if (derived.operation === 'unstake') return ROOT_SUBNET.tokenSymbol;
        return derived.subnetDisplay(derived.destNetuid)?.tokenSymbol || ALPHA_SYMBOL;
    })();

    const limitPriceUnit = derived.limitPriceDescriptor.unitLabel;

    const confirmQuote = state.confirmQuote;
    const priceImpact = confirmQuote?.priceImpact ?? null;
    const destPriceImpact = confirmQuote?.destPriceImpact ?? null;
    const confirmRoutePresentation = resolveStakingConfirmRoutePresentation(
        {
            operation: derived.operation,
            selectedNetuid: derived.selectedNetuid,
            destinationNetuid: derived.destNetuid,
            unstakeAll: state.unstakeAll,
            allPositions: derived.allPositionsMode,
            usesMoveStake: derived.usingMoveStake,
        },
        state.allowPartial,
    );
    if (derived.passesTypedLimit)
        confirmWarningMessages.unshift(COPY.limitPassedWarning(confirmRoutePresentation.allowPartial));

    const confirmFeeContext =
        derived.stakingAccountAddress && derived.executionSignerAccount
            ? buildStakingFeeContext(
                  {
                      state,
                      stakingAccountAddress: derived.stakingAccountAddress,
                      executionSignerAddress: derived.executionSignerAccount.address,
                      selectedExecutionRoute: derived.selectedExecutionRoute,
                      alphaFeeAvailable: derived.alphaFeeAvailable,
                      data: {
                          innerFeeEstimateRao: null,
                          wrapperFeeEstimateRao: null,
                      },
                      confirmAmountRao,
                      priceImpact,
                      destPriceImpact,
                  },
                  'confirm',
              )
            : null;
    const confirmFeeItems = confirmFeeContext ? mapStakingFeeLines(confirmFeeContext, accounts) : [];
    const confirmFeeBreakdownItems = confirmFeeContext
        ? [
              ...mapStakingConfirmFeeBreakdownLines(confirmFeeContext, accounts),
              ...multisigReserveItems({ announcementDepositRao: state.announcementDepositRao }),
          ]
        : [];
    const cannotPayDeposit =
        state.announcementDepositRao !== undefined &&
        data.executionSignerBalanceRao != null &&
        BigInt(data.executionSignerBalanceRao) < BigInt(state.announcementDepositRao) + BigInt(state.feeStr);
    const showFeePayerBalanceHeader =
        derived.viaProxy &&
        derived.executionSignerAccount != null &&
        confirmFeeItems.some((item) => item.paidBy?.address === derived.executionSignerAccount!.address);
    const feePayerBalanceRow = showFeePayerBalanceHeader
        ? {
              label: COPY.feePayerBalanceLabel,
              value:
                  data.executionSignerBalanceRao != null
                      ? `${raoToTaoString(BigInt(data.executionSignerBalanceRao))} ${ROOT_SUBNET.tokenName}`
                      : undefined,
              loading: data.executionSignerBalanceRao == null,
          }
        : undefined;
    const sourceSubnetDetail = derived.selectedNetuid !== null ? `SN${derived.selectedNetuid}` : undefined;
    const sourceSubnetLogoUrl =
        derived.selectedNetuid !== null ? (derived.subnetDisplay(derived.selectedNetuid)?.logoUrl ?? '') : '';
    const destSubnetName =
        derived.destNetuid !== null && derived.destNetuid !== undefined
            ? (derived.subnetDisplay(derived.destNetuid)?.name ?? COPY.subnetFallback(derived.destNetuid))
            : ROOT_SUBNET.name;
    const destSubnetLogoUrl =
        (derived.operation === 'swap' || derived.operation === 'transfer') &&
        derived.destNetuid !== null &&
        derived.destNetuid !== undefined
            ? (derived.subnetDisplay(derived.destNetuid)?.logoUrl ?? '')
            : derived.operation === 'stake' && derived.selectedNetuid !== null
              ? (derived.subnetDisplay(derived.selectedNetuid)?.logoUrl ?? '')
              : '';
    const destSubnetDetail =
        (derived.operation === 'swap' || derived.operation === 'transfer') &&
        derived.destNetuid !== null &&
        derived.destNetuid !== undefined
            ? `SN${derived.destNetuid}`
            : ROOT_SUBNET.tokenSymbol;
    const sourceValidatorDisplay = derived.allPositionsMode
        ? COPY.allPositionsLabel
        : derived.operation === 'stake'
          ? state.validatorDisplayName || truncateMiddle(state.hotkey, 8, 6)
          : data.validatorNames[state.hotkey] || truncateMiddle(state.hotkey, 8, 6);
    const destValidatorDisplay = resolveStakeReviewDestinationLabel({
        destinationHotkey: state.destHotkey,
        destinationValidatorDisplayName: state.destValidatorDisplayName,
        destinationSubnetName: destSubnetName,
        fallbackAddressLabel: truncateMiddle(state.destHotkey.trim(), 8, 6),
    });
    const freeTao = {
        label: i18n.t('staking:form.availableTao'),
        logoUrl: '',
        tokenSymbol: ROOT_SUBNET.tokenSymbol,
    };
    const reviewSummary = buildStakeReviewSummary({
        operation: derived.operation,
        source:
            derived.operation === 'stake'
                ? freeTao
                : {
                      label:
                          derived.operation === 'transfer'
                              ? sourceColdkeyName || truncateMiddle(sourceColdkey, 8, 6)
                              : sourceValidatorDisplay,
                      address: derived.operation === 'transfer' && sourceColdkeyName ? sourceColdkey : undefined,
                      detail: sourceSubnetDetail,
                      logoUrl: sourceSubnetLogoUrl,
                      tokenSymbol: sellingTokenSymbol ?? ALPHA_SYMBOL,
                  },
        destination:
            derived.operation === 'unstake'
                ? freeTao
                : derived.operation === 'swap'
                  ? {
                        label: destValidatorDisplay,
                        detail: destSubnetDetail,
                        logoUrl: destSubnetLogoUrl,
                        tokenSymbol: buyingTokenSymbol ?? ALPHA_SYMBOL,
                    }
                  : derived.operation === 'transfer'
                    ? {
                          label: destinationColdkeyName || truncateMiddle(destinationColdkey, 8, 6),
                          address: destinationColdkeyName ? destinationColdkey : undefined,
                          detail: destSubnetDetail,
                          logoUrl: destSubnetLogoUrl,
                          tokenSymbol: buyingTokenSymbol ?? ALPHA_SYMBOL,
                      }
                    : {
                          label: subnetName,
                          detail: sourceSubnetDetail,
                          logoUrl: destSubnetLogoUrl,
                          tokenSymbol: buyingTokenSymbol ?? ALPHA_SYMBOL,
                      },
        paying:
            derived.operation === 'stake'
                ? {
                      label: COPY.payingLabel,
                      amountRao: confirmAmountRao,
                      tokenSymbol: ROOT_SUBNET.tokenSymbol,
                  }
                : undefined,
        selling:
            derived.operation !== 'stake'
                ? {
                      label: COPY.sellingLabel,
                      amountRao: confirmAmountRao,
                      tokenSymbol: sellingTokenSymbol,
                  }
                : undefined,
        buying: {
            label: COPY.buyingLabel,
            amountRao: confirmQuote?.estimatedOutputRao,
            tokenSymbol: buyingTokenSymbol,
            loading: !confirmQuote?.estimatedOutputRao,
        },
        labels: {
            route: COPY.reviewRoute,
            noValue: COPY.reviewNoValue,
        },
    });
    const stakingAccountDetail =
        derived.operation === 'transfer'
            ? { label: sourceColdkeyName || truncateMiddle(sourceColdkey, 8, 6), address: sourceColdkey }
            : accountDetail(accounts, derived.stakingAccountAddress ?? state.senderAccount?.address);
    const relayAccountDetail = accountDetail(accounts, state.personalRelayAddress);
    const relayValue = !derived.effectiveRelayActive
        ? i18n.t('common:off')
        : state.relayMode === 'personal' && state.personalRelayAddress
          ? i18n.t('staking:details.relayPersonal', { address: truncateMiddle(state.personalRelayAddress, 6, 4) })
          : i18n.t('staking:details.relayExternal');
    const operationDetailsRelayItem = buildOperationDetailsRelayItem({
        label: i18n.t('staking:details.relay'),
        relayValue,
        effectiveRelayActive: derived.effectiveRelayActive,
        relayMode: state.relayMode,
        relayAccountDetail,
    });
    const detailsGroups = buildStakingConfirmDetailsViewModel({
        groups: [
            {
                title: 'pricing',
                items: compactDetailsItems([
                    !confirmRoutePresentation.showPricing
                        ? null
                        : {
                              label: i18n.t('staking:details.limitPrice'),
                              value: formatReviewAmount(
                                  derived.confirmLimitPrice,
                                  limitPriceUnit,
                                  derived.confirmLimitPrice,
                              ),
                          },
                    !confirmRoutePresentation.showPricing
                        ? null
                        : {
                              label: i18n.t('staking:details.slippage'),
                              value: formatSlippagePercent(derived.slippagePercent),
                          },
                ]),
            },
            {
                title: 'source',
                items: compactDetailsItems([
                    batchEntries
                        ? {
                              label: i18n.t('staking:details.sourceScope'),
                              value: `${COPY.allPositionsLabel} (${batchEntries.length} ${COPY.positionsCountSuffix})`,
                          }
                        : null,
                ]),
            },
            {
                title: 'settings',
                items: compactDetailsItems([
                    stakingAccountDetail
                        ? {
                              label: COPY.signerLabel,
                              value: stakingAccountDetail.label,
                              copyValue: stakingAccountDetail.address,
                          }
                        : null,
                    derived.operation === 'transfer'
                        ? {
                              label: COPY.destinationColdkeyLabel,
                              value: destinationColdkeyName || truncateMiddle(destinationColdkey, 8, 6),
                              copyValue: state.destinationColdkey,
                          }
                        : null,
                    {
                        label: i18n.t('common:mevShield'),
                        value: derived.effectiveMevShield ? i18n.t('common:on') : i18n.t('common:off'),
                    },
                    operationDetailsRelayItem,
                    confirmRoutePresentation.showAllowPartial
                        ? {
                              label: i18n.t('common:allowPartial'),
                              value: confirmRoutePresentation.allowPartial ? i18n.t('common:yes') : i18n.t('common:no'),
                          }
                        : null,
                ]),
            },
        ],
    });
    return (
        <div class="screen-body">
            <Header
                title={
                    <span class="u-inline-flex u-items-center u-gap-1">
                        {COPY.confirm} <Badge variant="accent">{stakingOperationLabel(derived.operation)}</Badge>
                    </span>
                }
                showBack={backBlocked ? false : undefined}
                onBack={() => {
                    if (!backBlocked) dispatch({ type: 'GO_BACK_TO_FORM' });
                }}
                right={
                    <div class="header-action-group">
                        <WarningIndicator
                            messages={confirmWarningMessages}
                            alertTitle={COPY.transactionWarningsTitle}
                            tooltipPosition="bottom"
                        />
                        <Tooltip text={COPY.requestDetailsTooltip} position="bottom">
                            <button
                                type="button"
                                class="u-btn-icon"
                                aria-label={COPY.requestDetailsTooltip}
                                onClick={() => setShowRequestDetailsSheet(true)}
                            >
                                <InfoCircleIcon size={20} color="var(--text-3)" strokeWidth={2} />
                            </button>
                        </Tooltip>
                    </div>
                }
            />
            <div class="screen-content u-flex-col u-gap-3">
                <WizardSteps steps={derived.wizardSteps} currentIndex={derived.wizardIndex} />

                <StakeReviewSummaryCard summary={reviewSummary} />
                <Button
                    fullWidth
                    size="sm"
                    variant="secondary"
                    class="stake-operation-details-button"
                    onClick={() => setShowStakingDetailsSheet(true)}
                >
                    <span class="u-min-w-0">{COPY.operationDetailsLabel}</span>
                    <ChevronRightIcon size={14} class="u-flex-shrink-0" />
                </Button>
                <SweptRestCallout sale={partialSale} />
                <FeeBreakdown items={confirmFeeBreakdownItems} headerRow={feePayerBalanceRow} />

                {!derived.skipAuth && (
                    <AuthConfirm
                        onAuth={(auth) => void submit.handleSubmit(auth)}
                        password={state.password}
                        onPasswordChange={(pw) => dispatch({ type: 'SET_PASSWORD', password: pw })}
                        loading={state.loading}
                        disabled={cannotPayDeposit}
                    />
                )}

                {!showQrFlow && <TxProgressInline txOperation={txOperation ?? null} />}

                {showQrFlow && uosPayloadHex && state.activeOperationId && (
                    <QrSigningFlow
                        uosPayloadHex={uosPayloadHex}
                        requestId={state.activeOperationId}
                        onCancel={() => {
                            dismissQrFlow();
                            dispatch({ type: 'SET_OPERATION_ID', id: null });
                            dispatch({ type: 'SET_LOADING', loading: false });
                        }}
                        onBack={() => {
                            dismissQrFlow();
                            dispatch({ type: 'SET_OPERATION_ID', id: null });
                            dispatch({ type: 'RETURN_TO_STAKING_FORM' });
                            dispatch({ type: 'SET_LOADING', loading: false });
                        }}
                        onRegeneratePayload={regeneratePayload}
                    />
                )}
            </div>

            {!showQrFlow && (
                <div class="screen-footer u-flex-col u-gap-2">
                    {state.formError && (
                        <div class="u-text-xs u-color-danger u-text-center u-mb-2" role="alert">
                            {state.formError}
                        </div>
                    )}
                    <Button
                        fullWidth
                        variant={signerButtonVariant(confirmSigner)}
                        onClick={() => void submit.handleSubmit()}
                        disabled={state.loading || cannotPayDeposit || (!derived.skipAuth && !state.password)}
                    >
                        {signerButtonIcon(confirmSigner)}
                        {cannotPayDeposit ? i18n.t('staking:cta.feePayerBalanceLow') : resolveTranslation(submitLabel)}
                    </Button>
                    <Button
                        fullWidth
                        variant="secondary"
                        onClick={() => dispatch({ type: 'GO_BACK_TO_FORM' })}
                        disabled={state.loading}
                    >
                        {COPY.back}
                    </Button>
                </div>
            )}

            <DeviceErrorSheet
                txOperation={txOperation}
                error={deviceError}
                errorCode={errorCode}
                fallbackTitle={COPY.failedTitle}
                isDevice={derived.effectiveIsDevice}
                isLedger={derived.effectiveIsLedger}
                onRetry={() => clearDeviceError()}
                onDismiss={() => {
                    clearDeviceError();
                    dispatch({ type: 'GO_BACK_TO_FORM' });
                }}
            />
            <DeviceErrorSheet
                txOperation={txOperation}
                error={payloadFetchError ?? ''}
                errorCode={null}
                isDevice={false}
                onRetry={retryFetchPayload}
                onDismiss={() => dispatch({ type: 'GO_BACK_TO_FORM' })}
            />

            <StakingConfirmDetailsSheet
                open={showStakingDetailsSheet}
                onClose={() => setShowStakingDetailsSheet(false)}
                title={COPY.operationDetailsLabel}
                operationLabel={stakingOperationLabel(derived.operation)}
                groups={detailsGroups}
            />
            <StakingDetailsSheetAdapter
                open={showRequestDetailsSheet}
                onClose={() => setShowRequestDetailsSheet(false)}
                operation={derived.operation}
                hotkey={state.hotkey}
                netuid={derived.selectedNetuid}
                destNetuid={
                    derived.operation === 'swap' || derived.operation === 'transfer' ? derived.destNetuid : null
                }
                amountRao={confirmAmountRao}
                amountUnit={sellingTokenSymbol ?? ROOT_SUBNET.tokenSymbol}
                limitPrice={derived.confirmLimitPrice}
                limitPriceUnit={limitPriceUnit}
                slippagePercent={derived.slippagePercent}
                routePresentation={confirmRoutePresentation}
                mevShield={derived.effectiveMevShield}
                proxyType={
                    derived.viaProxy && derived.selectedExecutionRoute
                        ? derived.selectedExecutionRoute.proxyType
                        : undefined
                }
                delay={
                    derived.viaProxy && derived.selectedExecutionRoute
                        ? derived.selectedExecutionRoute.delay
                        : undefined
                }
                useRelay={derived.effectiveRelayActive}
                relayMode={state.relayMode}
                personalRelayAddress={state.personalRelayAddress}
                destinationHotkey={derived.usingMoveStake ? state.destHotkey.trim() : undefined}
                destinationColdkey={derived.operation === 'transfer' ? state.destinationColdkey.trim() : undefined}
                allPositions={derived.allPositionsMode}
                processedPositionsCount={batchEntries?.length}
                callJson={state.callJson}
            />
        </div>
    );
}

function formatSlippagePercent(percent: number | null): string {
    return percent === null ? COPY.reviewNoValue : `${percent}%`;
}

function stakingOperationLabel(operation: string): string {
    if (operation === 'stake') return COPY.tabBuy;
    if (operation === 'unstake') return COPY.tabSell;
    if (operation === 'transfer') return COPY.tabTransfer;
    return COPY.tabSwap;
}

function accountDetail(accounts: readonly VaultAccountPublicInfo[], address: string | null | undefined) {
    if (!address) return null;
    return {
        address,
        label: accounts.find((account) => account.address === address)?.label ?? truncateMiddle(address, 8, 6),
    };
}

function compactDetailsItems(
    items: readonly (StakingConfirmDetailsItem | { label: string; value: string } | null | undefined)[],
): StakingConfirmDetailsItem[] {
    return items.filter((item): item is StakingConfirmDetailsItem => item != null);
}

interface StakingDetailsAdapterProps {
    open: boolean;
    onClose: () => void;
    operation: 'stake' | 'unstake' | 'swap' | 'transfer';
    hotkey: string;
    netuid: number | null;
    destNetuid?: number | null;
    amountRao: string;
    amountUnit: string;
    limitPrice: string;
    limitPriceUnit: string;
    slippagePercent: number | null;
    routePresentation: StakingConfirmRoutePresentation;
    mevShield: boolean;
    proxyType?: string;
    delay?: number;
    useRelay: boolean;
    relayMode?: 'external' | 'personal';
    personalRelayAddress?: string;
    destinationHotkey?: string;
    destinationColdkey?: string;
    allPositions: boolean;
    processedPositionsCount?: number;
    callJson?: Record<string, unknown> | null;
}

function StakingDetailsSheetAdapter(props: StakingDetailsAdapterProps) {
    const { t } = useTranslation('staking');
    const { t: tc } = useTranslation('common');

    const { rows, jsonData, operationLabel } = useMemo<{
        rows: DetailRowData[];
        jsonData: Record<string, unknown>;
        operationLabel: string;
    }>(() => {
        let amountDisplay: string;
        try {
            amountDisplay = `${raoToTaoString(BigInt(props.amountRao))} ${props.amountUnit}`;
        } catch (err) {
            debug('[StakingDetailsAdapter]', 'format amount failed', errDetail(err));
            amountDisplay = `${props.amountRao} ${t('details.unitRao')}`;
        }

        let limitPriceDisplay: string;
        try {
            limitPriceDisplay = `${raoToTaoString(BigInt(props.limitPrice))} ${props.limitPriceUnit}`;
        } catch (err) {
            debug('[StakingDetailsAdapter]', 'format limit price failed', errDetail(err));
            limitPriceDisplay = props.limitPrice;
        }

        const chainCall = props.routePresentation.chainCall;
        const extrinsic = chainCall ? `subtensorModule.${chainCall}` : props.operation;
        const relayValue = !props.useRelay
            ? tc('off')
            : props.relayMode === 'personal' && props.personalRelayAddress
              ? t('details.relayPersonal', { address: truncateMiddle(props.personalRelayAddress, 6, 4) })
              : t('details.relayExternal');

        const rows: DetailRowData[] = [];

        if (props.allPositions) {
            rows.push({
                label: t('details.sourceScope'),
                value:
                    props.processedPositionsCount != null
                        ? `${t('form.allPositionsLabel')} (${props.processedPositionsCount} ${t('form.positionsCountSuffix')})`
                        : t('form.allPositionsLabel'),
            });
        } else {
            rows.push({
                label: t('details.hotkey'),
                value: props.hotkey ? truncateMiddle(props.hotkey, 8, 6) : COPY.reviewNoValue,
                copyValue: props.hotkey || undefined,
                mono: true,
            });
        }

        if (props.destinationHotkey) {
            rows.push({
                label: t('details.destHotkey'),
                value: truncateMiddle(props.destinationHotkey, 8, 6),
                copyValue: props.destinationHotkey,
                mono: true,
            });
        }

        if (props.destinationColdkey) {
            rows.push({
                label: t('form.destinationColdkeyLabel'),
                value: truncateMiddle(props.destinationColdkey, 8, 6),
                copyValue: props.destinationColdkey,
                mono: true,
            });
        }

        if (props.operation === 'swap' || props.operation === 'transfer') {
            rows.push({
                label: t('details.originNetuid'),
                value: props.netuid == null ? COPY.reviewNoValue : String(props.netuid),
            });
            if (props.destNetuid != null)
                rows.push({ label: t('details.destNetuid'), value: String(props.destNetuid) });
        } else {
            rows.push({
                label: t('details.netuid'),
                value: props.netuid == null ? COPY.reviewNoValue : String(props.netuid),
            });
        }

        rows.push({ label: t('details.amount'), value: amountDisplay });
        if (props.routePresentation.showPricing) {
            rows.push({ label: t('details.limitPrice'), value: limitPriceDisplay });
            rows.push({ label: t('details.slippage'), value: formatSlippagePercent(props.slippagePercent) });
        }
        if (props.routePresentation.showAllowPartial) {
            rows.push({
                label: tc('allowPartial'),
                value: props.routePresentation.allowPartial ? tc('yes') : tc('no'),
            });
        }
        rows.push({ label: tc('mevShield'), value: props.mevShield ? tc('on') : tc('off') });
        rows.push({ label: t('details.relay'), value: relayValue });

        const jsonData: Record<string, unknown> = {
            extrinsic,
            netuid: props.netuid,
            amountRao: props.amountRao,
            mevShield: props.mevShield,
            relay: relayValue,
        };
        if (props.allPositions) {
            jsonData.allPositions = true;
            jsonData.processedPositionsCount = props.processedPositionsCount ?? 0;
        } else {
            jsonData.hotkey = props.hotkey;
        }
        if (props.routePresentation.showAllowPartial) {
            jsonData.allowPartial = props.routePresentation.allowPartial;
        }
        if (props.routePresentation.showPricing) {
            jsonData.limitPrice = props.limitPrice;
            jsonData.slippagePercent = props.slippagePercent;
        }
        if (props.destinationHotkey) jsonData.destinationHotkey = props.destinationHotkey;
        if (props.destinationColdkey) jsonData.destinationColdkey = props.destinationColdkey;
        if ((props.operation === 'swap' || props.operation === 'transfer') && props.destNetuid != null)
            jsonData.destNetuid = props.destNetuid;

        return { rows, jsonData, operationLabel: formatCallLabel(extrinsic) };
    }, [props, t, tc]);

    return (
        <OperationDetailsSheet
            open={props.open}
            onClose={props.onClose}
            title={t('details.sheetTitle')}
            rows={rows}
            jsonData={props.callJson ?? jsonData}
            operationLabel={operationLabel}
            mevShield={props.mevShield}
            proxyBadge={
                props.proxyType != null && props.delay != null
                    ? { proxyType: props.proxyType, delay: props.delay }
                    : undefined
            }
        />
    );
}
