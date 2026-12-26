import { createContext } from 'preact';
import {
    useCallback,
    useContext,
    useReducer,
    useMemo,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import {
    stakeReducer,
    createInitialState,
    isSetByOutput,
    type StakeWizardState,
    type StakeWizardAction,
} from './stakeReducer';
import { useStakeData, type StakeData } from './useStakeData';
import { useStakingQuote, type StakingQuote } from './useStakingQuote';
import { useStakeSubmit, type StakeSubmitActions } from './useStakeSubmit';
import { getCtaState, CTA_COPY, type CtaState } from './getCtaState';
import {
    getStakeForNetuid,
    getStakeForHotkey,
    getEligibleStakePositionsForNetuid,
    isDustPosition,
    leastOrderRao,
    computeMaxStakeInputRao,
} from './stakeHelpers';
import { COPY } from './stakeConstants';
import { resolveStakingExecutionSelectionError } from './staking-execution-validation';
import { isSwapMoveStakeRoute, STAKING_LIMIT_PRICE_NONE } from './stakeLimitPrice';
import {
    getSelectedNetuid,
    isAllPositionsMode,
    isAllPositionsRequested,
    operationFromSides,
    routeDestNetuid,
    sidesAwaitPositions,
} from './stakeSides';
import { resolveStakeFormPatch, toFormResolveState } from './stakeFormResolve';
import {
    IDLE_STAKING_EXECUTION_MODEL_RESOURCE,
    resolveCurrentStakingExecutionResource,
    stakingExecutionQueriesEqual,
    toStakingExecutionModelRequest,
    type StakingExecutionModelResource,
} from './stakingExecutionModelResource';
import {
    requireRecommendedValidatorSelection,
    resolveRecommendedValidator,
    shouldLoadDestinationValidators,
    type RecommendedValidatorResolution,
} from './recommendedValidator';
import { useDeviceError } from '../../../lib/useDeviceError';
import { useTxOperationStatus } from '../../../lib/useTxOperationStatus';
import { resetReviewPromptProgress } from '../../../lib/review-prompt';
import { useQrSigningFlow } from '../../../lib/useQrSigningFlow';
import {
    requestPortfolioRefresh,
    stakingEntryIntentPrefill,
    stakingNetuidPrefill,
    stakingHotkeyPrefill,
} from '../../../lib/store';
import { sendMessage } from '../../../lib/api';
import { safeTaoStringToRao } from '../../../lib/input-filters';
import { isValidSS58Address } from '../../../../shared/identity';
import { raoToTaoString } from '../../../../shared/utils';
import { formatAmount } from '../../../lib/format';
import { reconcilePreferences } from '../../../../shared/staking-preferences';
import { debug, errDetail } from '../../../../shared/logger';
import {
    computeRelayBalanceThresholdRao,
    isRelayEffective,
    resolveRelayAvailability,
    resolveRelayServiceAvailability,
} from '../../../../domain/relay-policy';
import { isEffectiveMevShield } from '../../../../domain/mev-policy';
import { evaluateStakeBuyFunding } from '../../../../domain/staking-fee-lines';
import { proxyRelationshipsFingerprint } from '../../../../domain/proxy';
import { FINNEY_GENESIS_HASH, ROOT_SUBNET } from '../../../../shared/constants';
import { stakingRouteSupportsLimitPrice } from '../../../../shared/staking-transaction-routes';
import {
    getLimitPriceDescriptor,
    passesTypedLimit,
    quotedTolerance,
    resolveSlippage,
    slippageRefusal,
    type LimitPriceDescriptor,
    type SlippageRefusal,
} from './slippage';
import { buildStakingFeeContext } from './stake-fee-context';
import { isQrSigner, isDeviceSigner, isLedger, isDev } from '../../../../shared/types';
import type {
    VaultAccountPublicInfo,
    PopupState,
    StakePositionEntry,
    ProxyRelationship,
} from '../../../../shared/types';
import type { LedgerErrorCode } from '../../../../shared/ledger-errors';
import type { TxOperationStatus } from '../../../../shared/types';
import {
    type StakingAccountCandidate,
    type StakingExecutionModel,
    type StakingProxyRoute,
} from '../../../../domain/staking-proxy-routes';

const EMPTY_PROXY_RELATIONSHIPS: ProxyRelationship[] = [];
const EMPTY_STAKING_PROXY_ROUTES: StakingProxyRoute[] = [];
const EMPTY_STAKING_ACCOUNT_CANDIDATES: StakingAccountCandidate[] = [];
const EMPTY_STAKE_POSITIONS: StakePositionEntry[] = [];

export interface DerivedStakeValues {
    operation: 'stake' | 'unstake' | 'swap' | 'transfer';
    selectedNetuid: number | null;
    destNetuid: number | null;
    /** The positions being read choose the sides: an amount would be one of no token yet. */
    sidesPending: boolean;
    isQrSignerAccount: boolean;
    isDeviceAccount: boolean;
    isLedgerAccount: boolean;
    isDevAccount: boolean;
    skipAuth: boolean;
    relayAccount: VaultAccountPublicInfo | null;
    isRelayDevice: boolean;
    isRelayLedger: boolean;
    isRelayQr: boolean;
    usingDeviceRelay: boolean;
    effectiveMevShield: boolean;
    effectiveRelayActive: boolean;
    effectiveIsDevice: boolean;
    effectiveIsLedger: boolean;
    effectiveIsQr: boolean;
    needsWrapperSign: boolean;
    isWrapperRelay: boolean;
    isWrapperLedger: boolean;
    isWrapperQr: boolean;
    wrapperAccount: VaultAccountPublicInfo | null;
    wrapperSignLabel: string;
    wrapperTitle: string;
    eligibleSenders: VaultAccountPublicInfo[];
    stakingAccountCandidates: StakingAccountCandidate[];
    stakingAccountAddress: string | null;
    executionSignerAccount: VaultAccountPublicInfo | null;
    executionKind: 'direct' | 'proxy' | 'act_on_behalf';
    selectedExecutionRouteId: string | undefined;
    selectedProxyRoute: StakingProxyRoute | undefined;
    selectedActOnBehalfRoute: StakingProxyRoute | undefined;
    selectedExecutionRoute: StakingProxyRoute | undefined;
    availableProxyRoutes: StakingProxyRoute[];
    availableActOnBehalfRoutes: StakingProxyRoute[];
    proxyExecutionMode: 'direct' | 'optional_proxy' | 'forced_proxy' | 'unavailable';
    actOnBehalfExecutionAvailable: boolean;
    viaProxy: boolean;
    proxyDelay: number;
    proxyExecutionAvailable: boolean;
    proxyExecutionDelegate: VaultAccountPublicInfo | null;
    stakingUnavailableReason: string | null;
    feePayer: StakingExecutionModel['feePayer'];
    swapExcludeHotkey: string | undefined;
    eligibleSourcePositions: StakePositionEntry[];
    eligibleAllPositionsCount: number;
    eligibleAllPositionsStake: number;
    singleEligibleSourcePosition: StakePositionEntry | null;
    /** Effective batch mode (preference and more than one eligible source position). */
    allPositionsMode: boolean;
    showUseAllPositionsToggle: boolean;
    showSourcePositionPicker: boolean;
    showBuyValidatorPicker: boolean;
    showSwapDestinationValidatorPicker: boolean;
    wizardSteps: string[];
    wizardIndex: number;
    hotkeyInvalid: boolean;
    relayReady: boolean;
    singlePos: { alphaAmountRao: string; taoValue: number | null } | undefined;
    selectedPositionIsDust: boolean;
    usingMoveStake: boolean;
    effectiveInputValue: string;
    effectiveInputRao: bigint;
    effectiveOutputValue: string;
    insufficientBalance: boolean;
    feePayerInsufficient: boolean;
    relayBalanceThresholdRao: string | null;
    belowMinStake: boolean;
    operationInsufficient: boolean;
    isFinney: boolean;
    recommendedValidatorResolution: RecommendedValidatorResolution;
    ctaState: CtaState;
    subnetDisplay: (netuid: number | null) => { name: string; tokenSymbol: string; logoUrl: string } | undefined;
    buyBalanceDisplay: string | null;
    buyDestTotalAlpha: number | null;
    buyDestBalanceDisplay: string | undefined;
    sellActiveBalance: number;
    sellBalanceDisplay: string | undefined;
    sellInsufficient: boolean;
    swapActiveBalance: number;
    swapBalanceDisplay: string | undefined;
    swapInsufficient: boolean;
    destTotalAlpha: number | null;
    destBalanceDisplay: string | undefined;
    alphaFeeAvailable: boolean;
    confirmLimitPrice: string;
    slippagePercent: number | null;
    limitPriceRaoOverride: string | null;
    slippageRefusal: SlippageRefusal | null;
    passesTypedLimit: boolean;
    limitPriceDescriptor: LimitPriceDescriptor;
}

export interface StakeWizardContextValue {
    state: StakeWizardState;
    dispatch: (action: StakeWizardAction) => void;
    data: StakeData;
    quote: StakingQuote;
    submit: StakeSubmitActions;
    derived: DerivedStakeValues;
    deviceError: string;
    errorCode: LedgerErrorCode | null;
    setDeviceError: (errorOrMsg: unknown, isLedgerSigner?: boolean) => LedgerErrorCode | null;
    clearDeviceError: () => void;
    txOperation: TxOperationStatus | null;
    countdownSec: number | null;
    showQrFlow: boolean;
    uosPayloadHex: string | null;
    dismissQrFlow: () => void;
    regeneratePayload: (isV7: boolean) => Promise<void>;
    resetForRetry: () => void;
    payloadFetchError: string | null;
    retryFetchPayload: () => void;
    accounts: VaultAccountPublicInfo[];
    walletState: PopupState;
    executionModelStatus: 'loading' | 'ready' | 'error';
    retryStakingExecutionModel: () => void;
}

const StakeWizardCtx = createContext<StakeWizardContextValue | null>(null);

export function useStakeWizard(): StakeWizardContextValue {
    const ctx = useContext(StakeWizardCtx);
    if (!ctx) throw new Error('useStakeWizard must be inside StakeWizardProvider');
    return ctx;
}

interface StakeWizardProviderProps {
    account: VaultAccountPublicInfo;
    walletState: PopupState;
    accounts: VaultAccountPublicInfo[];
    children: ComponentChildren;
}

export function StakeWizardProvider({ account, walletState: ws, accounts, children }: StakeWizardProviderProps) {
    const initialEntryIntent = stakingEntryIntentPrefill.value; // null | stake | unstake | swap — no ?? 'stake'
    const initialNetuid = stakingNetuidPrefill.value;
    const initialHotkey = stakingHotkeyPrefill.value ?? '';
    stakingEntryIntentPrefill.value = null;
    stakingNetuidPrefill.value = null;
    stakingHotkeyPrefill.value = null;

    const reconciledPrefs = useMemo(
        () =>
            reconcilePreferences({
                saved: ws.stakingPreferences,
                network: ws.network,
                accounts,
                signerAddress: account.address,
            }),
        [],
    );

    const [wizardState, dispatch] = useReducer(
        stakeReducer,
        createInitialState({
            ...reconciledPrefs,
            entryIntent: initialEntryIntent,
            netuid: initialNetuid,
            hotkey: initialHotkey,
        }),
    );

    const operation = operationFromSides(wizardState.source, wizardState.dest, wizardState.entryIntent);
    const selectedNetuid = getSelectedNetuid(wizardState.source, wizardState.dest, operation);
    const destNetuid = routeDestNetuid(wizardState.source, wizardState.dest);
    const usingMoveStake = isSwapMoveStakeRoute(operation, wizardState.hotkey, wizardState.destHotkey);
    const allPositionsRequested = isAllPositionsRequested(operation, wizardState.allPositions);

    const stakingRouteBase = useMemo(
        () => ({
            operation,
            selectedNetuid,
            destinationNetuid: destNetuid,
            unstakeAll: wizardState.unstakeAll,
            usesMoveStake: usingMoveStake,
        }),
        [destNetuid, selectedNetuid, operation, wizardState.unstakeAll, usingMoveStake],
    );
    // Proxy-route discovery runs before positions for the resolved staking account are available.
    // Use the sticky request for capability discovery; form and submission use the effective mode below.
    const executionModelRoute = useMemo(
        () => ({ ...stakingRouteBase, allPositions: allPositionsRequested }),
        [allPositionsRequested, stakingRouteBase],
    );

    const proxyRelationships = ws.proxyRelationships ?? EMPTY_PROXY_RELATIONSHIPS;
    const proxyFp = useMemo(() => proxyRelationshipsFingerprint(proxyRelationships), [proxyRelationships]);
    const selectedAccountAddress = wizardState.senderAccount?.address ?? account.address;
    const stakingExecutionQuery = useMemo(
        () => ({
            ...executionModelRoute,
            selectedAccountAddress,
            selectedExecutionRouteId: wizardState.selectedExecutionRouteId,
            proxyRelationshipsFingerprint: proxyFp,
        }),
        [executionModelRoute, proxyFp, selectedAccountAddress, wizardState.selectedExecutionRouteId],
    );
    const [stakingExecutionResourceState, setStakingExecutionResourceState] = useState<StakingExecutionModelResource>(
        IDLE_STAKING_EXECUTION_MODEL_RESOURCE,
    );
    const [stakingExecutionRequestVersion, setStakingExecutionRequestVersion] = useState(0);
    const stakingExecutionResource = useMemo(
        () => resolveCurrentStakingExecutionResource(stakingExecutionResourceState, stakingExecutionQuery),
        [stakingExecutionQuery, stakingExecutionResourceState],
    );
    const stakingExecutionModel = stakingExecutionResource.status === 'ready' ? stakingExecutionResource.model : null;
    const executionModelStatus =
        stakingExecutionResource.status === 'idle' ? 'loading' : stakingExecutionResource.status;
    const retryStakingExecutionModel = useCallback(() => {
        setStakingExecutionResourceState({ status: 'loading', query: stakingExecutionQuery });
        setStakingExecutionRequestVersion((current) => current + 1);
    }, [stakingExecutionQuery]);

    useEffect(() => {
        let cancelled = false;
        setStakingExecutionResourceState((current) =>
            current.status === 'loading' && stakingExecutionQueriesEqual(current.query, stakingExecutionQuery)
                ? current
                : { status: 'loading', query: stakingExecutionQuery },
        );
        void sendMessage('get_staking_execution_model', toStakingExecutionModelRequest(stakingExecutionQuery))
            .then((model) => {
                if (!cancelled) {
                    setStakingExecutionResourceState({
                        status: 'ready',
                        query: stakingExecutionQuery,
                        model: model as StakingExecutionModel,
                    });
                }
            })
            .catch((err) => {
                debug('[StakeWizardContext]', 'staking execution model fetch failed', errDetail(err));
                if (!cancelled) {
                    setStakingExecutionResourceState({ status: 'error', query: stakingExecutionQuery });
                }
            });
        return () => {
            cancelled = true;
        };
    }, [stakingExecutionQuery, stakingExecutionRequestVersion]);

    const selectedProxyRoute = useMemo(() => {
        const routeId = stakingExecutionModel?.proxyExecution.selectedRouteId;
        if (!routeId) return undefined;
        return stakingExecutionModel.proxyExecution.routes.find((route) => route.id === routeId);
    }, [stakingExecutionModel]);

    const selectedActOnBehalfRoute = useMemo(() => {
        const routeId = stakingExecutionModel?.actOnBehalfExecution.selectedRouteId;
        if (!routeId) return undefined;
        return stakingExecutionModel.actOnBehalfExecution.routes.find((route) => route.id === routeId);
    }, [stakingExecutionModel]);

    const selectedExecutionRoute = selectedProxyRoute ?? selectedActOnBehalfRoute;
    const effectiveExecution = stakingExecutionModel?.effectiveExecution;
    const stakingAccountCandidates = stakingExecutionModel?.accountCandidates ?? EMPTY_STAKING_ACCOUNT_CANDIDATES;
    const stakingProxyRoutes = stakingExecutionModel?.proxyExecution.routes ?? EMPTY_STAKING_PROXY_ROUTES;
    const stakingActOnBehalfRoutes = stakingExecutionModel?.actOnBehalfExecution.routes ?? EMPTY_STAKING_PROXY_ROUTES;

    const stakingAccountAddress = stakingExecutionModel
        ? (effectiveExecution?.stakingAccountAddress ?? wizardState.senderAccount?.address ?? null)
        : null;

    const executionSignerAddress = stakingExecutionModel
        ? (effectiveExecution?.executionSignerAddress ?? wizardState.senderAccount?.address ?? null)
        : null;

    const isFinney = ws.network.genesisHash === FINNEY_GENESIS_HASH;
    const destinationValidatorNetuid =
        operation === 'stake' ? selectedNetuid : operation === 'swap' ? destNetuid : null;
    const loadDestinationValidators = shouldLoadDestinationValidators({
        destinationNetuid: destinationValidatorNetuid,
        isFinney,
        useRecommendedValidator: wizardState.useRecommendedValidator,
    });

    const data = useStakeData({
        pickerAccountAddress: wizardState.senderAccount?.address,
        stakingAccountAddress: stakingAccountAddress ?? undefined,
        executionSignerAddress: executionSignerAddress ?? undefined,
        selectedExecutionRouteId: selectedExecutionRoute?.id,
        viaProxy: Boolean(selectedExecutionRoute),
        operation,
        selectedNetuid: selectedNetuid,
        destNetuid: destNetuid,
        personalRelayAddress: wizardState.personalRelayAddress,
        mevShield: wizardState.mevShield,
        relayEnabled: wizardState.relayEnabled,
        relayMode: wizardState.relayMode,
        compensateRelayFee: wizardState.compensateRelayFee,
        selectedExecutionRoute,
        networkGenesisHash: ws.network.genesisHash,
        rpcEndpoint: ws.network.rpcEndpoint,
        loadDestinationValidators,
    });
    const sidesPending = sidesAwaitPositions({ ...wizardState, positionsLoaded: data.positionsLoaded });

    const swapExcludeHotkey =
        operation === 'swap' &&
        selectedNetuid !== null &&
        destNetuid !== null &&
        selectedNetuid === destNetuid &&
        wizardState.destHotkey.trim()
            ? wizardState.destHotkey.trim()
            : undefined;

    const eligibleSourcePositions = useMemo(
        () =>
            data.positionsLoaded
                ? getEligibleStakePositionsForNetuid(
                      data.positions,
                      selectedNetuid,
                      operation === 'transfer' ? null : ws.minStakeRao,
                      swapExcludeHotkey,
                  )
                : EMPTY_STAKE_POSITIONS,
        [data.positions, data.positionsLoaded, operation, selectedNetuid, ws.minStakeRao, swapExcludeHotkey],
    );
    const eligibleAllPositionsCount = eligibleSourcePositions.length;
    const hasAllPositions = isAllPositionsMode(operation, wizardState.allPositions, eligibleAllPositionsCount);
    // A proxy with a delay announces each position by itself: they are sold one at a time, each with its own limit.
    const sellsOneByOne =
        (selectedExecutionRoute?.delay ?? 0) > 0 &&
        stakingRouteSupportsLimitPrice({ operation, selectedNetuid, destinationNetuid: destNetuid });
    useLayoutEffect(() => {
        if (sellsOneByOne && hasAllPositions && !wizardState.isAmountTyped && wizardState.stage === 'form')
            dispatch({ type: 'SET_ALL_POSITIONS', enabled: false });
    }, [sellsOneByOne, hasAllPositions, wizardState.isAmountTyped, wizardState.stage]);
    const allPositionsMode = wizardState.confirmQuote
        ? Boolean(wizardState.confirmQuote.batchEntries)
        : hasAllPositions && !sellsOneByOne;
    const effectiveStakingRoute = useMemo(
        () => ({ ...stakingRouteBase, allPositions: allPositionsMode }),
        [allPositionsMode, stakingRouteBase],
    );

    const selectedTokenSymbol = useMemo(() => {
        if (selectedNetuid === null) return '';
        return data.subnets.find((s) => s.netuid === selectedNetuid)?.tokenSymbol ?? '';
    }, [selectedNetuid, data.subnets]);

    const destTokenSymbol = useMemo(() => {
        if (destNetuid === null) return '';
        return data.subnets.find((s) => s.netuid === destNetuid)?.tokenSymbol ?? '';
    }, [destNetuid, data.subnets]);

    const limitPriceDescriptor = useMemo(
        () =>
            getLimitPriceDescriptor({
                operation,
                selectedNetuid: selectedNetuid,
                destNetuid: destNetuid,
                alphaPrices: data.alphaPrices,
                selectedTokenSymbol,
                destTokenSymbol,
            }),
        [operation, selectedNetuid, destNetuid, data.alphaPrices, selectedTokenSymbol, destTokenSymbol],
    );

    const { slippagePercent: effectiveSlippagePercent, limitPriceRaoOverride } = useMemo(
        () => resolveSlippage(wizardState.slippage, limitPriceDescriptor),
        [wizardState.slippage, limitPriceDescriptor],
    );
    const refusedSlippage = limitPriceDescriptor.available
        ? slippageRefusal(wizardState.slippage, limitPriceDescriptor)
        : null;

    const setByOutput = isSetByOutput(wizardState, allPositionsMode);
    const quote = useStakingQuote({
        operation,
        selectedNetuid: selectedNetuid,
        destNetuid: destNetuid,
        amountStr: wizardState.amountStr,
        outputAmountStr: wizardState.outputAmountStr,
        lastEditedField: setByOutput ? 'output' : 'input',
        alphaPrices: data.alphaPrices,
        slippagePercent: quotedTolerance(wizardState.slippage, limitPriceDescriptor),
        lastCallRao: allPositionsMode ? eligibleSourcePositions.at(-1)?.alphaAmountRao : undefined,
    });

    const executionSignerAccount = useMemo(() => {
        const signerAddress = effectiveExecution?.executionSignerAddress ?? wizardState.senderAccount?.address;
        if (!signerAddress) return null;
        return accounts.find((a) => a.address === signerAddress) ?? null;
    }, [accounts, effectiveExecution?.executionSignerAddress, wizardState.senderAccount?.address]);

    const proxyExecutionDelegate = useMemo(() => {
        const route = selectedExecutionRoute ?? stakingProxyRoutes[0];
        if (!route) return null;
        return accounts.find((a) => a.address === route.executionSignerAddress) ?? null;
    }, [accounts, selectedExecutionRoute, stakingProxyRoutes]);

    // Signer-related derived values
    const isQrSignerAccount = useMemo(
        () => (executionSignerAccount ? isQrSigner(executionSignerAccount) : false),
        [executionSignerAccount],
    );
    const isDeviceAccount = useMemo(
        () => (executionSignerAccount ? isDeviceSigner(executionSignerAccount) : false),
        [executionSignerAccount],
    );
    const isLedgerAccount = useMemo(
        () => (executionSignerAccount ? isLedger(executionSignerAccount) : false),
        [executionSignerAccount],
    );
    const isDevAccount = useMemo(
        () => (executionSignerAccount ? isDev(executionSignerAccount) : false),
        [executionSignerAccount],
    );
    const skipAuth = isDeviceAccount || isDevAccount;

    const relayAccount = useMemo(
        () =>
            wizardState.personalRelayAddress
                ? (accounts.find((a) => a.address === wizardState.personalRelayAddress) ?? null)
                : null,
        [wizardState.personalRelayAddress, accounts],
    );
    const isRelayDevice = useMemo(() => (relayAccount ? isDeviceSigner(relayAccount) : false), [relayAccount]);
    const isRelayLedger = useMemo(() => (relayAccount ? isLedger(relayAccount) : false), [relayAccount]);
    const isRelayQr = useMemo(() => (relayAccount ? isQrSigner(relayAccount) : false), [relayAccount]);
    const viaProxy = Boolean(selectedExecutionRoute);
    const effectiveMevShield = isEffectiveMevShield(wizardState.mevShield, effectiveStakingRoute);
    const effectiveRelayActive = isRelayEffective({
        mevShield: effectiveMevShield,
        relayEnabled: wizardState.relayEnabled,
        viaProxy,
        operation,
        proxyDelay: selectedExecutionRoute?.delay ?? 0,
        relayMode: wizardState.relayMode,
    });
    const usingDeviceRelay = effectiveRelayActive && wizardState.relayMode === 'personal' && isRelayDevice;
    const effectiveIsDevice = isDeviceAccount || usingDeviceRelay;
    const effectiveIsLedger = isLedgerAccount || (usingDeviceRelay && isRelayLedger);
    const effectiveIsQr = isQrSignerAccount || (usingDeviceRelay && isRelayQr);

    const needsWrapperSign =
        !(operation === 'transfer' && (selectedExecutionRoute?.delay ?? 0) > 0) &&
        (usingDeviceRelay || (effectiveMevShield && isDeviceAccount && !effectiveRelayActive));
    const isWrapperRelay = usingDeviceRelay;
    const isWrapperLedger = isWrapperRelay ? isRelayLedger : isLedgerAccount;
    const isWrapperQr = isWrapperRelay ? isRelayQr : isQrSignerAccount;
    const wrapperAccount = isWrapperRelay ? relayAccount : isDeviceAccount ? executionSignerAccount : null;
    const wrapperSignLabel = isWrapperRelay ? COPY.wizardRelaySign : COPY.wizardShieldSign;
    const wrapperTitle = isWrapperRelay ? COPY.relaySignTitle : COPY.shieldSignTitle;

    // Cross-cutting hooks
    const { error: deviceError, errorCode, setDeviceError, clearDeviceError } = useDeviceError();
    const { status: txOperation, countdownSec } = useTxOperationStatus({
        operationId: wizardState.activeOperationId ?? undefined,
        enabled: Boolean(wizardState.activeOperationId),
    });
    const {
        showQrFlow,
        uosPayloadHex,
        dismissQrFlow,
        regeneratePayload,
        resetForRetry,
        payloadFetchError,
        retryFetchPayload,
    } = useQrSigningFlow({
        operationId: wizardState.activeOperationId,
        phase: txOperation?.phase,
        isQrSigner: effectiveIsQr,
        signingTarget: txOperation?.signingTarget,
    });

    const eligibleSenders = useMemo(
        () => stakingAccountCandidates.map((candidate) => candidate.account),
        [stakingAccountCandidates],
    );

    // The form takes the route its model falls back on. A review only holds for the one it was made for.
    const takesFallbackRoute = wizardState.stage === 'form' && wizardState.entryIntent !== 'transfer';
    const isRouteChosen = (route: StakingProxyRoute | undefined) =>
        Boolean(route && (takesFallbackRoute || route.id === wizardState.selectedExecutionRouteId));
    const stakingUnavailableReason = resolveStakingExecutionSelectionError({
        modelUnavailableReason: stakingExecutionModel?.stakingUnavailableReason ?? null,
        executionKind: wizardState.executionKind,
        proxyRequired: stakingExecutionModel?.proxyExecution.mode === 'forced_proxy',
        hasProxyRoute: isRouteChosen(selectedProxyRoute),
        hasActOnBehalfRoute: isRouteChosen(selectedActOnBehalfRoute),
        selectDelegateRequired: 'common:execution.selectDelegateRequired',
        selectProxiedAccountRequired: 'common:execution.selectProxiedAccountRequired',
    });

    const eligibleAllPositionsStake = useMemo(
        () => eligibleSourcePositions.reduce((sum, position) => sum + position.alphaAmount, 0),
        [eligibleSourcePositions],
    );
    const singleEligibleSourcePosition =
        eligibleAllPositionsCount === 1 && (operation === 'unstake' || operation === 'swap' || operation === 'transfer')
            ? eligibleSourcePositions[0]
            : null;
    const showUseAllPositionsToggle =
        (operation === 'unstake' || operation === 'swap') && eligibleAllPositionsCount > 1 && !sellsOneByOne;
    // Dust sells when it is picked, so a sale shows it beside the others.
    const pickablePositionsCount =
        operation === 'unstake'
            ? getEligibleStakePositionsForNetuid(data.positions, selectedNetuid, null).length
            : eligibleAllPositionsCount;
    const showSourcePositionPicker =
        (operation === 'unstake' || operation === 'swap' || operation === 'transfer') &&
        !allPositionsMode &&
        pickablePositionsCount > 1;
    const showBuyValidatorPicker = operation === 'stake' && !wizardState.useRecommendedValidator;
    const showSwapDestinationValidatorPicker = operation === 'swap' && !wizardState.useRecommendedValidator;

    const recommendedValidatorCandidate = resolveRecommendedValidator({
        enabled: wizardState.useRecommendedValidator && operation !== 'transfer',
        isFinney,
        operation,
        sourceNetuid: operation === 'swap' ? selectedNetuid : null,
        destinationNetuid: operation === 'stake' ? selectedNetuid : operation === 'swap' ? destNetuid : null,
        sourceHotkey: wizardState.hotkey,
        query: data.destinationValidatorQuery,
        resource: data.destinationValidatorResource,
        validatorNames: data.validatorNames,
    });
    const recommendedValidatorResolution = requireRecommendedValidatorSelection(
        recommendedValidatorCandidate,
        operation,
        wizardState.hotkey,
        wizardState.destHotkey,
    );

    const effectiveInputValue = !setByOutput
        ? wizardState.amountStr
        : quote.estimatedInputRao
          ? raoToTaoString(BigInt(quote.estimatedInputRao))
          : '';
    const effectiveInputRao = !setByOutput
        ? wizardState.amountStr
            ? safeTaoStringToRao(wizardState.amountStr)
            : 0n
        : BigInt(quote.estimatedInputRao ?? '0');

    const effectiveOutputValue = setByOutput
        ? wizardState.outputAmountStr
        : quote.estimatedOutputRao
          ? raoToTaoString(BigInt(quote.estimatedOutputRao))
          : '';

    const hotkeyInvalid =
        !wizardState.useRecommendedValidator &&
        wizardState.hotkey.trim().length > 0 &&
        !isValidSS58Address(wizardState.hotkey.trim());

    const relayPolicyContext = {
        isFinney,
        viaProxy,
        proxyDelay: selectedExecutionRoute?.delay ?? 0,
        relayMode: wizardState.relayMode,
        personalRelayAddress: wizardState.personalRelayAddress,
        accounts,
        signerAddress: executionSignerAccount?.address ?? wizardState.senderAccount?.address,
    };
    const relayReady =
        operation === 'transfer'
            ? !effectiveMevShield ||
              !wizardState.relayEnabled ||
              !resolveRelayServiceAvailability(effectiveStakingRoute, relayPolicyContext).available ||
              resolveRelayAvailability(effectiveStakingRoute, relayPolicyContext, wizardState.relayMode).available
            : !(effectiveRelayActive && wizardState.relayMode === 'personal' && !wizardState.personalRelayAddress);

    const alphaFeeAvailable =
        data.subtokenEnabled &&
        !effectiveMevShield &&
        !allPositionsMode &&
        operation !== 'stake' &&
        selectedNetuid !== null &&
        selectedNetuid !== ROOT_SUBNET.netuid;

    const feeSnapshot =
        stakingAccountAddress && executionSignerAddress
            ? {
                  state: wizardState,
                  stakingAccountAddress,
                  executionSignerAddress,
                  selectedExecutionRoute,
                  alphaFeeAvailable,
                  data: {
                      innerFeeEstimateRao: data.innerFeeEstimateRao,
                      wrapperFeeEstimateRao: data.wrapperFeeEstimateRao,
                  },
              }
            : null;

    const formFeeCtx = feeSnapshot ? buildStakingFeeContext(feeSnapshot, 'form') : null;

    const buyFunding =
        operation === 'stake' && formFeeCtx
            ? evaluateStakeBuyFunding({
                  ctx: formFeeCtx,
                  stakeAmountRao: effectiveInputRao,
                  balances: {
                      ...(stakingAccountAddress
                          ? {
                                [stakingAccountAddress]:
                                    data.senderBalanceRao != null ? BigInt(data.senderBalanceRao) : null,
                            }
                          : {}),
                      ...(executionSignerAddress
                          ? {
                                [executionSignerAddress]:
                                    data.executionSignerBalanceRao != null
                                        ? BigInt(data.executionSignerBalanceRao)
                                        : null,
                            }
                          : {}),
                  },
              })
            : null;

    const relayThreshold = formFeeCtx ? computeRelayBalanceThresholdRao(formFeeCtx) : 0n;
    const relayBalanceThresholdRao = relayThreshold > 0n ? relayThreshold.toString() : null;
    const relayInsufficient = Boolean(
        relayThreshold > 0n &&
        wizardState.personalRelayAddress &&
        data.personalRelayBalanceRao !== null &&
        BigInt(data.personalRelayBalanceRao) < relayThreshold,
    );

    const singlePos =
        !allPositionsMode && wizardState.hotkey && selectedNetuid !== null
            ? data.positions.find((p) => p.netuid === selectedNetuid && p.hotkey === wizardState.hotkey.trim())
            : undefined;
    const selectedPositionIsDust = singlePos ? isDustPosition(singlePos, ws.minStakeRao) : false;
    const insufficientBalance =
        operation === 'stake'
            ? (buyFunding?.stakingAccountUnderfunded ?? false)
            : (() => {
                  if (!data.senderBalanceRao || effectiveInputRao <= 0n) return false;
                  try {
                      return effectiveInputRao > BigInt(data.senderBalanceRao);
                  } catch (err) {
                      debug('[StakeWizardContext]', 'insufficient check parse error', errDetail(err));
                      return false;
                  }
              })();

    const feePayerInsufficient = buyFunding?.feePayerInsufficient ?? false;

    const buyBalanceDisplay =
        data.senderBalanceRao !== null ? formatAmount(Number(BigInt(data.senderBalanceRao)) / 1e9, 2) : null;
    const buyDestTotalAlpha = selectedNetuid !== null ? getStakeForNetuid(selectedNetuid, data.positions) : null;
    const buyDestBalanceDisplay = selectedNetuid !== null ? formatAmount(buyDestTotalAlpha ?? 0, 2) : undefined;

    const sellActiveBalance = allPositionsMode
        ? eligibleAllPositionsStake
        : wizardState.hotkey
          ? getStakeForHotkey(selectedNetuid, wizardState.hotkey, data.positions)
          : getStakeForNetuid(selectedNetuid, data.positions);
    const sellBalanceDisplay = selectedNetuid === null ? undefined : formatAmount(sellActiveBalance, 2);
    const sellInsufficient = (() => {
        if (effectiveInputRao <= 0n || selectedNetuid === null || allPositionsMode) return false;
        return singlePos ? effectiveInputRao > BigInt(singlePos.alphaAmountRao) : false;
    })();

    const swapActiveBalance = allPositionsMode
        ? eligibleAllPositionsStake
        : wizardState.hotkey
          ? getStakeForHotkey(selectedNetuid, wizardState.hotkey, data.positions)
          : getStakeForNetuid(selectedNetuid, data.positions);
    const swapBalanceDisplay = selectedNetuid === null ? undefined : formatAmount(swapActiveBalance, 2);
    const swapInsufficient = (() => {
        if (effectiveInputRao <= 0n || selectedNetuid === null || allPositionsMode) return false;
        return singlePos ? effectiveInputRao > BigInt(singlePos.alphaAmountRao) : false;
    })();

    const destTotalAlpha = destNetuid !== null ? getStakeForNetuid(destNetuid, data.positions) : null;
    const destBalanceDisplay = destNetuid !== null ? formatAmount(destTotalAlpha ?? 0, 2) : undefined;

    const operationInsufficient =
        operation === 'stake' ? insufficientBalance : operation === 'unstake' ? sellInsufficient : swapInsufficient;

    const leastRao = leastOrderRao(
        {
            operation,
            staysOnSubnet: operation !== 'stake' && operation !== 'unstake' && selectedNetuid === destNetuid,
            sellsWhole: operation === 'unstake' && (allPositionsMode || wizardState.unstakeAll),
        },
        ws.minStakeRao,
        quote.feeRate,
    );
    const sellsToPool = operation !== 'stake' && selectedNetuid !== ROOT_SUBNET.netuid;
    const orderTaoRao = sellsToPool ? quote.saleTaoRao : effectiveInputRao;
    const belowMinStake =
        leastRao !== null && effectiveInputRao > 0n && orderTaoRao !== null && BigInt(orderTaoRao) < leastRao;

    const confirmLimitPrice =
        wizardState.stage === 'confirm'
            ? (wizardState.confirmQuote?.limitPriceRao ?? STAKING_LIMIT_PRICE_NONE)
            : (quote.limitPriceRao ?? STAKING_LIMIT_PRICE_NONE);

    const wizardSteps = needsWrapperSign
        ? [COPY.wizardStaking, COPY.wizardReview, wrapperSignLabel, COPY.wizardDone]
        : [COPY.wizardStaking, COPY.wizardReview, COPY.wizardDone];
    const wizardIndex = (() => {
        if (wizardState.stage === 'form') return 0;
        if (wizardState.stage === 'confirm') return 1;
        if (wizardState.stage === 'relay-sign') return 2;
        return needsWrapperSign ? 3 : 2;
    })();

    const subnetDisplay = (netuid: number | null) => {
        if (netuid === null) return undefined;
        return data.subnets.find((s) => s.netuid === netuid);
    };

    const ctaState = getCtaState({
        operation,
        loading: wizardState.loading,
        executionModelStatus,
        quoteLoading: quote.loading || !quote.isCurrent,
        quoteError: Boolean(quote.error),
        senderAccount: wizardState.senderAccount,
        selectedNetuid: selectedNetuid,
        hotkey: wizardState.hotkey,
        effectiveAmountRao: effectiveInputRao,
        destNetuid: destNetuid,
        unstakeAll: wizardState.unstakeAll,
        relayReady,
        relayInsufficient,
        feePayerInsufficient,
        hotkeyInvalid,
        insufficientBalance: operationInsufficient,
        destHotkey: wizardState.destHotkey,
        destinationColdkey: wizardState.destinationColdkey,
        belowMinStake,
        belowMinStakeLabel: leastRao !== null ? CTA_COPY.belowMinStake(raoToTaoString(leastRao)) : undefined,
        selectedPositionIsDust,
        allPositions: allPositionsMode,
        eligibleAllPositionsCount,
        noEligibleSellLabel: COPY.noEligiblePositionsToSell,
        noEligibleSwapLabel: COPY.noEligiblePositionsToSwap,
        sameValidatorLabel: CTA_COPY.sameValidatorBlocked,
        recommendedValidatorResolution,
        slippageRefused: refusedSlippage !== null,
    });

    const derived: DerivedStakeValues = {
        operation,
        selectedNetuid,
        destNetuid,
        sidesPending,
        isQrSignerAccount,
        isDeviceAccount,
        isLedgerAccount,
        isDevAccount,
        skipAuth,
        relayAccount,
        isRelayDevice,
        isRelayLedger,
        isRelayQr,
        usingDeviceRelay,
        effectiveMevShield,
        effectiveRelayActive,
        effectiveIsDevice,
        effectiveIsLedger,
        effectiveIsQr,
        needsWrapperSign,
        isWrapperRelay,
        isWrapperLedger,
        isWrapperQr,
        wrapperAccount,
        wrapperSignLabel,
        wrapperTitle,
        eligibleSenders,
        stakingAccountCandidates,
        executionSignerAccount,
        stakingAccountAddress,
        executionKind: effectiveExecution?.kind ?? wizardState.executionKind,
        selectedExecutionRouteId: selectedExecutionRoute?.id,
        selectedProxyRoute,
        selectedActOnBehalfRoute,
        selectedExecutionRoute,
        availableProxyRoutes: stakingProxyRoutes,
        availableActOnBehalfRoutes: stakingActOnBehalfRoutes,
        proxyExecutionMode: stakingExecutionModel?.proxyExecution.mode ?? 'unavailable',
        actOnBehalfExecutionAvailable: Boolean(stakingExecutionModel?.actOnBehalfExecution.routes.length),
        viaProxy: Boolean(selectedExecutionRoute),
        proxyDelay: selectedExecutionRoute?.delay ?? 0,
        proxyExecutionAvailable:
            stakingExecutionModel?.proxyExecution.mode === 'optional_proxy' &&
            Boolean(stakingExecutionModel.proxyExecution.routes.length),
        proxyExecutionDelegate,
        stakingUnavailableReason,
        feePayer: effectiveExecution?.feePayer ?? null,
        swapExcludeHotkey,
        eligibleSourcePositions,
        eligibleAllPositionsCount,
        eligibleAllPositionsStake,
        singleEligibleSourcePosition,
        allPositionsMode,
        showUseAllPositionsToggle,
        showSourcePositionPicker,
        showBuyValidatorPicker,
        showSwapDestinationValidatorPicker,
        wizardSteps,
        wizardIndex,
        hotkeyInvalid,
        relayReady,
        singlePos,
        selectedPositionIsDust,
        usingMoveStake,
        effectiveInputValue,
        effectiveInputRao,
        effectiveOutputValue,
        insufficientBalance,
        feePayerInsufficient,
        relayBalanceThresholdRao,
        belowMinStake,
        operationInsufficient,
        isFinney,
        recommendedValidatorResolution,
        ctaState,
        subnetDisplay,
        buyBalanceDisplay,
        buyDestTotalAlpha,
        buyDestBalanceDisplay,
        sellActiveBalance,
        sellBalanceDisplay,
        sellInsufficient,
        swapActiveBalance,
        swapBalanceDisplay,
        swapInsufficient,
        destTotalAlpha,
        destBalanceDisplay,
        alphaFeeAvailable,
        confirmLimitPrice,
        slippagePercent: effectiveSlippagePercent,
        limitPriceRaoOverride,
        slippageRefusal: refusedSlippage,
        passesTypedLimit: passesTypedLimit(wizardState.slippage, limitPriceDescriptor, quote.limitPriceRao),
        limitPriceDescriptor,
    };

    const submit = useStakeSubmit({
        state: wizardState,
        dispatch,
        data,
        quote,
        derived,
        minStakeRao: ws.minStakeRao,
        genesisHash: ws.network.genesisHash,
        setDeviceError,
        clearDeviceError,
        showQrFlow,
        dismissQrFlow,
        resetForRetry,
    });

    useEffect(() => {
        if (stakingExecutionResource.status !== 'ready') return;
        if (!wizardState.senderAccount) return;
        if (wizardState.loading || (wizardState.stage !== 'form' && wizardState.stage !== 'confirm')) return;
        if (
            stakingExecutionModel?.proxyExecution.mode === 'forced_proxy' &&
            stakingExecutionModel.proxyExecution.defaultRouteId &&
            !wizardState.selectedExecutionRouteId
        ) {
            if (wizardState.stage === 'confirm') {
                dispatch({ type: 'GO_BACK_TO_FORM' });
                return;
            }
            dispatch({
                type: 'SET_EXECUTION_KIND',
                kind: 'proxy',
                routeId: stakingExecutionModel.proxyExecution.defaultRouteId,
            });
            return;
        }
        if (
            wizardState.selectedExecutionRouteId &&
            ![...stakingProxyRoutes, ...stakingActOnBehalfRoutes].some(
                (route) => route.id === wizardState.selectedExecutionRouteId && route.canExecute,
            )
        ) {
            if (wizardState.stage === 'confirm') {
                dispatch({ type: 'GO_BACK_TO_FORM' });
                return;
            }
            dispatch({ type: 'SET_EXECUTION_KIND', kind: 'direct' });
        }
    }, [
        stakingExecutionResource.status,
        stakingActOnBehalfRoutes,
        stakingExecutionModel?.proxyExecution.defaultRouteId,
        stakingExecutionModel?.proxyExecution.mode,
        stakingProxyRoutes,
        wizardState.entryIntent,
        wizardState.loading,
        wizardState.stage,
        wizardState.selectedExecutionRouteId,
        wizardState.senderAccount?.address,
    ]);

    const lastBuyMaxAmountStr = useRef<string>();
    const lastSale = useRef<{ seller: string; state: StakeWizardState }>();
    // Single form reconcile — replaces Effect A/B/F/G/H (sides, validators, amounts, buy-max).
    // Runs with the render, so nothing is typed or picked between what it reads and what it writes.
    useLayoutEffect(() => {
        if (wizardState.stage !== 'form') return;
        const buyMaxReady =
            operation === 'stake' &&
            !sidesPending &&
            data.senderBalanceRao !== null &&
            BigInt(data.senderBalanceRao) > 0n &&
            data.innerFeeEstimateRao !== null;
        const buyMaxAmountStr = buyMaxReady
            ? raoToTaoString(
                  computeMaxStakeInputRao(data.senderBalanceRao!, stakingAccountAddress, data.feeReserveAllocation),
              )
            : undefined;

        const former = lastSale.current;
        // Picking another account empties the boxes: what they hold was typed since.
        const isEmptied = former?.state.senderAccount && former.state.senderAccount !== wizardState.senderAccount;
        const isFormerSale =
            (operation === 'unstake' || operation === 'swap') &&
            stakingAccountAddress !== null &&
            former !== undefined &&
            former.seller !== stakingAccountAddress &&
            !isEmptied &&
            (wizardState.unstakeAll ||
                (former.state.amountStr === wizardState.amountStr &&
                    former.state.outputAmountStr === wizardState.outputAmountStr));
        if (stakingAccountAddress !== null) lastSale.current = { seller: stakingAccountAddress, state: wizardState };

        const patch = resolveStakeFormPatch({
            state: toFormResolveState(wizardState),
            reason: 'positions',
            isFormerSale,
            positions: data.positions,
            positionsLoaded: data.positionsLoaded,
            minStakeRao: ws.minStakeRao,
            isFinney,
            validatorNames: data.validatorNames,
            destinationValidatorQuery: data.destinationValidatorQuery,
            destinationValidatorResource: data.destinationValidatorResource,
            buyMaxReady: Boolean(buyMaxReady && buyMaxAmountStr && buyMaxAmountStr !== '0'),
            buyMaxAmountStr: buyMaxReady && buyMaxAmountStr && buyMaxAmountStr !== '0' ? buyMaxAmountStr : undefined,
            lastBuyMaxAmountStr: lastBuyMaxAmountStr.current,
        });
        if (buyMaxAmountStr) lastBuyMaxAmountStr.current = buyMaxAmountStr;
        if (patch) dispatch({ type: 'APPLY_FORM_PATCH', patch });
    }, [
        wizardState.entryIntent,
        wizardState.stage,
        wizardState.source,
        wizardState.dest,
        wizardState.sidesTouched,
        wizardState.hadPrefillNetuid,
        wizardState.hotkey,
        wizardState.destHotkey,
        wizardState.allPositions,
        wizardState.amountStr,
        wizardState.outputAmountStr,
        wizardState.unstakeAll,
        wizardState.useRecommendedValidator,
        wizardState.buyMaxAutofilled,
        wizardState.senderAccount?.address,
        data.positions,
        data.positionsLoaded,
        data.validatorNames,
        data.destinationValidatorQuery,
        data.destinationValidatorResource,
        data.senderBalanceRao,
        data.innerFeeEstimateRao,
        data.feeReserveAllocation,
        stakingAccountAddress,
        ws.minStakeRao,
        isFinney,
        operation,
        sidesPending,
    ]);

    // Effect C — reconcile preferences on sender change
    useEffect(() => {
        if (!wizardState.senderAccount) return;
        const r = reconcilePreferences({
            saved: ws.stakingPreferences,
            network: ws.network,
            accounts,
            signerAddress: wizardState.senderAccount.address,
        });
        if (
            r.relayEnabled === wizardState.relayEnabled &&
            r.relayMode === wizardState.relayMode &&
            r.personalRelayAddress === wizardState.personalRelayAddress
        ) {
            return;
        }
        dispatch({
            type: 'RECONCILE_RELAY',
            relayEnabled: r.relayEnabled,
            relayMode: r.relayMode,
            personalRelayAddress: r.personalRelayAddress,
        });
    }, [wizardState.senderAccount?.address]);

    // Effect D — tx operation done/error
    useEffect(() => {
        if (txOperation?.phase === 'done') {
            if (operation === 'swap' && (txOperation.error || txOperation.innerError)) resetReviewPromptProgress();
            dispatch({
                type: 'SET_TX_RESULT',
                txHash: txOperation.txHash ?? '',
                blockHash: txOperation.blockHash ?? '',
                innerTxHash: txOperation.innerTxHash ?? '',
                viaMevShield: txOperation.viaMevShield ?? false,
            });
            if (wizardState.senderAccount) {
                requestPortfolioRefresh(wizardState.senderAccount.address);
            }
        } else if (txOperation?.phase === 'error') {
            if (operation === 'swap') resetReviewPromptProgress();
            setDeviceError(txOperation.error ?? COPY.stakingFailed);
            dispatch({ type: 'SET_LOADING', loading: false });
        }
    }, [txOperation?.phase]);

    // Effect E — relay-sign stage transition
    useEffect(() => {
        if (
            txOperation?.signingTarget === 'relay' &&
            txOperation.phase === 'waiting_user' &&
            needsWrapperSign &&
            wizardState.stage === 'confirm'
        ) {
            resetForRetry();
            dispatch({ type: 'SET_RELAY_SIGN_STARTED', started: false });
            dispatch({ type: 'SET_LOADING', loading: false });
            dispatch({ type: 'SET_STAGE', stage: 'relay-sign' });
        }
    }, [txOperation?.signingTarget, txOperation?.phase]);

    const ctxValue: StakeWizardContextValue = {
        state: wizardState,
        dispatch,
        data,
        quote,
        submit,
        derived,
        deviceError,
        errorCode,
        setDeviceError,
        clearDeviceError,
        txOperation,
        countdownSec,
        showQrFlow,
        uosPayloadHex,
        dismissQrFlow,
        regeneratePayload,
        resetForRetry,
        payloadFetchError,
        retryFetchPayload,
        accounts,
        walletState: ws,
        executionModelStatus,
        retryStakingExecutionModel,
    };

    return <StakeWizardCtx.Provider value={ctxValue}>{children}</StakeWizardCtx.Provider>;
}
