import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ApprovalRequestRecord, SignPayloadRequestData, VaultAccountPublicInfo } from '../../../../shared/types';
import { KIND, isTerminalTxOperationPhase } from '../../../../shared/types';
import type { ProxySigningPlan, ProxyForPayload } from '../../../../domain/proxy-signing-plan';
import { isRecoverableSignerMissingError } from '../../../../domain/proxy-signing-plan';
import { errorName, resolveUiErrorMessage } from '../../../lib/error-message';
import { useTranslation } from '../../../../i18n/useTranslation';
import { sendMessage } from '../../../lib/api';
import { requestPortfolioRefresh } from '../../../lib/store';
import { Button, Checkbox } from '../../../components/ui';
import { UnlockIcon, LedgerIcon, VaultIcon } from '../../../components/icons';
import { AuthConfirm, type AuthResult } from '../../../components/AuthConfirm';
import { FeeBreakdown, InfoLabel, type FeeLineItem } from '../../../components/FeeBreakdown';
import { DeviceErrorSheet } from '../../../components/DeviceErrorSheet';
import { TxProgressInline } from '../../../components/TxProgressInline';
import { QrSigningFlow } from '../../../components/QrSigningFlow';
import { useTxOperationStatus } from '../../../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../../../lib/useQrSigningFlow';
import { useDeviceError } from '../../../lib/useDeviceError';
import {
    APPROVAL_ERROR_MESSAGES,
    BUTTON_LABEL_SIGNING,
    BUTTON_LABEL_SIGN_LEDGER,
    BUTTON_LABEL_CONFIRM_VAULT,
} from '../../../../shared/tx-messages';
import type { DecodeResult } from '../../../lib/useDecodeCallData';
import type { LimitOrderConfirmation, TransactionDescription, WizardSelections } from './types';
import { formatDestroyedHoldings, formatLockedSales, formatSweptRests } from '../../../lib/format';
import { buildResolvePayload } from './buildResolvePayload';
import { TransactionCard } from './TransactionCard';
import { debug, errDetail } from '../../../../shared/logger';
import { resolveTranslation } from '../../../../i18n/resolve-translation';
import { SigningSummaryCards } from './SigningSummaryCards';
import { WarningCallout } from '../../../components/WarningCallout';
import { OperationResultScreen } from '../../../components/OperationResultScreen';
import { buildPostSignResult } from '../../../lib/result-builders';
import { waitBlocksAfterAnnouncement, blocksToSeconds, splitMinutesSeconds } from '../../../../shared/proxy-timelock';

type ApproveButtonVariant = 'danger' | 'ledger' | 'vault' | 'primary';

/**
 * Approve button styling. Raw/arbitrary message signing keeps the danger affordance
 * regardless of signer, since the wallet cannot verify what is being signed.
 */
export function getApproveButtonVariant(opts: {
    isRaw: boolean;
    hasLedgerError: boolean;
    isQrSigner: boolean;
}): ApproveButtonVariant {
    if (opts.isRaw) return 'danger';
    if (opts.hasLedgerError) return 'ledger';
    if (opts.isQrSigner) return 'vault';
    return 'primary';
}

function usePasswordRememberedCountdown(rememberedAt?: number, autoLockMinutes?: number): string | null {
    const [label, setLabel] = useState<string | null>(null);
    useEffect(() => {
        if (!rememberedAt || !autoLockMinutes) {
            setLabel(null);
            return;
        }
        const expiresAt = rememberedAt + autoLockMinutes * 60_000;
        let intervalId: ReturnType<typeof setInterval>;
        const update = () => {
            const remaining = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
            if (remaining <= 0) {
                setLabel(null);
                clearInterval(intervalId);
                return;
            }
            const m = Math.floor(remaining / 60);
            const s = remaining % 60;
            setLabel(m > 0 ? `${m} min ${s.toString().padStart(2, '0')} sec` : `${s} sec`);
        };
        update();
        intervalId = setInterval(update, 1000);
        return () => clearInterval(intervalId);
    }, [rememberedAt, autoLockMinutes]);
    return label;
}

interface StepConfirmProps {
    request: ApprovalRequestRecord;
    accounts: VaultAccountPublicInfo[];
    signingAddress: string;
    proxyPlan: ProxySigningPlan | null;
    selections: WizardSelections;
    isRaw: boolean;
    rawData?: string;
    limitOrder?: LimitOrderConfirmation;
    calls?: DecodeResult;
    effectiveIsDevice: boolean;
    /** Ledger-only: used for `setDeviceError` code classification. */
    ledgerErrorClassification: boolean;
    userProxyFor: ProxyForPayload | null;
    autoLockMinutes: number;
    isLocked: boolean;
    passwordRememberedAt?: number;
    estimatedFee: string | null;
    multisigDepositRao: string | null;
    announcementDepositRao: string | null;
    feeUnavailable: boolean;
    feeTooltipText: string;
    description: TransactionDescription;
    signatoryBalanceRao: string | null;
    controllerBalanceRao: string | null;
    multisigBalanceRao?: string | null;
    blockTimeSeconds: number;
    genesisHash: string;
    rpcEndpoint: string;
    onDone: () => void;
    onReject: () => void;
    directReviewSlot?: ComponentChildren;
    /** Left for another step, it stays in the page: nothing may be confirmed from it then. */
    isShown: boolean;
}

export function StepConfirm({
    request,
    accounts,
    signingAddress,
    proxyPlan,
    selections,
    isRaw,
    rawData,
    limitOrder,
    calls,
    effectiveIsDevice,
    ledgerErrorClassification,
    userProxyFor,
    autoLockMinutes,
    isLocked,
    passwordRememberedAt,
    directReviewSlot,
    isShown,
    estimatedFee,
    multisigDepositRao,
    announcementDepositRao,
    feeUnavailable,
    feeTooltipText,
    description,
    signatoryBalanceRao,
    controllerBalanceRao,
    multisigBalanceRao,
    blockTimeSeconds,
    genesisHash,
    rpcEndpoint,
    onDone,
    onReject,
}: StepConfirmProps) {
    const { t } = useTranslation('approval');
    const [password, setPassword] = useState('');
    const [rememberPassword, setRememberPassword] = useState(false);
    const [sessionExpired, setSessionExpired] = useState(false);
    useEffect(() => {
        if (isLocked) setPassword('');
    }, [isLocked]);
    const [loading, setLoading] = useState(false);
    const [postSignMessages, setPostSignMessages] = useState<string[]>([]);
    const [dismissOnlyError, setDismissOnlyError] = useState(false);
    const approveInProgressRef = useRef(false);

    const { error, errorCode, setDeviceError, clearDeviceError } = useDeviceError();
    const { status: txOperation } = useTxOperationStatus({
        requestId: effectiveIsDevice ? request.id : undefined,
        enabled: effectiveIsDevice,
    });

    const isQrSignerFlag = effectiveIsDevice && !ledgerErrorClassification;
    const qrSessionId = txOperation?.operationId ?? null;
    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload, resetForRetry } = useQrSigningFlow({
        operationId: effectiveIsDevice ? qrSessionId : null,
        phase: txOperation?.phase,
        isQrSigner: isQrSignerFlag,
    });

    const sessionCountdown = usePasswordRememberedCountdown(
        !isLocked && !sessionExpired ? passwordRememberedAt : undefined,
        autoLockMinutes,
    );
    const isRememberedActive = sessionCountdown !== null;
    const needsPassword = !effectiveIsDevice && (!isRememberedActive || sessionExpired);

    /** A route was asked for and nobody is there to take it: the account does not sign for itself instead. */
    const isRouteMissing =
        (selections.realDelegateEnabled && !selections.selectedRealDelegate) ||
        (selections.realDelegateEnabled &&
            selections.selectedMultisigDelegateEntry != null &&
            !selections.selectedMultisigDelegateSignatory) ||
        (selections.delegateForRealEnabled && !selections.selectedProxiedAccount) ||
        (selections.multisigSigningMode === 'delegate' && !selections.selectedMultisigDelegate) ||
        (selections.multisigSigningMode === 'pure_proxy' && !selections.selectedMultisigPureProxy) ||
        (selections.multisigSigningMode === 'proxy' && !selections.selectedMultisigProxy) ||
        proxyPlan?.kind === 'pure_incomplete' ||
        proxyPlan?.kind === 'multisig_incomplete';
    /** What the button waits for, a key and the Enter key wait for too. */
    const isHeld = isRouteMissing || Boolean(limitOrder && !limitOrder.confirmed);

    const handleApprove = async (auth?: AuthResult) => {
        if (isHeld) return;
        if (approveInProgressRef.current && isQrSignerFlag) {
            const isTerminal = !txOperation || isTerminalTxOperationPhase(txOperation.phase);
            if (isTerminal) {
                approveInProgressRef.current = false;
            } else {
                resetForRetry();
                setLoading(true);
                return;
            }
        }
        approveInProgressRef.current = true;
        setLoading(true);
        setDismissOnlyError(false);
        clearDeviceError();
        const effectivePassword = auth?.password ?? password;
        const effectivePasskey = auth?.passkeyPrfOutput;
        try {
            if (!effectiveIsDevice && !needsPassword && !effectivePasskey) {
                const freshState = await sendMessage('get_state');
                if (freshState.isLocked) {
                    setSessionExpired(true);
                    setLoading(false);
                    setDeviceError(t('sign.sessionExpired'), false);
                    return;
                }
            }

            const proxyFields = buildResolvePayload(request.id, proxyPlan, selections);
            const resolvePayload: Record<string, unknown> = {
                ...proxyFields,
                ...(effectivePasskey
                    ? { passkeyPrfOutput: effectivePasskey, rememberPassword }
                    : needsPassword
                      ? { password: effectivePassword, rememberPassword }
                      : {}),
            };

            const response = await sendMessage('approve_request', resolvePayload);
            if (response.status === 'approved') {
                requestPortfolioRefresh(signingAddress, { burst: true, force: true });
                const messages: string[] = [];
                const isMultisigPending =
                    ((proxyPlan?.kind === KIND.multisig || proxyPlan?.kind === 'pure_via_multisig') &&
                        selections.multisigSigningMode !== 'delegate' &&
                        proxyPlan.threshold > 1) ||
                    ((proxyPlan?.kind === 'real_with_delegates' || proxyPlan?.kind === 'regular_proxy_options') &&
                        selections.selectedMultisigDelegateEntry != null &&
                        selections.selectedMultisigDelegateEntry.threshold > 1);
                if (isMultisigPending) {
                    const threshold =
                        proxyPlan?.kind === 'real_with_delegates' || proxyPlan?.kind === 'regular_proxy_options'
                            ? selections.selectedMultisigDelegateEntry!.threshold
                            : (proxyPlan as { threshold: number }).threshold;
                    messages.push(t('sign.postSignMultisigMessage', { remaining: threshold - 1 }));
                }
                if (userProxyFor) {
                    const waitBlocks = waitBlocksAfterAnnouncement(userProxyFor.delay);
                    const totalSec = blocksToSeconds(waitBlocks, blockTimeSeconds);
                    const { min, sec } = splitMinutesSeconds(totalSec);
                    const duration = min === 0 ? `${sec} sec` : `${min} min ${sec} sec`;
                    messages.push(t('sign.postSignAnnounceMessage', { waitBlocks, duration }));
                }
                if (messages.length > 0) {
                    setPostSignMessages(messages);
                } else {
                    onDone();
                }
                return;
            }
            if (response.error === APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable) {
                approveInProgressRef.current = false;
                setDismissOnlyError(true);
                setDeviceError(t('terminal.requestFailedMessage'), false);
                return;
            }
            // Retry belongs to a request that can still be approved. A resolved one cannot, so its
            // sheet offers a way out instead of a retry that would only come back as already
            // resolved. Device errors worth retrying never land here: the backend keeps those
            // requests pending and throws, which the catch below handles.
            if (response.status !== 'pending') {
                approveInProgressRef.current = false;
                setDismissOnlyError(true);
            }
            const responseErrorMessage = resolveUiErrorMessage(response.error ?? t('terminal.requestFailedMessage'));
            setDeviceError(responseErrorMessage, effectiveIsDevice && ledgerErrorClassification);
        } catch (err) {
            debug('[StepConfirm]', 'approve_request failed', errDetail(err));
            approveInProgressRef.current = false;
            // A recoverable signer-missing error keeps the request alive, so the sheet offers the
            // ordinary way back: clearing it returns to the wizard, which by then shows the blocked
            // plan and the delegate to import. Classifying it as a device error would be wrong.
            const recoverable = isRecoverableSignerMissingError(errorName(err));
            setDeviceError(err, !recoverable && ledgerErrorClassification);
        } finally {
            setLoading(false);
        }
    };

    const isApproveDisabled = loading || isHeld || (needsPassword && !password);

    // Fee breakdown items (fix UX-3, UX-4, UX-9)
    const feeItems: FeeLineItem[] = [];
    if (feeUnavailable) {
        feeItems.push({ label: t('sign.feeUnavailable'), tone: 'warning', type: 'info' });
    }
    if (estimatedFee) {
        feeItems.push({
            label: <InfoLabel text={t('sign.estimatedFee')} tooltip={feeTooltipText} />,
            amountRao: estimatedFee,
            type: 'fee' as const,
        });
    }
    const tipRao = isRaw ? 0n : BigInt((request.data as SignPayloadRequestData).request.tip ?? 0);
    if (tipRao > 0n) {
        feeItems.push({
            label: t('sign.detailsTip'),
            amountRao: tipRao.toString(),
            tone: 'danger' as const,
            type: 'fee' as const,
        });
    }
    if (multisigDepositRao) {
        feeItems.push({
            label: <InfoLabel text={t('sign.depositMultisig')} tooltip={t('sign.depositMultisigTooltip')} />,
            amountRao: multisigDepositRao,
            type: 'deposit' as const,
        });
    }
    if (announcementDepositRao) {
        feeItems.push({
            label: <InfoLabel text={t('sign.depositAnnouncement')} tooltip={t('sign.depositAnnouncementTooltip')} />,
            amountRao: announcementDepositRao,
            type: 'deposit' as const,
        });
    }

    // Button label (fix S8)
    let buttonLabel: string;
    if (loading) {
        buttonLabel = effectiveIsDevice
            ? ledgerErrorClassification
                ? BUTTON_LABEL_SIGN_LEDGER
                : isQrSignerFlag
                  ? BUTTON_LABEL_CONFIRM_VAULT
                  : BUTTON_LABEL_SIGNING
            : BUTTON_LABEL_SIGNING;
    } else if (effectiveIsDevice) {
        if (ledgerErrorClassification) {
            buttonLabel = userProxyFor ? t('sign.buttonConfirmAnnounce') : t('sign.buttonConfirm');
        } else {
            buttonLabel = isQrSignerFlag
                ? userProxyFor
                    ? t('sign.buttonAnnounceVault')
                    : t('sign.buttonConfirmVault')
                : userProxyFor
                  ? t('sign.buttonAnnounce')
                  : t('sign.approve');
        }
    } else {
        buttonLabel = userProxyFor ? t('sign.buttonAnnounce') : t('sign.approve');
    }

    const isMultiStep = proxyPlan !== null && proxyPlan.kind !== 'direct';

    if (postSignMessages.length > 0) {
        return (
            <OperationResultScreen
                {...buildPostSignResult({
                    title: t('sign.postSignTitle'),
                    messages: postSignMessages,
                    network: { genesisHash, rpcEndpoint },
                    closeLabel: t('common:close'),
                    onClose: onDone,
                })}
            />
        );
    }

    return (
        <>
            <div class="wizard-step-scroll">
                <div class="wizard-step-body wizard-step-body--top">
                    {directReviewSlot}
                    {isMultiStep && (
                        <h2 class="u-text-base u-role-display wizard-step-heading">{t('sign.stepConfirmHeading')}</h2>
                    )}

                    {isMultiStep && (
                        <TransactionCard
                            description={description}
                            signingAddress={signingAddress}
                            accounts={accounts}
                            isRaw={isRaw}
                            rawData={rawData}
                            limitOrder={limitOrder}
                            calls={calls}
                            compact
                            decodedCall={request.decodedCall}
                        />
                    )}

                    {isMultiStep && (
                        <SigningSummaryCards
                            proxyPlan={proxyPlan}
                            selections={selections}
                            accounts={accounts}
                            signingAddress={signingAddress}
                            signatoryBalanceRao={signatoryBalanceRao}
                            controllerBalanceRao={controllerBalanceRao}
                            multisigBalanceRao={multisigBalanceRao}
                        />
                    )}

                    {isMultiStep && userProxyFor && (
                        <p class="u-text-xs u-color-3 u-text-center">{t('sign.confirmDescriptionAnnounce')}</p>
                    )}

                    <WarningCallout messages={formatLockedSales(request.lockedSales ?? [])} />

                    {request.destroyedHoldings && request.destroyedHoldings.length > 0 && (
                        <WarningCallout messages={request.destroyedHoldings.map(formatDestroyedHoldings)} />
                    )}

                    <WarningCallout messages={formatSweptRests(request.sweptRests ?? [])} />

                    {!isRaw && (feeItems.length > 0 || estimatedFee === null) ? (
                        <FeeBreakdown items={feeItems} loading={estimatedFee === null && !feeUnavailable} />
                    ) : null}

                    {needsPassword && (
                        <>
                            {isShown && (
                                <AuthConfirm
                                    onAuth={(auth) => void handleApprove(auth)}
                                    password={password}
                                    onPasswordChange={setPassword}
                                    loading={loading}
                                    disabled={isHeld}
                                    placeholder={t('sign.passwordPlaceholder')}
                                    passkeyButtonLabel={
                                        userProxyFor
                                            ? (method) => t('sign.confirmAnnounceWithPasskey', { method })
                                            : undefined
                                    }
                                />
                            )}
                            <div class="sign-remember-offset">
                                <Checkbox
                                    id="remember-password"
                                    checked={rememberPassword}
                                    onChange={setRememberPassword}
                                    label={t('sign.skipVerificationLabel', { min: Math.max(1, autoLockMinutes) })}
                                />
                            </div>
                        </>
                    )}

                    {!needsPassword && !effectiveIsDevice && sessionCountdown && (
                        <div class="sign-remembered-bar">
                            <UnlockIcon size={16} />
                            <span>
                                {t('sign.passwordRemembered')} <strong class="u-color-2">{sessionCountdown}</strong>
                            </span>
                        </div>
                    )}

                    {effectiveIsDevice && !error && !showQrFlow && !isQrSignerFlag && (
                        <TxProgressInline txOperation={txOperation ?? null} />
                    )}

                    {showQrFlow && uosPayloadHex && qrSessionId && (
                        <QrSigningFlow
                            uosPayloadHex={uosPayloadHex}
                            requestId={qrSessionId}
                            onCancel={() => {
                                dismissQrFlow();
                                clearDeviceError();
                                setLoading(false);
                            }}
                            onBack={() => {
                                dismissQrFlow();
                                clearDeviceError();
                                setLoading(false);
                            }}
                            onRegeneratePayload={regeneratePayload}
                        />
                    )}
                </div>
            </div>

            {!showQrFlow && (
                <>
                    <div class="wizard-step-footer approval-footer u-flex u-items-center u-gap-3">
                        <Button variant="secondary" fullWidth onClick={onReject}>
                            {t('sign.reject')}
                        </Button>
                        <Button
                            variant={getApproveButtonVariant({
                                isRaw,
                                hasLedgerError: Boolean(ledgerErrorClassification),
                                isQrSigner: isQrSignerFlag,
                            })}
                            fullWidth
                            disabled={isApproveDisabled}
                            onClick={() => void handleApprove()}
                        >
                            {ledgerErrorClassification ? (
                                <LedgerIcon size={16} />
                            ) : isQrSignerFlag ? (
                                <VaultIcon size={16} />
                            ) : null}
                            {resolveTranslation(buttonLabel)}
                        </Button>
                    </div>
                </>
            )}

            <DeviceErrorSheet
                error={error}
                errorCode={errorCode}
                fallbackTitle={
                    isQrSignerFlag
                        ? t('sign.errorTitleVault')
                        : ledgerErrorClassification
                          ? t('sign.errorTitleLedger')
                          : t('sign.errorTitleGeneric')
                }
                retryLabel={errorCode ? t('sign.retryLabel') : t('sign.tryAgainLabel')}
                dismissLabel={dismissOnlyError ? t('common:close') : t('sign.reject')}
                dismissVariant="ghost-danger"
                isDevice={effectiveIsDevice}
                isLedger={ledgerErrorClassification}
                dismissOnly={dismissOnlyError}
                onRetry={() => clearDeviceError()}
                onDismiss={() => (dismissOnlyError ? onDone() : void onReject())}
            />
        </>
    );
}
