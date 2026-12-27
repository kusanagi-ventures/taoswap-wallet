/**
 * Popup screen: ProxyDetails.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { RenameInput } from '../../components/RenameInput';
import { pop, push } from '../../lib/navigate';
import { navigateToAccount } from '../../lib/account-navigation';
import { sendMessage } from '../../lib/api';
import {
    walletState,
    selectedProxyDetailId,
    portfolio,
    requestPortfolioRefresh,
    selectAccount,
    revokeProxyViaMultisig,
} from '../../lib/store';
import { ErrorSheet } from '../../components/ErrorSheet';
import { truncateMiddle } from '../../lib/format';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { AccountMetricRow } from '../../components/AccountMetricRow';
import { formatBalanceMetricFromRao, formatStakedMetricFromPortfolio } from '../../lib/account-metric-display';
import { openAddProxyTypeFlow } from '../../lib/add-proxy-type-menu';
import { FINNEY_GENESIS_HASH } from '../../../shared/constants';
import { openTaoswapPortfolio } from '../../lib/external-links';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { buildBatchResult, buildCallbackResult, buildNestedResult } from '../../lib/result-builders';
import { Header } from '../../components/Header';
import { Button, Badge, Identicon, Tooltip, Checkbox } from '../../components/ui';
import { ContextMenu } from '../../components/ContextMenu';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { AlertSheet } from '../../components/AlertSheet';
import { BottomSheet } from '../../components/BottomSheet';
import { TxProgressInline } from '../../components/TxProgressInline';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import type { PopupState, TxSignerKind } from '../../../shared/types';
import { isDeviceSigner, isMultisig, isQrSigner, isWatchOnly, KIND, resolveSignerKind } from '../../../shared/types';
import { hasCapability } from '../../../domain/capabilities';
import { useDeviceError } from '../../lib/useDeviceError';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { getProxyRelationshipChainStatus, getVerificationLabel } from '../lib/proxy-verification';
import { buildAccountContextMenuItems } from '../../lib/account-context-menu';
import { TrashIcon, XCircleIcon, PlusCircleIcon } from '../../components/icons';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { formatProxyBadge } from '../../../domain/proxy';
import { AnnouncementSection, type AnnouncementOperationResult } from '../../components/AnnouncementSection';
import { FeeBreakdown } from '../../components/FeeBreakdown';
import { catchDebug, debug, errDetail } from '../../../shared/logger';
import { i18n } from '../../../i18n';
import { useTranslation } from '../../../i18n/useTranslation';
const VERIFY_DEFER_MS = 2_000;
const FEE_ESTIMATE_MAX_ATTEMPTS = 3;
const FEE_ESTIMATE_RETRY_BASE_MS = 2_000;

type Stage = 'details' | 'revoke-result';

interface RevokeGroup {
    realAddress: string;
    relationshipIds: string[];
    signerKind: TxSignerKind;
}

interface RevokeResult {
    realAddress: string;
    relationshipCount: number;
    success: boolean;
    txHash?: string;
    blockHash?: string;
    error?: string;
}

export function ProxyDetails() {
    const { t } = useTranslation('accounts');
    const [stage, setStage] = useState<Stage>('details');
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [showForgetConfirm, setShowForgetConfirm] = useState(false);
    const [showRevokeSheet, setShowRevokeSheet] = useState(false);
    const [revokePassword, setRevokePassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [submittingInSheet, setSubmittingInSheet] = useState(false);
    const [activeOperationId, setActiveOperationId] = useState<string | null>(null);
    const [revokeResults, setRevokeResults] = useState<RevokeResult[]>([]);
    const revokeQueueRef = useRef<RevokeGroup[]>([]);
    const revokeResultsRef = useRef<RevokeResult[]>([]);
    const passwordRef = useRef('');
    const passkeyPrfRef = useRef<string | undefined>(undefined);
    const [error, setError] = useState('');
    const { error: deviceError, errorCode: deviceErrorCode, setDeviceError, clearDeviceError } = useDeviceError();
    const operationSignerKindRef = useRef<TxSignerKind>('software');
    const [heroBalanceRao, setHeroBalanceRao] = useState<string | null>(null);
    const [editingName, setEditingName] = useState(false);
    const [editValue, setEditValue] = useState('');
    const [menuOpen, setMenuOpen] = useState(false);
    const [announcementResult, setAnnouncementResult] = useState<AnnouncementOperationResult | null>(null);
    const [showRevokeBlockedAlert, setShowRevokeBlockedAlert] = useState(false);
    const [announcementCounts, setAnnouncementCounts] = useState<Record<string, { all: number; own: number }>>({});
    const [revokeFeeRao, setRevokeFeeRao] = useState<string | null>(null);
    const [deprecatedTypes, setDeprecatedTypes] = useState<Set<string>>(new Set());

    useEffect(() => {
        let cancelled = false;
        sendMessage('get_proxy_types')
            .then((types) => {
                if (!cancelled) {
                    setDeprecatedTypes(new Set(types.filter((t) => t.deprecated).map((t) => t.name)));
                }
            })
            .catch((err) => {
                debug('[ProxyDetails]', 'fetch proxy types failed', errDetail(err));
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const { status: txOperation } = useTxOperationStatus({
        operationId: activeOperationId ?? undefined,
        enabled: Boolean(activeOperationId),
    });

    const state = walletState.value;
    const isFinney = state.network.genesisHash === FINNEY_GENESIS_HASH;
    const detailId = selectedProxyDetailId.value;
    const accounts = state?.accounts ?? [];

    const realAccount = useMemo(() => accounts.find((a) => a.address === detailId), [accounts, detailId]);

    const isQrSignerFlag = useMemo(() => (realAccount ? isQrSigner(realAccount) : false), [realAccount]);
    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId: activeOperationId,
        phase: txOperation?.phase,
        isQrSigner: isQrSignerFlag,
    });

    const accountDefs = useMemo(
        () => (state.proxyRelationships ?? []).filter((r) => r.realAddress === detailId && r.kind === KIND.proxy),
        [detailId, state.proxyRelationships],
    );

    const walletDelegateAddresses = useMemo(
        () =>
            [...new Set(accountDefs.map((d) => d.delegateAddress))].filter((addr) =>
                accounts.some((a) => a.address === addr),
            ),
        [accountDefs, accounts],
    );

    const announcementCount = Object.values(announcementCounts).reduce((sum, { all }) => sum + all, 0);

    const handleAnnouncementCountChange = useCallback(
        (address: string, all: number, own: number) =>
            setAnnouncementCounts((prev) => ({ ...prev, [address]: { all, own } })),
        [],
    );

    useEffect(() => {
        setSelected((prev) => {
            const validIds = new Set(accountDefs.map((d) => d.id));
            const pruned = new Set([...prev].filter((id) => validIds.has(id)));
            return pruned.size !== prev.size ? pruned : prev;
        });
    }, [accountDefs]);

    const accountDefIds = accountDefs.map(({ id }) => id).join();
    // By their ids: the state that answers renews the list, and would ask again without end.
    useEffect(() => {
        if (accountDefs.length === 0) return;
        let cancelled = false;
        const timer = setTimeout(() => {
            if (cancelled) return;
            (async () => {
                try {
                    const newState = await sendMessage('verify_proxy_relationships', {
                        relationshipIds: accountDefs.map((d) => d.id),
                    });
                    if (!cancelled) walletState.value = newState;
                } catch (err) {
                    debug('[ProxyDetails]', 'verify_proxy_relationships on mount failed', errDetail(err));
                }
            })();
        }, VERIFY_DEFER_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [accountDefIds]);

    useEffect(() => {
        if (!realAccount) {
            setHeroBalanceRao(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [realAccount.address] })
            .then((result) => {
                if (cancelled) return;
                const raw = result[realAccount.address];
                setHeroBalanceRao(raw ?? null);
            })
            .catch(
                catchDebug('[ProxyDetails]', 'get_account_balances for hero failed', () => {
                    if (!cancelled) setHeroBalanceRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [realAccount?.address]);

    useEffect(() => {
        if (!showRevokeSheet || selected.size === 0) {
            setRevokeFeeRao(null);
            return;
        }
        setRevokeFeeRao(null);
        let cancelled = false;
        let retryTimer: ReturnType<typeof setTimeout> | null = null;
        let attempt = 0;
        const tryEstimate = () => {
            if (cancelled) return;
            attempt++;
            sendMessage('estimate_batch_revoke_proxy_fee', { definitionIds: [...selected] })
                .then((r) => {
                    if (!cancelled) setRevokeFeeRao(r.estimatedFeeRao);
                })
                .catch(
                    catchDebug('[ProxyDetails]', 'estimate_batch_revoke_proxy_fee failed', () => {
                        if (!cancelled && attempt < FEE_ESTIMATE_MAX_ATTEMPTS) {
                            retryTimer = setTimeout(tryEstimate, attempt * FEE_ESTIMATE_RETRY_BASE_MS);
                        }
                    }),
                );
        };
        tryEstimate();
        return () => {
            cancelled = true;
            if (retryTimer !== null) clearTimeout(retryTimer);
        };
    }, [showRevokeSheet, selected]);

    useEffect(() => {
        if (!txOperation || !activeOperationId) return;

        if (txOperation.phase === 'done') {
            const group = revokeQueueRef.current[0];
            revokeResultsRef.current.push({
                realAddress: group?.realAddress ?? '',
                relationshipCount: group?.relationshipIds.length ?? 0,
                success: true,
                txHash: txOperation.txHash,
                blockHash: txOperation.blockHash,
            });
            revokeQueueRef.current.shift();
            setActiveOperationId(null);

            if (revokeQueueRef.current.length > 0) {
                void processNextRevokeGroup();
            } else {
                passwordRef.current = '';
                setSubmittingInSheet(false);
                setShowRevokeSheet(false);
                setRevokeResults([...revokeResultsRef.current]);
                setStage('revoke-result');
                setLoading(false);
            }
            return;
        }

        if (txOperation.phase === 'error') {
            const group = revokeQueueRef.current[0];
            const errMsg = txOperation.error || t('proxy.details.revocationFailed');

            if (group?.signerKind === KIND.ledger) {
                const code = setDeviceError(errMsg, true);
                if (code) {
                    setActiveOperationId(null);
                    return;
                }
            }

            revokeResultsRef.current.push({
                realAddress: group?.realAddress ?? '',
                relationshipCount: group?.relationshipIds.length ?? 0,
                success: false,
                error: errMsg,
            });
            revokeQueueRef.current.shift();
            setActiveOperationId(null);

            if (revokeQueueRef.current.length > 0) {
                void processNextRevokeGroup();
            } else {
                passwordRef.current = '';
                setSubmittingInSheet(false);
                setShowRevokeSheet(false);
                setRevokeResults([...revokeResultsRef.current]);
                setStage('revoke-result');
                setLoading(false);
            }
        }
    }, [txOperation, activeOperationId]);

    useEffect(() => {
        if (realAccount) requestPortfolioRefresh(realAccount.address, { burst: true, force: true });
    }, [realAccount?.address]);

    const saveHeroRename = async () => {
        setEditingName(false);
        const trimmed = editValue.trim();
        if (!trimmed || !realAccount || trimmed === realAccount.label) return;
        try {
            const newState = await sendMessage('rename_account', { address: realAccount.address, newLabel: trimmed });
            walletState.value = newState;
        } catch (err) {
            debug('[ProxyDetails]', 'rename_account failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const toggle = (id: string) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const selectedDefs = accountDefs.filter((d) => selected.has(d.id));

    const realIsMultisig = realAccount ? isMultisig(realAccount) : false;

    const canRevokeSelected = useMemo(() => {
        if (selectedDefs.length === 0) return false;
        if (!realAccount) return false;
        if (!hasCapability(realAccount, 'can_be_proxy_real') && !isMultisig(realAccount)) return false;
        return selectedDefs.every((d) => d.verified === true);
    }, [selectedDefs, realAccount]);

    const revokeDisabledHint =
        selected.size > 0 && !canRevokeSelected
            ? t(
                  realAccount && isWatchOnly(realAccount)
                      ? 'common:execution.watchOnlyCannotSign'
                      : 'proxy.details.revokeDisabledUnverified',
              )
            : '';

    const forgetDisabled = selected.size === 0 || loading;
    const revokeDisabled = selected.size === 0 || !canRevokeSelected || loading;

    const handleRevokeClick = () => {
        if (Object.values(announcementCounts).some(({ own }) => own > 0)) {
            setShowRevokeBlockedAlert(true);
        } else if (realIsMultisig && realAccount) {
            revokeProxyViaMultisig.value = {
                definitions: selectedDefs.map((d) => ({
                    delegate: d.delegateAddress,
                    proxyType: d.proxyType,
                    delay: d.delay,
                })),
            };
            selectAccount(realAccount.address);
            push('multisig-initiate');
        } else {
            setShowRevokeSheet(true);
        }
    };

    const needsPassword = realAccount ? !isDeviceSigner(realAccount) : false;

    const handleBatchForget = async () => {
        if (!realAccount) return;
        setLoading(true);
        try {
            const ids = [...selected];
            let latestState = state;
            for (const relationshipId of ids) {
                const def = accountDefs.find((d) => d.id === relationshipId);
                latestState = await sendMessage('remove_proxy_relationship', {
                    delegateAddress: def?.delegateAddress ?? '',
                    relationshipId,
                });
            }
            walletState.value = latestState;
            setSelected(new Set());
            setShowForgetConfirm(false);
            const remaining = (latestState.proxyRelationships ?? []).filter(
                (r) => r.realAddress === detailId && r.kind === KIND.proxy,
            );
            if (remaining.length === 0) pop();
        } catch (err) {
            debug('[ProxyDetails]', 'batch forget / remove_proxy_relationship failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setLoading(false);
        }
    };

    const startBatchRevoke = (auth?: AuthResult) => {
        const groups = new Map<string, string[]>();
        for (const d of selectedDefs) {
            const arr = groups.get(d.realAddress) ?? [];
            arr.push(d.id);
            groups.set(d.realAddress, arr);
        }
        const queue: RevokeGroup[] = [];
        for (const [realAddress, relationshipIds] of groups) {
            const realAcct = accounts.find((a) => a.address === realAddress);
            if (!realAcct) continue;
            queue.push({
                realAddress,
                relationshipIds,
                signerKind: resolveSignerKind(realAcct),
            });
        }

        revokeQueueRef.current = queue;
        revokeResultsRef.current = [];
        operationSignerKindRef.current = queue[0]?.signerKind ?? 'software';
        passwordRef.current = auth?.password ?? revokePassword;
        passkeyPrfRef.current = auth?.passkeyPrfOutput;
        setSubmittingInSheet(true);
        setRevokePassword('');
        setLoading(true);
        void processNextRevokeGroup();
    };

    const processNextRevokeGroup = async () => {
        const group = revokeQueueRef.current[0];
        if (!group) return;

        try {
            const result = await sendMessage('batch_revoke_proxies_onchain', {
                definitionIds: group.relationshipIds,
                ...(group.signerKind === 'software' || group.signerKind === 'multisig'
                    ? {
                          password: passwordRef.current || undefined,
                          passkeyPrfOutput: passkeyPrfRef.current,
                      }
                    : {}),
            });
            setActiveOperationId(result.operationId);
        } catch (err) {
            debug('[ProxyDetails]', 'batch_revoke_proxies_onchain failed', errDetail(err));
            const errMsg = (err as Error).message;

            if (group.signerKind === KIND.ledger) {
                const code = setDeviceError(err, true);
                if (code) return;
            }

            revokeResultsRef.current.push({
                realAddress: group.realAddress,
                relationshipCount: group.relationshipIds.length,
                success: false,
                error: errMsg,
            });
            revokeQueueRef.current.shift();
            if (revokeQueueRef.current.length > 0) {
                void processNextRevokeGroup();
            } else {
                passwordRef.current = '';
                setSubmittingInSheet(false);
                setShowRevokeSheet(false);
                setRevokeResults([...revokeResultsRef.current]);
                setStage('revoke-result');
                setLoading(false);
            }
        }
    };

    const handleRevokeDone = async () => {
        passwordRef.current = '';
        let latestState = walletState.value;
        try {
            latestState = await sendMessage('get_state');
            walletState.value = latestState;
        } catch (err) {
            debug('[ProxyDetails]', 'get_state in handleRevokeDone failed', errDetail(err));
        }

        const remaining = (latestState.proxyRelationships ?? []).filter(
            (r) => r.realAddress === detailId && r.kind === KIND.proxy,
        );

        if (remaining.length === 0) {
            pop();
            return;
        }

        setStage('details');
        setRevokeResults([]);
        setSelected(new Set());

        try {
            const verified = await sendMessage('verify_proxy_relationships');
            walletState.value = verified;
        } catch (err) {
            debug('[ProxyDetails]', 'verify_proxy_relationships in handleRevokeDone failed', errDetail(err));
        }
    };

    if (accountDefs.length === 0 && stage !== 'revoke-result') {
        return (
            <div class="screen-body">
                <Header title={t('proxy.details.screenTitle')} onBack={() => pop()} />
                <div class="screen-content u-text-center u-color-3" style={{ paddingTop: 'var(--sp-8)' }}>
                    {t('proxy.details.noDefinitions')}
                </div>
                <ErrorSheet txOperation={txOperation} error={error} onClose={() => setError('')} />
            </div>
        );
    }

    if (!realAccount) {
        return (
            <div class="screen-body">
                <Header title={t('proxy.details.screenTitle')} onBack={() => pop()} />
                <div
                    class="screen-content u-text-center u-color-3 u-flex u-flex-col u-gap-3"
                    style={{ paddingTop: 'var(--sp-8)' }}
                >
                    <div>{t('proxy.details.accountRemoved')}</div>
                    <div class="u-text-xs">{t('proxy.details.accountRemovedHint', { count: accountDefs.length })}</div>
                </div>
                <div class="screen-footer">
                    <Button
                        fullWidth
                        variant="secondary"
                        onClick={async () => {
                            try {
                                let latest: PopupState = walletState.value;
                                for (const d of accountDefs) {
                                    latest = (await sendMessage('remove_proxy_relationship', {
                                        delegateAddress: d.delegateAddress,
                                        relationshipId: d.id,
                                    })) as PopupState;
                                }
                                walletState.value = latest;
                                pop();
                            } catch (err) {
                                debug(
                                    '[ProxyDetails]',
                                    'remove_proxy_relationship when account removed failed',
                                    errDetail(err),
                                );
                                setError((err as Error).message);
                            }
                        }}
                    >
                        {t('proxy.details.forgetAll', { count: accountDefs.length })}
                    </Button>
                </div>
                <ErrorSheet txOperation={txOperation} error={error} onClose={() => setError('')} />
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
                        headerTitle: t('proxy.details.screenTitle'),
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
                    headerTitle: t('proxy.details.screenTitle'),
                    status: announcementResult.status,
                    title: announcementResult.title,
                    txHash: announcementResult.txHash,
                    blockHash: announcementResult.blockHash,
                    innerTxHash: announcementResult.innerTxHash,
                    error: announcementResult.error,
                    network,
                    onDone: () => setAnnouncementResult(null),
                    doneLabel: i18n.t('common:operationResult.doneLabel'),
                })}
            />
        );
    }

    if (stage === 'revoke-result') {
        const allSuccess = revokeResults.every((r) => r.success);
        const successCount = revokeResults.reduce((sum, r) => sum + (r.success ? r.relationshipCount : 0), 0);
        const totalCount = revokeResults.reduce((sum, r) => sum + r.relationshipCount, 0);
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        return (
            <>
                <OperationResultScreen
                    txOperation={txOperation}
                    {...buildBatchResult({
                        headerTitle: t('proxy.details.screenTitle'),
                        tone: allSuccess ? 'success' : 'warning',
                        title: allSuccess
                            ? t('proxy.details.revokedSuccess', { count: successCount })
                            : t('proxy.details.revokedPartial', { success: successCount, total: totalCount }),
                        items: revokeResults.map((r) => ({
                            success: r.success,
                            txHash: r.txHash,
                            blockHash: r.blockHash,
                            error: r.error,
                        })),
                        network,
                        primaryAction: {
                            label: i18n.t('common:operationResult.doneLabel'),
                            fullWidth: true,
                            onClick: handleRevokeDone,
                        },
                    })}
                />
                <ErrorSheet txOperation={txOperation} error={error} onClose={() => setError('')} />
            </>
        );
    }

    const accountMenu = (
        <ContextMenu
            items={[
                {
                    label: t('menu.addProxyType'),
                    icon: <PlusCircleIcon />,
                    onClick: () => openAddProxyTypeFlow(realAccount.address, state.proxyRelationships),
                },
                ...buildAccountContextMenuItems(
                    realAccount,
                    {
                        onCopyAddress: (addr) => {
                            void navigator.clipboard
                                .writeText(addr)
                                .catch(
                                    catchDebug('[ProxyDetails]', 'copy address failed', () =>
                                        setError(t('proxy.details.copyFailed')),
                                    ),
                                );
                        },
                        onViewOnExplorer: isFinney ? (addr) => openTaoswapPortfolio(addr) : undefined,
                        onRename: (account) => {
                            setEditValue(account.label);
                            setEditingName(true);
                        },
                    },
                    { exclude: ['pin', 'remove'] },
                ),
                {
                    label: t('proxy.details.forgetButtonLabel', { count: selected.size }),
                    icon: <TrashIcon />,
                    onClick: () => setShowForgetConfirm(true),
                    disabled: forgetDisabled,
                },
                {
                    label: t('proxy.details.revokeButtonLabel', { count: selected.size }),
                    icon: <XCircleIcon />,
                    onClick: handleRevokeClick,
                    danger: true,
                    disabled: revokeDisabled,
                },
            ]}
            isOpen={menuOpen}
            onToggle={() => setMenuOpen((value) => !value)}
        />
    );

    return (
        <div class="screen-body">
            <Header title={t('proxy.details.screenTitle')} onBack={() => pop()} right={accountMenu} />

            <div class="screen-content">
                <div class="account-detail-block">
                    <div class="u-flex u-items-center u-gap-3">
                        <Identicon address={realAccount.address} size={40} />
                        <div class="u-flex-1 u-min-w-0 u-flex u-items-center u-gap-2">
                            {editingName ? (
                                <RenameInput
                                    value={editValue}
                                    onInput={setEditValue}
                                    onSave={saveHeroRename}
                                    onCancel={() => setEditingName(false)}
                                />
                            ) : (
                                <span class="account-label truncate">{realAccount.label}</span>
                            )}
                            <div class="spacer" />
                            <Badge variant="pure">{t('proxy.details.realAccountBadge')}</Badge>
                        </div>
                    </div>

                    <div class="u-flex-col u-gap-3 u-mt-3">
                        <div class="u-flex u-items-center u-gap-2">
                            <span class="detail-label">{t('common:address')}</span>
                            <span class="u-flex-1 u-min-w-0 truncate u-role-address u-text-sm u-color-1">
                                {truncateMiddle(realAccount.address, 12, 10)}
                            </span>
                        </div>
                        <AccountMetricRow
                            label={t('common:balance')}
                            value={formatBalanceMetricFromRao(heroBalanceRao)}
                            target="portfolio"
                        />
                        <AccountMetricRow
                            label={t('common:staked')}
                            value={formatStakedMetricFromPortfolio(portfolio.value, realAccount.address)}
                            target="stakes"
                            address={realAccount.address}
                        />
                    </div>
                </div>

                <CollapsibleSection
                    title={t('proxy.details.pendingAnnouncementsTitle')}
                    count={announcementCount}
                    defaultExpanded
                    hidden={announcementCount === 0}
                >
                    {walletDelegateAddresses.map((delAddr) => {
                        const delAcct = accounts.find((a) => a.address === delAddr);
                        const cancelMode = delAcct && isMultisig(delAcct) ? ('multisig' as const) : ('direct' as const);
                        return (
                            <AnnouncementSection
                                key={delAddr}
                                accountAddress={delAddr}
                                cancelMode={cancelMode}
                                multisigAccount={cancelMode === 'multisig' ? delAcct : undefined}
                                allAccounts={accounts}
                                proxyRelationships={state.proxyRelationships}
                                onResult={setAnnouncementResult}
                                onCountChange={(all, own) => handleAnnouncementCountChange(delAddr, all, own)}
                            />
                        );
                    })}
                </CollapsibleSection>

                <CollapsibleSection
                    title={t('proxy.details.proxyRelationshipsTitle')}
                    count={accountDefs.length}
                    defaultExpanded
                    trailing={<Badge variant="proxy">{t('proxy.details.delegateBadge')}</Badge>}
                >
                    {accountDefs.map((def) => {
                        const delegateAcct = accounts.find((a) => a.address === def.delegateAddress);
                        const delegateName = delegateAcct?.label ?? truncateMiddle(def.delegateAddress, 10, 8);
                        const isSelected = selected.has(def.id);
                        const delayStr = formatProxyBadge(def.proxyType, def.delay);
                        const vStatus = getProxyRelationshipChainStatus(def.verified);
                        const vLabel = getVerificationLabel(vStatus);

                        return (
                            <div key={def.id} onClick={() => toggle(def.id)} class="controller-card">
                                {delegateAcct ? (
                                    <button
                                        type="button"
                                        class="account-link"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            navigateToAccount(delegateAcct);
                                        }}
                                    >
                                        <Identicon address={def.delegateAddress} size={24} />
                                        <div class="u-flex-1 u-min-w-0">
                                            <div class="account-label truncate">{delegateName}</div>
                                            <TruncatedAddress address={def.delegateAddress} class="account-address" />
                                        </div>
                                    </button>
                                ) : (
                                    <Tooltip text={t('proxy.details.accountNotInWallet')} class="u-flex-1 u-min-w-0">
                                        <div class="account-link account-link--disabled">
                                            <Identicon address={def.delegateAddress} size={24} />
                                            <div class="u-flex-1 u-min-w-0">
                                                <div class="account-label truncate">{delegateName}</div>
                                                <TruncatedAddress
                                                    address={def.delegateAddress}
                                                    class="account-address"
                                                />
                                            </div>
                                        </div>
                                    </Tooltip>
                                )}
                                <Badge variant={vLabel.variant}>{vLabel.text}</Badge>
                                <Badge variant="proxy">{delayStr}</Badge>
                                {deprecatedTypes.has(def.proxyType) && (
                                    <Badge variant="warning">{t('proxy.details.deprecatedBadge')}</Badge>
                                )}
                                <button
                                    type="button"
                                    aria-label={`${isSelected ? 'Deselect' : 'Select'} ${delegateName} proxy relationship`}
                                    aria-pressed={isSelected}
                                    class="u-flex u-items-center u-cursor-pointer u-p-0"
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                    }}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        toggle(def.id);
                                    }}
                                >
                                    <Checkbox checked={isSelected} color="var(--proxy)" />
                                </button>
                            </div>
                        );
                    })}
                </CollapsibleSection>
            </div>

            <div class="screen-footer">
                <div class="detail-action-grid">
                    <Button
                        fullWidth
                        size="sm"
                        variant="secondary"
                        onClick={() => openAddProxyTypeFlow(realAccount.address, state.proxyRelationships)}
                    >
                        {t('proxy.details.addTypeButton')}
                    </Button>
                    <div>
                        <Tooltip text={revokeDisabledHint || t('proxy.details.revokeTooltip')}>
                            <Button
                                fullWidth
                                size="sm"
                                variant="danger"
                                disabled={revokeDisabled}
                                onClick={handleRevokeClick}
                            >
                                {t('proxy.details.revokeButtonLabel', { count: selected.size })}
                            </Button>
                        </Tooltip>
                    </div>
                    <div class="detail-action-grid__wide">
                        <Tooltip text={t('proxy.details.forgetTooltip')}>
                            <Button
                                fullWidth
                                size="sm"
                                variant="ghost"
                                aria-label={`${t('proxy.details.forgetButtonLabel', { count: selected.size })} from wallet`}
                                disabled={forgetDisabled}
                                onClick={() => setShowForgetConfirm(true)}
                            >
                                {t('proxy.details.forgetButtonLabel', { count: selected.size })}
                            </Button>
                        </Tooltip>
                    </div>
                </div>
            </div>

            <AlertSheet
                open={showForgetConfirm}
                onClose={() => setShowForgetConfirm(false)}
                tone="warning"
                title={t('proxy.details.forgetAlertTitle')}
                description={t('proxy.details.forgetAlertDescription', { count: selected.size })}
                actions={[
                    {
                        label: loading ? t('proxy.details.removingButton') : t('proxy.details.forgetButton'),
                        variant: 'danger',
                        onClick: handleBatchForget,
                    },
                    { label: t('common:cancel'), variant: 'secondary', onClick: () => setShowForgetConfirm(false) },
                ]}
            />

            <BottomSheet
                open={showRevokeSheet}
                onClose={() => {
                    if (!submittingInSheet) {
                        setShowRevokeSheet(false);
                        setRevokePassword('');
                    }
                }}
                title={t('proxy.details.revokeSheetTitle')}
            >
                <div class="u-flex-col u-gap-4">
                    <div class="sheet-text">{t('proxy.details.revokeSheetIntro', { count: selected.size })}</div>
                    <FeeBreakdown
                        items={
                            revokeFeeRao
                                ? [
                                      {
                                          label: t('proxy.details.transactionFee'),
                                          amountRao: revokeFeeRao,
                                          type: 'fee' as const,
                                      },
                                  ]
                                : []
                        }
                        loading={!revokeFeeRao}
                    />
                    {needsPassword && (
                        <AuthConfirm
                            onAuth={(auth) => startBatchRevoke(auth)}
                            password={revokePassword}
                            onPasswordChange={(v) => setRevokePassword(v)}
                            loading={loading}
                            placeholder={t('proxy.details.passwordPlaceholder')}
                        />
                    )}
                    {submittingInSheet && showRevokeSheet && !showQrFlow && (
                        <TxProgressInline txOperation={txOperation ?? null} />
                    )}
                    {showQrFlow && uosPayloadHex && activeOperationId && (
                        <QrSigningFlow
                            uosPayloadHex={uosPayloadHex}
                            requestId={activeOperationId}
                            onCancel={() => {
                                dismissQrFlow();
                                setLoading(false);
                                setActiveOperationId(null);
                            }}
                            onBack={() => {
                                dismissQrFlow();
                                setLoading(false);
                                setActiveOperationId(null);
                                setSubmittingInSheet(false);
                            }}
                            onRegeneratePayload={regeneratePayload}
                        />
                    )}
                    {!showQrFlow && (
                        <div class="u-flex-col u-gap-2">
                            <Button
                                fullWidth
                                variant="danger"
                                disabled={(needsPassword && !revokePassword.trim()) || loading}
                                onClick={() => startBatchRevoke()}
                            >
                                {loading ? t('proxy.details.revokingButton') : t('proxy.details.revokeButton')}
                            </Button>
                            <Button
                                fullWidth
                                variant="secondary"
                                disabled={submittingInSheet}
                                onClick={() => {
                                    setShowRevokeSheet(false);
                                    setRevokePassword('');
                                }}
                            >
                                {t('common:cancel')}
                            </Button>
                        </div>
                    )}
                </div>
            </BottomSheet>
            <AlertSheet
                open={showRevokeBlockedAlert}
                onClose={() => setShowRevokeBlockedAlert(false)}
                tone="warning"
                title={t('proxy.details.revokeBlockedTitle')}
                description={t('proxy.details.revokeBlockedDescription')}
                actions={[
                    {
                        label: t('common:dismiss'),
                        variant: 'secondary',
                        onClick: () => setShowRevokeBlockedAlert(false),
                    },
                ]}
            />
            {(deviceErrorCode !== null || txOperation?.dispatchOutcome === 'unknown') && (
                <DeviceErrorSheet
                    txOperation={txOperation}
                    error={deviceError}
                    errorCode={deviceErrorCode}
                    isDevice={operationSignerKindRef.current !== 'software'}
                    isLedger={operationSignerKindRef.current === KIND.ledger}
                    onRetry={() => {
                        clearDeviceError();
                        void processNextRevokeGroup();
                    }}
                    onDismiss={() => {
                        const group = revokeQueueRef.current[0];
                        revokeResultsRef.current.push({
                            realAddress: group?.realAddress ?? '',
                            relationshipCount: group?.relationshipIds.length ?? 0,
                            success: false,
                            error: deviceError ?? 'Device error',
                        });
                        revokeQueueRef.current.shift();
                        clearDeviceError();
                        if (revokeQueueRef.current.length > 0) {
                            void processNextRevokeGroup();
                        } else {
                            passwordRef.current = '';
                            setSubmittingInSheet(false);
                            setShowRevokeSheet(false);
                            setRevokeResults([...revokeResultsRef.current]);
                            setStage('revoke-result');
                            setLoading(false);
                        }
                    }}
                />
            )}
            <ErrorSheet txOperation={txOperation} error={error} onClose={() => setError('')} />
        </div>
    );
}
