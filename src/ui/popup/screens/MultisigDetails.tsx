/**
 * Popup screen: Multisig Details.
 */
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { RenameInput } from '../../components/RenameInput';
import { Header } from '../../components/Header';
import { Badge, Button, Identicon } from '../../components/ui';
import { BottomSheet } from '../../components/BottomSheet';
import { AlertSheet } from '../../components/AlertSheet';
import { ContextMenu } from '../../components/ContextMenu';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { PureProxyCard } from '../components/PureProxyCard';
import { SignatoryPicker } from '../components/SignatoryPicker';
import {
    walletState,
    updateState,
    activeAccount,
    pureProxySetupMultisigAddress,
    selectAccount,
    sendTaoPrefilledRecipient,
    sendTaoPrefilledSender,
    portfolio,
    requestPortfolioRefresh,
    newOperationRegularProxy,
    revokeProxyViaMultisig,
    selectedProxyDetailId,
    withdrawPureProxyTarget,
} from '../../lib/store';
import { pop, push, switchTab } from '../../lib/navigate';
import { navigateToAccount } from '../../lib/account-navigation';
import { sendMessage } from '../../lib/api';
import { ErrorSheet } from '../../components/ErrorSheet';
import { debug, errDetail } from '../../../shared/logger';
import type { PopupActionResultMap } from '../../../shared/messages';
import type { LendingPosition, MultisigSigner, VaultAccountPublicInfo } from '../../../shared/types';
import { isDeviceSigner, isMultisig, isQrSigner, KIND } from '../../../shared/types';
import { signerButtonIcon, signerButtonVariant } from '../../lib/signer-ui';
import {
    NewOperationIcon,
    SendFundsIcon,
    ReceiveFundsIcon,
    ClipboardIcon,
    TrashIcon,
    XCircleIcon,
} from '../../components/icons';
import { WarningCallout } from '../../components/WarningCallout';
import { FeeBreakdown } from '../../components/FeeBreakdown';
import { DataSummary } from '../../components/DataSummary';
import { hasCapability } from '../../../domain/capabilities';
import { EMPTY_PENDING_OPS } from '../../../shared/multisig-utils';
import { buildMultisigOverviewContextMenuItems } from '../../lib/multisig-overview-context-menu';
import {
    getLinkedPureProxies,
    getProxyDelegatesForReal,
    getLinkedRegularProxies,
    formatProxyBadge,
} from '../../../domain/proxy';
import { resolveAddressLabel, truncateMiddle } from '../../lib/format';
import { multisigReserveItems } from '../../lib/multisig-reserve-items';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { AccountMetricRow } from '../../components/AccountMetricRow';
import { formatBalanceMetricFromRao, formatStakedMetricFromPortfolio } from '../../lib/account-metric-display';
import { openTaoswapPortfolio } from '../../lib/external-links';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { buildCallbackResult, buildErrorResult, buildNestedResult, buildSingleResult } from '../../lib/result-builders';
import { MULTISIG_OP_COPY } from '../../components/MultisigOperationSection';
import { TxProgressInline } from '../../components/TxProgressInline';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import { FINNEY_GENESIS_HASH } from '../../../shared/constants';
import { mayHoldLending } from '../../../shared/lending';
import { buildMultisigDeleteDescription } from '../../lib/multisig-delete';
import { AnnouncementSection, type AnnouncementOperationResult } from '../../components/AnnouncementSection';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { MultisigOperationSection, type ExecuteResult } from '../../components/MultisigOperationSection';
import { useTranslation } from '../../../i18n/useTranslation';
import { i18n } from '../../../i18n';
export function MultisigDetails() {
    const { t } = useTranslation('accounts');
    const state = walletState.value;
    const selectedAccount = activeAccount.value;
    const multisigAccount = useMemo<VaultAccountPublicInfo | null>(() => {
        if (selectedAccount && isMultisig(selectedAccount)) return selectedAccount;
        return state.accounts.find((account) => isMultisig(account)) ?? null;
    }, [selectedAccount, state.accounts]);

    const [error, setError] = useState('');
    const [executeResult, setExecuteResult] = useState<ExecuteResult | null>(null);
    const [announcementResult, setAnnouncementResult] = useState<AnnouncementOperationResult | null>(null);
    const [multisigMenuOpen, setMultisigMenuOpen] = useState(false);
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [deleteBalanceInfo, setDeleteBalanceInfo] = useState<{
        unstakedTao: number;
        stakedTao: number;
        lending: LendingPosition[] | null;
    } | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [cardBalances, setCardBalances] = useState<Record<string, string | null>>({});
    const [editingMultisigName, setEditingMultisigName] = useState(false);
    const [editValue, setEditValue] = useState('');
    const [announcementCounts, setAnnouncementCounts] = useState<Record<string, number>>({});
    const [operationsCount, setOperationsCount] = useState(0);
    const [proxyAddressesWithPendingOps, setProxyAddressesWithPendingOps] = useState<Set<string>>(new Set());
    const [transferOwnershipTarget, setTransferOwnershipTarget] = useState<string | null>(null);
    const [transferRecipient, setTransferRecipient] = useState<string | null>(null);
    const [transferCosts, setTransferCosts] = useState<PopupActionResultMap['estimate_multisig_fee'] | null>(null);
    const [transferPassword, setTransferPassword] = useState('');
    const [transferLoading, setTransferLoading] = useState(false);
    const [transferOperationId, setTransferOperationId] = useState<string | null>(null);
    const [transferSignatory, setTransferSignatory] = useState<string | null>(null);
    const [transferResult, setTransferResult] = useState<{
        status: 'success' | 'error';
        title: string;
        txHash?: string;
        blockHash?: string;
        error?: string;
    } | null>(null);

    const [opsLoading, setOpsLoading] = useState(true);
    // Flips once after the initial ops refresh settles; gates the secondary chain reads
    // (proxy verification, pure proxy delegate sync) so they never compete with the
    // primary content load for the shared RPC connection on a cold start.
    const [initialOpsRefreshDone, setInitialOpsRefreshDone] = useState(false);

    const refreshOps = useCallback(() => {
        if (!multisigAccount) return;
        setOpsLoading(true);
        // Scoped refresh: only this multisig's ops. A full reconcile here raced the
        // unlock-time pass and saturated the shared RPC connection (wallet freeze).
        sendMessage('refresh_pending', { multisigAddress: multisigAccount.address })
            .then((newState) => updateState(newState))
            .catch((err) => {
                debug('[MultisigDetails]', 'refresh_pending failed', errDetail(err));
            })
            .finally(() => {
                setOpsLoading(false);
                setInitialOpsRefreshDone(true);
            });
    }, [multisigAccount?.address]);

    useEffect(() => {
        refreshOps();
    }, [refreshOps]);

    const pureProxyEntries = getLinkedPureProxies(
        multisigAccount?.address ?? '',
        state.accounts,
        state.proxyRelationships ?? [],
    );

    const proxyDelegateEntries = getProxyDelegatesForReal(
        multisigAccount?.address ?? '',
        state.accounts,
        state.proxyRelationships ?? [],
    );

    const regularProxyEntries = getLinkedRegularProxies(
        multisigAccount?.address ?? '',
        state.accounts,
        state.proxyRelationships ?? [],
    );

    const [openMenuRelId, setOpenMenuRelId] = useState<string | null>(null);
    const [proxyRemoveTarget, setProxyRemoveTarget] = useState<{
        address: string;
        relationshipId: string;
        canSign: boolean;
        delegateAddress: string;
    } | null>(null);

    // Secondary multisig chain reads (proxy verification, pure proxy delegate sync) are
    // gated behind the initial ops refresh (see initialOpsRefreshDone) so they don't pile
    // onto the shared WebSocket during the cold-start burst. Balances/portfolio still fire
    // on mount; gating these two heaviest reads is what relieves the unlock-time congestion.
    useEffect(() => {
        if (!initialOpsRefreshDone) return;
        const relIds = [
            ...proxyDelegateEntries.map((e) => e.relationship.id),
            ...regularProxyEntries.map((e) => e.relationship.id),
        ];
        if (relIds.length === 0) return;
        let cancelled = false;
        void sendMessage('verify_proxy_relationships', { relationshipIds: relIds })
            .then((s) => {
                if (!cancelled) walletState.value = s;
            })
            .catch((err) => {
                debug('[MultisigDetails]', 'verify_proxy_relationships failed', errDetail(err));
            });
        return () => {
            cancelled = true;
        };
    }, [multisigAccount?.address, initialOpsRefreshDone]);

    useEffect(() => {
        if (!initialOpsRefreshDone) return;
        if (!multisigAccount?.address) return;
        const pureAddresses = state.accounts.filter((a) => a.signer.kind === KIND.pure_proxy).map((a) => a.address);
        if (pureAddresses.length === 0) return;
        let cancelled = false;
        void sendMessage('sync_pure_proxy_delegates', { pureAddresses })
            .then((s) => {
                if (!cancelled) walletState.value = s;
            })
            .catch((err) => {
                debug('[MultisigDetails]', 'sync_pure_proxy_delegates failed', errDetail(err));
            });
        return () => {
            cancelled = true;
        };
    }, [multisigAccount?.address, initialOpsRefreshDone]);

    const msigSigner =
        multisigAccount?.signer.kind === KIND.multisig ? (multisigAccount.signer as MultisigSigner) : null;
    const isFinney = state.network.genesisHash === FINNEY_GENESIS_HASH;
    const totalAnnouncementCount = useMemo(
        () => Object.values(announcementCounts).reduce((sum, c) => sum + c, 0),
        [announcementCounts],
    );
    const handleAnnouncementCountChange = useCallback(
        (address: string, count: number) =>
            setAnnouncementCounts((prev) => {
                if (prev[address] === count) return prev;
                return { ...prev, [address]: count };
            }),
        [],
    );

    const { status: transferOpStatus } = useTxOperationStatus({
        operationId: transferOperationId ?? undefined,
        enabled: Boolean(transferOperationId),
    });

    const transferSignatoryAcc = useMemo(
        () => (transferSignatory ? state.accounts.find((a) => a.address === transferSignatory) : null),
        [transferSignatory, state.accounts],
    );
    const isTransferQrSigner = useMemo(
        () => (transferSignatoryAcc ? isQrSigner(transferSignatoryAcc) : false),
        [transferSignatoryAcc],
    );
    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId: transferOperationId,
        phase: transferOpStatus?.phase,
        isQrSigner: isTransferQrSigner,
    });

    useEffect(() => {
        if (!transferOperationId || !transferOpStatus) return;
        if (transferOpStatus.phase === 'done') {
            setTransferLoading(false);
            setTransferResult({
                status: 'success',
                title: t('multisig.details.transferSuccessTitle'),
                txHash: transferOpStatus.txHash,
                blockHash: transferOpStatus.blockHash,
            });
            setTransferOperationId(null);
            void sendMessage('sync_pure_proxy_delegates', { pureAddresses: [transferOwnershipTarget!] })
                .then((s) => {
                    walletState.value = s;
                })
                .catch((err) => {
                    debug('[MultisigDetails]', 'post-transfer sync failed', errDetail(err));
                });
        }
        if (transferOpStatus.phase === 'error') {
            setTransferLoading(false);
            setTransferResult({
                status: 'error',
                title: t('multisig.details.transferFailedTitle'),
                error: transferOpStatus.error ?? 'Operation failed.',
            });
            setTransferOperationId(null);
        }
    }, [transferOperationId, transferOpStatus]);

    const saveMultisigRename = async () => {
        setEditingMultisigName(false);
        const trimmed = editValue.trim();
        if (!trimmed || !multisigAccount || trimmed === multisigAccount.label) return;
        try {
            const newState = await sendMessage('rename_account', {
                address: multisigAccount.address,
                newLabel: trimmed,
            });
            walletState.value = newState;
        } catch (err) {
            debug('[MultisigDetails]', 'rename multisig failed', errDetail(err));
            setError((err as Error).message);
        }
    };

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

    useEffect(() => {
        if (!transferOwnershipTarget) return;
        if (signatoryAccounts.length === 1) {
            setTransferSignatory(signatoryAccounts[0].address);
        }
    }, [transferOwnershipTarget]);

    const transferGrants = (state.proxyRelationships ?? []).filter(
        (r) => r.kind === KIND.pure_proxy && r.realAddress === transferOwnershipTarget,
    );
    const movedGrants = transferGrants.filter((r) => r.delegateAddress === multisigAccount?.address);
    const keptGrants = transferGrants.filter(
        (r) => r.delegateAddress !== multisigAccount?.address && r.delegateAddress !== transferRecipient,
    );
    /** It reserves one deposit more for as long as both controllers are in. */
    const pureLacksDeposit =
        transferCosts?.depositRao !== undefined &&
        transferCosts.operationalFreeBalanceRao !== undefined &&
        BigInt(transferCosts.operationalFreeBalanceRao) < BigInt(transferCosts.depositRao);

    useEffect(() => {
        if (!transferRecipient || !transferOwnershipTarget || !transferSignatory || !multisigAccount) return;
        let cancelled = false;
        void sendMessage('estimate_multisig_fee', {
            multisigAddress: multisigAccount.address,
            signatoryAddress: transferSignatory,
            operationType: 'transfer_pure_proxy_ownership',
            params: {
                pureProxyAddress: transferOwnershipTarget,
                newOwnerAddress: transferRecipient,
                multisigAddress: multisigAccount.address,
                definitions: transferGrants.map((r) => ({
                    delegate: r.delegateAddress,
                    proxyType: r.proxyType,
                    delay: r.delay,
                })),
            },
            viaPureProxy: transferOwnershipTarget,
        })
            .then((r) => {
                if (!cancelled) setTransferCosts(r);
            })
            .catch((err) => {
                debug('[MultisigDetails]', 'estimate_multisig_fee failed', errDetail(err));
                if (!cancelled) setTransferCosts(null);
            });
        return () => {
            cancelled = true;
        };
    }, [
        transferRecipient,
        transferOwnershipTarget,
        transferSignatory,
        multisigAccount?.address,
        transferGrants.length,
    ]);

    const handleTransferOwnership = async (auth?: AuthResult) => {
        if (!transferSignatory || !transferRecipient || !transferOwnershipTarget || !multisigAccount) return;
        setTransferLoading(true);
        try {
            const result = await sendMessage('transfer_pure_proxy_ownership', {
                pureProxyAddress: transferOwnershipTarget,
                multisigAddress: multisigAccount.address,
                newOwnerAddress: transferRecipient,
                signatoryAddress: transferSignatory,
                ...(auth?.password
                    ? { password: auth.password }
                    : transferPassword
                      ? { password: transferPassword }
                      : {}),
                ...(auth?.passkeyPrfOutput ? { passkeyPrfOutput: auth.passkeyPrfOutput } : {}),
            });
            setTransferOperationId(result.operationId);
        } catch (err) {
            debug('[MultisigDetails]', 'transfer Pure Proxy ownership failed', errDetail(err));
            setTransferLoading(false);
            setError((err as Error).message);
        }
    };

    useEffect(() => {
        if (!multisigAccount) return;
        const addresses = [multisigAccount.address];
        for (const entry of pureProxyEntries) {
            addresses.push(entry.account.address);
        }
        void sendMessage('get_account_balances', { addresses })
            .then((result) => {
                setCardBalances(result);
            })
            .catch((err) => {
                debug('[MultisigDetails]', 'get_account_balances failed', errDetail(err));
            });
    }, [multisigAccount?.address, pureProxyEntries.length]);

    useEffect(() => {
        if (!multisigAccount) return;
        requestPortfolioRefresh(multisigAccount.address, { force: true });
    }, [multisigAccount?.address]);

    const handleDeleteMultisig = async () => {
        if (!multisigAccount) return;
        setDeleting(true);
        try {
            const newState = await sendMessage('remove_account', { address: multisigAccount.address });
            walletState.value = newState;
            if (newState.accounts.length > 0) {
                selectAccount(newState.accounts[0].address);
            }
            switchTab('home');
        } catch (err) {
            debug('[MultisigDetails]', 'remove multisig from wallet failed', errDetail(err));
            setError((err as Error).message);
            setDeleting(false);
        }
    };

    if (!multisigAccount) {
        return (
            <div class="screen-body">
                <Header title={t('common:multisigAccountTitle')} onBack={() => pop()} />
                <div class="center u-flex-1 u-min-w-0 u-color-3">{t('multisig.details.noSelection')}</div>
                <ErrorSheet txOperation={transferOpStatus} error={error} onClose={() => setError('')} />
            </div>
        );
    }

    if (announcementResult) {
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        if (announcementResult.viaMevShield) {
            return (
                <OperationResultScreen
                    txOperation={announcementResult.operation}
                    {...buildNestedResult({
                        headerTitle: MULTISIG_OP_COPY.multisigOperationTitle,
                        variant: 'mevShield',
                        txHash: announcementResult.txHash,
                        blockHash: announcementResult.blockHash,
                        innerTxHash: announcementResult.innerTxHash,
                        network,
                        primaryAction: {
                            label: i18n.t('common:operationResult.doneLabel'),
                            fullWidth: true,
                            onClick: () => setAnnouncementResult(null),
                        },
                    })}
                />
            );
        }
        return (
            <OperationResultScreen
                txOperation={announcementResult.operation}
                {...buildCallbackResult({
                    headerTitle: MULTISIG_OP_COPY.multisigOperationTitle,
                    status: announcementResult.status,
                    title: announcementResult.title,
                    txHash: announcementResult.txHash,
                    blockHash: announcementResult.blockHash,
                    error: announcementResult.error,
                    network,
                    onDone: () => setAnnouncementResult(null),
                    doneLabel: MULTISIG_OP_COPY.done,
                })}
            />
        );
    }

    if (executeResult) {
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        const clearExecute = () => {
            setExecuteResult(null);
            refreshOps();
        };
        const doneAction = {
            primaryAction: {
                label: MULTISIG_OP_COPY.done,
                fullWidth: true,
                onClick: clearExecute,
            },
        };

        if (executeResult.status === 'error') {
            return (
                <OperationResultScreen
                    txOperation={executeResult.operation}
                    {...buildErrorResult({
                        headerTitle: MULTISIG_OP_COPY.multisigOperationTitle,
                        tone: 'error',
                        title: MULTISIG_OP_COPY.operationFailed,
                        txHash: executeResult.txHash,
                        blockHash: executeResult.blockHash,
                        network,
                        error: executeResult.error,
                        ...doneAction,
                    })}
                />
            );
        }

        if (executeResult.viaPureProxy) {
            return (
                <>
                    <OperationResultScreen
                        txOperation={executeResult.operation}
                        {...buildNestedResult({
                            headerTitle: MULTISIG_OP_COPY.multisigOperationTitle,
                            variant: 'pureProxy',
                            txHash: executeResult.txHash,
                            blockHash: executeResult.blockHash,
                            innerError: executeResult.innerError,
                            network,
                            ...doneAction,
                        })}
                    />
                    <ErrorSheet txOperation={executeResult.operation} error={error} onClose={() => setError('')} />
                </>
            );
        }

        return (
            <>
                <OperationResultScreen
                    txOperation={executeResult.operation}
                    {...buildSingleResult({
                        headerTitle: MULTISIG_OP_COPY.multisigOperationTitle,
                        tone: 'success',
                        title:
                            executeResult.kind === 'cancel'
                                ? MULTISIG_OP_COPY.operationCancelled
                                : executeResult.kind === 'approve'
                                  ? MULTISIG_OP_COPY.operationApproved
                                  : MULTISIG_OP_COPY.operationExecuted,
                        txHash: executeResult.txHash,
                        blockHash: executeResult.blockHash,
                        network,
                        ...doneAction,
                    })}
                />
                <ErrorSheet txOperation={executeResult.operation} error={error} onClose={() => setError('')} />
            </>
        );
    }

    if (transferResult) {
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        const clearTransfer = () => {
            setTransferOwnershipTarget(null);
            setTransferSignatory(null);
            setTransferRecipient(null);
            setTransferCosts(null);
            setTransferPassword('');
            setTransferResult(null);
            refreshOps();
        };
        return (
            <OperationResultScreen
                txOperation={transferOpStatus}
                {...buildCallbackResult({
                    headerTitle: t('multisig.details.transferOwnershipTitle'),
                    status: transferResult.status,
                    title: transferResult.title,
                    txHash: transferResult.txHash,
                    blockHash: transferResult.blockHash,
                    error: transferResult.error,
                    network,
                    onDone: clearTransfer,
                    doneLabel: MULTISIG_OP_COPY.done,
                })}
            />
        );
    }

    const accountMenu = (
        <ContextMenu
            items={buildMultisigOverviewContextMenuItems(multisigAccount, {
                onNewOperation: () => push('multisig-initiate'),
                onProxySetup: () => {
                    pureProxySetupMultisigAddress.value = multisigAccount.address;
                    push('multisig-proxy-setup');
                },
                onAddFunds: () => {
                    sendTaoPrefilledRecipient.value = multisigAccount.address;
                    push('send');
                },
                onRename: () => {
                    setEditValue(multisigAccount.label);
                    setEditingMultisigName(true);
                },
                onCopyAddress: () => void navigator.clipboard.writeText(multisigAccount.address),
                onViewOnExplorer: isFinney ? () => openTaoswapPortfolio(multisigAccount.address) : undefined,
                onImportSetup: () => push('multisig-import-setup'),
                onShareSetup: () => push('multisig-export-setup'),
                onRemoveFromWallet: async () => {
                    if (
                        pureProxyEntries.length > 0 ||
                        proxyDelegateEntries.length > 0 ||
                        regularProxyEntries.length > 0
                    ) {
                        setDeleteConfirmOpen(true);
                        return;
                    }
                    try {
                        const portfolio = await sendMessage('get_portfolio', { address: multisigAccount.address });
                        setDeleteBalanceInfo({
                            unstakedTao: portfolio.unstakedTao ?? 0,
                            stakedTao: portfolio.stakedTao ?? 0,
                            lending: portfolio.lending,
                        });
                    } catch (err) {
                        debug('[MultisigDetails]', 'delete flow portfolio check failed', errDetail(err));
                        setDeleteBalanceInfo(null);
                    }
                    setDeleteConfirmOpen(true);
                },
            })}
            isOpen={multisigMenuOpen}
            onToggle={() => setMultisigMenuOpen((value) => !value)}
        />
    );

    return (
        <div class="screen-body">
            <Header title={t('common:multisigAccountTitle')} onBack={() => pop()} right={accountMenu} />

            <div class="screen-content">
                <div class="account-detail-block">
                    <div class="u-flex u-items-center u-gap-3">
                        <Identicon address={multisigAccount.address} size={40} />
                        <div class="u-flex-1 u-min-w-0 u-flex u-items-center u-gap-2">
                            {editingMultisigName ? (
                                <RenameInput
                                    value={editValue}
                                    onInput={setEditValue}
                                    onSave={saveMultisigRename}
                                    onCancel={() => setEditingMultisigName(false)}
                                />
                            ) : (
                                <span class="account-label truncate">{multisigAccount.label}</span>
                            )}
                            <div class="spacer" />
                            <Badge variant="multisig">
                                MULTISIG {msigSigner?.threshold ?? 0}/{msigSigner?.signatories?.length ?? 0}
                            </Badge>
                        </div>
                    </div>

                    <div class="u-flex-col u-gap-3 u-mt-3">
                        <div class="u-flex u-items-center u-gap-2">
                            <span class="detail-label">{t('common:address')}</span>
                            <span class="u-flex-1 u-min-w-0 truncate u-role-address u-text-sm u-color-1">
                                {truncateMiddle(multisigAccount.address, 8, 6)}
                            </span>
                        </div>
                        <div class="u-flex u-items-center u-gap-2">
                            <span class="detail-label">{t('multisig.details.thresholdLabel')}</span>
                            <span class="u-text-sm u-color-2">
                                {msigSigner?.threshold ?? 0} of {(msigSigner?.signatories ?? []).length} signatories
                            </span>
                        </div>
                        <div class="u-flex u-items-start u-gap-2">
                            <span class="detail-label u-pt-1">{t('multisig.details.signatoriesLabel')}</span>
                            <div class="u-flex-1 u-min-w-0 u-flex-col u-gap-2">
                                {(msigSigner?.signatories ?? []).map((addr) => {
                                    const name = labelMap.get(addr) ?? null;
                                    return (
                                        <div key={addr} class="u-flex u-items-center u-gap-2">
                                            <Identicon address={addr} size={20} />
                                            <span
                                                class={`truncate u-text-sm ${name ? 'u-role-medium' : 'u-role-address'}`}
                                                style={{ color: name ? 'var(--text-1)' : 'var(--text-2)' }}
                                            >
                                                {name ?? truncateMiddle(addr, 8, 6)}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                        <AccountMetricRow
                            label={t('common:balance')}
                            value={formatBalanceMetricFromRao(cardBalances[multisigAccount.address])}
                            target="portfolio"
                        />
                        <AccountMetricRow
                            label={t('common:staked')}
                            value={formatStakedMetricFromPortfolio(portfolio.value, multisigAccount.address)}
                            target="stakes"
                            address={multisigAccount.address}
                        />
                    </div>
                </div>

                <CollapsibleSection
                    title={t('multisig.details.pendingOperations')}
                    count={operationsCount}
                    defaultExpanded
                    hidden={operationsCount === 0}
                >
                    <MultisigOperationSection
                        multisigAddress={multisigAccount.address}
                        operations={
                            walletState.value.pendingMultisigOps?.[multisigAccount.address] ?? EMPTY_PENDING_OPS
                        }
                        loading={opsLoading}
                        onCountChange={setOperationsCount}
                        onExecuteResult={setExecuteResult}
                        onProxyAddressesChange={setProxyAddressesWithPendingOps}
                        onRefresh={refreshOps}
                    />
                </CollapsibleSection>

                {(pureProxyEntries.length > 0 || regularProxyEntries.length > 0) && (
                    <CollapsibleSection
                        title={t('multisig.details.pendingAnnouncements')}
                        count={totalAnnouncementCount}
                        defaultExpanded
                        hidden={totalAnnouncementCount === 0}
                    >
                        {pureProxyEntries.map((entry) => (
                            <AnnouncementSection
                                key={entry.account.address}
                                accountAddress={entry.account.address}
                                cancelMode="multisig"
                                multisigAddress={multisigAccount.address}
                                multisigAccount={multisigAccount}
                                allAccounts={state.accounts}
                                proxyRelationships={state.proxyRelationships}
                                onResult={setAnnouncementResult}
                                onCountChange={(count) => handleAnnouncementCountChange(entry.account.address, count)}
                            />
                        ))}
                        {regularProxyEntries.map((entry) => (
                            <AnnouncementSection
                                key={`proxy-${entry.account.address}`}
                                accountAddress={entry.account.address}
                                cancelMode="multisig"
                                multisigAddress={multisigAccount.address}
                                multisigAccount={multisigAccount}
                                allAccounts={state.accounts}
                                proxyRelationships={state.proxyRelationships}
                                onResult={setAnnouncementResult}
                                onCountChange={(count) => handleAnnouncementCountChange(entry.account.address, count)}
                            />
                        ))}
                    </CollapsibleSection>
                )}

                {pureProxyEntries.length > 0 && (
                    <CollapsibleSection
                        title={t('multisig.details.pureProxies')}
                        count={pureProxyEntries.length}
                        defaultExpanded
                        trailing={<Badge variant="proxy">{t('multisig.details.delegate')}</Badge>}
                    >
                        {pureProxyEntries.map((entry) => (
                            <div key={entry.account.address} class="proxy-card proxy-card--static">
                                <PureProxyCard
                                    pureAccount={entry.account}
                                    relationship={entry.relationship}
                                    multisigAddress={multisigAccount.address}
                                    balanceRao={cardBalances[entry.account.address]}
                                    hasPendingOps={proxyAddressesWithPendingOps.has(entry.account.address)}
                                    announcementCount={announcementCounts[entry.account.address] ?? 0}
                                    signatories={signatoryAccounts}
                                    onTransferOwnership={() => setTransferOwnershipTarget(entry.account.address)}
                                />
                            </div>
                        ))}
                    </CollapsibleSection>
                )}

                {regularProxyEntries.length > 0 && (
                    <CollapsibleSection
                        title={t('multisig.details.proxies')}
                        count={regularProxyEntries.length}
                        defaultExpanded
                        trailing={<Badge variant="proxy">{t('multisig.details.delegate')}</Badge>}
                    >
                        {regularProxyEntries.map(({ account, relationship }) => (
                            <div key={account.address} class="proxy-card proxy-card--static">
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="u-flex u-items-center u-justify-between">
                                        <button
                                            type="button"
                                            class="account-link"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                navigateToAccount(account);
                                            }}
                                        >
                                            <Identicon address={account.address} size={28} />
                                            <div class="u-flex-1 u-min-w-0">
                                                <div class="account-label truncate">
                                                    {account.label || truncateMiddle(account.address, 8, 6)}
                                                </div>
                                                <TruncatedAddress address={account.address} class="account-address" />
                                            </div>
                                        </button>
                                        <div class="u-flex u-items-center u-gap-2 u-flex-shrink-0">
                                            <Badge
                                                variant={
                                                    relationship.verified === true
                                                        ? 'success'
                                                        : relationship.verified === false
                                                          ? 'danger'
                                                          : 'default'
                                                }
                                            >
                                                {relationship.verified === true
                                                    ? 'Verified'
                                                    : relationship.verified === false
                                                      ? 'Not Found'
                                                      : ''}
                                            </Badge>
                                            <Badge variant="proxy">
                                                {formatProxyBadge(relationship.proxyType, relationship.delay)}
                                            </Badge>
                                            <ContextMenu
                                                items={[
                                                    {
                                                        label: t('menu.newOperation'),
                                                        icon: <NewOperationIcon />,
                                                        onClick: () => {
                                                            newOperationRegularProxy.value = account.address;
                                                            push('multisig-initiate');
                                                        },
                                                    },
                                                    {
                                                        label: t('menu.addFunds'),
                                                        icon: <SendFundsIcon />,
                                                        onClick: () => {
                                                            sendTaoPrefilledRecipient.value = account.address;
                                                            push('send');
                                                        },
                                                    },
                                                    {
                                                        label: t('menu.withdrawFunds'),
                                                        icon: <ReceiveFundsIcon />,
                                                        onClick: () => {
                                                            withdrawPureProxyTarget.value = account.address;
                                                            push('multisig-initiate');
                                                        },
                                                        disabled: relationship.verified !== true,
                                                    },
                                                    {
                                                        label: t('menu.copyAddress'),
                                                        icon: <ClipboardIcon />,
                                                        onClick: () => {
                                                            void navigator.clipboard.writeText(account.address);
                                                        },
                                                    },
                                                    {
                                                        label: t('menu.remove'),
                                                        icon: <TrashIcon />,
                                                        danger: true,
                                                        onClick: () =>
                                                            setProxyRemoveTarget({
                                                                address: account.address,
                                                                relationshipId: relationship.id,
                                                                canSign: hasCapability(account, 'can_sign'),
                                                                delegateAddress: multisigAccount!.address,
                                                            }),
                                                    },
                                                ]}
                                                isOpen={openMenuRelId === relationship.id}
                                                onToggle={() =>
                                                    setOpenMenuRelId((prev) =>
                                                        prev === relationship.id ? null : relationship.id,
                                                    )
                                                }
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </CollapsibleSection>
                )}

                {proxyDelegateEntries.length > 0 && (
                    <CollapsibleSection
                        title={t('multisig.details.proxyDelegates')}
                        count={proxyDelegateEntries.length}
                        defaultExpanded
                        trailing={<Badge variant="pure">{t('multisig.details.realAccount')}</Badge>}
                    >
                        {proxyDelegateEntries.map(({ account, relationship }) => {
                            const addr = relationship.delegateAddress;
                            const label = account?.label || truncateMiddle(addr, 8, 6);
                            return (
                                <div key={relationship.id} class="proxy-card proxy-card--static">
                                    <div class="u-flex-1 u-min-w-0">
                                        <div class="u-flex u-items-center u-justify-between">
                                            {account ? (
                                                <button
                                                    type="button"
                                                    class="account-link"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        navigateToAccount(account);
                                                    }}
                                                >
                                                    <Identicon address={addr} size={28} />
                                                    <div class="u-flex-1 u-min-w-0">
                                                        <div class="account-label truncate">{label}</div>
                                                        <TruncatedAddress address={addr} class="account-address" />
                                                    </div>
                                                </button>
                                            ) : (
                                                <div
                                                    class="account-link account-link--disabled"
                                                    title={i18n.t('accounts:pureProxy.accountNotAdded')}
                                                >
                                                    <Identicon address={addr} size={28} />
                                                    <div class="u-flex-1 u-min-w-0">
                                                        <div class="account-label truncate">{label}</div>
                                                        <TruncatedAddress address={addr} class="account-address" />
                                                    </div>
                                                </div>
                                            )}
                                            <div class="u-flex u-items-center u-gap-2 u-flex-shrink-0">
                                                <Badge
                                                    variant={
                                                        relationship.verified === true
                                                            ? 'success'
                                                            : relationship.verified === false
                                                              ? 'danger'
                                                              : 'default'
                                                    }
                                                >
                                                    {relationship.verified === true
                                                        ? 'Verified'
                                                        : relationship.verified === false
                                                          ? 'Not Found'
                                                          : ''}
                                                </Badge>
                                                <Badge variant="proxy">
                                                    {formatProxyBadge(relationship.proxyType, relationship.delay)}
                                                </Badge>
                                                <ContextMenu
                                                    items={[
                                                        {
                                                            label: t('menu.addFunds'),
                                                            icon: <SendFundsIcon />,
                                                            onClick: () => {
                                                                sendTaoPrefilledRecipient.value = addr;
                                                                push('send');
                                                            },
                                                        },
                                                        {
                                                            label: t('menu.withdrawFunds'),
                                                            icon: <ReceiveFundsIcon />,
                                                            onClick: () => {
                                                                sendTaoPrefilledSender.value = addr;
                                                                push('send');
                                                            },
                                                            disabled: !account || !hasCapability(account, 'can_sign'),
                                                        },
                                                        {
                                                            label: t('menu.copyAddress'),
                                                            icon: <ClipboardIcon />,
                                                            onClick: () => {
                                                                void navigator.clipboard.writeText(addr);
                                                            },
                                                        },
                                                        {
                                                            label: t('menu.remove'),
                                                            icon: <TrashIcon />,
                                                            danger: true,
                                                            onClick: () =>
                                                                setProxyRemoveTarget({
                                                                    address: addr,
                                                                    relationshipId: relationship.id,
                                                                    canSign: false,
                                                                    delegateAddress: addr,
                                                                }),
                                                        },
                                                        {
                                                            label: 'Revoke',
                                                            icon: <XCircleIcon />,
                                                            danger: true,
                                                            disabled: relationship.verified === false,
                                                            onClick: () => {
                                                                revokeProxyViaMultisig.value = {
                                                                    definitions: [
                                                                        {
                                                                            delegate: addr,
                                                                            proxyType: relationship.proxyType,
                                                                            delay: relationship.delay,
                                                                        },
                                                                    ],
                                                                };
                                                                push('multisig-initiate');
                                                            },
                                                        },
                                                    ]}
                                                    isOpen={openMenuRelId === relationship.id}
                                                    onToggle={() =>
                                                        setOpenMenuRelId((prev) =>
                                                            prev === relationship.id ? null : relationship.id,
                                                        )
                                                    }
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </CollapsibleSection>
                )}
            </div>

            <div class="screen-footer">
                <Button fullWidth variant="primary" onClick={() => push('multisig-initiate')}>
                    <span class="u-flex u-items-center u-gap-2">
                        <NewOperationIcon size={16} />
                        New Operation
                    </span>
                </Button>
            </div>

            <AlertSheet
                open={deleteConfirmOpen}
                onClose={() => {
                    setDeleteConfirmOpen(false);
                    setDeleting(false);
                    setDeleteBalanceInfo(null);
                }}
                tone="warning"
                title={t('multisig.details.removeTitle')}
                description={buildMultisigDeleteDescription({
                    unstakedTao: deleteBalanceInfo?.unstakedTao ?? 0,
                    stakedTao: deleteBalanceInfo?.stakedTao ?? 0,
                    lending: deleteBalanceInfo?.lending,
                    pureProxyCount: pureProxyEntries.length,
                    proxyCount: proxyDelegateEntries.length + regularProxyEntries.length,
                })}
                actions={[
                    {
                        label: deleting
                            ? t('multisig.details.removing')
                            : deleteBalanceInfo &&
                                (deleteBalanceInfo.unstakedTao > 0 ||
                                    deleteBalanceInfo.stakedTao > 0 ||
                                    mayHoldLending(deleteBalanceInfo.lending))
                              ? t('multisig.details.removeAnyway')
                              : t('multisig.details.remove'),
                        variant: 'ghost-danger',
                        disabled: deleting,
                        onClick: handleDeleteMultisig,
                    },
                    ...(deleteBalanceInfo && (deleteBalanceInfo.unstakedTao > 0 || deleteBalanceInfo.stakedTao > 0)
                        ? [
                              {
                                  label: t('multisig.details.transferFunds'),
                                  variant: 'primary' as const,
                                  onClick: () => {
                                      setDeleteConfirmOpen(false);
                                      setDeleteBalanceInfo(null);
                                      push('multisig-initiate');
                                  },
                              },
                          ]
                        : []),
                    {
                        label: t('common:cancel'),
                        variant: 'secondary',
                        onClick: () => {
                            setDeleteConfirmOpen(false);
                            setDeleteBalanceInfo(null);
                        },
                    },
                ]}
            >
                {pureProxyEntries.length > 0 && (
                    <WarningCallout
                        class="u-mt-2"
                        messages={[
                            `This multisig controls ${pureProxyEntries.length} Pure Proxy account(s). After deletion, you won't be able to sign multisig operations for them.`,
                        ]}
                    />
                )}
                {(proxyDelegateEntries.length > 0 || regularProxyEntries.length > 0) && (
                    <WarningCallout
                        class="u-mt-2"
                        messages={[
                            `This multisig is linked to ${proxyDelegateEntries.length + regularProxyEntries.length} Proxy relationship(s). After deletion, you won't be able to manage them.`,
                        ]}
                    />
                )}
            </AlertSheet>

            <BottomSheet
                open={!!transferOwnershipTarget}
                onClose={() => {
                    if (transferLoading) return;
                    setTransferOwnershipTarget(null);
                    setTransferSignatory(null);
                    setTransferRecipient(null);
                    setTransferCosts(null);
                    setTransferPassword('');
                    setTransferLoading(false);
                    setTransferOperationId(null);
                    setTransferResult(null);
                }}
                title={t('multisig.details.transferPureProxyOwnership')}
            >
                <div class="u-flex-col u-gap-4">
                    {transferSignatory === null ? (
                        <>
                            <div class="sheet-text">{t('multisig.details.selectSignatoryForOperation')}</div>
                            <SignatoryPicker
                                multisigAccount={multisigAccount}
                                allAccounts={state.accounts}
                                proxyRelationships={state.proxyRelationships}
                                selected={transferSignatory}
                                onSelect={setTransferSignatory}
                            />
                        </>
                    ) : transferRecipient === null ? (
                        <>
                            <div class="sheet-text">{t('multisig.details.selectRecipientForOwnership')}</div>
                            <div class="u-flex-col u-gap-2">
                                {signatoryAccounts.map((sig) => (
                                    <button
                                        key={sig.address}
                                        type="button"
                                        class="controller-card"
                                        onClick={() => setTransferRecipient(sig.address)}
                                    >
                                        <Identicon address={sig.address} size={28} />
                                        <div class="u-flex-1 u-min-w-0">
                                            <div class="account-label truncate">
                                                {sig.label || truncateMiddle(sig.address, 8, 6)}
                                            </div>
                                            <TruncatedAddress address={sig.address} class="account-address" />
                                        </div>
                                    </button>
                                ))}
                            </div>
                            {signatoryAccounts.length > 1 && (
                                <Button fullWidth variant="secondary" onClick={() => setTransferSignatory(null)}>
                                    {t('common:back')}
                                </Button>
                            )}
                        </>
                    ) : (
                        <>
                            <div class="sheet-text">{t('multisig.details.signedBy')}</div>
                            <div class="confirm-info-card">
                                <Identicon address={transferSignatory} size={28} />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="account-label truncate">
                                        {state.accounts.find((a) => a.address === transferSignatory)?.label ||
                                            truncateMiddle(transferSignatory, 8, 6)}
                                    </div>
                                    <TruncatedAddress address={transferSignatory} class="account-address" />
                                </div>
                            </div>
                            <div class="sheet-text">{t('multisig.details.transferOwnershipTo')}</div>
                            <div class="confirm-info-card">
                                <Identicon address={transferRecipient} size={28} />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="account-label truncate">
                                        {state.accounts.find((a) => a.address === transferRecipient)?.label ||
                                            truncateMiddle(transferRecipient, 8, 6)}
                                    </div>
                                    <TruncatedAddress address={transferRecipient} class="account-address" />
                                </div>
                            </div>
                            <div class="sheet-text">{t('multisig.details.ownershipMoves')}</div>
                            <DataSummary>
                                {movedGrants.map((r) => (
                                    <Badge key={r.id} variant="proxy">
                                        {formatProxyBadge(r.proxyType, r.delay)}
                                    </Badge>
                                ))}
                            </DataSummary>
                            {keptGrants.length > 0 && (
                                <WarningCallout
                                    messages={[
                                        t('multisig.details.ownershipKept', {
                                            accounts: [...new Set(keptGrants.map((r) => r.delegateAddress))]
                                                .map((address) => resolveAddressLabel(address, state.accounts))
                                                .join(', '),
                                        }),
                                    ]}
                                />
                            )}
                            {transferCosts && (
                                <FeeBreakdown
                                    items={[
                                        {
                                            label: t('multisig.details.transactionFee'),
                                            amountRao: transferCosts.estimatedFeeRao,
                                            type: 'fee',
                                        },
                                        ...multisigReserveItems(transferCosts),
                                    ]}
                                />
                            )}
                            {pureLacksDeposit && (
                                <WarningCallout messages={[t('pureProxy.addType.insufficientPure')]} />
                            )}
                            {(() => {
                                const sigAcc = state.accounts.find((a) => a.address === transferSignatory);
                                const sigIsDevice = sigAcc ? isDeviceSigner(sigAcc) : false;
                                return (
                                    <>
                                        {!sigIsDevice && (
                                            <AuthConfirm
                                                onAuth={handleTransferOwnership}
                                                password={transferPassword}
                                                onPasswordChange={setTransferPassword}
                                                loading={transferLoading}
                                                placeholder={t('multisig.details.passwordPlaceholder')}
                                            />
                                        )}
                                        {transferLoading && !showQrFlow && (
                                            <TxProgressInline txOperation={transferOpStatus ?? null} />
                                        )}
                                        {showQrFlow && uosPayloadHex && transferOperationId && (
                                            <QrSigningFlow
                                                uosPayloadHex={uosPayloadHex}
                                                requestId={transferOperationId}
                                                onCancel={() => {
                                                    dismissQrFlow();
                                                    setTransferLoading(false);
                                                    setTransferOperationId(null);
                                                }}
                                                onBack={() => {
                                                    dismissQrFlow();
                                                    setTransferLoading(false);
                                                    setTransferOperationId(null);
                                                }}
                                                onRegeneratePayload={regeneratePayload}
                                            />
                                        )}
                                        {!showQrFlow && (
                                            <div class="u-flex-col u-gap-2">
                                                <Button
                                                    fullWidth
                                                    variant={sigAcc ? signerButtonVariant(sigAcc) : 'primary'}
                                                    disabled={
                                                        transferLoading ||
                                                        !transferCosts ||
                                                        (!sigIsDevice && !transferPassword.trim())
                                                    }
                                                    onClick={() => handleTransferOwnership()}
                                                >
                                                    {signerButtonIcon(sigAcc)}
                                                    {transferLoading
                                                        ? t('multisig.details.transferring')
                                                        : t('multisig.details.transfer')}
                                                </Button>
                                                <Button
                                                    fullWidth
                                                    variant="secondary"
                                                    disabled={transferLoading}
                                                    onClick={() => {
                                                        setTransferRecipient(null);
                                                        setTransferCosts(null);
                                                        setTransferPassword('');
                                                    }}
                                                >
                                                    {t('common:back')}
                                                </Button>
                                            </div>
                                        )}
                                    </>
                                );
                            })()}
                        </>
                    )}
                </div>
            </BottomSheet>

            <AlertSheet
                open={Boolean(proxyRemoveTarget)}
                onClose={() => setProxyRemoveTarget(null)}
                tone="warning"
                title={t('multisig.details.proxyOptions')}
                description={t('multisig.details.proxyOptionsDescription')}
                actions={[
                    ...(proxyRemoveTarget?.canSign
                        ? [
                              {
                                  label: t('multisig.details.revokeOnChain'),
                                  variant: 'ghost-danger' as const,
                                  onClick: () => {
                                      const addr = proxyRemoveTarget!.address;
                                      setProxyRemoveTarget(null);
                                      selectAccount(addr);
                                      selectedProxyDetailId.value = addr;
                                      push('proxy-details');
                                  },
                              },
                          ]
                        : []),
                    {
                        label: t('multisig.details.removeFromWallet'),
                        variant: 'secondary' as const,
                        onClick: async () => {
                            const target = proxyRemoveTarget!;
                            setProxyRemoveTarget(null);
                            try {
                                const nextState = await sendMessage('remove_proxy_relationship', {
                                    delegateAddress: target.delegateAddress,
                                    relationshipId: target.relationshipId,
                                });
                                walletState.value = nextState;
                            } catch (err) {
                                debug('[MultisigDetails]', 'remove proxy relationship failed', errDetail(err));
                                setError((err as Error).message);
                            }
                        },
                    },
                    {
                        label: t('common:cancel'),
                        variant: 'secondary' as const,
                        onClick: () => setProxyRemoveTarget(null),
                    },
                ]}
            />

            <ErrorSheet txOperation={transferOpStatus} error={error} onClose={() => setError('')} />
        </div>
    );
}
