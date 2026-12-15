import { useState, useEffect, useMemo, useRef } from 'preact/hooks';
import { sendMessage } from '../../../lib/api';
import { debug, errDetail } from '../../../../shared/logger';
import { goBackOrHome, push, swap as swapRoute } from '../../../lib/navigate';
import {
    activeAccount,
    newOperationPrefilledType,
    newOperationPureProxy,
    newOperationRegularProxy,
    selectAccount,
} from '../../../lib/store';
import { truncateMiddle, formatAmount } from '../../../lib/format';
import { raoToTaoString } from '../../../../shared/utils';
import type { MultisigOperationType } from '../../../../shared/types';
import { ALPHA_SYMBOL, RAO_PER_TAO, ROOT_SUBNET, RECOMMENDED_VALIDATOR } from '../../../../shared/constants';
import type { StakingAccountCandidate } from '../../../../domain/staking-proxy-routes';
import { accountAddressesEqual } from '../../../../shared/identity';
import { Header } from '../../../components/Header';
import { BottomSheet } from '../../../components/BottomSheet';
import { AlertSheet } from '../../../components/AlertSheet';
import { AccountListItem, Badge, Button, Spinner, Tooltip } from '../../../components/ui';
import { AccountSummaryCard } from '../../../components/AccountSummaryCard';
import { FeeBreakdown } from '../../../components/FeeBreakdown';
import { WarningCallout } from '../../../components/WarningCallout';
import { SwapCycleIcon, SettingsGearIcon } from '../../../components/icons';
import { SubnetIcon } from '../../../components/SubnetIcon';
import { signerButtonVariant, signerButtonIcon } from '../../../lib/signer-ui';
import { SubnetPicker } from './SubnetPicker';
import { ValidatorPicker } from './ValidatorPicker';
import { AdvancedStakeOptions } from './AdvancedStakeOptions';
import { RelayAccountPicker } from './RelayAccountPicker';
import { StakingExecutionModeControl } from './StakingExecutionModeControl';
import { AccountInfoCard } from '../../../approval/screens/sign-wizard/AccountInfoCard';
import { AddressField } from '../../../components/AddressField';
import { AmountInput } from './AmountInput';
import { PositionPicker } from './PositionPicker';
import {
    computeMaxStakeInputRao,
    findFallbackSoftwareStakingCandidate,
    getEligiblePositionCountForNetuid,
    operationRefusesDustPosition,
} from './stakeHelpers';
import { buildFormPriceImpactFeeItems } from './buildFormPriceImpactFeeItems';
import { i18n } from '../../../../i18n';
import { useTranslation } from '../../../../i18n/useTranslation';
import {
    FREE_TAO_SIDE,
    netuidSide,
    operationTypeForMultisig,
    smartFlipSides,
    stakeSidesEqual,
    type StakeSide,
} from './stakeSides';
import { COPY, dustSwapBlocked, dustSellWarning } from './stakeConstants';
import { useStakeWizard } from './StakeWizardContext';
import {
    resolveAfterFlip,
    resolveAfterRecommended,
    resolveAfterSelectSide,
    toFormResolveState,
} from './stakeFormResolve';
import { stakingRouteSupportsAllowPartial, stakingRouteSupportsLimitPrice } from './stakingSafety';
import {
    limitPriceRaoToRate,
    rateToDeviationPercent,
    type LimitPriceDescriptor,
    type SlippageSetting,
} from './slippage';
import { SLIPPAGE_DECIMALS } from '../../../../shared/constants';
import { mevUnavailableTooltip, resolveMevAvailability } from '../../../../domain/mev-policy';
import {
    relayUnavailableTooltip,
    resolveRelayAvailability,
    resolveRelayServiceAvailability,
} from '../../../../domain/relay-policy';

const EMPTY_DESTINATION_VALIDATORS: readonly string[] = [];

export function StakeFormStep() {
    useTranslation();
    const {
        state,
        dispatch,
        data,
        quote,
        derived,
        submit,
        accounts,
        walletState: ws,
        executionModelStatus,
        retryStakingExecutionModel,
    } = useStakeWizard();

    const [quoteRetrying, setQuoteRetrying] = useState(false);
    const quoteRetryingRef = useRef(false);
    const retryQuote = async () => {
        if (quoteRetryingRef.current) return;
        quoteRetryingRef.current = true;
        setQuoteRetrying(true);
        try {
            if (quote.error === 'prices') {
                const result = await sendMessage('get_alpha_prices', {});
                data.setAlphaPrices(result.prices);
            }
            quote.retry?.();
        } catch (err) {
            debug('[StakeFormStep]', 'refresh quote prices failed', errDetail(err));
        } finally {
            quoteRetryingRef.current = false;
            setQuoteRetrying(false);
        }
    };

    // LOCAL UI state
    const [showAccountPicker, setShowAccountPicker] = useState(false);
    const [showAdvancedSheet, setShowAdvancedSheet] = useState(false);
    const [subnetPickerOpen, setSubnetPickerOpen] = useState(false);
    const [positionPickerOpen, setPositionPickerOpen] = useState(false);
    const [destSubnetPickerOpen, setDestSubnetPickerOpen] = useState(false);
    const [showRelayPicker, setShowRelayPicker] = useState(false);
    const [showProxyRoutePicker, setShowProxyRoutePicker] = useState(false);
    const [showActOnBehalfPicker, setShowActOnBehalfPicker] = useState(false);
    const [manualValidatorPickerOpen, setManualValidatorPickerOpen] = useState(false);
    const featuredValidatorHotkey = derived.isFinney ? RECOMMENDED_VALIDATOR : undefined;
    const [multisigRedirect, setMultisigRedirect] = useState<Extract<
        StakingAccountCandidate,
        { status: 'multisig_redirect' }
    > | null>(null);
    const [multisigProxyChoice, setMultisigProxyChoice] = useState<Extract<
        StakingAccountCandidate,
        { status: 'multisig_proxy_choice' }
    > | null>(null);
    // Effect F — initial account auto-selection
    useEffect(() => {
        if (state.senderAccount) return;
        const account = activeAccount.value;
        if (account && !state.senderAccount) {
            const selected = derived.stakingAccountCandidates.find(
                (candidate) => candidate.account.address === account.address,
            );
            if (selected) handleStakingAccountCandidateSelected(selected);
        }
    }, [derived.stakingAccountCandidates, state.senderAccount]);

    const buyInputRef = useRef<HTMLInputElement>(null);
    const prevBuyMaxAutofilled = useRef(false);

    const hasFreeTao = data.senderBalanceRao !== null && BigInt(data.senderBalanceRao) > 0n;

    const resolveInput = () => ({
        state: toFormResolveState(state),
        positions: data.positions,
        positionsLoaded: data.positionsLoaded,
        minStakeRao: ws.minStakeRao,
        isFinney: derived.isFinney,
        validatorNames: data.validatorNames,
        destinationValidatorQuery: data.destinationValidatorQuery,
        destinationValidatorResource: data.destinationValidatorResource,
        hasFreeTao,
    });

    const applySelectSide = (which: 'source' | 'dest', side: StakeSide) => {
        const patch = resolveAfterSelectSide({ ...resolveInput(), which, side });
        if (patch) dispatch({ type: 'APPLY_FORM_PATCH', patch });
    };

    const smartFlipTarget = smartFlipSides({
        source: state.source,
        dest: state.dest,
        positions: data.positions,
        hasFreeTao,
    });
    const canSmartFlip = !(
        stakeSidesEqual(smartFlipTarget.source, state.source) && stakeSidesEqual(smartFlipTarget.dest, state.dest)
    );

    const applyFlipSides = () => {
        if (!canSmartFlip) return;
        const patch = resolveAfterFlip(resolveInput());
        if (patch) dispatch({ type: 'APPLY_FORM_PATCH', patch });
    };

    useEffect(() => {
        if (state.buyMaxAutofilled && !prevBuyMaxAutofilled.current) {
            requestAnimationFrame(() => buyInputRef.current?.focus());
        }
        prevBuyMaxAutofilled.current = state.buyMaxAutofilled;
    }, [state.buyMaxAutofilled]);

    const multisigOperationType: MultisigOperationType = operationTypeForMultisig(derived.operation);

    const handleStakingAccountCandidateSelected = (candidate: StakingAccountCandidate): boolean => {
        setShowAccountPicker(false);
        if (candidate.status === 'disabled') return false;
        if (candidate.status === 'multisig_redirect') {
            setMultisigRedirect(candidate);
            return false;
        }
        if (candidate.status === 'multisig_proxy_choice') {
            setMultisigProxyChoice(candidate);
            return false;
        }
        dispatch({ type: 'SET_SENDER', account: candidate.account });
        selectAccount(candidate.account.address);
        return true;
    };

    const handleCreateMultisigOperation = () => {
        if (!multisigRedirect) return;
        newOperationPrefilledType.value = multisigOperationType;
        if (multisigRedirect.redirectKind === 'pure_proxy_owned_by_multisig') {
            newOperationPureProxy.value = multisigRedirect.account.address;
            newOperationRegularProxy.value = null;
        } else if (multisigRedirect.redirectKind === 'proxy_owned_by_multisig') {
            newOperationRegularProxy.value = multisigRedirect.account.address;
            newOperationPureProxy.value = null;
        } else {
            newOperationPureProxy.value = null;
            newOperationRegularProxy.value = null;
        }
        selectAccount(multisigRedirect.multisigAddress);
        setMultisigRedirect(null);
        swapRoute('multisig-details');
        push('multisig-initiate');
    };

    const selectFallbackSoftwareAccountIfNeeded = () => {
        const fallback = findFallbackSoftwareStakingCandidate({
            candidates: derived.stakingAccountCandidates,
            selectedAccount: state.senderAccount,
        });
        if (fallback) dispatch({ type: 'SET_SENDER', account: fallback });
    };

    const closeMultisigRedirect = () => {
        setMultisigRedirect(null);
        selectFallbackSoftwareAccountIfNeeded();
    };

    const handleExecuteMultisigProxyChoice = () => {
        if (!multisigProxyChoice) return;
        dispatch({ type: 'SET_SENDER', account: multisigProxyChoice.account });
        dispatch({ type: 'SET_EXECUTION_KIND', kind: 'proxy', routeId: multisigProxyChoice.defaultProxyRouteId });
        setMultisigProxyChoice(null);
        setShowProxyRoutePicker(true);
    };

    const handleCreateMultisigProxyChoiceOperation = () => {
        if (!multisigProxyChoice) return;
        newOperationPrefilledType.value = multisigOperationType;
        newOperationPureProxy.value = null;
        newOperationRegularProxy.value = null;
        selectAccount(multisigProxyChoice.multisigAddress);
        setMultisigProxyChoice(null);
        swapRoute('multisig-details');
        push('multisig-initiate');
    };

    const closeMultisigProxyChoice = () => {
        setMultisigProxyChoice(null);
        selectFallbackSoftwareAccountIfNeeded();
    };

    const multisigRedirectLabel = multisigRedirect
        ? accounts.find((account) => account.address === multisigRedirect.multisigAddress)?.label ||
          truncateMiddle(multisigRedirect.multisigAddress, 6, 4)
        : '';

    const multisigRedirectDescription = (() => {
        if (!multisigRedirect) return '';
        if (multisigRedirect.redirectKind === 'direct_multisig') {
            return COPY.multisigRedirectDescriptionDirect;
        }
        if (multisigRedirect.redirectKind === 'pure_proxy_owned_by_multisig') {
            return COPY.multisigRedirectDescriptionPureProxy(multisigRedirectLabel);
        }
        return COPY.multisigRedirectDescriptionProxy(multisigRedirectLabel);
    })();

    const disabledCandidateBadge = (candidate: Extract<StakingAccountCandidate, { status: 'disabled' }>) => {
        return (
            <Tooltip text={i18n.t(candidate.disabledReason)} position="top">
                <Badge variant={candidate.badgeVariant}>{candidate.badgeText}</Badge>
            </Tooltip>
        );
    };

    const sourceNetuid = state.source.kind === 'netuid' ? state.source.netuid : null;
    const destNetuidSide = state.dest.kind === 'netuid' ? state.dest.netuid : null;
    const allowAvailableTaoSelection = derived.operation !== 'transfer';
    // Withhold a source exactly where the form would refuse it, and nowhere else.
    // Subnets holding nothing but dust, by the project's own rule and the chain's minimum. The
    // picker hides these while the shared Skip dust preference is on, as the positions screen does.
    const dustSourceNetuids = useMemo(() => {
        const minStakeRao = ws.minStakeRao ?? null;
        if (minStakeRao === null) return [];
        const netuids = [...new Set(data.positions.map((p) => p.netuid))];
        return netuids.filter((netuid) => getEligiblePositionCountForNetuid(data.positions, netuid, minStakeRao) === 0);
    }, [data.positions, ws.minStakeRao]);

    const unusableSourceNetuids = useMemo(() => {
        const minStakeRao = operationRefusesDustPosition(derived.operation) ? (ws.minStakeRao ?? null) : null;
        if (minStakeRao === null) return [];
        const netuids = [...new Set(data.positions.map((p) => p.netuid))];
        return netuids.filter((netuid) => getEligiblePositionCountForNetuid(data.positions, netuid, minStakeRao) === 0);
    }, [data.positions, derived.operation, ws.minStakeRao]);
    const transferSourcePending = derived.operation === 'transfer' && sourceNetuid === null;
    const displayedDestNetuid = transferSourcePending && !state.sidesTouched ? null : destNetuidSide;

    const handleSelectSourceNetuid = (netuid: number) => {
        applySelectSide('source', netuidSide(netuid));
    };

    const handleSelectDestNetuid = (netuid: number) => {
        applySelectSide('dest', netuidSide(netuid));
    };

    const handleSelectSourceAvailableTao = () => {
        applySelectSide('source', FREE_TAO_SIDE);
    };

    const handleSelectDestAvailableTao = () => {
        applySelectSide('dest', FREE_TAO_SIDE);
    };

    const handleMaxSource = () => {
        if (state.source.kind === 'freeTao') {
            // Always fill — including 0 — so Max clears stale amounts when balance is empty.
            if (data.senderBalanceRao === null) return;
            const available = computeMaxStakeInputRao(
                data.senderBalanceRao,
                derived.stakingAccountAddress,
                data.feeReserveAllocation,
            );
            dispatch({ type: 'SET_INPUT_AMOUNT', amount: raoToTaoString(available) });
            return;
        }
        if (sourceNetuid === null || derived.allPositionsMode || !state.hotkey) return;
        const pos = data.positions.find((p) => p.netuid === sourceNetuid && p.hotkey === state.hotkey.trim());
        const amountRao = pos ? BigInt(pos.alphaAmountRao) : 0n;
        dispatch({ type: 'SET_INPUT_AMOUNT', amount: raoToTaoString(amountRao) });
        if (amountRao > 0n && state.dest.kind === 'freeTao') {
            dispatch({ type: 'SET_UNSTAKE_ALL', enabled: true });
        }
    };

    const closeAdvancedSheet = () => {
        setShowAdvancedSheet(false);
        submit.savePreferences();
    };

    const outputDisabled = derived.allPositionsMode || state.unstakeAll;
    const advancedRoute = {
        operation: derived.operation,
        selectedNetuid: derived.selectedNetuid,
        destinationNetuid: derived.destNetuid,
        unstakeAll: state.unstakeAll,
        allPositions: derived.allPositionsMode,
        usesMoveStake: derived.usingMoveStake,
    };
    const showSlippage = stakingRouteSupportsLimitPrice(advancedRoute);
    const showAllowPartial = stakingRouteSupportsAllowPartial(advancedRoute);
    const mevAvailability = resolveMevAvailability(advancedRoute);
    const effectiveMevEnabled = state.mevShield && mevAvailability.available;
    const mevDisabledTooltip = mevAvailability.reason
        ? i18n.t(mevUnavailableTooltip(mevAvailability.reason))
        : undefined;
    const relayPolicyCtx = {
        isFinney: derived.isFinney,
        viaProxy: derived.viaProxy,
        proxyDelay: derived.proxyDelay,
        relayMode: state.relayMode,
        personalRelayAddress: state.personalRelayAddress,
        accounts,
        signerAddress: derived.executionSignerAccount?.address ?? state.senderAccount?.address,
    };
    const relayServiceAvailability = resolveRelayServiceAvailability(advancedRoute, relayPolicyCtx);
    const relayDisabled = !relayServiceAvailability.available;
    const relayDisabledTooltip = relayServiceAvailability.reason
        ? i18n.t(relayUnavailableTooltip(relayServiceAvailability.reason))
        : undefined;
    const externalRelayAvailability = resolveRelayAvailability(advancedRoute, relayPolicyCtx, 'external');
    const personalRelayAvailability = resolveRelayAvailability(advancedRoute, relayPolicyCtx, 'personal');
    const canSelectPersonalRelay =
        (!personalRelayAvailability.available && personalRelayAvailability.reason === 'no_personal_address') ||
        (derived.operation === 'transfer' && relayServiceAvailability.available);
    const relayModeDisabled = {
        external: {
            disabled: !externalRelayAvailability.available,
            tooltip: externalRelayAvailability.reason
                ? i18n.t(relayUnavailableTooltip(externalRelayAvailability.reason))
                : undefined,
        },
        personal: {
            disabled: !personalRelayAvailability.available && !canSelectPersonalRelay,
            tooltip:
                personalRelayAvailability.reason && !canSelectPersonalRelay
                    ? i18n.t(relayUnavailableTooltip(personalRelayAvailability.reason))
                    : undefined,
        },
    };
    const proxyControlVisible =
        derived.availableProxyRoutes.length > 0 &&
        (derived.proxyExecutionMode === 'optional_proxy' || derived.proxyExecutionMode === 'forced_proxy');
    const selectProxyRoute = (routeId: string | undefined) => {
        dispatch({ type: 'SET_EXECUTION_KIND', kind: routeId ? 'proxy' : 'direct', routeId });
    };
    const selectActOnBehalfRoute = (routeId: string | undefined) => {
        dispatch({ type: 'SET_EXECUTION_KIND', kind: routeId ? 'act_on_behalf' : 'direct', routeId });
    };
    const ctaSigner = derived.executionSignerAccount ?? state.senderAccount;
    const slippageDisplayValue = showSlippage
        ? formatSlippageSummaryValue(state.slippage, derived.limitPriceDescriptor, derived.slippagePercent)
        : undefined;
    const formPriceImpactItems = buildFormPriceImpactFeeItems(
        derived.operation,
        quote,
        derived.selectedNetuid,
        derived.destNetuid,
        slippageDisplayValue,
    );
    const feeBreakdownAction =
        sourceNetuid !== null || destNetuidSide !== null ? (
            <>
                <SettingsGearIcon size={12} color="currentColor" />
                {COPY.advanced}
            </>
        ) : undefined;
    const openAdvancedSheet = () => setShowAdvancedSheet(true);
    const feeBreakdownOnAction = feeBreakdownAction ? openAdvancedSheet : undefined;

    const delegateName =
        state.executionKind === 'act_on_behalf' && derived.selectedExecutionRoute
            ? accounts.find((a) => a.address === derived.selectedExecutionRoute!.displayAddress)?.label ||
              truncateMiddle(derived.selectedExecutionRoute.displayAddress, 6, 4)
            : null;
    const balanceOnBehalfTip = delegateName ? COPY.balanceOnBehalfTip(delegateName) : undefined;
    const stakedOnBehalfTip = delegateName ? COPY.stakedOnBehalfTip(delegateName) : undefined;

    const priceBadge = (netuid: number | null): string | undefined => {
        if (netuid === null || netuid === ROOT_SUBNET.netuid) return undefined;
        const price = data.alphaPrices[String(netuid)];
        if (!price || price <= 0) return undefined;
        const sym = derived.subnetDisplay(netuid)?.tokenSymbol || ALPHA_SYMBOL;
        return `${i18n.t('staking:summary.price')}: ${price.toPrecision(6)} ${ROOT_SUBNET.tokenSymbol}/${sym}`;
    };

    const destinationValidators =
        data.destinationValidatorResource.status === 'ready'
            ? data.destinationValidatorResource.validators
            : EMPTY_DESTINATION_VALIDATORS;
    const destinationValidatorsLoading = data.destinationValidatorResource.status === 'loading';
    const destinationValidatorsError = data.destinationValidatorResource.status === 'error';
    const handleRecommendedValidatorChange = (enabled: boolean) => {
        if (enabled) setManualValidatorPickerOpen(false);
        const patch = resolveAfterRecommended({ ...resolveInput(), enabled });
        if (patch) dispatch({ type: 'APPLY_FORM_PATCH', patch });
    };
    const chooseValidatorManually = () => {
        handleRecommendedValidatorChange(false);
        setManualValidatorPickerOpen(true);
    };
    const recommendedValidatorRecovery = (() => {
        const resolution = derived.recommendedValidatorResolution;
        if (resolution.status === 'loading') {
            return (
                <div class="u-flex u-items-center u-justify-center u-gap-2 u-py-2" role="status">
                    <span aria-hidden="true">
                        <Spinner size={16} />
                    </span>
                    <span class="u-text-xs u-color-3">{COPY.loadingValidators}</span>
                </div>
            );
        }
        if (resolution.status !== 'unavailable') return undefined;
        const message = resolution.reason === 'load_failed' ? COPY.loadValidatorsFailed : COPY.noValidators;
        return (
            <div class="u-flex-col u-gap-2 u-w-full" role="alert">
                <div class="u-text-xs u-color-danger u-text-center">{message}</div>
                {resolution.reason === 'load_failed' && (
                    <Button size="sm" variant="secondary" fullWidth onClick={data.retryDestinationValidators}>
                        {COPY.retry}
                    </Button>
                )}
                <Button size="sm" variant="secondary" fullWidth onClick={chooseValidatorManually}>
                    {COPY.chooseValidatorManually}
                </Button>
            </div>
        );
    })();

    return (
        <div class="screen-body">
            <Header title={COPY.title} onBack={goBackOrHome} />

            <div class="screen-content stake-form-content u-flex-col u-gap-3">
                {/* Account Picker */}
                <div>
                    <label class="form-label">{COPY.accountLabel}</label>
                    <AccountSummaryCard
                        address={state.senderAccount?.address ?? ''}
                        label={state.senderAccount?.label ?? ''}
                        balanceRao={data.pickerAccountBalanceRao}
                        onClick={executionModelStatus === 'ready' ? () => setShowAccountPicker(true) : undefined}
                        showChevron
                    />
                    {derived.stakingUnavailableReason && !proxyControlVisible && (
                        <div class="confirm-info-card">
                            <div class="u-text-sm u-role-medium">{i18n.t(derived.stakingUnavailableReason)}</div>
                        </div>
                    )}
                    <StakingExecutionModeControl
                        proxyMode={derived.proxyExecutionMode}
                        proxyRoutes={derived.availableProxyRoutes}
                        actOnBehalfRoutes={derived.availableActOnBehalfRoutes}
                        executionKind={derived.executionKind}
                        selectedProxyRoute={derived.selectedProxyRoute}
                        selectedActOnBehalfRoute={derived.selectedActOnBehalfRoute}
                        unavailableReason={
                            derived.stakingUnavailableReason ? i18n.t(derived.stakingUnavailableReason) : null
                        }
                        proxySheetOpen={showProxyRoutePicker}
                        actOnBehalfSheetOpen={showActOnBehalfPicker}
                        onOpenProxySheet={() => setShowProxyRoutePicker(true)}
                        onCloseProxySheet={() => setShowProxyRoutePicker(false)}
                        onOpenActOnBehalfSheet={() => setShowActOnBehalfPicker(true)}
                        onCloseActOnBehalfSheet={() => setShowActOnBehalfPicker(false)}
                        onSelectProxyRoute={selectProxyRoute}
                        onSelectActOnBehalfRoute={selectActOnBehalfRoute}
                    />
                    {derived.selectedExecutionRoute && (
                        <div class="u-flex-col u-gap-1">
                            <div class="form-label">
                                {derived.executionKind === 'act_on_behalf' ? COPY.onBehalfOfLabel : COPY.signingAsLabel}
                            </div>
                            <button
                                type="button"
                                class="card stake-form-account-picker"
                                onClick={() => {
                                    if (derived.executionKind === 'proxy') setShowProxyRoutePicker(true);
                                    else if (derived.executionKind === 'act_on_behalf') setShowActOnBehalfPicker(true);
                                }}
                            >
                                <AccountInfoCard
                                    address={derived.selectedExecutionRoute.displayAddress}
                                    accounts={accounts}
                                    proxyBadge={{
                                        proxyType: derived.selectedExecutionRoute.proxyType,
                                        delay: derived.selectedExecutionRoute.delay,
                                    }}
                                />
                            </button>
                        </div>
                    )}
                </div>

                {derived.operation === 'transfer' && (
                    <AddressField
                        label={COPY.destinationColdkeyLabel}
                        value={state.destinationColdkey}
                        onInput={(address) => dispatch({ type: 'SET_DESTINATION_COLDKEY', address })}
                        placeholder={COPY.destinationColdkeyPlaceholder}
                        pickerTitle={COPY.selectDestinationColdkeyTitle}
                        pickerFilter={(candidate) =>
                            !derived.stakingAccountAddress ||
                            !accountAddressesEqual(candidate.address, derived.stakingAccountAddress)
                        }
                    />
                )}

                <PositionPicker
                    value={sourceNetuid}
                    onChange={handleSelectSourceNetuid}
                    positions={data.positions}
                    subnets={data.subnets}
                    open={positionPickerOpen}
                    onClose={() => setPositionPickerOpen(false)}
                    renderTrigger={false}
                    availableTaoLabel={allowAvailableTaoSelection ? COPY.availableTao : undefined}
                    availableTaoRao={data.pickerAccountBalanceRao}
                    availableTaoSelected={allowAvailableTaoSelection && state.source.kind === 'freeTao'}
                    onSelectAvailableTao={allowAvailableTaoSelection ? handleSelectSourceAvailableTao : undefined}
                    unusableNetuids={unusableSourceNetuids}
                    dustNetuids={dustSourceNetuids}
                />
                <SubnetPicker
                    value={displayedDestNetuid}
                    onChange={handleSelectDestNetuid}
                    label={COPY.destSubnetLabel}
                    positions={data.positions}
                    open={destSubnetPickerOpen}
                    onClose={() => setDestSubnetPickerOpen(false)}
                    renderTrigger={false}
                    availableTaoLabel={allowAvailableTaoSelection ? COPY.availableTao : undefined}
                    availableTaoRao={data.pickerAccountBalanceRao}
                    availableTaoSelected={allowAvailableTaoSelection && state.dest.kind === 'freeTao'}
                    onSelectAvailableTao={allowAvailableTaoSelection ? handleSelectDestAvailableTao : undefined}
                />
                {/* Keep buy subnet picker for stake dest when source is freeTao — uses dest picker above */}
                <SubnetPicker
                    value={destNetuidSide}
                    onChange={handleSelectDestNetuid}
                    label={COPY.subnetLabel}
                    positions={data.positions}
                    open={subnetPickerOpen}
                    onClose={() => setSubnetPickerOpen(false)}
                    renderTrigger={false}
                />

                {state.source.kind === 'freeTao' && derived.operation !== 'transfer' ? (
                    <AmountInput
                        value={derived.effectiveInputValue}
                        onInput={(v) => dispatch({ type: 'SET_INPUT_AMOUNT', amount: v })}
                        tokenSymbol={ROOT_SUBNET.tokenSymbol}
                        inputLabel={COPY.sourceAmountLabel}
                        tokenName={COPY.availableTao}
                        balanceDisplay={derived.buyBalanceDisplay}
                        balanceTip={balanceOnBehalfTip}
                        insufficient={derived.insufficientBalance}
                        inputRef={buyInputRef}
                        loading={
                            quote.loading && state.lastEditedField === 'output' && !derived.effectiveInputValue.trim()
                        }
                        onMax={handleMaxSource}
                        onTokenClick={() => setPositionPickerOpen(true)}
                        tokenIcon={<SubnetIcon logoUrl="" tokenSymbol={ROOT_SUBNET.tokenSymbol} />}
                        showChevron
                    />
                ) : (
                    <AmountInput
                        value={
                            derived.allPositionsMode
                                ? formatAmount(
                                      state.dest.kind === 'freeTao'
                                          ? derived.sellActiveBalance
                                          : derived.swapActiveBalance,
                                  )
                                : derived.effectiveInputValue
                        }
                        onInput={(v) => dispatch({ type: 'SET_INPUT_AMOUNT', amount: v })}
                        tokenSymbol={derived.subnetDisplay(sourceNetuid)?.tokenSymbol || ALPHA_SYMBOL}
                        inputLabel={COPY.sourceAmountLabel}
                        tokenName={derived.subnetDisplay(sourceNetuid)?.name}
                        tokenPlaceholder={COPY.selectPosition}
                        balanceDisplay={
                            transferSourcePending
                                ? undefined
                                : state.dest.kind === 'freeTao'
                                  ? derived.sellBalanceDisplay
                                  : derived.swapBalanceDisplay
                        }
                        insufficient={
                            state.dest.kind === 'freeTao' ? derived.sellInsufficient : derived.swapInsufficient
                        }
                        loading={
                            quote.loading && state.lastEditedField === 'output' && !derived.effectiveInputValue.trim()
                        }
                        disabled={derived.allPositionsMode}
                        onMax={derived.allPositionsMode ? undefined : handleMaxSource}
                        onTokenClick={() => setPositionPickerOpen(true)}
                        tokenIcon={
                            sourceNetuid !== null ? (
                                <SubnetIcon
                                    logoUrl={derived.subnetDisplay(sourceNetuid)?.logoUrl ?? ''}
                                    tokenSymbol={derived.subnetDisplay(sourceNetuid)?.tokenSymbol ?? ''}
                                />
                            ) : undefined
                        }
                        showChevron
                        badge={priceBadge(sourceNetuid)}
                        balanceLabel={COPY.balanceLabelStaked}
                        balanceTip={stakedOnBehalfTip}
                        centerTokenPicker={!derived.showSourcePositionPicker}
                        footer={
                            derived.showSourcePositionPicker ? (
                                <ValidatorPicker
                                    netuid={sourceNetuid}
                                    value={state.hotkey}
                                    onChange={(hk, name) => {
                                        dispatch({ type: 'SET_HOTKEY', hotkey: hk, displayName: name });
                                    }}
                                    positions={data.positions}
                                    tokenSymbol={derived.subnetDisplay(sourceNetuid)?.tokenSymbol || ALPHA_SYMBOL}
                                    source="positions"
                                    names={data.validatorNames}
                                    label={
                                        derived.operation === 'swap' || derived.operation === 'transfer'
                                            ? COPY.sourceValidatorLabel
                                            : undefined
                                    }
                                    disabled={sourceNetuid === null}
                                    variant="pill"
                                    excludeHotkey={derived.swapExcludeHotkey}
                                    nudge={false}
                                />
                            ) : undefined
                        }
                    />
                )}

                {derived.operation !== 'transfer' &&
                    derived.selectedPositionIsDust &&
                    state.source.kind === 'netuid' && (
                        <WarningCallout
                            messages={[
                                (state.dest.kind === 'freeTao' ? dustSellWarning : dustSwapBlocked)(
                                    ws.minStakeRao !== null ? (Number(ws.minStakeRao) / RAO_PER_TAO).toString() : '?',
                                ),
                            ]}
                        />
                    )}

                {derived.operation !== 'transfer' && (
                    <button
                        type="button"
                        class="stake-swap-arrow-btn"
                        aria-label={COPY.flipSidesAria}
                        disabled={!canSmartFlip}
                        onClick={applyFlipSides}
                    >
                        <SwapCycleIcon size={16} color="currentColor" />
                    </button>
                )}

                {state.dest.kind === 'freeTao' ? (
                    <AmountInput
                        value={derived.effectiveOutputValue}
                        onInput={outputDisabled ? () => {} : (v) => dispatch({ type: 'SET_OUTPUT_AMOUNT', amount: v })}
                        inputLabel={COPY.destinationAmountLabel}
                        disabled={outputDisabled}
                        loading={
                            quote.loading && state.lastEditedField === 'input' && !derived.effectiveOutputValue.trim()
                        }
                        tokenSymbol={ROOT_SUBNET.tokenSymbol}
                        tokenName={COPY.availableTao}
                        tokenIcon={<SubnetIcon logoUrl="" tokenSymbol={ROOT_SUBNET.tokenSymbol} />}
                        onTokenClick={() => setDestSubnetPickerOpen(true)}
                        showChevron
                    />
                ) : (
                    <AmountInput
                        value={derived.effectiveOutputValue}
                        onInput={outputDisabled ? () => {} : (v) => dispatch({ type: 'SET_OUTPUT_AMOUNT', amount: v })}
                        inputLabel={COPY.destinationAmountLabel}
                        disabled={outputDisabled}
                        loading={
                            quote.loading && state.lastEditedField === 'input' && !derived.effectiveOutputValue.trim()
                        }
                        tokenSymbol={derived.subnetDisplay(displayedDestNetuid)?.tokenSymbol || ALPHA_SYMBOL}
                        tokenName={derived.subnetDisplay(displayedDestNetuid)?.name}
                        tokenPlaceholder={COPY.selectSubnetPlaceholder}
                        balanceDisplay={
                            derived.operation === 'transfer'
                                ? undefined
                                : state.source.kind === 'freeTao'
                                  ? derived.buyDestBalanceDisplay
                                  : derived.destBalanceDisplay
                        }
                        balanceLabel={COPY.balanceLabelStaked}
                        balanceTip={stakedOnBehalfTip}
                        onTokenClick={() =>
                            derived.operation === 'transfer'
                                ? setDestSubnetPickerOpen(true)
                                : state.source.kind === 'freeTao'
                                  ? setSubnetPickerOpen(true)
                                  : setDestSubnetPickerOpen(true)
                        }
                        tokenIcon={
                            displayedDestNetuid !== null ? (
                                <SubnetIcon
                                    logoUrl={derived.subnetDisplay(displayedDestNetuid)?.logoUrl ?? ''}
                                    tokenSymbol={derived.subnetDisplay(displayedDestNetuid)?.tokenSymbol ?? ''}
                                />
                            ) : undefined
                        }
                        showChevron
                        badge={priceBadge(displayedDestNetuid)}
                        centerTokenPicker={
                            !(
                                (state.source.kind === 'freeTao' && derived.showBuyValidatorPicker) ||
                                (state.source.kind === 'netuid' && derived.showSwapDestinationValidatorPicker)
                            )
                        }
                        footer={
                            state.useRecommendedValidator ? (
                                recommendedValidatorRecovery
                            ) : state.source.kind === 'freeTao' && derived.showBuyValidatorPicker ? (
                                <ValidatorPicker
                                    netuid={destNetuidSide}
                                    value={state.hotkey}
                                    onChange={(hk, name) => {
                                        dispatch({ type: 'SET_HOTKEY', hotkey: hk, displayName: name });
                                    }}
                                    positions={data.positions}
                                    tokenSymbol={derived.subnetDisplay(destNetuidSide)?.tokenSymbol || ALPHA_SYMBOL}
                                    source="rpc"
                                    allowManualInput
                                    variant="pill"
                                    names={data.validatorNames}
                                    rpcValidators={destinationValidators}
                                    rpcLoading={destinationValidatorsLoading}
                                    rpcError={destinationValidatorsError}
                                    onRetry={data.retryDestinationValidators}
                                    featuredHotkey={featuredValidatorHotkey}
                                    open={manualValidatorPickerOpen}
                                    onOpenChange={setManualValidatorPickerOpen}
                                />
                            ) : state.source.kind === 'netuid' && derived.showSwapDestinationValidatorPicker ? (
                                <ValidatorPicker
                                    netuid={destNetuidSide}
                                    value={state.destHotkey}
                                    onChange={(hk, name) => {
                                        dispatch({ type: 'SET_DEST_HOTKEY', hotkey: hk, displayName: name });
                                    }}
                                    positions={data.positions}
                                    tokenSymbol={derived.subnetDisplay(destNetuidSide)?.tokenSymbol || ALPHA_SYMBOL}
                                    source="rpc"
                                    label={COPY.destValidatorLabel}
                                    allowManualInput
                                    disabled={destNetuidSide === null}
                                    variant="pill"
                                    names={data.validatorNames}
                                    rpcValidators={destinationValidators}
                                    rpcLoading={destinationValidatorsLoading}
                                    rpcError={destinationValidatorsError}
                                    onRetry={data.retryDestinationValidators}
                                    featuredHotkey={featuredValidatorHotkey}
                                    open={manualValidatorPickerOpen}
                                    onOpenChange={setManualValidatorPickerOpen}
                                    excludeHotkey={
                                        sourceNetuid !== null &&
                                        destNetuidSide !== null &&
                                        sourceNetuid === destNetuidSide &&
                                        state.hotkey.trim()
                                            ? state.hotkey.trim()
                                            : undefined
                                    }
                                />
                            ) : undefined
                        }
                    />
                )}

                <FeeBreakdown
                    items={formPriceImpactItems}
                    action={feeBreakdownAction}
                    actionAriaLabel={COPY.advancedSheetTitle}
                    onAction={feeBreakdownOnAction}
                />
            </div>

            <div class="screen-footer">
                {derived.operation === 'transfer' && quote.error && (
                    <div class="u-flex-col u-gap-2 u-w-full u-mb-2" role="alert">
                        <div class="u-text-xs u-color-danger u-text-center">{COPY.quoteFailed}</div>
                        <Button
                            size="sm"
                            variant="secondary"
                            fullWidth
                            disabled={quoteRetrying}
                            onClick={() => void retryQuote()}
                        >
                            {COPY.retry}
                        </Button>
                    </div>
                )}
                {state.formError && (
                    <div class="u-text-xs u-color-danger u-text-center u-mb-2" role="alert">
                        {state.formError}
                    </div>
                )}
                <Button
                    fullWidth
                    variant={ctaSigner ? signerButtonVariant(ctaSigner) : 'primary'}
                    onClick={() => void submit.handleContinue()}
                    disabled={derived.ctaState.disabled || Boolean(derived.stakingUnavailableReason)}
                >
                    {signerButtonIcon(ctaSigner)}
                    {derived.ctaState.label}
                </Button>
            </div>

            <BottomSheet
                open={showAccountPicker}
                onClose={() => setShowAccountPicker(false)}
                title={COPY.selectAccountTitle}
            >
                <div class="u-flex-col u-gap-2">
                    {derived.stakingAccountCandidates.map((candidate) => (
                        <AccountListItem
                            key={candidate.account.address}
                            account={candidate.account}
                            allAccounts={accounts}
                            proxyRelationships={ws.proxyRelationships}
                            pureProxyMetas={ws.pureProxyMetas}
                            pureProxyChainStatuses={ws.pureProxyChainStatuses}
                            disabled={candidate.status === 'disabled'}
                            trailing={candidate.status === 'disabled' ? disabledCandidateBadge(candidate) : undefined}
                            hideBadges={candidate.status === 'disabled'}
                            onClick={() => handleStakingAccountCandidateSelected(candidate)}
                        />
                    ))}
                </div>
            </BottomSheet>
            <AlertSheet
                open={executionModelStatus === 'error'}
                onClose={goBackOrHome}
                tone="error"
                title={i18n.t('staking:error.executionModelTitle')}
                description={i18n.t('staking:cta.executionModelFailed')}
                actions={[
                    { label: i18n.t('common:retry'), variant: 'primary', onClick: retryStakingExecutionModel },
                    { label: i18n.t('common:back'), variant: 'secondary', onClick: goBackOrHome },
                ]}
            />
            <AlertSheet
                open={Boolean(multisigRedirect)}
                onClose={closeMultisigRedirect}
                tone="info"
                title={
                    multisigRedirect?.redirectKind === 'direct_multisig'
                        ? i18n.t('common:multisigAccountTitle')
                        : i18n.t('common:multisigControlledAccountTitle')
                }
                description={multisigRedirectDescription}
                actions={[
                    {
                        label: i18n.t('common:createOperation'),
                        variant: 'primary',
                        onClick: handleCreateMultisigOperation,
                    },
                    { label: i18n.t('common:cancel'), onClick: closeMultisigRedirect, variant: 'secondary' },
                ]}
            />
            <AlertSheet
                open={Boolean(multisigProxyChoice)}
                onClose={closeMultisigProxyChoice}
                tone="info"
                title={COPY.multisigProxyChoiceTitle}
                description={COPY.multisigProxyChoiceDescription}
                actions={[
                    { label: COPY.executeViaProxy, variant: 'primary', onClick: handleExecuteMultisigProxyChoice },
                    {
                        label: COPY.multisigProxyChoiceCreateOperation,
                        variant: 'secondary',
                        onClick: handleCreateMultisigProxyChoiceOperation,
                    },
                    { label: i18n.t('common:cancel'), onClick: closeMultisigProxyChoice, variant: 'secondary' },
                ]}
            />
            <RelayAccountPicker
                open={showRelayPicker}
                onClose={() => setShowRelayPicker(false)}
                onSelect={(address) => {
                    dispatch({ type: 'SET_RELAY_ADDRESS', address });
                    setShowRelayPicker(false);
                }}
                accounts={accounts}
                signerAddress={derived.executionSignerAccount?.address ?? state.senderAccount?.address ?? ''}
                selectedAddress={state.personalRelayAddress}
                balanceThresholdRao={derived.relayBalanceThresholdRao ?? undefined}
                zIndex="calc(var(--z-overlay) + 10)"
            />
            <BottomSheet
                open={showAdvancedSheet}
                onClose={closeAdvancedSheet}
                title={COPY.advancedSheetTitle}
                footer={
                    <Button variant="primary" fullWidth onClick={closeAdvancedSheet}>
                        {COPY.applyAdvanced}
                    </Button>
                }
            >
                <AdvancedStakeOptions
                    slippage={state.slippage}
                    onSlippageChange={(s) => dispatch({ type: 'SET_SLIPPAGE', setting: s })}
                    slippageDescriptor={derived.limitPriceDescriptor}
                    showSlippage={showSlippage}
                    showRecommendedValidator={derived.operation === 'stake' || derived.operation === 'swap'}
                    useRecommendedValidator={state.useRecommendedValidator}
                    onRecommendedValidatorChange={handleRecommendedValidatorChange}
                    showUseAllPositions={derived.showUseAllPositionsToggle}
                    useAllPositions={state.allPositions}
                    onUseAllPositionsChange={(en) => dispatch({ type: 'SET_ALL_POSITIONS', enabled: en })}
                    allowPartial={state.allowPartial}
                    onAllowPartialChange={(en) => dispatch({ type: 'SET_ALLOW_PARTIAL', enabled: en })}
                    showAllowPartial={showAllowPartial}
                    mevShieldEnabled={effectiveMevEnabled}
                    onMevShieldChange={(en) => dispatch({ type: 'SET_MEV_SHIELD', enabled: en })}
                    mevDisabled={!mevAvailability.available}
                    mevDisabledTooltip={mevDisabledTooltip}
                    relayEnabled={state.relayEnabled}
                    onRelayChange={(en) => dispatch({ type: 'SET_RELAY_ENABLED', enabled: en })}
                    relayMode={state.relayMode}
                    onRelayModeChange={(m) => dispatch({ type: 'SET_RELAY_MODE', mode: m })}
                    personalRelayAddress={state.personalRelayAddress}
                    personalRelayBalanceRao={data.personalRelayBalanceRao}
                    accounts={accounts}
                    onOpenRelayPicker={() => setShowRelayPicker(true)}
                    compensateRelayFee={state.compensateRelayFee}
                    showCompensateRelayFee={!derived.viaProxy}
                    onCompensateRelayFeeChange={(en) => dispatch({ type: 'SET_COMPENSATE_RELAY_FEE', enabled: en })}
                    relayModeDisabled={relayModeDisabled}
                    relayDisabled={relayDisabled}
                    relayDisabledTooltip={relayDisabledTooltip}
                />
            </BottomSheet>
        </div>
    );
}

function formatSlippageSummaryValue(
    slippage: SlippageSetting,
    descriptor: LimitPriceDescriptor,
    slippagePercent: number,
): string {
    if (slippage.mode === 'price' && descriptor.currentRate) {
        const forwardRate = limitPriceRaoToRate(slippage.limitPriceRao);
        const dev = rateToDeviationPercent(forwardRate, descriptor.currentRate);
        const sign = dev >= 0 ? '+' : '\u2212';
        return `${forwardRate.toPrecision(6)} ${descriptor.unitLabel} (${sign}${Math.abs(dev).toFixed(SLIPPAGE_DECIMALS)}%)`;
    }
    return `${slippagePercent}%`;
}
