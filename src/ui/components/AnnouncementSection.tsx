import { buildTransferQuoteFeeItems } from '../lib/transfer-quote-fee-items';
import type { PreparedTransferQuote } from '../../shared/messages';
import { useState, useEffect, useMemo, useRef, useCallback } from 'preact/hooks';
import type { PendingAnnouncement, PureProxyHoldings } from '../../shared/types';
import { isSoftware, isLedger, isDev, isPureProxy, isQrSigner, isDeviceSigner } from '../../shared/types';
import { sendMessage } from '../lib/api';
import { walletState } from '../lib/store';
import { useTxOperationStatus } from '../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../lib/useQrSigningFlow';
import { PendingAnnouncements } from './PendingAnnouncements';
import { TxProgressInline } from './TxProgressInline';
import { QrSigningFlow } from './QrSigningFlow';
import { AuthConfirm, type AuthResult } from './AuthConfirm';
import { BottomSheet } from './BottomSheet';
import { AlertSheet } from './AlertSheet';
import { useHoldingsGate } from './HoldingsGate';
import { SweptRestCallout } from './SweptRestCallout';
import { Button, AccountListItem, CopyButton, Badge } from './ui';
import { truncateMiddle } from '../lib/format';
import { DeviceErrorSheet } from './DeviceErrorSheet';
import { useDeviceError } from '../lib/useDeviceError';
import { humanizeCallDescription } from '../../shared/call-labels';
import {
    UNKNOWN_CALL_DESCRIPTION,
    POST_EXECUTE_SYNC_DELAY_MS,
    ANNOUNCEMENT_COUNTDOWN_MAX_RETRIES,
} from '../../shared/constants';
import { raoToTaoString } from '../../shared/utils';
import { BUTTON_LABEL_SIGNING, BUTTON_LABEL_SIGN_LEDGER, BUTTON_LABEL_CONFIRM_VAULT } from '../../shared/tx-messages';
import { FeeBreakdown } from './FeeBreakdown';
import { SignatoryPicker } from '../popup/components/SignatoryPicker';
import type { VaultAccountPublicInfo, ProxyRelationship } from '../../shared/types';
import { signerButtonIcon, signerButtonVariant } from '../lib/signer-ui';
import { catchDebug, debug, errDetail } from '../../shared/logger';
import { i18n } from '../../i18n';
import { resolveTranslation } from '../../i18n/resolve-translation';
import { remainingBlocksUntilExecutable } from '../../shared/proxy-timelock';
import {
    listSupportedCancellationActions,
    resolveSupportedAnnouncementActions,
    type SupportedAnnouncementActions,
} from '../../domain/announcement-actions';
import { accountAddressesEqual, findAccountByAddress } from '../../shared/identity';
import { awaitsOtherApprovals } from '../../shared/multisig-utils';

export interface AnnouncementOperationResult {
    operation?: import('../../shared/types').TxOperationStatus;
    status: 'success' | 'error';
    title: string;
    txHash: string;
    blockHash: string;
    error?: string;
    viaMevShield?: boolean;
    innerTxHash?: string;
}

interface AnnouncementSectionProps {
    accountAddress: string;
    cancelMode: 'direct' | 'multisig';
    multisigAddress?: string;
    signatoryAddress?: string | null;
    multisigAccount?: VaultAccountPublicInfo;
    allAccounts?: VaultAccountPublicInfo[];
    proxyRelationships?: ProxyRelationship[];
    announcementIds?: string[];
    initialCurrentBlock?: number | null;
    onResult: (result: AnnouncementOperationResult) => void;
    /** All those shown, and of them those an account of this wallet made. */
    onCountChange?: (count: number, own: number) => void;
    onActionInFlightChange?: (active: boolean) => void;
}

type CancellationAction = 'withdraw' | 'reject';
type PendingAction =
    { kind: 'execute'; id: string } | { kind: 'cancel'; id: string; action: CancellationAction | null };

function announcementMatchesAccount(announcement: PendingAnnouncement, accountAddress: string): boolean {
    return (
        accountAddressesEqual(announcement.realAddress, accountAddress) ||
        accountAddressesEqual(announcement.delegateAddress, accountAddress)
    );
}

function hasFilteredAnnouncements(
    vaultAnnouncements: readonly PendingAnnouncement[],
    accountAddress: string,
    announcementIds?: string[],
): boolean {
    if (announcementIds?.length) {
        return vaultAnnouncements.some((a) => announcementIds.includes(a.id));
    }
    return vaultAnnouncements.some((announcement) => announcementMatchesAccount(announcement, accountAddress));
}

/** Total cost the signer pays: action fee plus the optional MEV Shield wrapper fee. */
function computeTotalCostRao(actionFeeRao: string | null, wrapperFeeRao: string | null): bigint {
    try {
        return BigInt(actionFeeRao ?? '0') + BigInt(wrapperFeeRao ?? '0');
    } catch (err) {
        debug('[AnnouncementSection]', 'computeTotalCostRao parse failed', errDetail(err));
        return 0n;
    }
}

/** Whether the signer balance cannot cover the total estimated cost. Only meaningful once both are known. */
function isSignerBalanceInsufficient(
    balanceRao: string | null | undefined,
    actionFeeRao: string | null,
    totalCostRao: bigint,
): boolean {
    if (actionFeeRao == null || balanceRao == null) return false;
    try {
        return BigInt(balanceRao) < totalCostRao;
    } catch (err) {
        debug('[AnnouncementSection]', 'isSignerBalanceInsufficient parse failed', errDetail(err));
        return false;
    }
}

export function AnnouncementSection({
    accountAddress,
    cancelMode,
    signatoryAddress,
    multisigAccount,
    allAccounts,
    proxyRelationships,
    announcementIds,
    initialCurrentBlock,
    onResult,
    onCountChange,
    onActionInFlightChange,
}: AnnouncementSectionProps) {
    const [announcements, setAnnouncements] = useState<PendingAnnouncement[]>([]);
    const [currentBlock, setCurrentBlock] = useState<number | null>(initialCurrentBlock ?? null);
    const [loading, setLoading] = useState(() => !(announcementIds && initialCurrentBlock != null));
    const [activeOpId, setActiveOpId] = useState<string | null>(null);
    const { error, errorCode, setDeviceError, clearDeviceError } = useDeviceError();
    const [errorSignerIsDevice, setErrorSignerIsDevice] = useState(false);
    const [errorSignerIsLedger, setErrorSignerIsLedger] = useState(false);
    const [showAuthSheet, setShowAuthSheet] = useState(false);
    const [authPassword, setAuthPassword] = useState('');
    const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
    const [selectedExecutor, setSelectedExecutor] = useState<string | null>(null);
    const [ghostedIds, setGhostedIds] = useState<string[]>([]);
    const [refreshTrigger, setRefreshTrigger] = useState(0);
    const [lastActionKind, setLastActionKind] = useState<'execute' | CancellationAction | null>(null);
    /** The withdrawal sent is a first approval: its announcement stays until the other members approve. */
    const awaitsApprovalsRef = useRef(false);
    const [executorBalanceRao, setExecutorBalanceRao] = useState<string | null | undefined>(undefined);
    const [transferQuote, setTransferQuote] = useState<PreparedTransferQuote>();
    const [actionFeeRao, setActionFeeRao] = useState<string | null>(null);
    const [wrapperFeeRao, setWrapperFeeRao] = useState<string | null>(null);
    const [feeError, setFeeError] = useState(false);
    const [feeRetryNonce, setFeeRetryNonce] = useState(0);
    const [submittingAction, setSubmittingAction] = useState(false);
    const [selectedSignatory, setSelectedSignatory] = useState<string | null>(null);
    const countdownRetryCountRef = useRef(0);
    const countdownRetryTimerRef = useRef<number | null>(null);
    const countdownFiredRef = useRef(false);
    const lastRetryBlockRef = useRef<number | null>(null);
    const actionInFlightRef = useRef(false);

    const publishActionInFlight = useCallback(
        (active: boolean) => {
            if (actionInFlightRef.current === active) return;
            actionInFlightRef.current = active;
            onActionInFlightChange?.(active);
        },
        [onActionInFlightChange],
    );

    const handleCountdownReached = useCallback(() => {
        countdownFiredRef.current = true;
        countdownRetryCountRef.current = 0;
        setRefreshTrigger((t) => t + 1);
    }, []);

    const { status: txOperation } = useTxOperationStatus({
        operationId: activeOpId ?? undefined,
        enabled: Boolean(activeOpId),
    });

    const state = walletState.value;

    const signableAccounts = useMemo(
        () => state.accounts.filter((a) => isSoftware(a) || isLedger(a) || isQrSigner(a) || isDev(a)),
        [state.accounts],
    );

    const supportedActionsById = useMemo(
        () =>
            new Map<string, SupportedAnnouncementActions>(
                announcements.map((announcement) => [
                    announcement.id,
                    resolveSupportedAnnouncementActions(announcement, state.accounts),
                ]),
            ),
        [announcements, state.accounts],
    );

    const selectedWithdrawRoute =
        pendingAction?.kind === 'cancel' && pendingAction.action === 'withdraw'
            ? supportedActionsById.get(pendingAction.id)?.withdraw
            : null;
    const activeMultisigAccount =
        pendingAction?.kind === 'cancel'
            ? selectedWithdrawRoute?.route === 'multisig'
                ? state.accounts.find(
                      (account) =>
                          account.address === selectedWithdrawRoute.signerAddress && account.signer.kind === 'multisig',
                  )
                : undefined
            : cancelMode === 'multisig'
              ? multisigAccount
              : undefined;
    const activeMultisigSignatories =
        activeMultisigAccount?.signer.kind === 'multisig' ? activeMultisigAccount.signer.signatories : [];
    const hasSignatoryPicker = !!activeMultisigAccount;
    const activeSignerAccounts = pendingAction?.kind === 'cancel' ? state.accounts : (allAccounts ?? state.accounts);
    const selectedSignatoryAccount = selectedSignatory
        ? findAccountByAddress(activeSignerAccounts, selectedSignatory)
        : undefined;
    const defaultSignatoryAccount = signatoryAddress
        ? findAccountByAddress(activeSignerAccounts, signatoryAddress)
        : undefined;
    const selectedSignatoryIsActive =
        selectedSignatoryAccount !== undefined &&
        activeMultisigSignatories.some((address) => accountAddressesEqual(address, selectedSignatoryAccount.address));
    const defaultSignatoryIsActive =
        defaultSignatoryAccount !== undefined &&
        activeMultisigSignatories.some((address) => accountAddressesEqual(address, defaultSignatoryAccount.address));
    const effectiveSignatory = selectedSignatoryIsActive
        ? selectedSignatoryAccount.address
        : defaultSignatoryIsActive
          ? defaultSignatoryAccount.address
          : null;
    const pendingCancellationActions =
        pendingAction?.kind === 'cancel' ? supportedActionsById.get(pendingAction.id) : undefined;
    const pendingActionKind = pendingAction?.kind ?? null;
    const pendingActionId = pendingAction?.id ?? null;
    const pendingCancellationAction = pendingAction?.kind === 'cancel' ? pendingAction.action : null;
    const pendingWithdrawRoute = pendingCancellationActions?.withdraw?.route;
    const pendingWithdrawSignerAddress = pendingCancellationActions?.withdraw?.signerAddress;
    const pendingRejectSignerAddress = pendingCancellationActions?.reject?.signerAddress;
    const pendingAnnouncementDelegateAddress = pendingActionId
        ? announcements.find((announcement) => announcement.id === pendingActionId)?.delegateAddress
        : undefined;
    const requiresExecutorSelection = pendingActionKind === 'execute' && signableAccounts.length > 1;
    const requiresMultisigWithdrawSignatory =
        pendingActionKind === 'cancel' &&
        pendingCancellationAction === 'withdraw' &&
        pendingWithdrawRoute === 'multisig';
    const pendingSignerAddress =
        pendingActionKind === 'execute'
            ? requiresExecutorSelection && !selectedExecutor
                ? undefined
                : (selectedExecutor ??
                  (cancelMode === 'multisig' ? (effectiveSignatory ?? undefined) : undefined) ??
                  pendingAnnouncementDelegateAddress)
            : pendingCancellationAction === 'reject'
              ? pendingRejectSignerAddress
              : pendingCancellationAction === 'withdraw'
                ? requiresMultisigWithdrawSignatory
                    ? (effectiveSignatory ?? undefined)
                    : pendingWithdrawSignerAddress
                : undefined;
    const pendingFeeExecutorAddress =
        pendingActionKind === 'execute' || requiresMultisigWithdrawSignatory ? pendingSignerAddress : undefined;

    useEffect(() => {
        if (!activeMultisigAccount) return;
        const eligible = activeSignerAccounts.filter(
            (account) =>
                activeMultisigSignatories.some((address) => accountAddressesEqual(address, account.address)) &&
                !isPureProxy(account),
        );
        if (eligible.length === 1) setSelectedSignatory(eligible[0].address);
    }, [activeMultisigAccount?.address, activeSignerAccounts]);

    const qrSigningAddress = useMemo(() => {
        if (!pendingAction) return null;
        const announcement = announcements.find((item) => item.id === pendingAction.id);
        if (pendingAction.kind === 'execute') {
            if (selectedExecutor) return selectedExecutor;
            if (cancelMode === 'multisig' && effectiveSignatory) return effectiveSignatory;
            return announcement?.delegateAddress;
        }
        const actions = supportedActionsById.get(pendingAction.id);
        if (pendingAction.action === 'reject') return actions?.reject?.signerAddress ?? null;
        if (pendingAction.action !== 'withdraw' || !actions?.withdraw) return null;
        return actions.withdraw.route === 'multisig' ? effectiveSignatory : actions.withdraw.signerAddress;
    }, [pendingAction, selectedExecutor, effectiveSignatory, cancelMode, announcements, supportedActionsById]);
    const isQrSignerFlag = useMemo(() => {
        if (!qrSigningAddress) return false;
        const acct = state.accounts.find((a) => a.address === qrSigningAddress);
        return acct ? isQrSigner(acct) : false;
    }, [qrSigningAddress, state.accounts]);
    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId: activeOpId,
        phase: txOperation?.phase,
        isQrSigner: isQrSignerFlag,
        signingTarget: txOperation?.signingTarget,
    });

    const labelMap = useMemo(() => {
        const labels = new Map(state.accounts.map((account) => [account.address, account.label]));
        for (const announcement of announcements) {
            for (const address of [announcement.realAddress, announcement.delegateAddress]) {
                const account = findAccountByAddress(state.accounts, address);
                if (account) labels.set(address, account.label);
            }
        }
        return labels;
    }, [state.accounts, announcements]);

    const dismissResult = () => {
        clearDeviceError();
        setLastActionKind(null);
    };

    const dismissSheet = () => {
        setShowAuthSheet(false);
        setAuthPassword('');
        setPendingAction(null);
        setSelectedSignatory(null);
    };

    useEffect(() => {
        if (announcementIds && refreshTrigger === 0 && initialCurrentBlock != null) {
            setCurrentBlock(initialCurrentBlock);
        } else if (initialCurrentBlock != null && currentBlock === null) {
            setCurrentBlock(initialCurrentBlock);
        }
    }, [announcementIds, refreshTrigger, initialCurrentBlock, currentBlock]);

    useEffect(() => {
        if (submittingAction || activeOpId || error) return;
        const all = state.pendingAnnouncements ?? [];
        if (announcementIds) {
            setAnnouncements(all.filter((a) => announcementIds.includes(a.id)));
        } else {
            setAnnouncements(all.filter((announcement) => announcementMatchesAccount(announcement, accountAddress)));
        }
    }, [state.pendingAnnouncements, accountAddress, announcementIds, submittingAction, activeOpId, error]);

    useEffect(() => {
        if (announcementIds && refreshTrigger === 0 && initialCurrentBlock != null) {
            setLoading(false);
            return;
        }

        let cancelled = false;
        const vaultAnns = walletState.value.pendingAnnouncements ?? [];
        if (!hasFilteredAnnouncements(vaultAnns, accountAddress, announcementIds)) {
            setLoading(true);
        }

        void sendMessage('refresh_announcements', { accountAddress })
            .then((r) => {
                if (cancelled) return;
                if (r.removedIds?.length) setGhostedIds((prev) => [...prev, ...r.removedIds]);
                setCurrentBlock(r.currentBlock ?? null);
                return sendMessage('get_state');
            })
            .then((s) => {
                if (cancelled || !s) return;
                walletState.value = s;
            })
            .catch(catchDebug('[AnnouncementSection]', 'refresh_announcements or get_state failed'))
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [accountAddress, refreshTrigger, announcementIds, initialCurrentBlock]);

    useEffect(() => {
        if (currentBlock === null) return;

        const hasPendingAtZero = announcements.some(
            (ann) =>
                ann.status === 'pending' &&
                (countdownFiredRef.current ||
                    remainingBlocksUntilExecutable(ann.announcedAtBlock, ann.delay, currentBlock) <= 0),
        );

        if (!hasPendingAtZero) {
            countdownRetryCountRef.current = 0;
            countdownFiredRef.current = false;
            lastRetryBlockRef.current = null;
            if (countdownRetryTimerRef.current !== null) {
                window.clearTimeout(countdownRetryTimerRef.current);
                countdownRetryTimerRef.current = null;
            }
            return;
        }

        // The chain advanced since our last poll: real progress is being made toward
        // executability, so refresh the retry budget and keep confirming until the
        // backend flips the announcement to 'ready'. The cap only stops polling when the
        // chain is genuinely stalled (no new blocks between retries).
        if (lastRetryBlockRef.current !== null && currentBlock > lastRetryBlockRef.current) {
            countdownRetryCountRef.current = 0;
        }

        if (
            countdownRetryCountRef.current >= ANNOUNCEMENT_COUNTDOWN_MAX_RETRIES ||
            countdownRetryTimerRef.current !== null
        )
            return;

        countdownRetryTimerRef.current = window.setTimeout(() => {
            countdownRetryTimerRef.current = null;
            countdownRetryCountRef.current += 1;
            lastRetryBlockRef.current = currentBlock;
            setRefreshTrigger((t) => t + 1);
        }, state.blockTimeSeconds * 1000);
    }, [announcements, currentBlock, state.blockTimeSeconds, refreshTrigger]);

    useEffect(() => {
        return () => {
            if (countdownRetryTimerRef.current !== null) {
                window.clearTimeout(countdownRetryTimerRef.current);
            }
        };
    }, []);

    const ownCount = announcements.filter((a) => findAccountByAddress(state.accounts, a.delegateAddress)).length;
    useEffect(() => {
        onCountChange?.(announcements.length, ownCount);
    }, [announcements.length, ownCount]);

    useEffect(() => {
        if (ghostedIds.length === 0) return;
        const timer = setTimeout(() => setGhostedIds([]), 3000);
        return () => clearTimeout(timer);
    }, [ghostedIds]);

    useEffect(() => {
        if (!pendingActionKind || (pendingActionKind === 'cancel' && !pendingCancellationAction)) {
            setExecutorBalanceRao(undefined);
            return;
        }
        setExecutorBalanceRao(undefined);
        if (!pendingSignerAddress) return;
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [pendingSignerAddress] })
            .then((result) => {
                if (!cancelled) setExecutorBalanceRao(result[pendingSignerAddress] ?? null);
            })
            .catch(
                catchDebug('[AnnouncementSection]', 'get_account_balances (executor) failed', () => {
                    if (!cancelled) setExecutorBalanceRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [pendingActionKind, pendingActionId, pendingCancellationAction, pendingSignerAddress]);

    useEffect(() => {
        if (!pendingActionKind || !pendingActionId || (pendingActionKind === 'cancel' && !pendingCancellationAction)) {
            setActionFeeRao(null);
            setWrapperFeeRao(null);
            setFeeError(false);
            return;
        }
        setTransferQuote(undefined);
        setActionFeeRao(null);
        setWrapperFeeRao(null);
        setFeeError(false);
        let cancelled = false;
        if ((requiresExecutorSelection || requiresMultisigWithdrawSignatory) && !pendingSignerAddress) return;
        const requestAccountAddress =
            pendingActionKind === 'cancel'
                ? pendingCancellationAction === 'reject'
                    ? (pendingRejectSignerAddress ?? accountAddress)
                    : (pendingWithdrawSignerAddress ?? accountAddress)
                : accountAddress;
        sendMessage('estimate_execute_announcement_fee', {
            accountAddress: requestAccountAddress,
            announcementId: pendingActionId,
            executorAddress: pendingFeeExecutorAddress,
            kind:
                pendingActionKind === 'execute'
                    ? 'execute'
                    : pendingCancellationAction === 'reject'
                      ? 'reject'
                      : 'cancel',
        })
            .then((r) => {
                if (cancelled) return;
                setTransferQuote(r.transferQuote);
                setActionFeeRao(r.estimatedFeeRao);
                setWrapperFeeRao(r.estimatedWrapperFeeRao ?? null);
            })
            .catch(
                catchDebug('[AnnouncementSection]', 'estimate_execute_announcement_fee failed', () => {
                    if (cancelled) return;
                    setActionFeeRao(null);
                    setWrapperFeeRao(null);
                    setFeeError(true);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [
        pendingActionKind,
        pendingActionId,
        pendingCancellationAction,
        pendingSignerAddress,
        pendingFeeExecutorAddress,
        pendingWithdrawSignerAddress,
        pendingRejectSignerAddress,
        requiresExecutorSelection,
        requiresMultisigWithdrawSignatory,
        feeRetryNonce,
        accountAddress,
    ]);

    useEffect(() => {
        if (!txOperation || !activeOpId) return;
        if (txOperation.phase === 'done') {
            setSubmittingAction(false);
            publishActionInFlight(false);
            dismissSheet();
            setActiveOpId(null);
            const hash = txOperation.txHash ?? '';
            const blockHash = txOperation.blockHash ?? '';
            const title =
                lastActionKind === 'reject'
                    ? i18n.t('common:announcement.successReject')
                    : lastActionKind === 'withdraw'
                      ? awaitsApprovalsRef.current
                          ? i18n.t('accounts:multisig.initiate.resultTitle')
                          : i18n.t('common:announcement.successCancel')
                      : i18n.t('common:announcement.successExecute');
            if (hash) {
                onResult({
                    status: 'success',
                    title,
                    txHash: hash,
                    blockHash,
                    viaMevShield: txOperation.viaMevShield,
                    innerTxHash: txOperation.innerTxHash,
                });
            } else {
                setRefreshTrigger((prev) => prev + 1);
            }
            if (lastActionKind === 'execute' && accountAddress) {
                setTimeout(async () => {
                    try {
                        await sendMessage('sync_pure_proxy_delegates', { pureAddresses: [accountAddress] });
                        const s = await sendMessage('get_state');
                        walletState.value = s;
                    } catch (err) {
                        debug('[AnnouncementSection]', 'post-execute Pure Proxy sync failed', errDetail(err));
                    }
                }, POST_EXECUTE_SYNC_DELAY_MS);
            }
        }
        if (txOperation.phase === 'error') {
            setSubmittingAction(false);
            publishActionInFlight(false);
            setActiveOpId(null);
            const opError = txOperation.error ?? i18n.t('common:announcement.operationFailed');
            const txHash = txOperation.txHash ?? '';
            const blockHash = txOperation.blockHash ?? '';
            if (txHash) {
                dismissSheet();
                const title =
                    lastActionKind === 'reject'
                        ? i18n.t('common:announcement.failedReject')
                        : lastActionKind === 'withdraw'
                          ? i18n.t('common:announcement.failedCancel')
                          : i18n.t('common:announcement.failedExecute');
                onResult({
                    status: 'error',
                    title,
                    txHash,
                    blockHash,
                    innerTxHash: txOperation.innerTxHash,
                    error: opError,
                    operation: txOperation,
                });
            } else {
                setShowAuthSheet(false);
                setAuthPassword('');
                const isLedgerKind = txOperation.signerKind === 'ledger';
                setErrorSignerIsDevice(txOperation.signerKind === 'ledger' || txOperation.signerKind === 'qr_signer');
                setErrorSignerIsLedger(isLedgerKind);
                setDeviceError(opError, isLedgerKind);
            }
        }
    }, [txOperation?.phase, activeOpId]);

    const resolveSigner = (action: PendingAction): string | undefined => {
        if (action.kind === 'execute') {
            if (selectedExecutor) return selectedExecutor;
            if (cancelMode === 'multisig' && effectiveSignatory) return effectiveSignatory;
            return announcements.find((a) => a.id === action.id)?.delegateAddress;
        }
        const actions = supportedActionsById.get(action.id);
        if (action.action === 'reject') return actions?.reject?.signerAddress;
        if (action.action !== 'withdraw' || !actions?.withdraw) return undefined;
        return actions.withdraw.route === 'multisig'
            ? (effectiveSignatory ?? undefined)
            : actions.withdraw.signerAddress;
    };

    const handleSyncError = (err: unknown) => {
        setSubmittingAction(false);
        publishActionInFlight(false);
        setShowAuthSheet(false);
        setAuthPassword('');
        const signerAddr = pendingAction ? resolveSigner(pendingAction) : undefined;
        const signerAcct = signerAddr ? state.accounts.find((a) => a.address === signerAddr) : null;
        setErrorSignerIsDevice(signerAcct ? isDeviceSigner(signerAcct) : false);
        setErrorSignerIsLedger(signerAcct ? isLedger(signerAcct) : false);
        setDeviceError(err, signerAcct ? isLedger(signerAcct) : false);
    };

    const holdingsGate = useHoldingsGate({
        onCancel: () => {
            setSubmittingAction(false);
            publishActionInFlight(false);
        },
    });

    const doExecute = async (id: string, password?: string, passkeyPrfOutput?: string) => {
        const ann = announcements.find((a) => a.id === id);
        if (!ann) {
            setSubmittingAction(false);
            publishActionInFlight(false);
            dismissSheet();
            return;
        }
        try {
            await holdingsGate.check(
                { callDataHex: ann.callDataHex },
                (givenUp) => void executeAnnounced(ann, givenUp, password, passkeyPrfOutput),
            );
        } catch (err) {
            debug('[AnnouncementSection]', 'read what the call would lose failed', errDetail(err));
            handleSyncError(err);
        }
    };

    const executeAnnounced = async (
        ann: PendingAnnouncement,
        givenUp: PureProxyHoldings[],
        password?: string,
        passkeyPrfOutput?: string,
    ) => {
        try {
            const result = await sendMessage('execute_announcement', {
                transferQuote,
                accountAddress,
                announcementId: ann.id,
                ...(givenUp.length > 0 ? { givenUp } : {}),
                ...(ann.multisigAddress && effectiveSignatory ? { signatoryAddress: effectiveSignatory } : {}),
                ...(selectedExecutor ? { executorAddress: selectedExecutor } : {}),
                ...(password ? { password } : {}),
                ...(passkeyPrfOutput ? { passkeyPrfOutput } : {}),
            });
            setActiveOpId(result.operationId);
        } catch (err) {
            debug('[AnnouncementSection]', 'execute_announcement failed', errDetail(err));
            handleSyncError(err);
        }
    };

    const doCancel = async (id: string, action: CancellationAction, password?: string, passkeyPrfOutput?: string) => {
        const ann = announcements.find((a) => a.id === id);
        if (!ann) {
            setSubmittingAction(false);
            publishActionInFlight(false);
            dismissSheet();
            return;
        }
        try {
            let result;
            const actions = supportedActionsById.get(id);
            awaitsApprovalsRef.current = action === 'withdraw' && awaitsOtherApprovals(activeMultisigAccount);
            if (action === 'reject') {
                if (!actions?.reject) throw new Error('Direct announcement rejection is unavailable.');
                result = await sendMessage('reject_announcement', {
                    accountAddress: actions.reject.signerAddress,
                    announcementId: id,
                    ...(password ? { password } : {}),
                    ...(passkeyPrfOutput ? { passkeyPrfOutput } : {}),
                });
            } else if (actions?.withdraw?.route === 'multisig' && effectiveSignatory) {
                result = await sendMessage('cancel_announcement_multisig', {
                    multisigAddress: actions.withdraw.signerAddress,
                    pureProxyAddress: ann.realAddress,
                    announcementId: id,
                    signatoryAddress: effectiveSignatory,
                    ...(password ? { password } : {}),
                    ...(passkeyPrfOutput ? { passkeyPrfOutput } : {}),
                });
            } else if (actions?.withdraw?.route === 'direct') {
                result = await sendMessage('cancel_announcement', {
                    accountAddress: actions.withdraw.signerAddress,
                    announcementId: id,
                    ...(password ? { password } : {}),
                    ...(passkeyPrfOutput ? { passkeyPrfOutput } : {}),
                });
            } else {
                throw new Error('Announcement withdrawal is unavailable.');
            }
            setActiveOpId(result.operationId);
        } catch (err) {
            debug('[AnnouncementSection]', `${action}_announcement failed`, errDetail(err));
            handleSyncError(err);
        }
    };

    const handleExecute = (id: string) => {
        dismissResult();
        setLastActionKind('execute');
        setSelectedExecutor(signableAccounts.length === 1 ? signableAccounts[0].address : null);
        setPendingAction({ kind: 'execute', id });
        setShowAuthSheet(true);
    };

    const handleCancel = (id: string) => {
        dismissResult();
        const supportedActions = supportedActionsById.get(id);
        if (!supportedActions) return;
        const actions = listSupportedCancellationActions(supportedActions);
        if (actions.length === 0) return;
        const action = actions.length === 1 ? actions[0] : null;
        setLastActionKind(action);
        setPendingAction({ kind: 'cancel', id, action });
        setShowAuthSheet(true);
    };

    const handleSubmitAction = (auth?: AuthResult) => {
        if (!pendingAction || submittingAction) return;
        const { kind, id } = pendingAction;
        const pw = auth?.password || authPassword || undefined;
        const bio = auth?.passkeyPrfOutput;
        publishActionInFlight(true);
        setSubmittingAction(true);
        if (kind === 'execute') {
            void doExecute(id, pw, bio);
        } else if (pendingAction.action) {
            void doCancel(id, pendingAction.action, pw, bio);
        }
    };

    if (!announcements.length && !loading && ghostedIds.length === 0 && !activeOpId && !error) return null;

    return (
        <>
            {ghostedIds.length > 0 && (
                <div class="announcement-ghost-label">{i18n.t('common:announcement.ghostLabel')}</div>
            )}

            <PendingAnnouncements
                announcements={announcements}
                currentBlock={currentBlock}
                blockTimeSeconds={state.blockTimeSeconds}
                onExecute={handleExecute}
                onCancel={handleCancel}
                canCancel={(announcement) =>
                    listSupportedCancellationActions(
                        supportedActionsById.get(announcement.id) ?? { withdraw: null, reject: null },
                    ).length > 0
                }
                loading={loading}
                labelMap={labelMap}
                getRealAddressLabel={(ann) => {
                    const acct = findAccountByAddress(state.accounts, ann.realAddress);
                    return acct && isPureProxy(acct)
                        ? i18n.t('common:multisigOp.pureProxy')
                        : i18n.t('common:multisigOp.proxy');
                }}
                onCallDataSaved={() => setRefreshTrigger((t) => t + 1)}
                onCountdownReached={handleCountdownReached}
            />

            <BottomSheet
                open={showAuthSheet}
                onClose={() => {
                    if (!submittingAction) dismissSheet();
                }}
                title={
                    pendingAction?.kind === 'execute'
                        ? i18n.t('common:announcement.executeTitle')
                        : i18n.t('common:announcement.cancelTitle')
                }
            >
                {pendingAction &&
                    (() => {
                        const ann = announcements.find((a) => a.id === pendingAction.id);
                        if (pendingAction.kind === 'cancel' && pendingAction.action === null) {
                            const actions = supportedActionsById.get(pendingAction.id);
                            return (
                                <div class="sheet-content">
                                    {actions?.withdraw && (
                                        <Button
                                            fullWidth
                                            variant="secondary"
                                            onClick={() => {
                                                setLastActionKind('withdraw');
                                                setPendingAction({ ...pendingAction, action: 'withdraw' });
                                            }}
                                        >
                                            {i18n.t('common:announcement.withdrawAsDelegate')}
                                        </Button>
                                    )}
                                    {actions?.reject && (
                                        <Button
                                            fullWidth
                                            variant="ghost-danger"
                                            onClick={() => {
                                                setLastActionKind('reject');
                                                setPendingAction({ ...pendingAction, action: 'reject' });
                                            }}
                                        >
                                            {i18n.t('common:announcement.rejectAsOwner')}
                                        </Button>
                                    )}
                                    <Button fullWidth variant="secondary" onClick={dismissSheet}>
                                        {i18n.t('common:cancel')}
                                    </Button>
                                </div>
                            );
                        }
                        const showExecutorPicker = pendingAction.kind === 'execute' && signableAccounts.length > 1;
                        const signerAddr =
                            showExecutorPicker && !selectedExecutor ? undefined : resolveSigner(pendingAction);
                        const signerAcct = signerAddr ? state.accounts.find((a) => a.address === signerAddr) : null;
                        const sigIsLedger = signerAcct ? isLedger(signerAcct) : false;
                        const sigIsQr = signerAcct ? isQrSigner(signerAcct) : false;
                        const sigIsDevice = signerAcct ? isDeviceSigner(signerAcct) : false;
                        const totalCostRao = computeTotalCostRao(actionFeeRao, wrapperFeeRao);
                        const insufficientBalance = isSignerBalanceInsufficient(
                            executorBalanceRao,
                            actionFeeRao,
                            totalCostRao,
                        );
                        const showCancelSignatoryPicker =
                            pendingAction.kind === 'cancel' &&
                            pendingAction.action === 'withdraw' &&
                            supportedActionsById.get(pendingAction.id)?.withdraw?.route === 'multisig' &&
                            hasSignatoryPicker &&
                            !effectiveSignatory;

                        return (
                            <div class="sheet-content">
                                {ann && (
                                    <div class="u-flex-col u-gap-2 u-p-3 u-bg-3 u-r-sm">
                                        <div class="u-flex u-items-center u-justify-between">
                                            <span class="u-color-3 u-text-xs">{i18n.t('common:callHash')}</span>
                                            <div class="u-flex u-items-center u-gap-1">
                                                <span class="account-address u-color-2">
                                                    {truncateMiddle(ann.callHash, 8, 8)}
                                                </span>
                                                <CopyButton
                                                    text={ann.callHash}
                                                    ariaLabel={i18n.t('common:multisigOp.ariaCopyCallHash')}
                                                    size="sm"
                                                />
                                            </div>
                                        </div>
                                        <div class="u-flex u-items-center u-justify-between">
                                            <span class="u-color-3 u-text-xs u-uppercase">
                                                {i18n.t('common:announcement.announcementLabel')}
                                            </span>
                                            <Badge variant="info">
                                                {humanizeCallDescription(ann.description) || UNKNOWN_CALL_DESCRIPTION}
                                            </Badge>
                                        </div>
                                    </div>
                                )}
                                {ann?.callDataHex && pendingAction.kind === 'execute' && (
                                    <SweptRestCallout
                                        sale={{ address: ann.realAddress, callDataHex: ann.callDataHex }}
                                    />
                                )}
                                {showCancelSignatoryPicker && activeMultisigAccount ? (
                                    <>
                                        <div class="form-label">{i18n.t('common:announcement.selectSignatory')}</div>
                                        <SignatoryPicker
                                            multisigAccount={activeMultisigAccount}
                                            allAccounts={activeSignerAccounts}
                                            proxyRelationships={proxyRelationships ?? state.proxyRelationships}
                                            selected={selectedSignatory}
                                            onSelect={setSelectedSignatory}
                                        />
                                    </>
                                ) : showExecutorPicker ? (
                                    <div class="u-flex-col u-gap-2">
                                        {signableAccounts.map((a) => (
                                            <AccountListItem
                                                key={a.address}
                                                account={a}
                                                proxyRelationships={state.proxyRelationships}
                                                selected={selectedExecutor === a.address}
                                                onClick={() => setSelectedExecutor(a.address)}
                                                disabled={submittingAction}
                                            />
                                        ))}
                                    </div>
                                ) : (
                                    signerAcct && (
                                        <AccountListItem
                                            account={signerAcct}
                                            proxyRelationships={state.proxyRelationships}
                                            selected
                                        />
                                    )
                                )}
                                {signerAcct && (
                                    <>
                                        {pendingAction.kind === 'cancel' && (
                                            <div class="u-flex u-items-center u-justify-between">
                                                <span class="u-color-3 u-text-xs">
                                                    {i18n.t('common:announcement.feePayer')}
                                                </span>
                                                <span>{signerAcct.label}</span>
                                            </div>
                                        )}
                                        {pendingAction.kind === 'cancel' && pendingAction.action === 'reject' && (
                                            <p class="u-color-3 u-text-xs">
                                                {i18n.t('common:announcement.rejectDepositNotice')}
                                            </p>
                                        )}
                                        <FeeBreakdown
                                            headerRow={{
                                                label: i18n.t('common:announcement.signerBalanceLabel'),
                                                value:
                                                    executorBalanceRao != null
                                                        ? `${raoToTaoString(BigInt(executorBalanceRao))} TAO`
                                                        : undefined,
                                                loading: executorBalanceRao == null,
                                                danger: insufficientBalance,
                                            }}
                                            items={[
                                                ...(transferQuote && pendingAction.kind === 'execute'
                                                    ? buildTransferQuoteFeeItems(transferQuote)
                                                    : []),
                                                ...(actionFeeRao
                                                    ? [
                                                          {
                                                              label: i18n.t('common:announcement.actionFee'),
                                                              amountRao: actionFeeRao,
                                                              type: 'fee' as const,
                                                          },
                                                      ]
                                                    : []),
                                                ...(wrapperFeeRao
                                                    ? [
                                                          {
                                                              label: i18n.t('staking:confirm.mevShieldFee'),
                                                              amountRao: wrapperFeeRao,
                                                              type: 'fee' as const,
                                                              tooltip: i18n.t('common:fee.mevShieldWrapper'),
                                                          },
                                                      ]
                                                    : []),
                                            ]}
                                            loading={!actionFeeRao && !feeError}
                                        />
                                        {!sigIsDevice && (
                                            <AuthConfirm
                                                onAuth={handleSubmitAction}
                                                password={authPassword}
                                                onPasswordChange={(v) => setAuthPassword(v)}
                                                loading={submittingAction}
                                                disabled={insufficientBalance || actionFeeRao == null}
                                                placeholder={i18n.t('common:announcement.passwordPlaceholder')}
                                            />
                                        )}
                                    </>
                                )}
                                {submittingAction && !showQrFlow && (
                                    <TxProgressInline txOperation={txOperation ?? null} />
                                )}
                                {showQrFlow && uosPayloadHex && activeOpId && (
                                    <QrSigningFlow
                                        uosPayloadHex={uosPayloadHex}
                                        requestId={activeOpId}
                                        onCancel={() => {
                                            dismissQrFlow();
                                            clearDeviceError();
                                            setSubmittingAction(false);
                                            setActiveOpId(null);
                                            publishActionInFlight(false);
                                        }}
                                        onBack={() => {
                                            dismissQrFlow();
                                            clearDeviceError();
                                            setSubmittingAction(false);
                                            setActiveOpId(null);
                                            publishActionInFlight(false);
                                        }}
                                        onRegeneratePayload={regeneratePayload}
                                    />
                                )}
                                {!showQrFlow && (
                                    <Button
                                        variant={
                                            pendingAction.kind === 'cancel'
                                                ? 'ghost-danger'
                                                : signerAcct
                                                  ? signerButtonVariant(signerAcct)
                                                  : 'primary'
                                        }
                                        fullWidth
                                        disabled={
                                            submittingAction ||
                                            !signerAcct ||
                                            actionFeeRao == null ||
                                            executorBalanceRao == null ||
                                            executorBalanceRao === '0' ||
                                            insufficientBalance ||
                                            (!sigIsDevice && !authPassword.trim())
                                        }
                                        onClick={() => handleSubmitAction()}
                                    >
                                        {signerButtonIcon(signerAcct)}
                                        {resolveTranslation(
                                            submittingAction
                                                ? sigIsLedger
                                                    ? BUTTON_LABEL_SIGN_LEDGER
                                                    : sigIsQr
                                                      ? BUTTON_LABEL_CONFIRM_VAULT
                                                      : BUTTON_LABEL_SIGNING
                                                : pendingAction.kind === 'cancel'
                                                  ? pendingAction.action === 'reject'
                                                      ? i18n.t('common:announcement.rejectAnnouncementLabel')
                                                      : i18n.t('common:announcement.withdrawAnnouncementLabel')
                                                  : sigIsLedger
                                                    ? i18n.t('common:announcement.executeSignLedgerLabel')
                                                    : sigIsQr
                                                      ? i18n.t('common:announcement.executeSignVaultLabel')
                                                      : i18n.t('common:announcement.executeSignLabel'),
                                        )}
                                    </Button>
                                )}
                                {!submittingAction && !showQrFlow && (
                                    <Button fullWidth variant="secondary" onClick={dismissSheet}>
                                        {i18n.t('common:cancel')}
                                    </Button>
                                )}
                            </div>
                        );
                    })()}
            </BottomSheet>

            <DeviceErrorSheet
                txOperation={txOperation}
                error={error}
                errorCode={errorCode}
                isDevice={errorSignerIsDevice}
                isLedger={errorSignerIsLedger}
                onRetry={() => {
                    clearDeviceError();
                    setShowAuthSheet(true);
                }}
                onDismiss={() => {
                    clearDeviceError();
                    setLastActionKind(null);
                    setPendingAction(null);
                    setRefreshTrigger((prev) => prev + 1);
                }}
                onClose={() => {
                    clearDeviceError();
                    setLastActionKind(null);
                    setPendingAction(null);
                    setRefreshTrigger((prev) => prev + 1);
                }}
            />

            {holdingsGate.sheet}

            <AlertSheet
                open={feeError}
                onClose={() => setFeeError(false)}
                tone="error"
                title={i18n.t('common:announcement.feeEstimateFailedTitle')}
                description={i18n.t('common:announcement.feeEstimateFailedDesc')}
                actions={[
                    {
                        label: i18n.t('common:tryAgain'),
                        variant: 'primary',
                        onClick: () => {
                            setFeeError(false);
                            setFeeRetryNonce((n) => n + 1);
                        },
                    },
                    {
                        label: i18n.t('common:dismiss'),
                        onClick: () => {
                            setFeeError(false);
                            dismissSheet();
                        },
                    },
                ]}
            />
        </>
    );
}
