import { isCryptoProfile, isPostQuantumProfile } from '../../../domain/subtensor-crypto/types';
import { MessageAuthoritySheet } from '../../components/MessageAuthoritySheet';
import { Button } from '../../components/ui';
/**
 * Popup screen: SignRequest — thin orchestrator for the signing wizard.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
    ApprovalRequestRecord,
    ProxyRelationship,
    VaultAccountPublicInfo,
    SignRawRequestData,
    SignPayloadRequestData,
} from '../../../shared/types';
import { APPROVAL_KIND, isDeviceSigner, isLedger, KIND } from '../../../shared/types';
import { APPROVAL_KIND_LABEL } from '../../../shared/constants';
import { canPlaceLimitOrder } from '../../../shared/codec';
import { hexToDecimal, raoToTaoString } from '../../../shared/utils';
import { formatCallLabel, placesLimitOrder, withOrderFacts } from '../../../shared/call-labels';
import { findAccountByAddress } from '../../../shared/identity';
import { sendMessage } from '../../lib/api';
import { debug, errDetail } from '../../../shared/logger';
import { decodeEra, safeJson } from '../../lib/format';
import { useDecodeCallData } from '../../lib/useDecodeCallData';
import { useTranslation } from '../../../i18n/useTranslation';
import { Badge } from '../../components/ui';
import { OperationDetailsSheet } from '../../components/OperationDetailsSheet';
import type { DetailRowData } from '../../components/OperationDetailsSheet';
import { WizardStep } from './sign-wizard/types';
import { useWizardNavigation } from './sign-wizard/useWizardNavigation';
import { useSigningSelections } from './sign-wizard/useSigningSelections';
import { buildResolvePayload } from './sign-wizard/buildResolvePayload';
import { useFeeEstimation } from './sign-wizard/useFeeEstimation';
import { WizardStepper } from './sign-wizard/WizardStepper';
import { StepReview } from './sign-wizard/StepReview';
import { StepMethod } from './sign-wizard/StepMethod';
import { StepConfirm } from './sign-wizard/StepConfirm';
import { listsCalls } from './sign-wizard/TransactionCard';
import { RequestOrigin } from '../components/RequestOrigin';

interface SignRequestProps {
    request: ApprovalRequestRecord;
    accounts: VaultAccountPublicInfo[];
    proxyRelationships: ProxyRelationship[];
    autoLockMinutes: number;
    isLocked: boolean;
    passwordRememberedAt?: number;
    networkName: string;
    blockTimeSeconds: number;
    genesisHash: string;
    rpcEndpoint: string;
    onDone: () => void;
}

export function SignRequest({
    request,
    accounts,
    proxyRelationships,
    autoLockMinutes,
    isLocked,
    passwordRememberedAt,
    networkName,
    blockTimeSeconds,
    genesisHash,
    rpcEndpoint,
    onDone,
}: SignRequestProps) {
    // 1. Request basics
    const isRaw = request.kind === APPROVAL_KIND.sign_raw;
    const signData = isRaw ? (request.data as SignRawRequestData) : (request.data as SignPayloadRequestData);
    const rawData = isRaw ? (request.data as SignRawRequestData).request.data : undefined;
    const signingAddress = signData.request.address;
    const signingAccount = findAccountByAddress(accounts, signingAddress);
    const isLedgerAccount = signingAccount ? isLedger(signingAccount) : signData.signerKind === KIND.ledger;
    const isDeviceAccount = signingAccount ? isDeviceSigner(signingAccount) : isLedgerAccount;
    const methodHex = !isRaw ? ((request.data as SignPayloadRequestData).request.method ?? '') : '';

    // 2. Transaction description (pre-computed by background)
    const description = request.description ?? {
        transfer: null,
        staking: null,
        lending: [],
        mevShield: false,
        batchLabel: null,
    };

    // 3. Proxy plan (pre-computed by background; App polls get_request until available)
    const proxyPlan = useMemo(() => request.proxyPlan ?? null, [request.proxyPlan]);

    // 4. Selections + derived
    const sel = useSigningSelections(proxyPlan, accounts);

    // 5. Fee estimation
    const fee = useFeeEstimation(isRaw, methodHex, proxyPlan, sel.selections, signingAddress);

    // 6. Navigation
    const { t } = useTranslation('approval');
    const [showDetailsSheet, setShowDetailsSheet] = useState(false);
    const listed = !isRaw && listsCalls(description, request.decodedCall);
    const isUnread = !isRaw && request.callDecodeStatus !== 'ok';
    const decoded = useDecodeCallData(
        !isUnread && (listed || showDetailsSheet) ? methodHex || null : null,
        t('sign.innerCallsError'),
    );
    const { orderFacts } = request;
    const data = useMemo(
        () => (decoded.data && orderFacts ? withOrderFacts(decoded.data, orderFacts) : decoded.data),
        [decoded.data, orderFacts],
    );
    const calls = { ...decoded, data };
    // A request told by its calls alone is approved once they are on screen, never before.
    const callsUnread = listed && !calls.data;
    const [orderConfirmed, setOrderConfirmed] = useState(false);
    const isLimitOrder = isRaw
        ? canPlaceLimitOrder(rawData ?? '', isLedgerAccount)
        : calls.data !== null && placesLimitOrder(calls.data);
    const limitOrder = isLimitOrder ? { confirmed: orderConfirmed, onConfirm: setOrderConfirmed } : undefined;
    const nav = useWizardNavigation(
        proxyPlan,
        isRaw,
        sel.eligiblePureProxies,
        callsUnread ? undefined : request.callDecodeStatus,
    );

    const effectiveIsDevice = sel.effectiveIsDevice ?? isDeviceAccount;
    const ledgerErrorClassification = sel.ledgerErrorClassification ?? isLedgerAccount;

    // 7. Origin bar state + details sheet
    const [messageSetupOpen, setMessageSetupOpen] = useState(false);
    const kindLabel = APPROVAL_KIND_LABEL[request.kind] ?? request.kind;

    // Synchronous operation label from the persisted request, so the details
    // sheet header stays populated while `CallSummary` decodes or on decode error.
    const operationLabel = request.decodedCall
        ? formatCallLabel(
              request.decodedCall.callName
                  ? `${request.decodedCall.palletName}.${request.decodedCall.callName}`
                  : request.decodedCall.palletName,
          )
        : undefined;

    // The site numbered the call for the account it asked for: another signer takes its own number when it signs.
    const route = buildResolvePayload(request.id, proxyPlan, sel.selections);
    const ownNonce = !route.signatoryAddress && !route.delegateAddress;
    const routeKey = JSON.stringify([route.proxyFor, route.signatoryAddress, route.delegateAddress]);
    const readRoute = useRef('');
    const goNext = () => {
        readRoute.current = routeKey;
        nav.goNext();
    };
    // The last step signs the route that one went there with: another is read from the step before, as is one gone back from.
    useLayoutEffect(() => {
        if (nav.step !== WizardStep.CONFIRM) readRoute.current = '';
        else if (!nav.isDirect && readRoute.current !== routeKey) nav.goBack();
    }, [nav.isDirect, nav.step, routeKey]);
    const detailsRows = useMemo<DetailRowData[]>(() => {
        if (isRaw) return [];
        const req = (request.data as SignPayloadRequestData).request;
        const tipRao = BigInt(req.tip);
        const feeDisplay =
            fee.estimatedFee != null
                ? `${raoToTaoString(BigInt(fee.estimatedFee))} ${t('sign.detailsUnitTao')}`
                : t(fee.feeUnavailable ? 'sign.feeUnavailable' : 'sign.detailsEstimating');
        return [
            { label: t('sign.detailsEstimatedFee'), value: feeDisplay },
            { label: t('sign.detailsNetwork'), value: networkName },
            ...(ownNonce ? [{ label: t('sign.detailsNonce'), value: hexToDecimal(req.nonce) }] : []),
            { label: t('sign.detailsLifetime'), value: decodeEra(req.era) },
            {
                label: t('sign.detailsTip'),
                value: `${raoToTaoString(tipRao)} ${t('sign.detailsUnitTao')}`,
                danger: tipRao > 0n,
            },
        ];
    }, [isRaw, request, fee.estimatedFee, fee.feeUnavailable, ownNonce, networkName, t]);

    const detailsJson = useMemo<Record<string, unknown>>(() => {
        const data = isRaw
            ? (request.data as SignRawRequestData).request
            : (request.data as SignPayloadRequestData).request;
        try {
            return JSON.parse(safeJson(data)) as Record<string, unknown>;
        } catch (err) {
            debug('[SignRequest]', 'parse request data for JSON view', errDetail(err));
            return { raw: String(data) };
        }
    }, [isRaw, request]);

    // 8. Reject handler
    const handleReject = async () => {
        try {
            await sendMessage('reject_request', { requestId: request.id });
        } catch (err) {
            debug('[SignRequest]', 'reject_request failed', errDetail(err));
        }
        onDone();
    };

    // Signatory balance for StepConfirm
    const signatoryAddress =
        sel.selections.selectedSignatory?.address ?? sel.selections.selectedMultisigDelegateSignatory?.address ?? null;
    const signatoryBalanceRao = signatoryAddress ? (sel.signatoryBalances.get(signatoryAddress) ?? null) : null;

    return (
        <div class="sign-layout">
            {/* Origin bar — always visible on all steps */}
            <RequestOrigin
                origin={request.origin}
                networkName={networkName}
                onShowDetails={() => setShowDetailsSheet(true)}
            >
                <Badge variant="accent">{kindLabel}</Badge>
                {description.mevShield && <Badge variant="warning">MeV Shield</Badge>}
            </RequestOrigin>

            {isRaw &&
                isCryptoProfile(signingAccount?.cryptoType) &&
                !isPostQuantumProfile(signingAccount?.cryptoType) && (
                    <Button variant="secondary" onClick={() => setMessageSetupOpen(true)}>
                        {t('accounts:messageAuthority.title')}
                    </Button>
                )}
            <MessageAuthoritySheet
                address={messageSetupOpen ? signingAddress : null}
                onClose={() => setMessageSetupOpen(false)}
            />
            <WizardStepper steps={nav.steps} currentStep={nav.step} stepIndex={nav.stepIndex} onBack={nav.goBack} />

            {/* Step containers — CSS show/hide preserves state; direct flow merges Review into Confirm */}
            {!nav.isDirect && (
                <div
                    class={`wizard-step${nav.step !== WizardStep.REVIEW ? ' wizard-step--hidden' : ''}`}
                    hidden={nav.step !== WizardStep.REVIEW || undefined}
                    inert={nav.step !== WizardStep.REVIEW || undefined}
                >
                    <StepReview
                        request={request}
                        accounts={accounts}
                        proxyRelationships={proxyRelationships}
                        signingAddress={signingAddress}
                        description={description}
                        proxyPlan={proxyPlan}
                        isRaw={isRaw}
                        rawData={rawData}
                        limitOrder={limitOrder}
                        isBlocked={nav.isBlocked}
                        isPlanPending={nav.isPlanPending}
                        calls={calls}
                        showHeading
                        onNext={goNext}
                        onReject={handleReject}
                        onShowDetails={() => setShowDetailsSheet(true)}
                    />
                </div>
            )}

            {nav.hasSignAsStep && (
                <div
                    class={`wizard-step${nav.step !== WizardStep.SIGN_AS ? ' wizard-step--hidden' : ''}`}
                    hidden={nav.step !== WizardStep.SIGN_AS || undefined}
                    inert={nav.step !== WizardStep.SIGN_AS || undefined}
                >
                    <StepMethod
                        proxyPlan={proxyPlan!}
                        accounts={accounts}
                        selections={sel.selections}
                        onUpdateSelection={sel.updateSelection}
                        onSetMultisigSigningMode={sel.setMultisigSigningMode}
                        eligiblePureProxies={sel.eligiblePureProxies}
                        multisigEligibleSignatories={sel.multisigEligibleSignatories}
                        multisigPureProxies={sel.multisigPureProxies}
                        multisigOwnDelegates={sel.multisigOwnDelegates}
                        multisigProxies={sel.multisigProxies}
                        realDelegates={sel.realDelegates}
                        proxiedAccounts={sel.proxiedAccounts}
                        signatoryBalances={sel.signatoryBalances}
                        controllerBalanceRao={sel.controllerBalanceRao}
                        estimatedFee={fee.estimatedFee}
                        multisigDepositRao={fee.multisigDepositRao}
                        onNext={goNext}
                        onReject={handleReject}
                    />
                </div>
            )}

            <div
                class={`wizard-step${!nav.isDirect && nav.step !== WizardStep.CONFIRM ? ' wizard-step--hidden' : ''}`}
                hidden={(!nav.isDirect && nav.step !== WizardStep.CONFIRM) || undefined}
                inert={(!nav.isDirect && nav.step !== WizardStep.CONFIRM) || undefined}
            >
                <StepConfirm
                    request={request}
                    accounts={accounts}
                    signingAddress={signingAddress}
                    proxyPlan={proxyPlan}
                    selections={sel.selections}
                    isRaw={isRaw}
                    rawData={rawData}
                    limitOrder={limitOrder}
                    calls={calls}
                    effectiveIsDevice={effectiveIsDevice}
                    ledgerErrorClassification={ledgerErrorClassification}
                    userProxyFor={sel.userProxyFor}
                    autoLockMinutes={autoLockMinutes}
                    isLocked={isLocked}
                    passwordRememberedAt={passwordRememberedAt}
                    estimatedFee={fee.estimatedFee}
                    multisigDepositRao={fee.multisigDepositRao}
                    announcementDepositRao={fee.announcementDepositRao}
                    feeUnavailable={fee.feeUnavailable}
                    feeTooltipText={fee.feeTooltipText}
                    description={description}
                    signatoryBalanceRao={signatoryBalanceRao}
                    controllerBalanceRao={sel.controllerBalanceRao}
                    multisigBalanceRao={sel.multisigBalanceRao}
                    blockTimeSeconds={blockTimeSeconds}
                    genesisHash={genesisHash}
                    rpcEndpoint={rpcEndpoint}
                    onDone={onDone}
                    onReject={handleReject}
                    isShown={nav.isDirect || nav.step === WizardStep.CONFIRM}
                    directReviewSlot={
                        nav.isDirect || (proxyPlan?.kind === KIND.direct && !nav.isBlocked) ? (
                            <StepReview
                                request={request}
                                accounts={accounts}
                                proxyRelationships={proxyRelationships}
                                signingAddress={signingAddress}
                                description={description}
                                proxyPlan={proxyPlan}
                                isRaw={isRaw}
                                rawData={rawData}
                                limitOrder={limitOrder}
                                isBlocked={nav.isBlocked}
                                calls={calls}
                                hideFooter
                                showHeading
                                onNext={nav.goNext}
                                onReject={handleReject}
                                onShowDetails={() => setShowDetailsSheet(true)}
                            />
                        ) : undefined
                    }
                />
            </div>

            <OperationDetailsSheet
                open={showDetailsSheet}
                onClose={() => setShowDetailsSheet(false)}
                title={t('sign.detailsSheetTitle')}
                rows={detailsRows}
                jsonData={detailsJson}
                operationLabel={operationLabel}
                mevShield={description.mevShield}
                decodedCall={calls.data}
                decodedCallLoading={calls.loading}
                decodedCallError={isUnread || calls.error ? t('sign.detailsSheetDecodeError') : null}
                callDataHex={methodHex || null}
            />
        </div>
    );
}
