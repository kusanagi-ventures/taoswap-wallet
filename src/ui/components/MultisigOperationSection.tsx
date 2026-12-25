import { buildTransferQuoteFeeItems } from '../lib/transfer-quote-fee-items';
import type { PreparedTransferQuote } from '../../shared/messages';
import { useState, useEffect, useMemo, useRef } from 'preact/hooks';
import type { PendingMultisigOp, MultisigSigner, PureProxyHoldings, VaultAccountPublicInfo } from '../../shared/types';
import { isDeviceSigner, isLedger, isQrSigner, KIND } from '../../shared/types';
import { signerButtonVariant, signerButtonIcon } from '../lib/signer-ui';
import { sendMessage } from '../lib/api';
import { errorName } from '../lib/error-message';
import { walletState } from '../lib/store';
import { useTxOperationStatus } from '../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../lib/useQrSigningFlow';
import { hasCapability } from '../../domain/capabilities';
import { filterActionableOps } from '../../shared/multisig-utils';
import { getLinkedPureProxies, getLinkedRegularProxies, formatProxyBadge } from '../../domain/proxy';
import { truncateMiddle } from '../lib/format';
import { ROOT_SUBNET, UNKNOWN_CALL_DESCRIPTION, isPlausibleCallDataHex } from '../../shared/constants';
import { raoToTaoString } from '../../shared/utils';
import { formatCallLabel, humanizeCallDescription } from '../../shared/call-labels';
import {
    BUTTON_LABEL_SIGNING,
    BUTTON_LABEL_SIGN_LEDGER,
    BUTTON_LABEL_CONFIRM_VAULT,
    TX_WEIGHT_ERROR_MESSAGES,
} from '../../shared/tx-messages';
import { useDeviceError } from '../lib/useDeviceError';
import { catchDebug, debug, errDetail } from '../../shared/logger';
import { useDecodeCallData } from '../lib/useDecodeCallData';
import { i18n } from '../../i18n';
import { useTranslation } from '../../i18n/useTranslation';
import { resolveTranslation } from '../../i18n/resolve-translation';
import { AccountListItem, Badge, Button, CopyButton, GridSpinner, Input, Tooltip } from './ui';
import { InfoCircleIcon } from './icons';
import { PendingCard } from './PendingCard';
import { BottomSheet } from './BottomSheet';
import { AlertSheet } from './AlertSheet';
import { AuthConfirm, type AuthResult } from './AuthConfirm';
import { OperationDetailsSheet } from './OperationDetailsSheet';
import { DeviceErrorSheet } from './DeviceErrorSheet';
import { TxProgressInline } from './TxProgressInline';
import { QrSigningFlow } from './QrSigningFlow';
import { BalanceAlertSheet } from './BalanceAlertSheet';
import { useHoldingsGate } from './HoldingsGate';
import { SweptRestCallout } from './SweptRestCallout';
import { FeeBreakdown, InfoLabel } from './FeeBreakdown';
import { SignatoryPicker } from '../popup/components/SignatoryPicker';

export interface ExecuteResult {
    operation?: import('../../shared/types').TxOperationStatus;
    status: 'success' | 'error';
    kind?: 'execute' | 'cancel' | 'approve';
    txHash?: string;
    blockHash?: string;
    error?: string;
    innerError?: string;
    viaPureProxy?: boolean;
}

type ActionKind = 'approve' | 'execute' | 'cancel';

interface PendingActionState {
    kind: ActionKind;
    operation: PendingMultisigOp;
}

type FundingActionKind = 'approve' | 'execute';

type FundingRequestState<T> =
    | { status: 'idle' }
    | { status: 'loading'; requestKey: string }
    | { status: 'ready'; requestKey: string; value: T }
    | { status: 'unavailable'; requestKey: string }
    | { status: 'undecodable'; requestKey: string }
    | {
          status: 'error';
          requestKey: string;
          errorKey?: (typeof TX_WEIGHT_ERROR_MESSAGES)[keyof typeof TX_WEIGHT_ERROR_MESSAGES];
      };

type FundingGate = 'loading' | 'unavailable' | 'fee-error' | 'insufficient' | 'undecodable' | 'ready';

const FUNDING_REQUEST_IDLE: FundingRequestState<never> = { status: 'idle' };
const EMPTY_DISABLED_ADDRESSES: string[] = [];

function fundingRequestKey(
    kind: FundingActionKind,
    multisigAddress: string,
    signatoryAddress: string,
    operation: PendingMultisigOp,
    innerCallHex: string | null,
    genesisHash: string,
    rpcEndpoint: string,
): string {
    return JSON.stringify({
        kind,
        multisigAddress,
        signatoryAddress,
        callHash: operation.callHash,
        timepoint: operation.when,
        innerCallHex,
        genesisHash,
        rpcEndpoint,
    });
}

interface MultisigOperationSectionProps {
    multisigAddress: string;
    operations: PendingMultisigOp[];
    loading?: boolean;
    filterActionable?: boolean;
    onCountChange?: (count: number) => void;
    onExecuteResult: (result: ExecuteResult) => void;
    onProxyAddressesChange?: (addresses: Set<string>) => void;
    onRefresh?: () => void;
    /**
     * Notifies the parent while an action (approve/execute/cancel) is being
     * submitted or tracked, so the parent keeps this section mounted until the
     * result is delivered via onExecuteResult. Called only on value changes.
     */
    onActionInFlightChange?: (active: boolean) => void;
}

export const MULTISIG_OP_COPY = {
    get multisigOperationTitle() {
        return i18n.t('common:multisigOperationTitle');
    },
    get noPendingOps() {
        return i18n.t('common:multisigOp.noPendingOps');
    },
    get operationExecuted() {
        return i18n.t('common:multisigOp.operationExecuted');
    },
    get operationCancelled() {
        return i18n.t('common:multisigOp.operationCancelled');
    },
    get operationApproved() {
        return i18n.t('common:multisigOp.operationApproved');
    },
    get operationFailed() {
        return i18n.t('common:operationFailed');
    },
    get done() {
        return i18n.t('common:operationResult.doneLabel');
    },
    get executionFailed() {
        return i18n.t('common:multisigOp.executionFailed');
    },
    get badgeOperation() {
        return i18n.t('common:multisigOp.badgeOperation');
    },
    get signedPrefix() {
        return i18n.t('common:multisigOp.signedPrefix');
    },
    get unitTao() {
        return ROOT_SUBNET.tokenName;
    },
    get approveAction() {
        return i18n.t('common:multisigOp.approveAction');
    },
    get executeAction() {
        return i18n.t('common:multisigOp.executeAction');
    },
    get cancelAction() {
        return i18n.t('common:multisigOp.cancelAction');
    },
    get noCallDataHint() {
        return i18n.t('common:multisigOp.noCallDataHint');
    },
    get sheetTitleCancel() {
        return i18n.t('common:multisigOp.sheetTitleCancel');
    },
    get sheetTitleExecute() {
        return i18n.t('common:multisigOp.sheetTitleExecute');
    },
    get sheetTitleApprove() {
        return i18n.t('common:multisigOp.sheetTitleApprove');
    },
    get labelCallHash() {
        return i18n.t('common:callHash');
    },
    get ariaCopyCallHash() {
        return i18n.t('common:multisigOp.ariaCopyCallHash');
    },
    get labelCancellingAsDepositor() {
        return i18n.t('common:multisigOp.labelCancellingAsDepositor');
    },
    get labelSignerBalance() {
        return i18n.t('common:multisigOp.labelSignerBalance');
    },
    get labelTransactionFee() {
        return i18n.t('common:multisigOp.labelTransactionFee');
    },
    get labelDepositRefund() {
        return i18n.t('common:multisigOp.labelDepositRefund');
    },
    get callDataPrompt() {
        return i18n.t('common:multisigOp.callDataPrompt');
    },
    get labelCallDataHex() {
        return i18n.t('common:multisigOp.labelCallDataHex');
    },
    get placeholderCallData() {
        return '0x...';
    },
    get passwordPlaceholder() {
        return i18n.t('common:multisigOp.passwordPlaceholder');
    },
    get processingFallback() {
        return i18n.t('common:multisigOp.processingFallback');
    },
    get buttonExecuteSignLedger() {
        return i18n.t('common:multisigOp.buttonExecuteSignLedger');
    },
    get buttonExecuteSignVault() {
        return i18n.t('common:multisigOp.buttonExecuteSignVault');
    },
    get buttonExecuteSign() {
        return i18n.t('common:multisigOp.buttonExecuteSign');
    },
    get buttonApproveLedger() {
        return i18n.t('common:multisigOp.buttonApproveLedger');
    },
    get buttonApproveVault() {
        return i18n.t('common:multisigOp.buttonApproveVault');
    },
    get buttonApprove() {
        return i18n.t('common:multisigOp.buttonApprove');
    },
    get buttonCancel() {
        return i18n.t('common:multisigOp.buttonCancel');
    },
    get cancelAlertTitle() {
        return i18n.t('common:multisigOp.cancelAlertTitle');
    },
    get cancelAlertDesc() {
        return i18n.t('common:multisigOp.cancelAlertDesc');
    },
    get cancelAlertConfirm() {
        return i18n.t('common:multisigOp.cancelAlertConfirm');
    },
    get cancelAlertDismiss() {
        return i18n.t('common:multisigOp.cancelAlertDismiss');
    },
    get balanceAlertLabel() {
        return i18n.t('common:multisigOp.balanceAlertLabel');
    },
    balanceAlertInsufficient: (balance: string) => i18n.t('common:multisigOp.balanceAlertInsufficient', { balance }),
    get balanceAlertUnknown() {
        return 'unknown';
    },
    get balanceAlertZero() {
        return '0';
    },
    get feeEstimateFailedTitle() {
        return i18n.t('common:multisigOp.feeEstimateFailedTitle');
    },
    get feeEstimateFailedDesc() {
        return i18n.t('common:multisigOp.feeEstimateFailedDesc');
    },
    get executeFeeEstimateFailedTitle() {
        return i18n.t('common:multisigOp.executeFeeEstimateFailedTitle');
    },
    get executeFeeEstimateFailedDesc() {
        return i18n.t('common:multisigOp.executeFeeEstimateFailedDesc');
    },
    get executeFeeTooltip() {
        return i18n.t('common:multisigOp.executeFeeTooltip');
    },
    get provideCallData() {
        return i18n.t('common:multisigOp.provideCallData');
    },
    get saveCallDataFailed() {
        return i18n.t('common:multisigOp.saveCallDataFailed');
    },
    get buttonSaving() {
        return i18n.t('common:multisigOp.buttonSaving');
    },
    get buttonSave() {
        return i18n.t('common:save');
    },
    get saveCallDataPrompt() {
        return i18n.t('common:multisigOp.saveCallDataPrompt');
    },
    get cancelOperationBtn() {
        return i18n.t('common:multisigOp.cancelOperationBtn');
    },
    get callDataUnavailable() {
        return i18n.t('common:multisigOp.callDataUnavailable');
    },
    get initiatedBy() {
        return i18n.t('common:multisigOp.initiatedBy');
    },
    get pureProxy() {
        return i18n.t('common:multisigOp.pureProxy');
    },
    get proxy() {
        return i18n.t('common:multisigOp.proxy');
    },
};

function resolveCallLabel(op: PendingMultisigOp): string {
    if (op.callDataHex == null) return MULTISIG_OP_COPY.callDataUnavailable;
    const call = op.decodedProxyWrapper ? op.decodedProxyWrapper.innerCall : op.decodedCall;
    if (!call) return UNKNOWN_CALL_DESCRIPTION;
    const key = call.callName ? `${call.palletName}.${call.callName}` : call.palletName;
    return humanizeCallDescription(key);
}

/**
 * Canonical operation label for the details sheet header, in technical-plus-human
 * form: the inner (real) call for proxy-wrapped ops, otherwise the op's own call.
 * Always synchronous (derived from the pending op payload, not live decoding), so
 * the header stays populated while `CallSummary` decodes or when decoding fails.
 */
export function resolveInspectOperationLabel(op: PendingMultisigOp): string {
    if (op.callDataHex == null) return MULTISIG_OP_COPY.callDataUnavailable;
    const call = op.decodedProxyWrapper ? op.decodedProxyWrapper.innerCall : op.decodedCall;
    if (!call) return UNKNOWN_CALL_DESCRIPTION;
    return formatCallLabel(call.callName ? `${call.palletName}.${call.callName}` : call.palletName);
}

export function MultisigOperationSection({
    multisigAddress,
    operations,
    loading,
    filterActionable,
    onCountChange,
    onExecuteResult,
    onProxyAddressesChange,
    onRefresh,
    onActionInFlightChange,
}: MultisigOperationSectionProps) {
    const state = walletState.value;

    const multisigAccount = useMemo<VaultAccountPublicInfo | null>(
        () => state.accounts.find((a) => a.address === multisigAddress) ?? null,
        [state.accounts, multisigAddress],
    );

    const msigSigner =
        multisigAccount?.signer.kind === KIND.multisig ? (multisigAccount.signer as MultisigSigner) : null;
    const threshold = msigSigner?.threshold ?? 1;

    const labelMap = useMemo(() => new Map(state.accounts.map((a) => [a.address, a.label])), [state.accounts]);

    const signatoryAccounts = useMemo(
        () =>
            state.accounts.filter(
                (account) =>
                    hasCapability(account, 'can_be_multisig_signatory') &&
                    (msigSigner?.signatories ?? []).includes(account.address),
            ),
        [state.accounts, multisigAccount],
    );

    const pureProxyEntries = getLinkedPureProxies(multisigAddress, state.accounts, state.proxyRelationships ?? []);
    const regularProxyEntries = getLinkedRegularProxies(
        multisigAddress,
        state.accounts,
        state.proxyRelationships ?? [],
    );

    const { t: tc } = useTranslation('common');

    const [pendingAction, setPendingAction] = useState<PendingActionState | null>(null);
    const [inspectOp, setInspectOp] = useState<PendingMultisigOp | null>(null);
    const [selectedSignatory, setSelectedSignatory] = useState<string | null>(null);
    const [password, setPassword] = useState('');
    const [manualCallDataHex, setManualCallDataHex] = useState('');
    const [submittingAction, setSubmittingAction] = useState(false);
    const [showActionSheet, setShowActionSheet] = useState(true);
    const [cancelConfirmOp, setCancelConfirmOp] = useState<PendingMultisigOp | null>(null);
    const [activeOperationId, setActiveOperationId] = useState<string | null>(null);
    const [activeCallHash, setActiveCallHash] = useState<string | null>(null);
    const [activeActionKind, setActiveActionKind] = useState<ActionKind | null>(null);
    const [signatoryBalanceRao, setSignatoryBalanceRao] = useState<string | null | undefined>(undefined);
    const { error: actionError, errorCode: actionErrorCode, setDeviceError, clearDeviceError } = useDeviceError();
    const [callDataTarget, setCallDataTarget] = useState<PendingMultisigOp | null>(null);
    const [callDataInput, setCallDataInput] = useState('');
    const [callDataError, setCallDataError] = useState('');
    const [callDataSaving, setCallDataSaving] = useState(false);
    const [transferQuote, setTransferQuote] = useState<PreparedTransferQuote>();
    const [actionFeeRao, setActionFeeRao] = useState<string | null>(null);
    const [fundingBalanceState, setFundingBalanceState] = useState<FundingRequestState<string>>(FUNDING_REQUEST_IDLE);
    const [fundingFeeState, setFundingFeeState] = useState<FundingRequestState<string>>(FUNDING_REQUEST_IDLE);
    const [fundingFeeRetryNonce, setFundingFeeRetryNonce] = useState(0);
    const fundingBalanceKeyRef = useRef<string | null>(null);
    const fundingFeeKeyRef = useRef<string | null>(null);

    const fundingActionKind: FundingActionKind | null =
        pendingAction?.kind === 'approve' || pendingAction?.kind === 'execute' ? pendingAction.kind : null;
    const fundingCallDataHex =
        pendingAction?.kind === 'execute' ? (pendingAction.operation.callDataHex ?? manualCallDataHex.trim()) : null;
    const fundingBalanceKey =
        fundingActionKind && pendingAction && selectedSignatory
            ? fundingRequestKey(
                  fundingActionKind,
                  multisigAddress,
                  selectedSignatory,
                  pendingAction.operation,
                  null,
                  state.network.genesisHash,
                  state.network.rpcEndpoint,
              )
            : null;
    const fundingFeeKey =
        fundingActionKind &&
        pendingAction &&
        selectedSignatory &&
        (fundingActionKind === 'approve' || isPlausibleCallDataHex(fundingCallDataHex ?? ''))
            ? fundingRequestKey(
                  fundingActionKind,
                  multisigAddress,
                  selectedSignatory,
                  pendingAction.operation,
                  fundingCallDataHex,
                  state.network.genesisHash,
                  state.network.rpcEndpoint,
              )
            : null;

    const {
        data: inspectDecodedCall,
        loading: inspectDecodedLoading,
        error: inspectDecodedError,
    } = useDecodeCallData(inspectOp?.callDataHex ?? null, tc('callExplorer.errorDecode'));

    const manualHexTrimmed = manualCallDataHex.trim();
    const manualHexForDecode = isPlausibleCallDataHex(manualHexTrimmed) ? manualHexTrimmed : null;
    const approvedCallDataHex = pendingAction?.operation.callDataHex ?? manualHexForDecode;
    const { data: manualDecodedCall } = useDecodeCallData(manualHexForDecode, '');

    const inspectRows = useMemo(() => {
        if (!inspectOp) return [];
        return [
            {
                label: MULTISIG_OP_COPY.initiatedBy,
                value: labelMap.get(inspectOp.depositor) ?? truncateMiddle(inspectOp.depositor, 8, 6),
                copyValue: inspectOp.depositor,
                mono: true as const,
            },
        ];
    }, [inspectOp, labelMap]);

    const inspectOperationLabel = inspectOp ? resolveInspectOperationLabel(inspectOp) : undefined;

    const inspectProxyRealAddress = inspectOp?.decodedProxyWrapper?.realAddress ?? null;
    const inspectProxyEntry = inspectProxyRealAddress
        ? (pureProxyEntries.find((e) => e.account.address === inspectProxyRealAddress) ??
          regularProxyEntries.find((e) => e.account.address === inspectProxyRealAddress))
        : null;
    const inspectProxyBadge = inspectProxyEntry
        ? { proxyType: inspectProxyEntry.relationship.proxyType, delay: inspectProxyEntry.relationship.delay }
        : undefined;

    const inspectJson = useMemo<Record<string, unknown>>(() => {
        if (!inspectOp) return {};
        return {
            callHash: inspectOp.callHash,
            depositor: inspectOp.depositor,
            depositRao: inspectOp.depositRao,
            approvals: inspectOp.approvals,
            callDataHex: inspectOp.callDataHex ?? null,
            decodedCall: inspectOp.decodedCall ?? null,
        };
    }, [inspectOp]);

    const { status: opStatus } = useTxOperationStatus({
        operationId: activeOperationId ?? undefined,
        enabled: Boolean(activeOperationId),
    });

    const signatoryAccForQr = useMemo(
        () => (selectedSignatory ? state.accounts.find((a) => a.address === selectedSignatory) : null),
        [selectedSignatory, state.accounts],
    );
    const isQrSignerFlag = useMemo(
        () => (signatoryAccForQr ? isQrSigner(signatoryAccForQr) : false),
        [signatoryAccForQr],
    );
    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId: activeOperationId,
        phase: opStatus?.phase,
        isQrSigner: isQrSignerFlag,
    });

    const displayedOperations = useMemo(() => {
        if (!filterActionable) return operations;
        return filterActionableOps(
            operations,
            signatoryAccounts.map((a) => a.address),
            threshold,
        );
    }, [operations, filterActionable, signatoryAccounts, threshold]);

    const proxyAddressesWithPendingOps = useMemo(() => {
        const set = new Set<string>();
        for (const op of operations) {
            if (op.decodedProxyWrapper) {
                set.add(op.decodedProxyWrapper.realAddress);
            } else if (op.decodedAnnounceWrapper) {
                set.add(op.decodedAnnounceWrapper.realAddress);
            }
        }
        return set;
    }, [operations]);

    useEffect(() => {
        if (!loading) onCountChange?.(displayedOperations.length);
    }, [displayedOperations.length, loading]);

    // Only notify the parent when the CONTENT of the set changes. The memo above keys on
    // the `operations` array identity, so an identity-unstable prop (e.g. a `?? []`
    // fallback while pending ops haven't loaded) produces a fresh Set every render.
    // Calling the parent's setState with that fresh Set re-rendered the parent, which
    // re-created the prop, which re-created the Set — an infinite render loop that froze
    // the popup until Chrome killed it.
    const lastSentProxyAddressesRef = useRef<Set<string> | null>(null);
    useEffect(() => {
        const prev = lastSentProxyAddressesRef.current;
        const unchanged =
            prev !== null &&
            prev.size === proxyAddressesWithPendingOps.size &&
            [...proxyAddressesWithPendingOps].every((addr) => prev.has(addr));
        if (unchanged) return;
        lastSentProxyAddressesRef.current = proxyAddressesWithPendingOps;
        onProxyAddressesChange?.(proxyAddressesWithPendingOps);
    }, [proxyAddressesWithPendingOps]);

    // Report the in-flight window (submit call started -> tx op reached done/error)
    // only on value changes, so the parent's setState stays silent otherwise.
    const lastActionInFlightRef = useRef(false);
    useEffect(() => {
        const active = submittingAction || activeOperationId !== null;
        if (lastActionInFlightRef.current === active) return;
        lastActionInFlightRef.current = active;
        onActionInFlightChange?.(active);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [submittingAction, activeOperationId]);

    useEffect(() => {
        if (!activeOperationId || !opStatus) return;
        if (opStatus.phase === 'done') {
            setSubmittingAction(false);
            setPendingAction(null);
            if (activeActionKind === 'execute') {
                const result: ExecuteResult = {
                    status: 'success',
                    kind: 'execute',
                    txHash: opStatus.txHash,
                    blockHash: opStatus.blockHash,
                    innerError: opStatus.innerError,
                    viaPureProxy: opStatus.viaPureProxy,
                };
                onExecuteResult(result);
            } else if (activeActionKind === 'approve') {
                onExecuteResult({
                    status: 'success',
                    kind: 'approve',
                    txHash: opStatus.txHash,
                    blockHash: opStatus.blockHash,
                });
                onRefresh?.();
            } else {
                onExecuteResult({
                    status: 'success',
                    kind: 'cancel',
                    txHash: opStatus.txHash,
                    blockHash: opStatus.blockHash,
                });
            }
            setActiveOperationId(null);
            setActiveCallHash(null);
            setActiveActionKind(null);
            return;
        }
        if (opStatus.phase === 'error') {
            setSubmittingAction(false);
            const errorMsg = opStatus.error ?? MULTISIG_OP_COPY.executionFailed;
            if (activeActionKind === 'execute') {
                if (opStatus.txHash) {
                    setPendingAction(null);
                    const result: ExecuteResult = {
                        status: 'error',
                        operation: opStatus,
                        error: errorMsg,
                        txHash: opStatus.txHash,
                        blockHash: opStatus.blockHash,
                    };
                    onExecuteResult(result);
                } else {
                    const sigAcc = selectedSignatory
                        ? state.accounts.find((a) => a.address === selectedSignatory)
                        : null;
                    setShowActionSheet(false);
                    setDeviceError(errorMsg, sigAcc ? isLedger(sigAcc) : false);
                }
            } else if ((activeActionKind === 'cancel' || activeActionKind === 'approve') && opStatus.txHash) {
                setPendingAction(null);
                onExecuteResult({
                    status: 'error',
                    operation: opStatus,
                    kind: activeActionKind,
                    error: errorMsg,
                    txHash: opStatus.txHash,
                    blockHash: opStatus.blockHash,
                });
            } else {
                const sigAcc = selectedSignatory ? state.accounts.find((a) => a.address === selectedSignatory) : null;
                setShowActionSheet(false);
                setDeviceError(errorMsg, sigAcc ? isLedger(sigAcc) : false);
            }
            setActiveOperationId(null);
            setActiveCallHash(null);
            setActiveActionKind(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeOperationId, activeCallHash, activeActionKind, opStatus]);

    useEffect(() => {
        if (!pendingAction || !selectedSignatory || pendingAction.kind !== 'cancel') {
            setSignatoryBalanceRao(undefined);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [selectedSignatory] })
            .then((result) => {
                if (!cancelled) setSignatoryBalanceRao(result[selectedSignatory] ?? null);
            })
            .catch(
                catchDebug('[MultisigOp]', 'get_account_balances (signatory) failed', () => {
                    if (!cancelled) setSignatoryBalanceRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [selectedSignatory, pendingAction]);

    useEffect(() => {
        const requestKey = fundingBalanceKey;
        if (!requestKey || !selectedSignatory) {
            fundingBalanceKeyRef.current = null;
            setFundingBalanceState(FUNDING_REQUEST_IDLE);
            return;
        }
        fundingBalanceKeyRef.current = requestKey;
        setFundingBalanceState({ status: 'loading', requestKey });
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [selectedSignatory] })
            .then((result) => {
                if (cancelled || fundingBalanceKeyRef.current !== requestKey) return;
                const balanceRao = result[selectedSignatory];
                setFundingBalanceState(
                    balanceRao == null
                        ? { status: 'unavailable', requestKey }
                        : { status: 'ready', requestKey, value: balanceRao },
                );
            })
            .catch(
                catchDebug('[MultisigOp]', 'get_account_balances (funding signatory) failed', () => {
                    if (!cancelled && fundingBalanceKeyRef.current === requestKey) {
                        setFundingBalanceState({ status: 'unavailable', requestKey });
                    }
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [fundingBalanceKey, selectedSignatory]);

    useEffect(() => {
        if (!pendingAction || !selectedSignatory || pendingAction.kind !== 'cancel') {
            setActionFeeRao(null);
            return;
        }
        const op = pendingAction.operation;
        setActionFeeRao(null);
        let cancelled = false;
        sendMessage('estimate_multisig_action_fee', {
            multisigAddress,
            signatoryAddress: selectedSignatory,
            callHash: op.callHash,
            timepoint: op.when,
            kind: pendingAction.kind,
        })
            .then((r) => {
                if (!cancelled) setActionFeeRao(r.estimatedFeeRao);
            })
            .catch(
                catchDebug('[MultisigOp]', 'estimate_multisig_action_fee failed', () => {
                    if (!cancelled) setActionFeeRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [pendingAction, selectedSignatory]);

    useEffect(() => {
        const requestKey = fundingFeeKey;
        if (!requestKey || !selectedSignatory || !pendingAction || !fundingActionKind) {
            fundingFeeKeyRef.current = null;
            setFundingFeeState(FUNDING_REQUEST_IDLE);
            return;
        }
        fundingFeeKeyRef.current = requestKey;
        setTransferQuote(undefined);
        setFundingFeeState({ status: 'loading', requestKey });
        let cancelled = false;
        const isCurrent = () => !cancelled && fundingFeeKeyRef.current === requestKey;
        const enteredCallDataHex =
            fundingActionKind === 'execute' && !pendingAction.operation.callDataHex ? fundingCallDataHex : null;
        const decodable = enteredCallDataHex
            ? sendMessage('decode_call_data', { hex: enteredCallDataHex }).then(Boolean)
            : Promise.resolve(true);
        void decodable
            .then(async (canDecode) => {
                if (!isCurrent()) return;
                if (!canDecode) {
                    setFundingFeeState({ status: 'undecodable', requestKey });
                    return;
                }
                const result = await sendMessage('estimate_multisig_action_fee', {
                    multisigAddress,
                    signatoryAddress: selectedSignatory,
                    callHash: pendingAction.operation.callHash,
                    timepoint: pendingAction.operation.when,
                    kind: fundingActionKind,
                    ...(fundingActionKind === 'execute' && fundingCallDataHex
                        ? { innerCallHex: fundingCallDataHex }
                        : {}),
                });
                if (!isCurrent()) return;
                setTransferQuote(result.transferQuote);
                setFundingFeeState({ status: 'ready', requestKey, value: result.estimatedFeeRao });
            })
            .catch(
                catchDebug('[MultisigOp]', 'estimate multisig funding fee failed', (error) => {
                    if (isCurrent()) {
                        const errorKey = Object.values(TX_WEIGHT_ERROR_MESSAGES).find(
                            (key) => key === errorName(error),
                        );
                        setFundingFeeState({ status: 'error', requestKey, errorKey });
                    }
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [
        fundingFeeKey,
        selectedSignatory,
        pendingAction,
        fundingActionKind,
        fundingCallDataHex,
        fundingFeeRetryNonce,
        multisigAddress,
    ]);

    useEffect(() => {
        if (!pendingAction) {
            setSelectedSignatory(null);
            setPassword('');
            setManualCallDataHex('');
            setSignatoryBalanceRao(undefined);
            setActionFeeRao(null);
            return;
        }
        const initialSignatory =
            pendingAction.kind === 'cancel'
                ? (signatoryAccounts.find((account) => account.address === pendingAction.operation.depositor)
                      ?.address ?? null)
                : null;
        setSelectedSignatory(initialSignatory);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pendingAction]);

    const handleSelectSignatory = (address: string) => {
        setSelectedSignatory(address);
    };

    const clearSelectedSignatory = () => {
        fundingBalanceKeyRef.current = null;
        fundingFeeKeyRef.current = null;
        setFundingBalanceState(FUNDING_REQUEST_IDLE);
        setFundingFeeState(FUNDING_REQUEST_IDLE);
        setSelectedSignatory(null);
    };

    const fundingBalanceRao =
        fundingBalanceKey &&
        fundingBalanceState.status === 'ready' &&
        fundingBalanceState.requestKey === fundingBalanceKey
            ? fundingBalanceState.value
            : null;
    const fundingFeeRao =
        fundingFeeKey && fundingFeeState.status === 'ready' && fundingFeeState.requestKey === fundingFeeKey
            ? fundingFeeState.value
            : null;
    const fundingBalanceUnavailable =
        fundingBalanceKey !== null &&
        fundingBalanceState.status === 'unavailable' &&
        fundingBalanceState.requestKey === fundingBalanceKey;
    const fundingFeeError =
        fundingFeeKey !== null && fundingFeeState.status === 'error' && fundingFeeState.requestKey === fundingFeeKey;
    const fundingFeeErrorKey =
        fundingFeeError && fundingFeeState.status === 'error' ? fundingFeeState.errorKey : undefined;
    const fundingCallDataUndecodable =
        fundingFeeKey !== null &&
        fundingFeeState.status === 'undecodable' &&
        fundingFeeState.requestKey === fundingFeeKey;
    const fundingGate: FundingGate = (() => {
        if (!fundingBalanceKey || !fundingFeeKey) return 'loading';
        if (fundingFeeError) return 'fee-error';
        if (fundingCallDataUndecodable) return 'undecodable';
        if (fundingFeeRao === null) return 'loading';
        if (fundingBalanceUnavailable) return 'unavailable';
        if (fundingBalanceRao === null) return 'loading';
        return BigInt(fundingBalanceRao) < BigInt(fundingFeeRao) ? 'insufficient' : 'ready';
    })();
    const fundingSubmitBlocked = fundingActionKind !== null && fundingGate !== 'ready' && fundingGate !== 'undecodable';
    const displayedSignatoryBalanceRao = fundingActionKind ? fundingBalanceRao : signatoryBalanceRao;
    const displayedActionFeeRao = fundingActionKind ? fundingFeeRao : actionFeeRao;
    const fundingBalanceLoading =
        fundingBalanceKey !== null && !fundingBalanceUnavailable && fundingBalanceRao === null;
    const fundingFeeLoading =
        fundingFeeKey !== null && !fundingFeeError && !fundingCallDataUndecodable && fundingFeeRao === null;

    const holdingsGate = useHoldingsGate({ onCancel: () => setSubmittingAction(false) });

    const handleSubmitError = (submitErr: unknown) => {
        debug('[MultisigOperationSection]', 'submit multisig action failed', errDetail(submitErr));
        setSubmittingAction(false);
        const sigAcc = selectedSignatory ? state.accounts.find((a) => a.address === selectedSignatory) : null;
        setShowActionSheet(false);
        setDeviceError(submitErr, sigAcc ? isLedger(sigAcc) : false);
    };

    const handleSubmitAction = async (auth?: AuthResult) => {
        if (!pendingAction || fundingSubmitBlocked) return;
        const callDataHex = pendingAction.operation.callDataHex ?? manualCallDataHex.trim();
        if (pendingAction.kind === 'cancel' || !callDataHex) return submitAction(auth);
        setSubmittingAction(true);
        try {
            await holdingsGate.check({ callDataHex }, (givenUp) => void submitAction(auth, givenUp));
        } catch (err) {
            handleSubmitError(err);
        }
    };

    const submitAction = async (auth?: AuthResult, givenUp?: PureProxyHoldings[]) => {
        if (!pendingAction || !selectedSignatory || !multisigAccount) return;
        setSubmittingAction(true);
        const authPayload = {
            ...(auth?.password || password ? { password: auth?.password ?? password } : {}),
            ...(auth?.passkeyPrfOutput ? { passkeyPrfOutput: auth.passkeyPrfOutput } : {}),
        };
        try {
            let result: { operationId: string };
            if (pendingAction.kind === 'cancel') {
                result = await sendMessage('cancel_multisig_operation', {
                    multisigAddress: multisigAccount.address,
                    signatoryAddress: selectedSignatory,
                    callHash: pendingAction.operation.callHash,
                    timepoint: pendingAction.operation.when,
                    ...authPayload,
                });
            } else {
                const isFinalApproval = pendingAction.kind === 'execute';
                const callDataHex = pendingAction.operation.callDataHex ?? manualCallDataHex.trim();
                result = await sendMessage('approve_multisig_operation', {
                    transferQuote: isFinalApproval ? transferQuote : undefined,
                    multisigAddress: multisigAccount.address,
                    signatoryAddress: selectedSignatory,
                    callHash: pendingAction.operation.callHash,
                    timepoint: pendingAction.operation.when,
                    isFinalApproval,
                    ...(isFinalApproval ? { innerCallHex: callDataHex } : {}),
                    ...(isFinalApproval && givenUp?.length ? { givenUp } : {}),
                    ...authPayload,
                });
            }
            setActiveCallHash(pendingAction.operation.callHash);
            setActiveActionKind(pendingAction.kind);
            setActiveOperationId(result.operationId);
        } catch (submitErr) {
            handleSubmitError(submitErr);
        }
    };

    if (!multisigAccount) return null;

    if (filterActionable && displayedOperations.length === 0 && !loading && !activeOperationId && !actionError) {
        return null;
    }

    return (
        <>
            {loading && operations.length === 0 && (
                <div class="u-flex-center u-flex-col u-gap-3 u-py-4">
                    <GridSpinner size={24} color="var(--multisig)" />
                </div>
            )}
            {!filterActionable && !loading && displayedOperations.length === 0 && (
                <div class="result-subtitle u-p-4">{MULTISIG_OP_COPY.noPendingOps}</div>
            )}
            {displayedOperations.map((operation) => {
                const progress = `${operation.approvals.length}/${threshold}`;
                const executable = operation.approvals.length + 1 >= threshold;
                const canApprove = signatoryAccounts.some((account) => !operation.approvals.includes(account.address));
                const canCancel = signatoryAccounts.some((account) => account.address === operation.depositor);
                const hasCallData = operation.callDataHex != null;
                const allApproved = operation.approvals.length >= threshold;
                const hasLocalSignatory = signatoryAccounts.length > 0;
                const callLabel = resolveCallLabel(operation);
                const proxyAddress = operation.decodedProxyWrapper
                    ? operation.decodedProxyWrapper.realAddress
                    : operation.decodedAnnounceWrapper
                      ? operation.decodedAnnounceWrapper.realAddress
                      : null;
                const proxyEntry = proxyAddress
                    ? (pureProxyEntries.find((e) => e.account.address === proxyAddress) ??
                      regularProxyEntries.find((e) => e.account.address === proxyAddress))
                    : null;

                const proxyLabel = proxyEntry
                    ? pureProxyEntries.some((e) => e.account.address === proxyAddress)
                        ? MULTISIG_OP_COPY.pureProxy
                        : MULTISIG_OP_COPY.proxy
                    : proxyAddress
                      ? MULTISIG_OP_COPY.proxy
                      : null;

                const summaryAddresses: Array<{ label: string; address: string; displayName?: string }> = [
                    {
                        label: MULTISIG_OP_COPY.initiatedBy,
                        address: operation.depositor,
                        displayName: labelMap.get(operation.depositor),
                    },
                    ...(proxyAddress && proxyLabel
                        ? [{ label: proxyLabel, address: proxyAddress, displayName: labelMap.get(proxyAddress) }]
                        : []),
                ];

                const cardAddresses = [
                    ...(proxyAddress && proxyLabel
                        ? [{ label: proxyLabel, address: proxyAddress, displayName: labelMap.get(proxyAddress) }]
                        : []),
                    {
                        label: MULTISIG_OP_COPY.initiatedBy,
                        address: operation.depositor,
                        displayName: labelMap.get(operation.depositor),
                    },
                ];

                return (
                    <PendingCard
                        key={operation.callHash}
                        type="operation"
                        callLabel={callLabel}
                        summaryAddresses={summaryAddresses}
                        status={{
                            label: `${MULTISIG_OP_COPY.signedPrefix}${progress}`,
                            variant: allApproved ? 'success' : 'default',
                        }}
                        addresses={cardAddresses}
                        proxyBadge={
                            proxyEntry
                                ? formatProxyBadge(proxyEntry.relationship.proxyType, proxyEntry.relationship.delay)
                                : undefined
                        }
                        progress={{
                            filled: operation.approvals.length,
                            total: threshold,
                            signers: operation.approvals.map((addr) => ({
                                label: '',
                                address: addr,
                                displayName: labelMap.get(addr),
                            })),
                        }}
                        depositTao={`${raoToTaoString(BigInt(operation.depositRao))} ${MULTISIG_OP_COPY.unitTao}`}
                        callDataHex={operation.callDataHex ?? null}
                        announcedCallDataHex={operation.decodedAnnounceWrapper?.callDataHex ?? null}
                        callHash={operation.callHash}
                        onInspectCallData={operation.callDataHex ? () => setInspectOp(operation) : undefined}
                        onAddCallData={() => setCallDataTarget(operation)}
                    >
                        <div class="u-flex-col u-gap-2">
                            <div class="u-flex u-items-center u-gap-2 u-flex-wrap">
                                {canApprove && !executable && !allApproved && (
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        class="u-flex-1"
                                        onClick={() => setPendingAction({ kind: 'approve', operation })}
                                    >
                                        {MULTISIG_OP_COPY.approveAction}
                                    </Button>
                                )}
                                {canApprove && executable && !allApproved && (
                                    <>
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            class="u-flex-1"
                                            onClick={() => setPendingAction({ kind: 'approve', operation })}
                                        >
                                            {MULTISIG_OP_COPY.approveAction}
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="primary"
                                            class="u-flex-1"
                                            onClick={() => setPendingAction({ kind: 'execute', operation })}
                                        >
                                            {MULTISIG_OP_COPY.executeAction}
                                        </Button>
                                    </>
                                )}
                                {allApproved && hasLocalSignatory && (
                                    <Button
                                        size="sm"
                                        variant="primary"
                                        class="u-flex-1"
                                        onClick={() => setPendingAction({ kind: 'execute', operation })}
                                    >
                                        {MULTISIG_OP_COPY.executeAction}
                                    </Button>
                                )}
                                {canCancel && (
                                    <Button
                                        size="sm"
                                        variant="ghost-danger"
                                        class="u-flex-1"
                                        onClick={() => setCancelConfirmOp(operation)}
                                    >
                                        {MULTISIG_OP_COPY.cancelAction}
                                    </Button>
                                )}
                            </div>
                            {canApprove && executable && !hasCallData && !allApproved && (
                                <div class="u-text-xs u-color-3">{MULTISIG_OP_COPY.noCallDataHint}</div>
                            )}
                        </div>
                    </PendingCard>
                );
            })}

            <BottomSheet
                open={pendingAction !== null && showActionSheet}
                onClose={() => {
                    if (!submittingAction) setPendingAction(null);
                }}
                title={
                    pendingAction?.kind === 'cancel'
                        ? MULTISIG_OP_COPY.sheetTitleCancel
                        : pendingAction?.kind === 'execute'
                          ? MULTISIG_OP_COPY.sheetTitleExecute
                          : MULTISIG_OP_COPY.sheetTitleApprove
                }
            >
                {pendingAction && (
                    <div class="sheet-content">
                        <div class="u-flex-col u-gap-2 u-p-3 u-bg-3 u-r-sm">
                            <div class="u-flex u-items-center u-justify-between">
                                <span class="u-color-3 u-text-xs">{MULTISIG_OP_COPY.labelCallHash}</span>
                                <div class="u-flex u-items-center u-gap-1">
                                    <span class="account-address u-color-2">
                                        {truncateMiddle(pendingAction.operation.callHash, 8, 8)}
                                    </span>
                                    <CopyButton
                                        text={pendingAction.operation.callHash}
                                        ariaLabel={MULTISIG_OP_COPY.ariaCopyCallHash}
                                        size="sm"
                                    />
                                </div>
                            </div>
                            <div class="u-flex u-items-center u-justify-between">
                                <span class="u-color-3 u-text-xs u-uppercase u-role-medium">
                                    {MULTISIG_OP_COPY.badgeOperation}
                                </span>
                                <Badge variant="info">
                                    {manualDecodedCall && !pendingAction.operation.callDataHex
                                        ? humanizeCallDescription(
                                              `${manualDecodedCall.section}.${manualDecodedCall.method}`,
                                          )
                                        : resolveCallLabel(pendingAction.operation)}
                                </Badge>
                            </div>
                        </div>
                        {pendingAction.kind !== 'cancel' && (
                            <SweptRestCallout
                                sale={
                                    approvedCallDataHex
                                        ? { address: multisigAccount.address, callDataHex: approvedCallDataHex }
                                        : null
                                }
                            />
                        )}
                        {pendingAction.kind === 'cancel' ? (
                            <div>
                                <div class="u-text-xs u-color-3 u-mb-1">
                                    {MULTISIG_OP_COPY.labelCancellingAsDepositor}
                                </div>
                                {(() => {
                                    const depositorAccount = state.accounts.find(
                                        (a) => a.address === pendingAction.operation.depositor,
                                    );
                                    return depositorAccount ? (
                                        <AccountListItem
                                            account={depositorAccount}
                                            proxyRelationships={state.proxyRelationships}
                                            selected
                                        />
                                    ) : (
                                        <div class="account-address">
                                            {truncateMiddle(pendingAction.operation.depositor, 8, 6)}
                                        </div>
                                    );
                                })()}
                            </div>
                        ) : (
                            <div>
                                <div class="form-label">{tc('announcement.selectSignatory')}</div>
                                <SignatoryPicker
                                    multisigAccount={multisigAccount}
                                    allAccounts={state.accounts}
                                    proxyRelationships={state.proxyRelationships}
                                    selected={selectedSignatory}
                                    onSelect={submittingAction ? () => {} : handleSelectSignatory}
                                    disabledAddresses={
                                        pendingAction.kind === 'execute' &&
                                        pendingAction.operation.approvals.length >= (msigSigner?.threshold ?? 1)
                                            ? EMPTY_DISABLED_ADDRESSES
                                            : pendingAction.operation.approvals
                                    }
                                />
                            </div>
                        )}
                        {selectedSignatory && (
                            <FeeBreakdown
                                headerRow={{
                                    label: MULTISIG_OP_COPY.labelSignerBalance,
                                    value:
                                        displayedSignatoryBalanceRao != null
                                            ? `${raoToTaoString(BigInt(displayedSignatoryBalanceRao))} ${MULTISIG_OP_COPY.unitTao}`
                                            : undefined,
                                    loading: fundingActionKind ? fundingBalanceLoading : signatoryBalanceRao == null,
                                }}
                                items={[
                                    ...(transferQuote &&
                                    (pendingAction.kind === 'approve' || pendingAction.kind === 'execute')
                                        ? buildTransferQuoteFeeItems(transferQuote)
                                        : []),
                                    ...(displayedActionFeeRao
                                        ? [
                                              {
                                                  label:
                                                      pendingAction.kind === 'execute' ? (
                                                          <InfoLabel
                                                              text={MULTISIG_OP_COPY.labelTransactionFee}
                                                              tooltip={MULTISIG_OP_COPY.executeFeeTooltip}
                                                          />
                                                      ) : (
                                                          MULTISIG_OP_COPY.labelTransactionFee
                                                      ),
                                                  amountRao: displayedActionFeeRao,
                                                  type: 'fee' as const,
                                              },
                                          ]
                                        : []),
                                    ...(displayedActionFeeRao &&
                                    (pendingAction?.kind === 'cancel' || pendingAction?.kind === 'execute') &&
                                    pendingAction.operation.depositRao !== '0'
                                        ? [
                                              {
                                                  label: MULTISIG_OP_COPY.labelDepositRefund,
                                                  amountRao: pendingAction.operation.depositRao,
                                                  type: 'refund' as const,
                                                  paidBy: {
                                                      address: pendingAction.operation.depositor,
                                                      label: labelMap.get(pendingAction.operation.depositor),
                                                  },
                                              },
                                          ]
                                        : []),
                                ]}
                                loading={fundingActionKind ? fundingFeeLoading : !actionFeeRao}
                            />
                        )}
                        {pendingAction.kind === 'execute' && !pendingAction.operation.callDataHex && (
                            <div class="u-flex-col u-gap-1">
                                <span
                                    class="form-label"
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--sp-1)' }}
                                >
                                    {MULTISIG_OP_COPY.labelCallDataHex}
                                    <Tooltip text={MULTISIG_OP_COPY.callDataPrompt} position="top">
                                        <InfoCircleIcon size={14} color="var(--text-3)" />
                                    </Tooltip>
                                </span>
                                <Input
                                    placeholder={MULTISIG_OP_COPY.placeholderCallData}
                                    value={manualCallDataHex}
                                    onInput={(event: Event) =>
                                        setManualCallDataHex((event.target as HTMLInputElement).value)
                                    }
                                    inputClass="u-role-address"
                                    style={{ padding: 'var(--sp-2)', minHeight: 'unset' }}
                                />
                            </div>
                        )}
                        {selectedSignatory &&
                            state.accounts.find(
                                (account) =>
                                    account.address === selectedSignatory &&
                                    hasCapability(account, 'can_sign') &&
                                    !isDeviceSigner(account),
                            ) && (
                                <AuthConfirm
                                    onAuth={(auth) => void handleSubmitAction(auth)}
                                    password={password}
                                    onPasswordChange={setPassword}
                                    loading={submittingAction}
                                    disabled={fundingSubmitBlocked}
                                    placeholder={MULTISIG_OP_COPY.passwordPlaceholder}
                                />
                            )}
                        {submittingAction && !showQrFlow && <TxProgressInline txOperation={opStatus ?? null} />}
                        {showQrFlow && uosPayloadHex && activeOperationId && (
                            <QrSigningFlow
                                uosPayloadHex={uosPayloadHex}
                                requestId={activeOperationId}
                                onCancel={() => {
                                    dismissQrFlow();
                                    clearDeviceError();
                                    setSubmittingAction(false);
                                    setActiveOperationId(null);
                                }}
                                onBack={() => {
                                    dismissQrFlow();
                                    clearDeviceError();
                                    setSubmittingAction(false);
                                    setActiveOperationId(null);
                                }}
                                onRegeneratePayload={regeneratePayload}
                            />
                        )}
                        {(() => {
                            const signatoryAcc = selectedSignatory
                                ? state.accounts.find((a) => a.address === selectedSignatory)
                                : null;
                            const sigIsDevice = signatoryAcc && isDeviceSigner(signatoryAcc);
                            const sigIsLedger = signatoryAcc && isLedger(signatoryAcc);
                            return !showQrFlow ? (
                                <Button
                                    variant={
                                        pendingAction.kind === 'cancel'
                                            ? 'ghost-danger'
                                            : signatoryAcc
                                              ? signerButtonVariant(signatoryAcc)
                                              : 'primary'
                                    }
                                    fullWidth
                                    disabled={
                                        submittingAction ||
                                        !selectedSignatory ||
                                        (fundingActionKind
                                            ? fundingSubmitBlocked
                                            : signatoryBalanceRao === undefined ||
                                              signatoryBalanceRao === null ||
                                              signatoryBalanceRao === '0') ||
                                        (pendingAction.kind === 'execute' &&
                                            !pendingAction.operation.callDataHex &&
                                            !isPlausibleCallDataHex(manualCallDataHex.trim())) ||
                                        (!sigIsDevice && !password.trim())
                                    }
                                    onClick={() => void handleSubmitAction()}
                                >
                                    {signerButtonIcon(signatoryAcc)}
                                    {resolveTranslation(
                                        submittingAction
                                            ? sigIsDevice
                                                ? sigIsLedger
                                                    ? BUTTON_LABEL_SIGN_LEDGER
                                                    : signatoryAcc && isQrSigner(signatoryAcc)
                                                      ? BUTTON_LABEL_CONFIRM_VAULT
                                                      : BUTTON_LABEL_SIGNING
                                                : BUTTON_LABEL_SIGNING
                                            : pendingAction.kind === 'cancel'
                                              ? MULTISIG_OP_COPY.cancelOperationBtn
                                              : pendingAction.kind === 'execute'
                                                ? sigIsDevice
                                                    ? sigIsLedger
                                                        ? MULTISIG_OP_COPY.buttonExecuteSignLedger
                                                        : signatoryAcc && isQrSigner(signatoryAcc)
                                                          ? MULTISIG_OP_COPY.buttonExecuteSignVault
                                                          : MULTISIG_OP_COPY.buttonExecuteSign
                                                    : MULTISIG_OP_COPY.buttonExecuteSign
                                                : sigIsDevice
                                                  ? sigIsLedger
                                                      ? MULTISIG_OP_COPY.buttonApproveLedger
                                                      : signatoryAcc && isQrSigner(signatoryAcc)
                                                        ? MULTISIG_OP_COPY.buttonApproveVault
                                                        : MULTISIG_OP_COPY.buttonApprove
                                                  : MULTISIG_OP_COPY.buttonApprove,
                                    )}
                                </Button>
                            ) : null;
                        })()}
                        {!submittingAction && !showQrFlow && (
                            <Button fullWidth variant="secondary" onClick={() => setPendingAction(null)}>
                                {MULTISIG_OP_COPY.buttonCancel}
                            </Button>
                        )}
                    </div>
                )}
            </BottomSheet>

            {holdingsGate.sheet}

            <AlertSheet
                open={cancelConfirmOp !== null}
                onClose={() => setCancelConfirmOp(null)}
                tone="warning"
                title={MULTISIG_OP_COPY.cancelAlertTitle}
                description={MULTISIG_OP_COPY.cancelAlertDesc}
                actions={[
                    {
                        label: MULTISIG_OP_COPY.cancelAlertConfirm,
                        variant: 'ghost-danger',
                        onClick: () => {
                            const op = cancelConfirmOp;
                            setCancelConfirmOp(null);
                            if (op) setPendingAction({ kind: 'cancel', operation: op });
                        },
                    },
                    {
                        label: MULTISIG_OP_COPY.cancelAlertDismiss,
                        variant: 'secondary',
                        onClick: () => setCancelConfirmOp(null),
                    },
                ]}
            />

            {selectedSignatory && pendingAction && (!fundingActionKind || fundingFeeRao !== null) && (
                <BalanceAlertSheet
                    open={
                        fundingActionKind
                            ? fundingGate === 'unavailable' || fundingGate === 'insufficient'
                            : signatoryBalanceRao === null ||
                              (signatoryBalanceRao !== undefined && BigInt(signatoryBalanceRao) === 0n)
                    }
                    balanceRao={fundingActionKind ? fundingBalanceRao : (signatoryBalanceRao ?? null)}
                    requiredRao={fundingActionKind ? BigInt(fundingFeeRao!) : 1n}
                    accountLabel={MULTISIG_OP_COPY.balanceAlertLabel}
                    recipientAddress={selectedSignatory}
                    insufficientMessage={MULTISIG_OP_COPY.balanceAlertInsufficient(
                        fundingActionKind
                            ? fundingBalanceRao === null
                                ? MULTISIG_OP_COPY.balanceAlertUnknown
                                : raoToTaoString(BigInt(fundingBalanceRao))
                            : signatoryBalanceRao === null
                              ? MULTISIG_OP_COPY.balanceAlertUnknown
                              : MULTISIG_OP_COPY.balanceAlertZero,
                    )}
                    onBack={fundingActionKind ? clearSelectedSignatory : () => setSelectedSignatory(null)}
                />
            )}

            <AlertSheet
                open={fundingActionKind !== null && fundingFeeError}
                onClose={clearSelectedSignatory}
                tone="error"
                title={
                    fundingActionKind === 'execute'
                        ? MULTISIG_OP_COPY.executeFeeEstimateFailedTitle
                        : MULTISIG_OP_COPY.feeEstimateFailedTitle
                }
                description={
                    fundingFeeErrorKey
                        ? resolveTranslation(fundingFeeErrorKey)
                        : fundingActionKind === 'execute'
                          ? MULTISIG_OP_COPY.executeFeeEstimateFailedDesc
                          : MULTISIG_OP_COPY.feeEstimateFailedDesc
                }
                actions={[
                    ...(fundingFeeErrorKey === TX_WEIGHT_ERROR_MESSAGES.exceedsLimit
                        ? []
                        : [
                              {
                                  label: tc('tryAgain'),
                                  variant: 'primary' as const,
                                  onClick: () => {
                                      if (!fundingFeeKey) return;
                                      setFundingFeeState({ status: 'loading', requestKey: fundingFeeKey });
                                      setFundingFeeRetryNonce((nonce) => nonce + 1);
                                  },
                              },
                          ]),
                    {
                        label: tc('back'),
                        variant: 'secondary',
                        onClick: clearSelectedSignatory,
                    },
                ]}
            />

            <DeviceErrorSheet
                txOperation={opStatus}
                error={actionError}
                errorCode={actionErrorCode}
                isDevice={(() => {
                    const s = selectedSignatory ? state.accounts.find((a) => a.address === selectedSignatory) : null;
                    return !!(s && isDeviceSigner(s));
                })()}
                isLedger={(() => {
                    const s = selectedSignatory ? state.accounts.find((a) => a.address === selectedSignatory) : null;
                    return !!(s && isLedger(s));
                })()}
                onRetry={() => {
                    clearDeviceError();
                    setShowActionSheet(true);
                }}
                onDismiss={() => {
                    clearDeviceError();
                    setPendingAction(null);
                    setShowActionSheet(true);
                }}
                onClose={() => {
                    clearDeviceError();
                    setPendingAction(null);
                    setShowActionSheet(true);
                }}
            />

            <OperationDetailsSheet
                open={inspectOp !== null}
                onClose={() => setInspectOp(null)}
                title={tc('operationDetails.title')}
                rows={inspectRows}
                jsonData={inspectJson}
                operationLabel={inspectOperationLabel}
                proxyBadge={inspectProxyBadge}
                decodedCall={inspectDecodedCall}
                decodedCallLoading={inspectDecodedLoading}
                decodedCallError={inspectDecodedError}
                callDataHex={inspectOp?.callDataHex}
                callHash={inspectOp?.callHash}
            />
            <BottomSheet
                open={callDataTarget !== null}
                onClose={() => {
                    setCallDataTarget(null);
                    setCallDataInput('');
                    setCallDataError('');
                }}
                title={MULTISIG_OP_COPY.provideCallData}
                footer={
                    <div class="u-flex u-items-center u-gap-2">
                        <Button
                            variant="secondary"
                            class="u-flex-1"
                            onClick={() => {
                                setCallDataTarget(null);
                                setCallDataInput('');
                                setCallDataError('');
                            }}
                        >
                            {MULTISIG_OP_COPY.buttonCancel}
                        </Button>
                        <Button
                            class="u-flex-1"
                            disabled={!callDataInput.trim() || callDataSaving}
                            onClick={async () => {
                                setCallDataSaving(true);
                                setCallDataError('');
                                try {
                                    await sendMessage('cache_call_data', {
                                        multisigAddress: multisigAccount.address,
                                        callHash: callDataTarget!.callHash,
                                        callDataHex: callDataInput.trim(),
                                    });
                                    setCallDataTarget(null);
                                    setCallDataInput('');
                                } catch (err) {
                                    debug('[MultisigOp]', 'cache_call_data failed', errDetail(err));
                                    setCallDataError(
                                        err instanceof Error ? err.message : MULTISIG_OP_COPY.saveCallDataFailed,
                                    );
                                } finally {
                                    setCallDataSaving(false);
                                }
                            }}
                        >
                            {callDataSaving ? MULTISIG_OP_COPY.buttonSaving : MULTISIG_OP_COPY.buttonSave}
                        </Button>
                    </div>
                }
            >
                <div class="u-flex-col u-gap-3">
                    <p class="u-text-sm u-color-3">{MULTISIG_OP_COPY.saveCallDataPrompt}</p>
                    <Input
                        label={MULTISIG_OP_COPY.labelCallDataHex}
                        placeholder={MULTISIG_OP_COPY.placeholderCallData}
                        value={callDataInput}
                        onInput={(e: Event) => setCallDataInput((e.target as HTMLInputElement).value)}
                    />
                    {callDataError && <p class="u-text-xs u-color-danger">{callDataError}</p>}
                </div>
            </BottomSheet>
        </>
    );
}
