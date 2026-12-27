/**
 * Popup screen: PureProxyAddType — full-screen add proxy type for pure proxy.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { pop, push, switchTab } from '../../lib/navigate';
import { useIsMounted } from '../../lib/useIsMounted';
import { sendMessage } from '../../lib/api';
import {
    walletState,
    selectedProxyDetailId,
    sendTaoPrefilledRecipient,
    activeAccount,
    selectAccount,
} from '../../lib/store';
import { truncateMiddle, resolveAddressLabel } from '../../lib/format';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { POST_EXECUTE_SYNC_DELAY_MS } from '../../../shared/constants';
import {
    BUTTON_LABEL_SIGN_LEDGER,
    BUTTON_LABEL_CONFIRM_VAULT,
    BUTTON_LABEL_SUBMITTING,
    BUTTON_LABEL_SIGNING,
} from '../../../shared/tx-messages';
import { Header } from '../../components/Header';
import { Button, Identicon } from '../../components/ui';
import { PickerDisplay, PickerTrigger } from '../../components/SurfaceButton';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { hasPendingAddProxyAnnouncement } from './pure-proxy-announcements';
import { AlertSheet } from '../../components/AlertSheet';
import { BottomSheet } from '../../components/BottomSheet';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { TxProgressInline } from '../../components/TxProgressInline';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { buildAnnouncementResult, buildErrorResult, buildSingleResult } from '../../lib/result-builders';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import { useDeviceError } from '../../lib/useDeviceError';
import { isPureProxy, isMultisig, isDeviceSigner, isLedger, isQrSigner, KIND } from '../../../shared/types';
import { awaitsOtherApprovals } from '../../../shared/multisig-utils';
import { signerButtonIcon, signerButtonVariant } from '../../lib/signer-ui';
import { proxyTypeDescription } from '../../lib/proxy-type-description';
import { multisigReserveItems, type MultisigReserves } from '../../lib/multisig-reserve-items';
import type { EstimateFeeResult } from '../../../shared/messages';
import { raoToTaoString } from '../../../shared/utils';
import { BalanceSpinner } from '../../components/BalanceSpinner';
import { FeeBreakdown, DepositLabel } from '../../components/FeeBreakdown';
import { DelayInput } from '../../components/DelayInput';
import { managingController } from '../lib/managingController';
import { WarningCallout } from '../../components/WarningCallout';
import { ChevronDownIcon } from '../../components/icons';
import { SignatoryPicker } from '../components/SignatoryPicker';
import { catchDebug, debug, errDetail } from '../../../shared/logger';

import { useTranslation } from '../../../i18n/useTranslation';
import { resolveTranslation } from '../../../i18n/resolve-translation';

type Stage = 'form' | 'result';

const NO_RESERVES: MultisigReserves = {};

export function PureProxyAddType() {
    const isMounted = useIsMounted();
    const { t } = useTranslation('accounts');
    const [stage, setStage] = useState<Stage>('form');
    const [proxyType, setProxyType] = useState<string>('Any');
    const [delay, setDelay] = useState('0');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [activeOperationId, setActiveOperationId] = useState<string | null>(null);
    const { error, errorCode, setDeviceError, clearDeviceError, clearDeviceCode } = useDeviceError();
    const [operationSuccess, setOperationSuccess] = useState(false);
    const [operationError, setOperationError] = useState<string | null>(null);
    const [resultTxHash, setResultTxHash] = useState('');
    const [resultBlockHash, setResultBlockHash] = useState<string | undefined>(undefined);
    const [showTypePicker, setShowTypePicker] = useState(false);
    const [fetchedTypes, setFetchedTypes] = useState<string[] | null>(null);
    const [proxyTypesError, setProxyTypesError] = useState('');

    useEffect(() => {
        let cancelled = false;
        sendMessage('get_proxy_types')
            .then((types) => {
                if (cancelled) return;
                const active = types.filter((t) => !t.deprecated);
                setFetchedTypes(active.map((t) => t.name));
                setProxyTypesError('');
                if (active.length > 0 && !active.some((t) => t.name === proxyType)) {
                    setProxyType(active[0].name);
                }
            })
            .catch((err) => {
                debug('[PureProxyAddType]', 'fetch proxy types failed', errDetail(err));
                if (!cancelled) {
                    setFetchedTypes([]);
                    setProxyTypesError(t('pureProxy.addType.proxyTypesError'));
                }
            });
        return () => {
            cancelled = true;
        };
    }, []);
    const [pureBalanceRao, setPureBalanceRao] = useState<string | null>(null);
    const [feeRao, setFeeRao] = useState<string | null>(null);
    const [feeError, setFeeError] = useState(false);
    const [feeRetryNonce, setFeeRetryNonce] = useState(0);
    const [depositRao, setDepositRao] = useState<string | null>(null);
    const [reserves, setReserves] = useState<MultisigReserves>(NO_RESERVES);
    const [controllerBalanceRao, setControllerBalanceRao] = useState<string | null>(null);
    const [signatoryBalanceRao, setSignatoryBalanceRao] = useState<string | null>(null);

    const selectedTypeRef = useRef<HTMLButtonElement>(null);
    const operationIsLedgerRef = useRef(false);
    const operationIsDeviceRef = useRef(false);
    /** The type that the order carries: the form may change before its end. */
    const orderedType = useRef('');

    const { status: txOperation } = useTxOperationStatus({
        operationId: activeOperationId ?? undefined,
        enabled: Boolean(activeOperationId),
    });

    const state = walletState.value;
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

    const anyControllerEntry = useMemo(
        () => managingController(detailId, controllerRelations, accounts),
        [detailId, controllerRelations, accounts],
    );
    const anyControllerAccount = anyControllerEntry?.account ?? null;
    const controllerDelay = anyControllerEntry?.relationship.delay ?? 0;

    const multisigController = anyControllerAccount && isMultisig(anyControllerAccount) ? anyControllerAccount : null;

    const [multisigSignatoryAddress, setMultisigSignatoryAddress] = useState<string | null>(() => {
        if (!multisigController || multisigController.signer.kind !== KIND.multisig) return null;
        const sigs = multisigController.signer.signatories;
        if (activeAccount.value?.address && sigs.includes(activeAccount.value.address))
            return activeAccount.value.address;
        return accounts.find((a) => sigs.includes(a.address))?.address ?? null;
    });
    const isQrSignerFlag = useMemo(() => {
        if (anyControllerAccount && isMultisig(anyControllerAccount) && multisigSignatoryAddress) {
            const sig = accounts.find((a) => a.address === multisigSignatoryAddress);
            return sig ? isQrSigner(sig) : false;
        }
        return anyControllerAccount ? isQrSigner(anyControllerAccount) : false;
    }, [anyControllerAccount, multisigSignatoryAddress, accounts]);
    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId: activeOperationId,
        phase: txOperation?.phase,
        isQrSigner: isQrSignerFlag,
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

    const needsPassword = useMemo(() => {
        if (!anyControllerAccount) return false;
        return !isDeviceSigner(anyControllerAccount) && !isMultisig(anyControllerAccount);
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

    const deviceButtonAccount = useMemo(() => {
        if (anyControllerAccount && isMultisig(anyControllerAccount) && multisigSignatoryAddress) {
            return accounts.find((a) => a.address === multisigSignatoryAddress) ?? null;
        }
        return anyControllerAccount;
    }, [anyControllerAccount, multisigSignatoryAddress, accounts]);

    const showAuth =
        anyControllerAccount && isMultisig(anyControllerAccount) ? needsPasswordForMultisig : needsPassword;

    const existingTypeDelayPairs = useMemo(() => {
        if (!anyControllerAccount) return new Set<string>();
        return new Set(
            controllerRelations
                .filter((c) => c.account.address === anyControllerAccount.address)
                .map((c) => `${c.relationship.proxyType}:${c.relationship.delay}`),
        );
    }, [controllerRelations, anyControllerAccount]);

    const parsedDelay = parseInt(delay, 10);
    const validDelay = !isNaN(parsedDelay) && parsedDelay >= 0;
    const proxyTypesReady = fetchedTypes !== null && fetchedTypes.length > 0 && !proxyTypesError;

    const duplicateError =
        proxyType && validDelay && existingTypeDelayPairs.has(`${proxyType}:${parsedDelay}`)
            ? t('pureProxy.addType.duplicateType', { type: proxyType, delay: String(parsedDelay) })
            : '';

    const announcementDuplicate =
        proxyType &&
        validDelay &&
        controllerDelay > 0 &&
        !duplicateError &&
        hasPendingAddProxyAnnouncement(state.pendingAnnouncements, {
            realAddress: detailId ?? '',
            proxyType,
            delay: parsedDelay,
        })
            ? t('pureProxy.addType.announcementDuplicate')
            : '';

    const insufficientPure = useMemo(() => {
        if (!depositRao || depositRao === '0' || pureBalanceRao === null) return false;
        return BigInt(pureBalanceRao) < BigInt(depositRao);
    }, [depositRao, pureBalanceRao]);

    // The signatory pays for a multisig, and reserves its deposit; an announcement's falls on the controller itself.
    const payerBalanceRao = multisigController ? signatoryBalanceRao : controllerBalanceRao;
    const payerReserveRao = multisigController ? reserves.multisigDepositRao : reserves.announcementDepositRao;
    const insufficientPayer =
        feeRao !== null &&
        payerBalanceRao !== null &&
        BigInt(payerBalanceRao) < BigInt(feeRao) + BigInt(payerReserveRao ?? 0);

    const balanceBlocked = insufficientPure || insufficientPayer;

    useEffect(() => {
        if (showTypePicker && selectedTypeRef.current) {
            selectedTypeRef.current.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
        }
    }, [showTypePicker]);

    useEffect(() => {
        if (!pureProxyAccount) {
            setPureBalanceRao(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [pureProxyAccount.address] })
            .then((result) => {
                if (cancelled) return;
                const raw = result[pureProxyAccount.address];
                setPureBalanceRao(raw ?? null);
            })
            .catch(
                catchDebug('[PureProxyAddType]', 'get_account_balances for pure failed', () => {
                    if (!cancelled) setPureBalanceRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [pureProxyAccount?.address]);

    useEffect(() => {
        if (!anyControllerAccount) {
            setControllerBalanceRao(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [anyControllerAccount.address] })
            .then((result) => {
                if (cancelled) return;
                const raw = result[anyControllerAccount.address];
                setControllerBalanceRao(raw ?? null);
            })
            .catch(
                catchDebug('[PureProxyAddType]', 'get_account_balances for controller failed', () => {
                    if (!cancelled) setControllerBalanceRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [anyControllerAccount?.address]);

    useEffect(() => {
        if (!multisigSignatoryAddress) {
            setSignatoryBalanceRao(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [multisigSignatoryAddress] })
            .then((result) => {
                if (cancelled) return;
                const raw = result[multisigSignatoryAddress];
                setSignatoryBalanceRao(raw ?? null);
            })
            .catch(
                catchDebug('[PureProxyAddType]', 'get_account_balances for signatory failed', () => {
                    if (!cancelled) setSignatoryBalanceRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [multisigSignatoryAddress]);

    useEffect(() => {
        setFeeRao(null);
        setDepositRao(null);
        setReserves(NO_RESERVES);
        if (!proxyType || !detailId || !anyControllerAccount || !validDelay || !proxyTypesReady) return;
        let cancelled = false;
        clearDeviceError();
        const controllerAddr = anyControllerAccount.address;

        const feePromise: Promise<EstimateFeeResult & MultisigReserves> =
            anyControllerAccount && isMultisig(anyControllerAccount) && multisigSignatoryAddress
                ? sendMessage('estimate_multisig_fee', {
                      multisigAddress: controllerAddr,
                      signatoryAddress: multisigSignatoryAddress,
                      operationType: 'add_proxy_type' as const,
                      params: { delegateAddress: controllerAddr, proxyType, delay: parsedDelay },
                      viaPureProxy: detailId,
                  })
                : sendMessage('estimate_proxy_fee', {
                      kind: 'add-pure-type' as const,
                      realAddress: detailId,
                      delegateAddress: controllerAddr,
                      proxyType,
                      delay: parsedDelay,
                  });

        void feePromise
            .then((feeResult) => {
                if (cancelled) return;
                setFeeRao(feeResult.estimatedFeeRao);
                setDepositRao(feeResult.depositRao ?? null);
                setReserves(feeResult);
            })
            .catch(
                catchDebug('[PureProxyAddType]', 'fee estimate (add proxy type) failed', () => {
                    if (!cancelled) setFeeError(true);
                }),
            );

        return () => {
            cancelled = true;
        };
    }, [
        proxyType,
        parsedDelay,
        detailId,
        anyControllerAccount?.address,
        multisigSignatoryAddress,
        proxyTypesReady,
        feeRetryNonce,
    ]);

    useEffect(() => {
        if (!txOperation || !activeOperationId) return;

        if (txOperation.phase === 'done') {
            if (txOperation.txHash) {
                setResultTxHash(txOperation.txHash);
                if (txOperation.blockHash) setResultBlockHash(txOperation.blockHash);
            }
            setStage('result');
            setOperationSuccess(true);
            setLoading(false);
            setActiveOperationId(null);
            if (detailId) {
                setTimeout(
                    () => void sendMessage('sync_pure_proxy_delegates', { pureAddresses: [detailId] }),
                    POST_EXECUTE_SYNC_DELAY_MS,
                );
            }
            return;
        }

        if (txOperation.phase === 'error') {
            const opError = txOperation.error || 'Operation failed.';
            setDeviceError(opError, operationIsLedgerRef.current);
            setLoading(false);
            setActiveOperationId(null);
        }
    }, [txOperation, activeOperationId]);

    const startAddType = async (auth?: AuthResult) => {
        if (!detailId || !proxyType || !validDelay || !proxyTypesReady || !anyControllerAccount || feeRao === null)
            return;
        operationIsLedgerRef.current = isLedgerSigner;
        operationIsDeviceRef.current = isDeviceSignerFlag;
        orderedType.current = proxyType;
        setLoading(true);
        clearDeviceError();
        setOperationError(null);
        setOperationSuccess(false);
        setResultTxHash('');
        setResultBlockHash(undefined);

        try {
            if (anyControllerAccount && isMultisig(anyControllerAccount) && multisigSignatoryAddress) {
                const result = await sendMessage('start_multisig_operation', {
                    multisigAddress: anyControllerAccount.address,
                    signatoryAddress: multisigSignatoryAddress,
                    operationType: 'add_proxy_type',
                    params: { delegateAddress: anyControllerAccount.address, proxyType, delay: parsedDelay },
                    viaPureProxy: detailId,
                    ...(needsPasswordForMultisig
                        ? { password: auth?.password, passkeyPrfOutput: auth?.passkeyPrfOutput }
                        : {}),
                });
                setActiveOperationId(result.operationId);
            } else {
                const result = await sendMessage('add_proxy_type_to_pure_proxy', {
                    pureProxyAddress: detailId,
                    proxyType,
                    delay: parsedDelay,
                    ...(needsPassword
                        ? {
                              password: (auth?.password ?? password) || undefined,
                              passkeyPrfOutput: auth?.passkeyPrfOutput,
                          }
                        : {}),
                });
                setActiveOperationId(result.operationId);
            }
        } catch (err) {
            debug('[PureProxyAddType]', 'start add proxy type / multisig operation failed', errDetail(err));
            setDeviceError(err, operationIsLedgerRef.current);
            setLoading(false);
        }
    };

    const handleDone = async () => {
        try {
            if (detailId) await sendMessage('sync_pure_proxy_delegates', { pureAddresses: [detailId] });
        } catch (err) {
            debug('[PureProxyAddType]', 'sync_pure_proxy_delegates in handleDone failed', errDetail(err));
        }
        try {
            const s = await sendMessage('get_state');
            walletState.value = s;
        } catch (err) {
            debug('[PureProxyAddType]', 'get_state in handleDone failed', errDetail(err));
        }
        if (isMounted()) pop();
    };

    const submitLabel = loading
        ? txOperation?.phase === 'submitting' || txOperation?.phase === 'in_block'
            ? BUTTON_LABEL_SUBMITTING
            : isDeviceSignerFlag
              ? isLedgerSigner
                  ? BUTTON_LABEL_SIGN_LEDGER
                  : deviceButtonAccount && isQrSigner(deviceButtonAccount)
                    ? BUTTON_LABEL_CONFIRM_VAULT
                    : BUTTON_LABEL_SIGNING
              : BUTTON_LABEL_SIGNING
        : t('pureProxy.addType.submitButton');

    if (!detailId || !pureProxyAccount) {
        return (
            <div class="screen-body">
                <Header title={t('pureProxy.addType.headerTitle')} onBack={() => pop()} />
                <div class="screen-content u-flex-center">
                    <div class="u-text-sm u-color-danger">{t('pureProxy.addType.noSelection')}</div>
                </div>
            </div>
        );
    }

    if (stage === 'result') {
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        const isAnnouncement = controllerDelay > 0 && operationSuccess;
        const multisigFooter =
            operationSuccess && anyControllerAccount && isMultisig(anyControllerAccount)
                ? {
                      secondaryActions: [
                          {
                              label: t('pureProxy.addType.viewMultisigOps'),
                              variant: 'primary' as const,
                              fullWidth: true,
                              onClick: () => {
                                  selectAccount(anyControllerAccount.address);
                                  switchTab('home');
                                  push('multisig-details');
                              },
                          },
                      ],
                      primaryAction: {
                          label: t('common:done'),
                          variant: 'secondary' as const,
                          fullWidth: true,
                          onClick: handleDone,
                      },
                  }
                : {
                      primaryAction: { label: t('common:done'), fullWidth: true, onClick: handleDone },
                  };

        const detailSubtitle = `${orderedType.current} proxy for ${resolveAddressLabel(detailId, state.accounts, 8, 6)}`;

        if (!operationSuccess) {
            return (
                <OperationResultScreen
                    txOperation={txOperation}
                    {...buildErrorResult({
                        headerTitle: t('pureProxy.addType.headerTitle'),
                        tone: 'warning',
                        title: t('pureProxy.addType.resultFailed'),
                        network,
                        error: operationError || undefined,
                        ...multisigFooter,
                    })}
                />
            );
        }

        if (awaitsOtherApprovals(anyControllerAccount)) {
            return (
                <OperationResultScreen
                    txOperation={txOperation}
                    {...buildSingleResult({
                        headerTitle: t('pureProxy.addType.headerTitle'),
                        tone: 'success',
                        title: t('multisig.initiate.resultTitle'),
                        message: t('multisig.initiate.resultMessage'),
                        txHash: resultTxHash || undefined,
                        blockHash: resultBlockHash,
                        network,
                        details: [{ value: detailSubtitle }],
                        ...multisigFooter,
                    })}
                />
            );
        }

        if (isAnnouncement) {
            return (
                <OperationResultScreen
                    txOperation={txOperation}
                    {...buildAnnouncementResult({
                        headerTitle: t('pureProxy.addType.headerTitle'),
                        title: t('pureProxy.addType.resultAnnounced'),
                        message: t('pureProxy.addType.announceSubtitle'),
                        txHash: resultTxHash || undefined,
                        blockHash: resultBlockHash,
                        network,
                        ...multisigFooter,
                    })}
                />
            );
        }

        return (
            <OperationResultScreen
                txOperation={txOperation}
                {...buildSingleResult({
                    headerTitle: t('pureProxy.addType.headerTitle'),
                    tone: 'success',
                    title: t('pureProxy.addType.resultSuccess'),
                    txHash: resultTxHash || undefined,
                    blockHash: resultBlockHash,
                    network,
                    details: [{ value: detailSubtitle }],
                    ...multisigFooter,
                })}
            />
        );
    }

    const sortedTypes = fetchedTypes ? [...fetchedTypes].sort((a, b) => a.localeCompare(b)) : [];

    return (
        <div class="screen-body">
            <Header
                title={t('pureProxy.addType.headerTitle')}
                showBack={loading ? false : undefined}
                onBack={() => pop()}
            />
            <div class="screen-content">
                <div>
                    <label class="form-label">{t('pureProxy.addType.pureProxyLabel')}</label>
                    <PickerDisplay surface="control">
                        <Identicon address={pureProxyAccount.address} size={28} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label truncate">{pureProxyAccount.label}</div>
                            <TruncatedAddress address={pureProxyAccount.address} class="account-address" />
                        </div>
                        <div class="font-medium u-color-2 u-text-sm u-nowrap u-flex u-items-center">
                            {pureBalanceRao !== null ? (
                                `${raoToTaoString(BigInt(pureBalanceRao))} TAO`
                            ) : (
                                <>
                                    <BalanceSpinner /> TAO
                                </>
                            )}
                        </div>
                    </PickerDisplay>
                </div>

                <div>
                    <label class="form-label">{t('pureProxy.addType.controllerLabel')}</label>
                    {anyControllerAccount ? (
                        <PickerDisplay surface="control">
                            <Identicon address={anyControllerAccount.address} size={28} />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label truncate">{anyControllerAccount.label}</div>
                                <TruncatedAddress address={anyControllerAccount.address} class="account-address" />
                            </div>
                            <div class="font-medium u-color-2 u-text-sm u-nowrap u-flex u-items-center">
                                {controllerBalanceRao !== null ? (
                                    `${raoToTaoString(BigInt(controllerBalanceRao))} TAO`
                                ) : (
                                    <>
                                        <BalanceSpinner /> TAO
                                    </>
                                )}
                            </div>
                        </PickerDisplay>
                    ) : (
                        <WarningCallout messages={[t('pureProxy.addType.noController')]} />
                    )}
                </div>

                <div>
                    <label class="form-label">{t('pureProxy.addType.proxyTypeLabel')}</label>
                    {fetchedTypes === null ? (
                        <PickerDisplay surface="control">
                            <BalanceSpinner />
                            <span class="hint-text">{t('pureProxy.addType.loadingProxyTypes')}</span>
                        </PickerDisplay>
                    ) : proxyTypesError ? (
                        <>
                            <PickerDisplay surface="control">
                                <div class="account-label">{t('pureProxy.addType.proxyTypesUnavailable')}</div>
                            </PickerDisplay>
                            <div class="inline-error">{proxyTypesError}</div>
                        </>
                    ) : (
                        <>
                            <PickerTrigger
                                surface="control"
                                type="button"
                                disabled={!proxyTypesReady}
                                onClick={() => setShowTypePicker(true)}
                            >
                                <div class="account-label u-flex-1">{proxyType}</div>
                                <ChevronDownIcon size={16} color="var(--text-3)" />
                            </PickerTrigger>
                            <div class="hint-text" style={{ marginTop: 'var(--sp-micro)' }}>
                                {proxyTypeDescription(proxyType)}
                            </div>
                        </>
                    )}
                </div>

                <DelayInput value={delay} onChange={setDelay} />

                {duplicateError && <WarningCallout messages={[duplicateError]} />}

                {announcementDuplicate && <WarningCallout messages={[announcementDuplicate]} />}

                {insufficientPure && (
                    <>
                        <WarningCallout messages={[t('pureProxy.addType.insufficientPure')]} />
                        <Button
                            fullWidth
                            variant="secondary"
                            onClick={() => {
                                sendTaoPrefilledRecipient.value = pureProxyAccount.address;
                                push('send');
                            }}
                        >
                            {t('pureProxy.addType.fundPure')}
                        </Button>
                    </>
                )}

                {insufficientPayer && anyControllerAccount && (
                    <>
                        <WarningCallout
                            messages={[
                                multisigController
                                    ? t('common:multisigOp.balanceAlertInsufficient', {
                                          balance: raoToTaoString(BigInt(payerBalanceRao)),
                                      })
                                    : t('pureProxy.addType.insufficientController'),
                            ]}
                        />
                        {!multisigController && (
                            <Button
                                fullWidth
                                variant="secondary"
                                onClick={() => {
                                    sendTaoPrefilledRecipient.value = anyControllerAccount.address;
                                    push('send');
                                }}
                            >
                                {t('pureProxy.addType.fundController')}
                            </Button>
                        )}
                    </>
                )}

                {multisigController && (
                    <>
                        <div class="sheet-text">
                            {t('pureProxy.addType.executedThroughMultisig')}{' '}
                            <strong>
                                {multisigController.label || truncateMiddle(multisigController.address, 6, 4)}
                            </strong>
                        </div>
                        <div class="form-label">{t('pureProxy.addType.selectSignatory')}</div>
                        <SignatoryPicker
                            multisigAccount={multisigController}
                            allAccounts={state.accounts}
                            proxyRelationships={state.proxyRelationships}
                            selected={multisigSignatoryAddress}
                            onSelect={setMultisigSignatoryAddress}
                        />
                    </>
                )}

                {proxyType && feeRao && !duplicateError && !announcementDuplicate && (
                    <FeeBreakdown
                        {...(anyControllerAccount && isMultisig(anyControllerAccount) && multisigSignatoryAddress
                            ? {
                                  headerRow: {
                                      label: t('pureProxy.addType.signatoryBalance'),
                                      value:
                                          signatoryBalanceRao !== null
                                              ? `${raoToTaoString(BigInt(signatoryBalanceRao))} TAO`
                                              : undefined,
                                      loading: signatoryBalanceRao === null,
                                  },
                              }
                            : {})}
                        items={[
                            { label: t('pureProxy.addType.feeLabel'), amountRao: feeRao, type: 'fee' },
                            ...multisigReserveItems(reserves),
                            ...(depositRao && depositRao !== '0'
                                ? [
                                      {
                                          label: <DepositLabel text={t('pureProxy.addType.depositLabel')} />,
                                          amountRao: depositRao,
                                          type: 'deposit' as const,
                                      },
                                  ]
                                : []),
                        ]}
                    />
                )}

                {showAuth && proxyType && feeRao !== null && !balanceBlocked && (
                    <AuthConfirm
                        onAuth={(auth) => startAddType(auth)}
                        password={password}
                        onPasswordChange={(v) => setPassword(v)}
                        loading={loading}
                        disabled={!!duplicateError || !!announcementDuplicate}
                        placeholder={t('pureProxy.addType.passwordPlaceholder')}
                    />
                )}

                {error && errorCode === null && <div class="inline-error">{error}</div>}

                {!showQrFlow && <TxProgressInline txOperation={txOperation ?? null} />}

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
                        }}
                        onRegeneratePayload={regeneratePayload}
                    />
                )}
            </div>
            {!showQrFlow && (
                <div class="screen-footer">
                    <Button
                        fullWidth
                        variant={deviceButtonAccount ? signerButtonVariant(deviceButtonAccount) : 'primary'}
                        disabled={
                            !proxyType ||
                            !validDelay ||
                            !proxyTypesReady ||
                            !!duplicateError ||
                            !!announcementDuplicate ||
                            (showAuth && !password.trim()) ||
                            loading ||
                            feeRao === null ||
                            balanceBlocked
                        }
                        onClick={() => void startAddType()}
                    >
                        {signerButtonIcon(deviceButtonAccount)}
                        {resolveTranslation(submitLabel)}
                    </Button>
                </div>
            )}

            {createPortal(
                <BottomSheet
                    open={showTypePicker}
                    onClose={() => setShowTypePicker(false)}
                    title={t('pureProxy.addType.selectProxyType')}
                >
                    <div class="u-flex-col u-gap-1">
                        {sortedTypes.map((entry) => {
                            const isSelected = proxyType === entry;
                            const existingDelays = controllerRelations
                                .filter((c) => c.relationship.proxyType === entry)
                                .map((c) => c.relationship.delay);
                            return (
                                <button
                                    key={entry}
                                    type="button"
                                    ref={isSelected ? selectedTypeRef : undefined}
                                    onClick={() => {
                                        setProxyType(entry);
                                        setShowTypePicker(false);
                                    }}
                                    class={`controller-card${isSelected ? ' controller-card--selected' : ''}`}
                                >
                                    <div class="u-flex-1 u-min-w-0">
                                        <div class="account-label">{entry}</div>
                                        <div class="option-desc">{proxyTypeDescription(entry)}</div>
                                    </div>
                                    {existingDelays.length > 0 && (
                                        <span
                                            class="type-exists-badge"
                                            style={{ background: 'var(--proxy-soft)', color: 'var(--proxy-text)' }}
                                        >
                                            {existingDelays.length === 1
                                                ? `Delay ${existingDelays[0]}`
                                                : `Delays: ${existingDelays.sort((a, b) => a - b).join(', ')}`}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </BottomSheet>,
                document.body,
            )}

            <AlertSheet
                open={feeError}
                onClose={() => setFeeError(false)}
                tone="error"
                title={t('common:announcement.feeEstimateFailedTitle')}
                description={t('common:announcement.feeEstimateFailedDesc')}
                actions={[
                    {
                        label: t('common:tryAgain'),
                        variant: 'primary',
                        onClick: () => {
                            setFeeError(false);
                            setFeeRetryNonce((n) => n + 1);
                        },
                    },
                    {
                        label: t('common:back'),
                        onClick: () => {
                            setFeeError(false);
                            pop();
                        },
                    },
                ]}
            />

            {(errorCode !== null || txOperation?.dispatchOutcome === 'unknown') && (
                <DeviceErrorSheet
                    txOperation={txOperation}
                    error={error}
                    errorCode={errorCode}
                    dismissLabel={t('common:back')}
                    isDevice={operationIsDeviceRef.current}
                    isLedger={operationIsLedgerRef.current}
                    onRetry={() => clearDeviceError()}
                    onDismiss={() => {
                        clearDeviceError();
                        pop();
                    }}
                    onClose={() => clearDeviceCode()}
                />
            )}
        </div>
    );
}
