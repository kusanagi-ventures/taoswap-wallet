/**
 * Popup screen: PureProxyDetails.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { RenameInput } from '../../components/RenameInput';
import { pop, push, switchTab } from '../../lib/navigate';
import { useIsMounted } from '../../lib/useIsMounted';
import { navigateToAccount } from '../../lib/account-navigation';
import type { EstimateFeeResult } from '../../../shared/messages';
import { sendMessage } from '../../lib/api';
import {
    walletState,
    selectedProxyDetailId,
    sendTaoPrefilledSender,
    sendTaoPrefilledRecipient,
    activeAccount,
    destroyPureProxyOnOpen,
    selectAccount,
} from '../../lib/store';
import { resolveAddressLabel, truncateMiddle } from '../../lib/format';
import { multisigReserveItems, type MultisigReserves } from '../../lib/multisig-reserve-items';
import { managingController } from '../lib/managingController';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { POST_EXECUTE_SYNC_DELAY_MS, FINNEY_GENESIS_HASH } from '../../../shared/constants';
import { openTaoswapPortfolio } from '../../lib/external-links';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import {
    buildAddressDetail,
    buildAnnouncementResult,
    buildErrorResult,
    buildNestedResult,
    buildSingleResult,
} from '../../lib/result-builders';
import { Header } from '../../components/Header';
import { Button, Identicon, Badge, Checkbox, Tooltip } from '../../components/ui';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { AlertSheet } from '../../components/AlertSheet';
import { useHoldingsGate } from '../../components/HoldingsGate';
import { BottomSheet } from '../../components/BottomSheet';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import { TxProgressInline } from '../../components/TxProgressInline';
import { ContextMenu } from '../../components/ContextMenu';
import { ErrorSheet } from '../../components/ErrorSheet';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import { useDeviceError } from '../../lib/useDeviceError';
import { getProxyRelationshipChainStatus, getVerificationLabel } from '../lib/proxy-verification';
import {
    getPureProxyMeta,
    isPureProxy,
    isMultisig,
    isDeviceSigner,
    isLedger,
    isQrSigner,
    KIND,
} from '../../../shared/types';
import type { PopupState, PureProxyHoldings } from '../../../shared/types';
import { awaitsOtherApprovals } from '../../../shared/multisig-utils';
import { resolveUiErrorMessage } from '../../lib/error-message';
import { AccountMetricRow } from '../../components/AccountMetricRow';
import { formatBalanceMetricFromRao } from '../../lib/account-metric-display';
import { FeeBreakdown } from '../../components/FeeBreakdown';
import { WALLET_MANAGED_PURE_PROXY_TYPE, formatProxyBadge } from '../../../domain/proxy';
import { buildPureProxyContextMenuItems, buildDestroyPureProxyItem } from '../../lib/pure-proxy-context-menu';
import { PureProxyMetaExport } from '../components/PureProxyMetaExport';
import { WarningCallout } from '../../components/WarningCallout';
import { XCircleIcon, ChevronRightIcon } from '../../components/icons';
import { AnnouncementSection, type AnnouncementOperationResult } from '../../components/AnnouncementSection';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { SignatoryPicker } from '../components/SignatoryPicker';
import { catchDebug, debug, errDetail } from '../../../shared/logger';
import { formatDelayedProxyResultMessage } from '../../../shared/proxy-timelock';
import { i18n } from '../../../i18n';
import { useTranslation } from '../../../i18n/useTranslation';
type Stage = 'details' | 'result';
type ResultKind = 'destroy' | 'revoke';
type PureProxyChangeCosts = EstimateFeeResult & MultisigReserves;

export function PureProxyDetails() {
    const isMounted = useIsMounted();
    const { t } = useTranslation('accounts');
    const [stage, setStage] = useState<Stage>('details');
    const [announcementResult, setAnnouncementResult] = useState<AnnouncementOperationResult | null>(null);
    const [announcementCount, setAnnouncementCount] = useState(0);
    const [ownAnnouncementCount, setOwnAnnouncementCount] = useState(0);
    const [showDestroySheet, setShowDestroySheet] = useState(false);
    const [showRemoveFromWalletAlert, setShowRemoveFromWalletAlert] = useState(false);
    const [destroyPassword, setDestroyPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [activeOperationId, setActiveOperationId] = useState<string | null>(null);
    const [resultKind, setResultKind] = useState<ResultKind | null>(null);
    const [operationSuccess, setOperationSuccess] = useState(false);
    const [operationError, setOperationError] = useState<string | null>(null);
    const [resultTxHash, setResultTxHash] = useState('');
    const [resultBlockHash, setResultBlockHash] = useState<string | undefined>(undefined);
    const [pureBalanceRao, setPureBalanceRao] = useState<string | null>(null);
    const givenUpRef = useRef<PureProxyHoldings[]>([]);
    const holdingsGate = useHoldingsGate({ onMoveFunds: () => handleWithdraw() });
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [showRevokeSheet, setShowRevokeSheet] = useState(false);
    const [revokePassword, setRevokePassword] = useState('');
    const [showContextMenu, setShowContextMenu] = useState(false);
    const [showMetaExport, setShowMetaExport] = useState(false);
    const [error, setError] = useState('');
    const { error: deviceError, errorCode: deviceErrorCode, setDeviceError, clearDeviceError } = useDeviceError();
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
                debug('[PureProxyDetails]', 'fetch proxy types failed', errDetail(err));
            });
        return () => {
            cancelled = true;
        };
    }, []);
    const [editingName, setEditingName] = useState(false);
    const [editValue, setEditValue] = useState('');
    const [submittingInSheet, setSubmittingInSheet] = useState(false);
    const [syncCompleted, setSyncCompleted] = useState(false);
    const [revokeCosts, setRevokeCosts] = useState<PureProxyChangeCosts | null>(null);
    const [destroyCosts, setDestroyCosts] = useState<PureProxyChangeCosts | null>(null);
    const passwordRef = useRef('');
    const operationIsLedgerRef = useRef(false);
    /** Of the controller that signed: another one may manage the Pure Proxy once its relations are read again. */
    const sentRef = useRef({ awaitsApprovals: false, delay: 0, multisig: null as string | null });
    const operationIsDeviceRef = useRef(false);

    const { status: txOperation } = useTxOperationStatus({
        operationId: activeOperationId ?? undefined,
        enabled: Boolean(activeOperationId),
    });

    const state = walletState.value;
    const isFinney = state.network.genesisHash === FINNEY_GENESIS_HASH;
    const detailId = selectedProxyDetailId.value;
    const accounts = state?.accounts ?? [];

    const pureProxyAccount = useMemo(
        () => accounts.find((a) => a.address === detailId && isPureProxy(a)),
        [accounts, detailId],
    );

    const controllerRelations = useMemo(() => {
        if (!detailId) return [];
        const rels = (state.proxyRelationships ?? []).filter(
            (r) => r.kind === KIND.pure_proxy && r.realAddress === detailId,
        );
        return rels.flatMap((r) => {
            const account = accounts.find((a) => a.address === r.delegateAddress);
            return account ? [{ account, relationship: r }] : [];
        });
    }, [accounts, detailId, state.proxyRelationships]);

    const externalDelegates = useMemo(() => {
        if (!detailId) return [];
        return (state.proxyRelationships ?? [])
            .filter((r) => r.kind === KIND.pure_proxy && r.realAddress === detailId)
            .filter((r) => !accounts.some((a) => a.address === r.delegateAddress))
            .map((r) => ({ address: r.delegateAddress, relationship: r }));
    }, [accounts, detailId, state.proxyRelationships]);

    const anyControllerEntry = useMemo(
        () => managingController(detailId, controllerRelations, accounts),
        [detailId, controllerRelations, accounts],
    );
    const anyControllerAccount = anyControllerEntry?.account ?? null;
    const controllerDelay = anyControllerEntry?.relationship.delay ?? 0;
    const meta = pureProxyAccount ? getPureProxyMeta(pureProxyAccount, state?.pureProxyMetas ?? []) : undefined;

    const multisigController = anyControllerAccount && isMultisig(anyControllerAccount) ? anyControllerAccount : null;
    const announcingMultisig = useMemo(
        () => controllerRelations.find((c) => isMultisig(c.account))?.account,
        [controllerRelations],
    );

    const [multisigSignatoryAddress, setMultisigSignatoryAddress] = useState<string | null>(() => {
        if (!multisigController || multisigController.signer.kind !== KIND.multisig) return null;
        const sigs = multisigController.signer.signatories;
        if (activeAccount.value?.address && sigs.includes(activeAccount.value.address))
            return activeAccount.value.address;
        return accounts.find((a) => sigs.includes(a.address))?.address ?? null;
    });
    useEffect(() => {
        if (!multisigController || multisigController.signer.kind !== KIND.multisig) {
            setMultisigSignatoryAddress(null);
            return;
        }
        const sigs = multisigController.signer.signatories;
        setMultisigSignatoryAddress((prev) => {
            if (prev && sigs.includes(prev) && accounts.some((a) => a.address === prev)) return prev;
            if (activeAccount.value?.address && sigs.includes(activeAccount.value.address))
                return activeAccount.value.address;
            return accounts.find((a) => sigs.includes(a.address))?.address ?? null;
        });
    }, [multisigController, accounts]);

    const needsPasswordForMultisig = useMemo(() => {
        if (!multisigSignatoryAddress) return false;
        const sigAcct = accounts.find((a) => a.address === multisigSignatoryAddress);
        return sigAcct ? !isDeviceSigner(sigAcct) : false;
    }, [multisigSignatoryAddress, accounts]);

    const isQrSigningAccount = useMemo(() => {
        if (!anyControllerAccount) return null;
        if (isMultisig(anyControllerAccount) && multisigSignatoryAddress) {
            return accounts.find((a) => a.address === multisigSignatoryAddress) ?? null;
        }
        return anyControllerAccount;
    }, [anyControllerAccount, multisigSignatoryAddress, accounts]);
    const isQrSignerFlag = useMemo(
        () => (isQrSigningAccount ? isQrSigner(isQrSigningAccount) : false),
        [isQrSigningAccount],
    );
    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId: activeOperationId,
        phase: txOperation?.phase,
        isQrSigner: isQrSignerFlag,
    });

    // Selection logic
    useEffect(() => {
        setSelected((prev) => {
            const validIds = new Set(controllerRelations.map((c) => c.relationship.id));
            const pruned = new Set([...prev].filter((id) => validIds.has(id)));
            return pruned.size !== prev.size ? pruned : prev;
        });
    }, [controllerRelations]);

    const toggle = (id: string) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const selectedDefs = controllerRelations.filter((c) => selected.has(c.relationship.id));

    const canRevokeSelected = useMemo(() => {
        return selectedDefs.length > 0;
    }, [selectedDefs]);

    const wouldRemoveLastAny = useMemo(() => {
        const allAnyIds = controllerRelations
            .filter((c) => c.relationship.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE)
            .map((c) => c.relationship.id);
        const remainingAny = allAnyIds.filter((id) => !selected.has(id));
        return remainingAny.length === 0 && allAnyIds.length > 0;
    }, [controllerRelations, selected]);

    const revokeDisabledHint = wouldRemoveLastAny
        ? t('pureProxy.details.revokeDisabledLastAny', { type: WALLET_MANAGED_PURE_PROXY_TYPE })
        : '';

    useEffect(() => {
        setSyncCompleted(false);
        if (!detailId || !pureProxyAccount) return;
        let cancelled = false;
        void sendMessage('sync_pure_proxy_delegates', { pureAddresses: [detailId] })
            .then((s: PopupState) => {
                if (!cancelled) {
                    walletState.value = s;
                    setSyncCompleted(true);
                }
            })
            .catch(catchDebug('[PureProxyDetails]', 'sync_pure_proxy_delegates on mount failed'));
        return () => {
            cancelled = true;
        };
    }, [detailId, pureProxyAccount?.address]);

    const destroyOnOpenConsumed = useRef(false);
    useEffect(() => {
        if (destroyOnOpenConsumed.current || !destroyPureProxyOnOpen.value || !detailId) return;
        destroyOnOpenConsumed.current = true;
        destroyPureProxyOnOpen.value = false;
        openDestroyFlow();
    }, [detailId]);

    useEffect(() => {
        if (!pureProxyAccount) {
            setPureBalanceRao(null);
            return;
        }
        let cancelled = false;
        const addresses = [pureProxyAccount.address];
        void sendMessage('get_account_balances', { addresses })
            .then((result) => {
                if (cancelled) return;
                const raw = result[pureProxyAccount.address];
                setPureBalanceRao(raw ?? null);
            })
            .catch(
                catchDebug('[PureProxyDetails]', 'get_account_balances for pure failed', () => {
                    if (!cancelled) setPureBalanceRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [pureProxyAccount?.address]);

    useEffect(() => {
        if (!showRevokeSheet || selectedDefs.length === 0 || !detailId || !anyControllerAccount) {
            setRevokeCosts(null);
            return;
        }
        let cancelled = false;
        const defs = selectedDefs.map((d) => ({
            delegate: d.relationship.delegateAddress,
            proxyType: d.relationship.proxyType,
            delay: d.relationship.delay,
        }));

        const feePromise: Promise<PureProxyChangeCosts> =
            anyControllerAccount && isMultisig(anyControllerAccount) && multisigSignatoryAddress
                ? sendMessage('estimate_multisig_fee', {
                      multisigAddress: anyControllerAccount.address,
                      signatoryAddress: multisigSignatoryAddress,
                      operationType: 'revoke_proxy_type' as const,
                      params: { definitions: defs },
                      viaPureProxy: detailId,
                  })
                : sendMessage('estimate_proxy_fee', {
                      kind: 'revoke-pure-types' as const,
                      realAddress: detailId,
                      delegateAddress: anyControllerAccount.address,
                      definitions: defs,
                  });

        void feePromise
            .then((result) => {
                if (!cancelled) setRevokeCosts(result);
            })
            .catch(
                catchDebug('[PureProxyDetails]', 'estimate revoke proxy type fee failed', () => {
                    if (!cancelled) setRevokeCosts(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [showRevokeSheet, selectedDefs.length, detailId, anyControllerAccount?.address, multisigSignatoryAddress]);

    useEffect(() => {
        if (!showDestroySheet || !detailId || !anyControllerAccount || !meta) {
            setDestroyCosts(null);
            return;
        }
        let cancelled = false;

        const feePromise: Promise<PureProxyChangeCosts> =
            anyControllerAccount && isMultisig(anyControllerAccount) && multisigSignatoryAddress
                ? sendMessage('estimate_multisig_fee', {
                      multisigAddress: anyControllerAccount.address,
                      signatoryAddress: multisigSignatoryAddress,
                      operationType: 'kill_pure_proxy' as const,
                      params: {
                          pureAddress: detailId,
                          spawner: meta.spawner,
                          proxyType: meta.proxyType,
                          spawnerIndex: meta.spawnerIndex,
                          creationHeight: meta.creationHeight,
                          creationExtrinsicIndex: meta.creationExtrinsicIndex,
                      },
                      viaPureProxy: detailId,
                  })
                : sendMessage('estimate_proxy_fee', {
                      kind: 'kill-pure' as const,
                      realAddress: detailId,
                      delegateAddress: anyControllerAccount.address,
                      spawner: meta.spawner,
                      spawnerIndex: meta.spawnerIndex,
                      creationHeight: meta.creationHeight,
                      creationExtrinsicIndex: meta.creationExtrinsicIndex,
                  });

        void feePromise
            .then((costs) => {
                if (!cancelled) setDestroyCosts(costs);
            })
            .catch(
                catchDebug('[PureProxyDetails]', 'estimate destroy/kill pure fee failed', () => {
                    if (!cancelled) setDestroyCosts(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [showDestroySheet, detailId, anyControllerAccount?.address, meta, multisigSignatoryAddress]);

    useEffect(() => {
        if (!txOperation || !activeOperationId) return;

        if (txOperation.phase === 'done') {
            setResultTxHash(txOperation.txHash ?? '');
            setResultBlockHash(txOperation.blockHash);
            setActiveOperationId(null);
            setOperationSuccess(true);
            if (submittingInSheet) {
                setSubmittingInSheet(false);
                setShowRevokeSheet(false);
                setShowDestroySheet(false);
            }
            setStage('result');
            setLoading(false);
            passwordRef.current = '';
            if (detailId && resultKind === 'revoke') {
                setTimeout(
                    () => void sendMessage('sync_pure_proxy_delegates', { pureAddresses: [detailId] }),
                    POST_EXECUTE_SYNC_DELAY_MS,
                );
            }
            return;
        }

        if (txOperation.phase === 'error') {
            setActiveOperationId(null);
            const errMsg = txOperation.error || 'Operation failed.';
            const code = setDeviceError(errMsg, operationIsLedgerRef.current);
            if (submittingInSheet) {
                setSubmittingInSheet(false);
                setShowRevokeSheet(false);
                setShowDestroySheet(false);
            }
            setLoading(false);
            passwordRef.current = '';
            if (!code) {
                setOperationError(errMsg);
                setStage('result');
            }
        }
    }, [txOperation, activeOperationId, submittingInSheet, resultKind, detailId]);

    const needsPassword = useMemo(() => {
        if (!anyControllerAccount) return false;
        return !isDeviceSigner(anyControllerAccount);
    }, [anyControllerAccount]);

    const isLedgerSigner = useMemo(() => {
        if (anyControllerAccount && isMultisig(anyControllerAccount)) {
            if (!multisigSignatoryAddress) return false;
            const sigAcct = accounts.find((a) => a.address === multisigSignatoryAddress);
            return sigAcct ? isLedger(sigAcct) : false;
        }
        return anyControllerAccount ? isLedger(anyControllerAccount) : false;
    }, [anyControllerAccount, multisigSignatoryAddress, accounts]);

    const isDeviceSignerFlag = useMemo(() => {
        if (anyControllerAccount && isMultisig(anyControllerAccount)) {
            if (!multisigSignatoryAddress) return false;
            const sigAcct = accounts.find((a) => a.address === multisigSignatoryAddress);
            return sigAcct ? isDeviceSigner(sigAcct) : false;
        }
        return anyControllerAccount ? isDeviceSigner(anyControllerAccount) : false;
    }, [anyControllerAccount, multisigSignatoryAddress, accounts]);

    const savePureProxyRename = async () => {
        setEditingName(false);
        const trimmed = editValue.trim();
        if (!trimmed || !pureProxyAccount || trimmed === pureProxyAccount.label) return;
        try {
            walletState.value = await sendMessage('rename_account', {
                address: pureProxyAccount.address,
                newLabel: trimmed,
            });
        } catch (err) {
            debug('[PureProxyDetails]', 'rename Pure Proxy failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const handleWithdraw = () => {
        sendTaoPrefilledSender.value = pureProxyAccount!.address;
        push('send');
    };

    function openDestroyFlow() {
        if (!detailId) return;
        setError('');
        void holdingsGate
            .check({ pureProxyAddress: detailId }, (givenUp) => {
                givenUpRef.current = givenUp;
                setShowDestroySheet(true);
            })
            .catch(
                catchDebug('[PureProxyDetails]', 'read what the Pure Proxy holds failed', (err) =>
                    setError(resolveUiErrorMessage(err)),
                ),
            );
    }

    const startDestroy = async (auth?: AuthResult) => {
        if (!detailId || !anyControllerAccount) return;
        operationIsLedgerRef.current = isLedgerSigner;
        sentRef.current = {
            awaitsApprovals: awaitsOtherApprovals(anyControllerAccount),
            delay: controllerDelay,
            multisig: multisigController?.address ?? null,
        };
        operationIsDeviceRef.current = isDeviceSignerFlag;
        setSubmittingInSheet(true);
        setLoading(true);
        setResultKind('destroy');
        setOperationError(null);
        setOperationSuccess(false);
        setResultTxHash('');
        setResultBlockHash(undefined);

        try {
            if (anyControllerAccount && isMultisig(anyControllerAccount) && multisigSignatoryAddress && meta) {
                const result = await sendMessage('start_multisig_operation', {
                    multisigAddress: anyControllerAccount.address,
                    signatoryAddress: multisigSignatoryAddress,
                    operationType: 'kill_pure_proxy',
                    params: {
                        pureAddress: detailId,
                        spawner: meta.spawner,
                        proxyType: meta.proxyType,
                        spawnerIndex: meta.spawnerIndex,
                        creationHeight: meta.creationHeight,
                        creationExtrinsicIndex: meta.creationExtrinsicIndex,
                    },
                    viaPureProxy: detailId,
                    givenUp: givenUpRef.current,
                    ...(needsPasswordForMultisig
                        ? { password: auth?.password, passkeyPrfOutput: auth?.passkeyPrfOutput }
                        : {}),
                });
                setActiveOperationId(result.operationId);
            } else {
                const result = await sendMessage('kill_pure_proxy_onchain', {
                    pureProxyAddress: detailId,
                    givenUp: givenUpRef.current,
                    ...(needsPassword
                        ? {
                              password: (auth?.password ?? destroyPassword) || undefined,
                              passkeyPrfOutput: auth?.passkeyPrfOutput,
                          }
                        : {}),
                });
                setActiveOperationId(result.operationId);
            }
        } catch (err) {
            debug('[PureProxyDetails]', 'startDestroy / kill_pure failed', errDetail(err));
            const code = setDeviceError(err, operationIsLedgerRef.current);
            setShowDestroySheet(false);
            setSubmittingInSheet(false);
            setLoading(false);
            if (!code) {
                setOperationError(resolveUiErrorMessage(err));
                setStage('result');
            }
        }
    };

    const startRevoke = async (auth?: AuthResult) => {
        if (!detailId || selectedDefs.length === 0 || !anyControllerAccount) return;
        operationIsLedgerRef.current = isLedgerSigner;
        sentRef.current = {
            awaitsApprovals: awaitsOtherApprovals(anyControllerAccount),
            delay: controllerDelay,
            multisig: multisigController?.address ?? null,
        };
        operationIsDeviceRef.current = isDeviceSignerFlag;
        setSubmittingInSheet(true);
        setLoading(true);
        setResultKind('revoke');
        setOperationError(null);
        setOperationSuccess(false);
        setResultTxHash('');
        setResultBlockHash(undefined);

        const defs = selectedDefs.map((d) => ({
            delegate: d.relationship.delegateAddress,
            proxyType: d.relationship.proxyType,
            delay: d.relationship.delay,
        }));

        try {
            if (anyControllerAccount && isMultisig(anyControllerAccount) && multisigSignatoryAddress) {
                const result = await sendMessage('start_multisig_operation', {
                    multisigAddress: anyControllerAccount.address,
                    signatoryAddress: multisigSignatoryAddress,
                    operationType: 'revoke_proxy_type',
                    params: { definitions: defs },
                    viaPureProxy: detailId,
                    ...(needsPasswordForMultisig
                        ? { password: auth?.password, passkeyPrfOutput: auth?.passkeyPrfOutput }
                        : {}),
                });
                setActiveOperationId(result.operationId);
            } else {
                const result = await sendMessage('revoke_pure_proxy_types_onchain', {
                    pureProxyAddress: detailId,
                    definitions: defs,
                    ...(needsPassword
                        ? {
                              password: (auth?.password ?? revokePassword) || undefined,
                              passkeyPrfOutput: auth?.passkeyPrfOutput,
                          }
                        : {}),
                });
                setActiveOperationId(result.operationId);
            }
        } catch (err) {
            debug('[PureProxyDetails]', 'startRevoke / revoke_pure_proxy_types failed', errDetail(err));
            const code = setDeviceError(err, operationIsLedgerRef.current);
            setShowRevokeSheet(false);
            setSubmittingInSheet(false);
            setLoading(false);
            if (!code) {
                setOperationError((err as Error).message);
                setStage('result');
            }
        }
    };

    const handleResultDone = async () => {
        passwordRef.current = '';
        let latestState: PopupState = walletState.value;
        try {
            latestState = await sendMessage('get_state');
            walletState.value = latestState;
        } catch (err) {
            debug('[PureProxyDetails]', 'get_state in handleResultDone failed', errDetail(err));
        }
        try {
            if (detailId) await sendMessage('sync_pure_proxy_delegates', { pureAddresses: [detailId] });
        } catch (err) {
            debug('[PureProxyDetails]', 'sync_pure_proxy_delegates in handleResultDone failed', errDetail(err));
        }
        if (!isMounted()) return;

        if (!latestState.accounts.some((a) => a.address === detailId)) {
            if (resultKind === 'destroy') {
                if (latestState.accounts.length > 0) selectAccount(latestState.accounts[0].address);
                switchTab('home');
            } else {
                pop();
            }
            return;
        }

        // Account still exists — reset result state and return to details view.
        setResultTxHash('');
        setResultBlockHash(undefined);
        setStage('details');
        setOperationSuccess(false);
        setOperationError(null);
        setResultKind(null);
        setSelected(new Set());
    };

    const resultTitles: Record<ResultKind, { success: string; failed: string; announcedTitle: string }> = {
        destroy: {
            success: t('pureProxy.details.resultDestroySuccess'),
            failed: t('pureProxy.details.resultDestroyFailed'),
            announcedTitle: t('pureProxy.details.resultDestroyAnnouncedTitle'),
        },
        revoke: {
            success: t('pureProxy.details.resultRevokeSuccess'),
            failed: t('pureProxy.details.resultRevokeFailed'),
            announcedTitle: t('pureProxy.details.resultRevokeAnnouncedTitle'),
        },
    };

    const buildMultisigFooter = (multisig: string | null, onDone: () => void) =>
        operationSuccess && multisig
            ? {
                  secondaryActions: [
                      {
                          label: t('pureProxy.details.viewMultisigOps'),
                          variant: 'primary' as const,
                          fullWidth: true,
                          onClick: () => {
                              selectAccount(multisig);
                              switchTab('home');
                              push('multisig-details');
                          },
                      },
                  ],
                  primaryAction: {
                      label: i18n.t('common:operationResult.doneLabel'),
                      variant: 'secondary' as const,
                      fullWidth: true,
                      onClick: onDone,
                  },
              }
            : {
                  primaryAction: {
                      label: i18n.t('common:operationResult.doneLabel'),
                      fullWidth: true,
                      onClick: onDone,
                  },
              };

    if (!detailId) {
        return (
            <div class="screen-body">
                <Header title={t('pureProxy.details.screenTitle')} onBack={() => pop()} />
                <div class="screen-content u-text-center u-color-3" style={{ paddingTop: 'var(--sp-8)' }}>
                    {t('pureProxy.details.noSelection')}
                </div>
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
                        headerTitle: t('pureProxy.details.screenTitle'),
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
        const props =
            announcementResult.status === 'success'
                ? buildSingleResult({
                      headerTitle: t('pureProxy.details.screenTitle'),
                      tone: 'success',
                      title: announcementResult.title,
                      txHash: announcementResult.txHash,
                      blockHash: announcementResult.blockHash,
                      network,
                      primaryAction: {
                          label: i18n.t('common:operationResult.doneLabel'),
                          fullWidth: true,
                          onClick: () => setAnnouncementResult(null),
                      },
                  })
                : buildErrorResult({
                      headerTitle: t('pureProxy.details.screenTitle'),
                      tone: 'error',
                      title: announcementResult.title,
                      txHash: announcementResult.txHash,
                      blockHash: announcementResult.blockHash,
                      innerTxHash: announcementResult.innerTxHash,
                      network,
                      error: announcementResult.error,
                      primaryAction: {
                          label: i18n.t('common:operationResult.doneLabel'),
                          fullWidth: true,
                          onClick: () => setAnnouncementResult(null),
                      },
                  });
        return <OperationResultScreen txOperation={announcementResult.operation} {...props} />;
    }

    if (stage === 'result') {
        const titles = resultKind ? resultTitles[resultKind] : resultTitles['destroy'];
        const errorMsg = operationError?.includes('InsufficientBalance')
            ? t('pureProxy.details.insufficientBalanceFallback')
            : operationError;
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        const { awaitsApprovals, delay, multisig } = sentRef.current;
        const footer = buildMultisigFooter(multisig, handleResultDone);
        const isDelayedAnnounce =
            operationSuccess && delay > 0 && (resultKind === 'destroy' || resultKind === 'revoke');

        if (!operationSuccess) {
            return (
                <OperationResultScreen
                    txOperation={txOperation}
                    {...buildErrorResult({
                        headerTitle: t('pureProxy.details.screenTitle'),
                        tone: 'warning',
                        title: titles.failed,
                        network,
                        error: errorMsg || undefined,
                        ...footer,
                    })}
                />
            );
        }

        if (awaitsApprovals) {
            return (
                <OperationResultScreen
                    txOperation={txOperation}
                    {...buildSingleResult({
                        headerTitle: t('pureProxy.details.screenTitle'),
                        tone: 'success',
                        title: t('multisig.initiate.resultTitle'),
                        message: t('multisig.initiate.resultMessage'),
                        txHash: resultTxHash || undefined,
                        blockHash: resultBlockHash,
                        network,
                        ...footer,
                    })}
                />
            );
        }

        if (isDelayedAnnounce) {
            return (
                <OperationResultScreen
                    txOperation={txOperation}
                    {...buildAnnouncementResult({
                        headerTitle: t('pureProxy.details.screenTitle'),
                        title: titles.announcedTitle,
                        message: formatDelayedProxyResultMessage(delay, walletState.value.blockTimeSeconds),
                        txHash: resultTxHash || undefined,
                        blockHash: resultBlockHash,
                        network,
                        ...footer,
                    })}
                />
            );
        }

        return (
            <OperationResultScreen
                txOperation={txOperation}
                {...buildSingleResult({
                    headerTitle: t('pureProxy.details.screenTitle'),
                    tone: 'success',
                    title: titles.success,
                    txHash: resultTxHash || undefined,
                    blockHash: resultBlockHash,
                    network,
                    ...footer,
                })}
            />
        );
    }

    if (!pureProxyAccount && !activeOperationId) {
        return (
            <OperationResultScreen
                txOperation={txOperation}
                {...buildSingleResult({
                    headerTitle: t('pureProxy.details.screenTitle'),
                    tone: 'success',
                    title: t('pureProxy.details.removedFromWallet'),
                    network: { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint },
                    details: detailId ? [buildAddressDetail(detailId, state.accounts)] : undefined,
                    primaryAction: { label: t('common:back'), onClick: () => pop() },
                })}
            />
        );
    }

    if (!pureProxyAccount) {
        return (
            <div class="screen-body">
                <Header title={t('pureProxy.details.screenTitle')} showBack={false} />
                <div class="screen-content" />
            </div>
        );
    }

    const fallbackSpawner = controllerRelations.length === 0 ? (meta?.spawner ?? null) : null;

    const showProxyTypeInMeta = meta && controllerRelations.length === 0;
    const accountMenu = (
        <ContextMenu
            items={[
                ...buildPureProxyContextMenuItems(
                    pureProxyAccount,
                    {
                        onAddType: () => push('pure-proxy-add-type'),
                        onAddFunds: () => {
                            sendTaoPrefilledRecipient.value = pureProxyAccount.address;
                            push('send');
                        },
                        onWithdraw: handleWithdraw,
                        onRename: () => {
                            setEditValue(pureProxyAccount.label);
                            setEditingName(true);
                        },
                        onCopyAddress: () => void navigator.clipboard.writeText(pureProxyAccount.address),
                        onViewOnExplorer: isFinney ? () => openTaoswapPortfolio(pureProxyAccount.address) : undefined,
                        onExportMetadata: () => setShowMetaExport(true),
                        onRemoveFromWallet: () => setShowRemoveFromWalletAlert(true),
                    },
                    {
                        addTypeDisabled: controllerRelations.length === 0,
                        withdrawDisabled: controllerRelations.length === 0,
                        exportMetadataDisabled: !meta,
                    },
                ),
                {
                    label: t('pureProxy.details.revokeButtonLabel', { count: selected.size }),
                    icon: <XCircleIcon />,
                    onClick: () => setShowRevokeSheet(true),
                    danger: true,
                    disabled: selected.size === 0 || !canRevokeSelected || wouldRemoveLastAny || loading,
                },
                buildDestroyPureProxyItem(openDestroyFlow, controllerRelations.length === 0),
            ]}
            isOpen={showContextMenu}
            onToggle={() => setShowContextMenu((prev) => !prev)}
        />
    );

    return (
        <div class="screen-body">
            <Header title={t('pureProxy.details.screenTitle')} onBack={() => pop()} right={accountMenu} />

            <div class="screen-content">
                <div class="account-detail-block">
                    <div class="u-flex u-items-center u-gap-3">
                        <Identicon address={pureProxyAccount.address} size={40} />
                        <div class="u-flex-1 u-min-w-0 u-flex u-items-center u-gap-2">
                            {editingName ? (
                                <RenameInput
                                    value={editValue}
                                    onInput={setEditValue}
                                    onSave={savePureProxyRename}
                                    onCancel={() => setEditingName(false)}
                                />
                            ) : (
                                <span class="account-label truncate">{pureProxyAccount.label}</span>
                            )}
                            <div class="spacer" />
                            <Badge variant="pure">REAL ACCOUNT</Badge>
                        </div>
                    </div>

                    <div class="u-flex-col u-gap-3 u-mt-3">
                        <div class="u-flex u-items-center u-gap-2">
                            <span class="detail-label">{t('common:address')}</span>
                            <span class="u-flex-1 u-min-w-0 truncate u-role-address u-text-sm u-color-1">
                                {truncateMiddle(pureProxyAccount.address, 12, 10)}
                            </span>
                        </div>
                        <AccountMetricRow
                            label={t('common:balance')}
                            value={formatBalanceMetricFromRao(pureBalanceRao)}
                            target="portfolio"
                        />
                        {meta && showProxyTypeInMeta && (
                            <div class="u-flex u-items-center u-gap-2">
                                <span class="detail-label">Proxy Type</span>
                                <span class="u-flex-1 u-min-w-0 u-role-address u-text-sm u-color-1">
                                    {meta.proxyType}
                                </span>
                            </div>
                        )}
                    </div>
                </div>

                <CollapsibleSection
                    title={i18n.t('accounts:pureProxy.pendingAnnouncements')}
                    count={announcementCount}
                    defaultExpanded
                    hidden={announcementCount === 0}
                >
                    <AnnouncementSection
                        accountAddress={pureProxyAccount.address}
                        cancelMode={announcingMultisig ? 'multisig' : 'direct'}
                        multisigAccount={announcingMultisig}
                        allAccounts={accounts}
                        proxyRelationships={state.proxyRelationships}
                        onResult={setAnnouncementResult}
                        onCountChange={(count, own) => {
                            setAnnouncementCount(count);
                            setOwnAnnouncementCount(own);
                        }}
                    />
                </CollapsibleSection>

                <CollapsibleSection
                    title={i18n.t('accounts:pureProxy.relationships')}
                    count={controllerRelations.length + externalDelegates.length}
                    defaultExpanded
                    trailing={<Badge variant="proxy">DELEGATE</Badge>}
                >
                    {multisigController && (
                        <button
                            type="button"
                            class="u-text-sm u-color-3 u-mb-2 u-flex u-items-center u-gap-1 u-cursor-pointer u-text-left u-p-0"
                            style={{ background: 'none', border: 'none' }}
                            onClick={() => {
                                selectAccount(multisigController.address);
                                push('multisig-details');
                            }}
                        >
                            {t('pureProxy.details.operationsExecutedByMultisig')}{' '}
                            <strong class="u-ml-1">
                                {multisigController.label || truncateMiddle(multisigController.address, 6, 4)}
                            </strong>
                            <ChevronRightIcon size={14} />
                        </button>
                    )}
                    {controllerRelations.map(({ account: ctrl, relationship: rel }) => {
                        const isSelected = selected.has(rel.id);
                        const vStatus = getProxyRelationshipChainStatus(syncCompleted ? true : rel.verified);
                        const vLabel = getVerificationLabel(vStatus);
                        return (
                            <div key={rel.id} onClick={() => toggle(rel.id)} class="controller-card">
                                <button
                                    type="button"
                                    class="account-link"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        navigateToAccount(ctrl);
                                    }}
                                >
                                    <Identicon address={ctrl.address} size={24} />
                                    <div class="u-flex-1 u-min-w-0">
                                        <div class="account-label truncate">{ctrl.label}</div>
                                        <TruncatedAddress address={ctrl.address} class="account-address" />
                                    </div>
                                </button>
                                <Badge variant={vLabel.variant}>{vLabel.text}</Badge>
                                <Badge variant="proxy">{formatProxyBadge(rel.proxyType, rel.delay)}</Badge>
                                {deprecatedTypes.has(rel.proxyType) && (
                                    <Badge variant="warning">{i18n.t('accounts:pureProxy.deprecated')}</Badge>
                                )}
                                <button
                                    type="button"
                                    aria-label={`${isSelected ? 'Deselect' : 'Select'} ${ctrl.label} proxy relationship`}
                                    aria-pressed={isSelected}
                                    class="u-flex u-items-center u-cursor-pointer u-p-0"
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                    }}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        toggle(rel.id);
                                    }}
                                >
                                    <Checkbox checked={isSelected} color="var(--pure-text)" />
                                </button>
                            </div>
                        );
                    })}
                    {externalDelegates.map(({ address: extAddr, relationship: rel }) => {
                        const vStatus = getProxyRelationshipChainStatus(syncCompleted ? true : rel.verified);
                        const vLabel = getVerificationLabel(vStatus);
                        return (
                            <div key={rel.id} class="controller-card">
                                <div
                                    class="account-link account-link--disabled"
                                    title={i18n.t('accounts:pureProxy.accountNotAdded')}
                                >
                                    <Identicon address={extAddr} size={24} />
                                    <div class="u-flex-1 u-min-w-0">
                                        <TruncatedAddress address={extAddr} class="account-address" />
                                    </div>
                                </div>
                                <Badge variant="info">{i18n.t('accounts:pureProxy.external')}</Badge>
                                <Tooltip text={t('pureProxy.details.addDelegateTooltip')}>
                                    <button
                                        type="button"
                                        class="u-text-xs u-cursor-pointer"
                                        style={{
                                            background: 'var(--accent-soft, transparent)',
                                            border: 'none',
                                            color: 'var(--accent)',
                                            padding: '2px 6px',
                                            borderRadius: 'var(--r-sm)',
                                        }}
                                        onClick={() => push('add-account')}
                                    >
                                        Add?
                                    </button>
                                </Tooltip>
                                <Badge variant={vLabel.variant}>{vLabel.text}</Badge>
                                <Badge variant="proxy">{formatProxyBadge(rel.proxyType, rel.delay)}</Badge>
                                {deprecatedTypes.has(rel.proxyType) && (
                                    <Badge variant="warning">{i18n.t('accounts:pureProxy.deprecated')}</Badge>
                                )}
                            </div>
                        );
                    })}
                    {fallbackSpawner &&
                        controllerRelations.length === 0 &&
                        externalDelegates.length === 0 &&
                        (() => {
                            const vStatus = getProxyRelationshipChainStatus(syncCompleted ? false : undefined);
                            const vLabel = getVerificationLabel(vStatus);
                            return (
                                <div class="detail-row">
                                    <div class="u-flex u-items-center u-gap-2 u-flex-1 u-min-w-0">
                                        <Identicon address={fallbackSpawner} size={20} />
                                        <span class="u-role-address u-text-xs u-truncate">
                                            {truncateMiddle(fallbackSpawner, 10, 8)}
                                        </span>
                                    </div>
                                    <Badge variant={vLabel.variant}>{vLabel.text}</Badge>
                                    {meta && <Badge variant="proxy">{formatProxyBadge(meta.proxyType, 0)}</Badge>}
                                </div>
                            );
                        })()}
                    {!fallbackSpawner && controllerRelations.length === 0 && externalDelegates.length === 0 && (
                        <div class="detail-row">
                            <span class="u-text-xs u-color-3">{t('pureProxy.details.noController')}</span>
                        </div>
                    )}
                </CollapsibleSection>
            </div>

            <div class="screen-footer">
                <div class="detail-action-grid">
                    <Button
                        fullWidth
                        size="sm"
                        variant="secondary"
                        disabled={controllerRelations.length === 0}
                        onClick={() => push('pure-proxy-add-type')}
                    >
                        Add type
                    </Button>
                    <Button
                        fullWidth
                        size="sm"
                        variant="secondary"
                        disabled={controllerRelations.length === 0}
                        onClick={handleWithdraw}
                    >
                        Withdraw
                    </Button>
                    <div>
                        <Tooltip text={revokeDisabledHint || t('pureProxy.details.revokeTooltip')}>
                            <Button
                                fullWidth
                                size="sm"
                                variant="danger"
                                disabled={selected.size === 0 || !canRevokeSelected || wouldRemoveLastAny || loading}
                                onClick={() => setShowRevokeSheet(true)}
                            >
                                {t('pureProxy.details.revokeButtonLabel', { count: selected.size })}
                            </Button>
                        </Tooltip>
                    </div>
                    <div>
                        <Button
                            fullWidth
                            size="sm"
                            variant="ghost-danger"
                            disabled={controllerRelations.length === 0}
                            onClick={openDestroyFlow}
                        >
                            Destroy
                        </Button>
                    </div>
                </div>
            </div>

            {holdingsGate.sheet}

            {/* Remove from wallet (without on-chain destruction) */}
            <AlertSheet
                open={showRemoveFromWalletAlert}
                onClose={() => setShowRemoveFromWalletAlert(false)}
                tone="warning"
                title={t('pureProxy.details.removeFromWalletTitle')}
                description={t('pureProxy.details.removeFromWalletDescription')}
                actions={[
                    ...(meta
                        ? [
                              {
                                  label: t('pureProxy.details.removeFromWalletExport'),
                                  variant: 'secondary' as const,
                                  onClick: () => {
                                      setShowRemoveFromWalletAlert(false);
                                      setShowMetaExport(true);
                                  },
                              },
                          ]
                        : []),
                    {
                        label: t('pureProxy.details.removeFromWalletConfirm'),
                        variant: 'danger' as const,
                        onClick: async () => {
                            setShowRemoveFromWalletAlert(false);
                            try {
                                const newState = await sendMessage('remove_account', {
                                    address: detailId!,
                                    force: true,
                                });
                                walletState.value = newState;
                                pop();
                            } catch (err) {
                                debug(
                                    '[PureProxyDetails]',
                                    'remove_account (remove from wallet) failed',
                                    errDetail(err),
                                );
                                setError((err as Error).message);
                            }
                        },
                    },
                    {
                        label: t('common:cancel'),
                        variant: 'secondary' as const,
                        onClick: () => setShowRemoveFromWalletAlert(false),
                    },
                ]}
            />

            {/* Destroy Pure Proxy -- BottomSheet */}
            <BottomSheet
                open={showDestroySheet}
                onClose={() => {
                    if (!submittingInSheet) {
                        setShowDestroySheet(false);
                        setDestroyPassword('');
                    }
                }}
                title={t('pureProxy.details.sheetTitle')}
            >
                <div class="u-flex-col u-gap-4">
                    <div class="sheet-text">{t('pureProxy.details.sheetIntro')}</div>
                    {ownAnnouncementCount > 0 && (
                        <WarningCallout messages={[t('pureProxy.details.destroyBlockedDescription')]} />
                    )}
                    {multisigController && (
                        <>
                            <div class="sheet-text">
                                {t('pureProxy.details.executedThroughMultisig')}{' '}
                                <strong>
                                    {multisigController.label || truncateMiddle(multisigController.address, 6, 4)}
                                </strong>
                            </div>
                            <div class="form-label">{t('pureProxy.details.selectSignatory')}</div>
                            <SignatoryPicker
                                multisigAccount={multisigController}
                                allAccounts={state.accounts}
                                proxyRelationships={state.proxyRelationships}
                                selected={multisigSignatoryAddress}
                                onSelect={setMultisigSignatoryAddress}
                            />
                        </>
                    )}
                    {destroyCosts && !ownAnnouncementCount && (
                        <FeeBreakdown
                            items={[
                                {
                                    label: t('pureProxy.details.transactionFee'),
                                    amountRao: destroyCosts.estimatedFeeRao,
                                    type: 'fee',
                                },
                                ...multisigReserveItems(destroyCosts),
                                ...(destroyCosts.depositRefundRao && meta
                                    ? [
                                          {
                                              label: t('pureProxy.details.depositReturnedTo', {
                                                  account: resolveAddressLabel(meta.spawner, accounts, 6, 4),
                                              }),
                                              amountRao: destroyCosts.depositRefundRao,
                                              type: 'refund' as const,
                                          },
                                      ]
                                    : []),
                            ]}
                        />
                    )}
                    {!ownAnnouncementCount &&
                        (anyControllerAccount && isMultisig(anyControllerAccount)
                            ? needsPasswordForMultisig
                            : needsPassword) && (
                            <AuthConfirm
                                onAuth={(auth) => startDestroy(auth)}
                                password={destroyPassword}
                                onPasswordChange={(v) => setDestroyPassword(v)}
                                loading={loading}
                                placeholder={t('pureProxy.details.passwordPlaceholder')}
                            />
                        )}
                    {submittingInSheet && showDestroySheet && !showQrFlow && (
                        <TxProgressInline txOperation={txOperation ?? null} />
                    )}
                    {!showQrFlow && (
                        <div class="u-flex-col u-gap-2">
                            <Button
                                fullWidth
                                variant="danger"
                                disabled={
                                    ownAnnouncementCount > 0 ||
                                    ((anyControllerAccount && isMultisig(anyControllerAccount)
                                        ? needsPasswordForMultisig
                                        : needsPassword) &&
                                        !destroyPassword.trim()) ||
                                    loading
                                }
                                onClick={() => startDestroy()}
                            >
                                {loading
                                    ? t('pureProxy.details.destroyingButton')
                                    : t('pureProxy.details.destroyButton')}
                            </Button>
                            <Button
                                fullWidth
                                variant="secondary"
                                disabled={loading}
                                onClick={() => {
                                    setShowDestroySheet(false);
                                    setDestroyPassword('');
                                }}
                            >
                                {t('common:cancel')}
                            </Button>
                        </div>
                    )}
                </div>
            </BottomSheet>

            {/* Revoke -- BottomSheet */}
            <BottomSheet
                open={showRevokeSheet}
                onClose={() => {
                    if (!submittingInSheet) {
                        setShowRevokeSheet(false);
                        setRevokePassword('');
                    }
                }}
                title={t('pureProxy.details.revokeSheetTitle')}
            >
                <div class="u-flex-col u-gap-4">
                    <div class="sheet-text">
                        {t('pureProxy.details.revokeSheetIntro', {
                            count: selected.size,
                            type: WALLET_MANAGED_PURE_PROXY_TYPE,
                        })}
                    </div>
                    {multisigController && (
                        <>
                            <div class="sheet-text">
                                {t('pureProxy.details.executedThroughMultisig')}{' '}
                                <strong>
                                    {multisigController.label || truncateMiddle(multisigController.address, 6, 4)}
                                </strong>
                            </div>
                            <div class="form-label">{t('pureProxy.details.selectSignatory')}</div>
                            <SignatoryPicker
                                multisigAccount={multisigController}
                                allAccounts={state.accounts}
                                proxyRelationships={state.proxyRelationships}
                                selected={multisigSignatoryAddress}
                                onSelect={setMultisigSignatoryAddress}
                            />
                        </>
                    )}
                    {revokeCosts && (
                        <FeeBreakdown
                            items={[
                                {
                                    label: t('pureProxy.details.transactionFee'),
                                    amountRao: revokeCosts.estimatedFeeRao,
                                    type: 'fee',
                                },
                                ...multisigReserveItems(revokeCosts),
                                ...(revokeCosts.depositRefundRao && revokeCosts.depositRefundRao !== '0'
                                    ? [
                                          {
                                              label: t('pureProxy.details.depositRefund'),
                                              amountRao: revokeCosts.depositRefundRao,
                                              type: 'refund' as const,
                                          },
                                      ]
                                    : []),
                            ]}
                        />
                    )}
                    {(anyControllerAccount && isMultisig(anyControllerAccount)
                        ? needsPasswordForMultisig
                        : needsPassword) && (
                        <AuthConfirm
                            onAuth={(auth) => startRevoke(auth)}
                            password={revokePassword}
                            onPasswordChange={(v) => setRevokePassword(v)}
                            loading={loading}
                            placeholder={t('pureProxy.details.passwordPlaceholder')}
                        />
                    )}
                    {submittingInSheet && showRevokeSheet && !showQrFlow && (
                        <TxProgressInline txOperation={txOperation ?? null} />
                    )}
                    {!showQrFlow && (
                        <div class="u-flex-col u-gap-2">
                            <Button
                                fullWidth
                                variant="danger"
                                disabled={
                                    ((anyControllerAccount && isMultisig(anyControllerAccount)
                                        ? needsPasswordForMultisig
                                        : needsPassword) &&
                                        !revokePassword.trim()) ||
                                    loading
                                }
                                onClick={() => startRevoke()}
                            >
                                {loading ? t('pureProxy.details.revokingButton') : t('pureProxy.details.revokeButton')}
                            </Button>
                            <Button
                                fullWidth
                                variant="secondary"
                                disabled={loading}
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

            {showQrFlow && uosPayloadHex && activeOperationId && (
                <QrSigningFlow
                    uosPayloadHex={uosPayloadHex}
                    requestId={activeOperationId}
                    onCancel={() => {
                        dismissQrFlow();
                        clearDeviceError();
                        setLoading(false);
                        setActiveOperationId(null);
                    }}
                    onBack={() => {
                        dismissQrFlow();
                        clearDeviceError();
                        setLoading(false);
                        setActiveOperationId(null);
                        setSubmittingInSheet(false);
                    }}
                    onRegeneratePayload={regeneratePayload}
                />
            )}

            {(deviceErrorCode !== null || txOperation?.dispatchOutcome === 'unknown') && (
                <DeviceErrorSheet
                    txOperation={txOperation}
                    error={deviceError}
                    errorCode={deviceErrorCode}
                    isDevice={operationIsDeviceRef.current}
                    isLedger={operationIsLedgerRef.current}
                    onRetry={() => clearDeviceError()}
                    onDismiss={() => {
                        setOperationError(deviceError);
                        clearDeviceError();
                        setStage('result');
                    }}
                />
            )}
            <ErrorSheet txOperation={txOperation} error={error} onClose={() => setError('')} />
            {meta && (
                <PureProxyMetaExport
                    open={showMetaExport}
                    onClose={() => setShowMetaExport(false)}
                    address={pureProxyAccount.address}
                    meta={meta}
                    onError={setError}
                />
            )}
        </div>
    );
}
