/**
 * Popup screen: ProxyCreate.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { pop, swap } from '../../lib/navigate';
import { useIsMounted } from '../../lib/useIsMounted';
import { sendMessage } from '../../lib/api';
import {
    walletState,
    selectedProxyDetailId,
    selectAccount,
    createProxyPrefilledReal,
    createProxyPrefilledDelegate,
    addProxyViaMultisig,
    createProxyLockedReal,
} from '../../lib/store';

import { isValidSS58Address } from '../../../shared/identity';
import { resolveAddressLabel, formatAmount } from '../../lib/format';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { FeeBreakdown, DepositLabel } from '../../components/FeeBreakdown';
import { Header } from '../../components/Header';
import { Button, Identicon, AccountListItem, Checkbox, Tooltip } from '../../components/ui';
import { PickerDisplay, PickerTrigger } from '../../components/SurfaceButton';
import { BalanceSpinner } from '../../components/BalanceSpinner';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { BottomSheet } from '../../components/BottomSheet';
import { AddressField } from '../../components/AddressField';
import { AccountsIcon, ChevronDownIcon, WarningTriangleIcon, HelpCircleIcon } from '../../components/icons';
import { WarningCallout } from '../../components/WarningCallout';
import { TxProgressInline } from '../../components/TxProgressInline';
import { resolveTranslation } from '../../../i18n/resolve-translation';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import { useDeviceError } from '../../lib/useDeviceError';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { buildSingleResult } from '../../lib/result-builders';
import { getAllProxyRelationships } from '../../../domain/proxy';
import {
    BUTTON_LABEL_SIGNING,
    BUTTON_LABEL_SIGN_LEDGER,
    BUTTON_LABEL_CONFIRM_VAULT,
    BUTTON_LABEL_SUBMITTING,
} from '../../../shared/tx-messages';
import { hasCapability } from '../../../domain/capabilities';
import { isDeviceSigner, isLedger, isMultisig, isQrSigner, KIND } from '../../../shared/types';
import { signerButtonIcon, signerButtonVariant } from '../../lib/signer-ui';
import type { VaultAccountPublicInfo } from '../../../shared/types';
import { DelayInput } from '../../components/DelayInput';
import { isSoftwareSigningReady } from '../../lib/transaction-signing-ready';
import { proxyTypeDescription } from '../../lib/proxy-type-description';
import { catchDebug, debug, errDetail } from '../../../shared/logger';
import { i18n } from '../../../i18n';
import { useTranslation } from '../../../i18n/useTranslation';
type Stage = 'form' | 'signing' | 'result';

export function ProxyCreate() {
    const isMounted = useIsMounted();
    const { t } = useTranslation('accounts');
    const [stage, setStage] = useState<Stage>('form');

    const [selectedReal, setSelectedReal] = useState<VaultAccountPublicInfo | null>(null);
    const [delegateAddress, setDelegateAddress] = useState('');
    const [proxyType, setProxyType] = useState<string>('Any');
    const [delay, setDelay] = useState('0');
    const [withRealPaysFee, setWithRealPaysFee] = useState(false);
    const [password, setPassword] = useState('');
    const [estimatedFee, setEstimatedFee] = useState<string | null>(null);
    const [estimatedDeposit, setEstimatedDeposit] = useState<string | null>(null);
    const [realPaysFeeEstimateRao, setRealPaysFeeEstimateRao] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [activeOperationId, setActiveOperationId] = useState<string | null>(null);
    const [txHash, setTxHash] = useState('');
    const [blockHash, setBlockHash] = useState('');
    const { error, errorCode, setDeviceError, clearDeviceError, clearDeviceCode } = useDeviceError();
    /** What the order carries: the form may change before its end. */
    const ordered = useRef({ real: '', delegate: '', proxyType: '' });

    const [showRealPicker, setShowRealPicker] = useState(false);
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
                debug('[ProxyCreate]', 'fetch proxy types failed', errDetail(err));
                if (!cancelled) {
                    setFetchedTypes([]);
                    setProxyTypesError(t('proxy.create.proxyTypesError'));
                }
            });
        return () => {
            cancelled = true;
        };
    }, []);
    const [passkeyAuthed, setPasskeyAuthed] = useState(false);
    const [realLocked, setRealLocked] = useState(false);
    const selectedTypeRef = useRef<HTMLButtonElement>(null);

    const [existingPairs, setExistingPairs] = useState<Array<{ proxyType: string; delay: number }>>([]);
    const [reverseProxyWarning, setReverseProxyWarning] = useState('');
    const [checkingProxies, setCheckingProxies] = useState(false);

    useEffect(() => {
        if (showTypePicker && selectedTypeRef.current) {
            selectedTypeRef.current.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
        }
    }, [showTypePicker]);

    const { status: txOperation } = useTxOperationStatus({
        operationId: activeOperationId ?? undefined,
        enabled: Boolean(activeOperationId),
    });

    const state = walletState.value;
    const accounts = state?.accounts ?? [];
    const eligibleSigners = accounts
        .filter((a) => hasCapability(a, 'can_be_proxy_real') || isMultisig(a))
        .sort((a, b) => a.label.localeCompare(b.label));
    const realIsMultisig = selectedReal ? isMultisig(selectedReal) : false;

    useEffect(() => {
        const prefilledReal = createProxyPrefilledReal.value;
        if (prefilledReal) {
            const found = eligibleSigners.find((a) => a.address === prefilledReal);
            if (found) setSelectedReal(found);
            createProxyPrefilledReal.value = '';
        }
        const prefilledDelegate = createProxyPrefilledDelegate.value;
        if (prefilledDelegate) {
            setDelegateAddress(prefilledDelegate);
            createProxyPrefilledDelegate.value = '';
        }
        const locked = createProxyLockedReal.value;
        if (locked) {
            setRealLocked(true);
            createProxyLockedReal.value = false;
        }
    }, []);

    const isLedgerSigner = selectedReal ? isLedger(selectedReal) : false;
    const isQrSignerFlag = selectedReal ? isQrSigner(selectedReal) : false;
    const isDeviceSignerFlag = selectedReal ? isDeviceSigner(selectedReal) : false;

    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId: activeOperationId,
        phase: txOperation?.phase,
        isQrSigner: isQrSignerFlag,
    });

    const [realBalance, setRealBalance] = useState<number | null>(null);

    useEffect(() => {
        const addr = selectedReal?.address;
        if (!addr) {
            setRealBalance(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [addr] })
            .then((r) => {
                if (cancelled) return;
                const raw = r[addr];
                setRealBalance(raw != null ? Number(BigInt(raw)) / 1_000_000_000 : null);
            })
            .catch(
                catchDebug('[ProxyCreate]', 'get_account_balances for real failed', () => {
                    if (!cancelled) setRealBalance(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [selectedReal?.address]);

    useEffect(() => {
        if (!txOperation || !activeOperationId) return;

        if (txOperation.phase === 'done') {
            if (txOperation.txHash) {
                setTxHash(txOperation.txHash);
                if (txOperation.blockHash) setBlockHash(txOperation.blockHash);
            }
            setStage('result');
            setLoading(false);
            setActiveOperationId(null);
            sendMessage('verify_proxy_relationships')
                .then((s) => {
                    walletState.value = s;
                })
                .catch(catchDebug('[ProxyCreate]', 'verify_proxy_relationships after create tx failed'));
            return;
        }

        if (txOperation.phase === 'error') {
            const opError = txOperation.error || t('proxy.create.proxyCreationFailed');
            setDeviceError(opError, isLedgerSigner);
            setLoading(false);
            setActiveOperationId(null);
        }
    }, [txOperation, activeOperationId, isLedgerSigner]);

    const trimmedDelegate = delegateAddress.trim();
    const validDelegate = isValidSS58Address(trimmedDelegate);
    const delegateAcct = accounts.find((a) => a.address === trimmedDelegate);

    useEffect(() => {
        if (!selectedReal || !validDelegate || selectedReal.address === trimmedDelegate) {
            setExistingPairs([]);
            setReverseProxyWarning('');
            return;
        }
        let cancelled = false;
        setCheckingProxies(true);

        Promise.all([
            sendMessage('query_chain_proxies', { delegateAddress: trimmedDelegate, realAddress: selectedReal.address }),
            sendMessage('query_chain_proxies', { delegateAddress: selectedReal.address, realAddress: trimmedDelegate }),
        ])
            .then(([forward, reverse]) => {
                if (cancelled) return;
                const pairs = forward.proxies.map((p: { proxyType: string; delay: number }) => ({
                    proxyType: p.proxyType,
                    delay: p.delay,
                }));
                setExistingPairs(pairs);
                if (reverse.proxies.length > 0) {
                    const types = reverse.proxies.map((p: { proxyType: string }) => p.proxyType).join(', ');
                    setReverseProxyWarning(
                        `Reverse proxy exists: ${resolveAddressLabel(trimmedDelegate, state.accounts, 8, 6)} is already a real account for ${resolveAddressLabel(selectedReal.address, state.accounts, 8, 6)} (${types})`,
                    );
                } else {
                    setReverseProxyWarning('');
                }
            })
            .catch(
                catchDebug('[ProxyCreate]', 'query_chain_proxies for pair check failed', () => {
                    if (!cancelled) {
                        setExistingPairs([]);
                        setReverseProxyWarning('');
                    }
                }),
            )
            .finally(() => {
                if (!cancelled) setCheckingProxies(false);
            });

        return () => {
            cancelled = true;
        };
    }, [selectedReal?.address, trimmedDelegate, validDelegate]);
    const delegateSameAsReal = selectedReal && trimmedDelegate === selectedReal.address;
    const delegateError = delegateSameAsReal ? t('proxy.create.delegateSameAsReal') : '';
    const parsedDelay = parseInt(delay, 10);
    const validDelay = !isNaN(parsedDelay) && parsedDelay >= 0;
    const proxyTypesReady = fetchedTypes !== null && fetchedTypes.length > 0 && !proxyTypesError;

    const selectedPairExists = existingPairs.some((p) => p.proxyType === proxyType && p.delay === parsedDelay);
    const existingRels = getAllProxyRelationships(state?.proxyRelationships ?? []);
    const pairTrackedInWallet =
        selectedPairExists &&
        existingRels.some(
            (r) =>
                r.kind === KIND.proxy &&
                r.delegateAddress === trimmedDelegate &&
                r.realAddress === selectedReal?.address &&
                r.proxyType === proxyType &&
                r.delay === parsedDelay,
        );
    const canImportInline = selectedPairExists && !pairTrackedInWallet && !!delegateAcct;

    const canEstimate =
        selectedReal &&
        validDelegate &&
        validDelay &&
        proxyTypesReady &&
        selectedReal.address !== trimmedDelegate &&
        !checkingProxies &&
        !selectedPairExists &&
        !realIsMultisig;
    const canContinueMultisig =
        realIsMultisig &&
        selectedReal &&
        validDelegate &&
        validDelay &&
        proxyTypesReady &&
        selectedReal.address !== trimmedDelegate &&
        !checkingProxies &&
        !selectedPairExists;
    const canSubmit =
        canEstimate &&
        estimatedFee !== null &&
        (isDeviceSignerFlag || isSoftwareSigningReady(undefined, { password, passkeyAuthed }));

    const [importing, setImporting] = useState(false);
    const [estimatingFee, setEstimatingFee] = useState(false);

    useEffect(() => {
        if (!canEstimate || !selectedReal) {
            setEstimatedFee(null);
            setEstimatedDeposit(null);
            setEstimatingFee(false);
            return;
        }
        let cancelled = false;
        setEstimatingFee(true);
        setEstimatedFee(null);
        setEstimatedDeposit(null);
        clearDeviceError();
        void (async () => {
            try {
                const result = await sendMessage('estimate_proxy_fee', {
                    kind: 'create',
                    realAddress: selectedReal.address,
                    delegateAddress: trimmedDelegate,
                    proxyType,
                    delay: parsedDelay,
                    withRealPaysFee,
                });
                if (!cancelled) {
                    setEstimatedFee(result.estimatedFeeRao);
                    setEstimatedDeposit(result.depositRao ?? null);
                    setRealPaysFeeEstimateRao(result.realPaysFeeEstimateRao ?? null);
                }
            } catch (err) {
                debug('[ProxyCreate]', 'estimate_proxy_fee failed', errDetail(err));
                if (!cancelled) setDeviceError(err, false);
            } finally {
                if (!cancelled) setEstimatingFee(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [
        selectedReal?.address,
        trimmedDelegate,
        proxyType,
        parsedDelay,
        withRealPaysFee,
        checkingProxies,
        selectedPairExists,
        proxyTypesReady,
    ]);

    const handleInlineImport = async () => {
        if (!selectedReal || !delegateAcct) return;
        clearDeviceError();
        setImporting(true);
        try {
            const newState = await sendMessage('add_proxy_relationship', {
                delegateAddress: trimmedDelegate,
                realAddress: selectedReal.address,
                proxyType,
                delay: parsedDelay,
            });
            walletState.value = newState;
            try {
                const verified = await sendMessage('verify_proxy_relationships');
                walletState.value = verified;
            } catch (err) {
                debug('[ProxyCreate]', 'verify_proxy_relationships after inline import failed', errDetail(err));
            }
            if (!isMounted()) return;
            selectedProxyDetailId.value = selectedReal.address;
            swap('proxy-details');
        } catch (err) {
            debug('[ProxyCreate]', 'add_proxy_relationship / inline import failed', errDetail(err));
            setDeviceError((err as Error).message, false);
        } finally {
            setImporting(false);
        }
    };

    const handleAuth = (auth: AuthResult) => {
        if (auth.passkeyPrfOutput) setPasskeyAuthed(true);
        void handleSubmit(auth);
    };

    const handleSubmit = async (auth?: AuthResult) => {
        if (!canEstimate || estimatedFee === null || !selectedReal) return;
        if (!isDeviceSignerFlag && !isSoftwareSigningReady(auth, { password, passkeyAuthed })) return;
        if (activeOperationId) return;
        ordered.current = { real: selectedReal.address, delegate: trimmedDelegate, proxyType };
        setLoading(true);
        clearDeviceError();
        try {
            const result = await sendMessage('create_proxy_onchain', {
                realAddress: selectedReal.address,
                delegateAddress: trimmedDelegate,
                proxyType,
                delay: parsedDelay,
                withRealPaysFee,
                ...(isDeviceSignerFlag
                    ? {}
                    : {
                          password: auth?.password ?? password,
                          passkeyPrfOutput: auth?.passkeyPrfOutput,
                      }),
            });
            setActiveOperationId(result.operationId);
            setStage('signing');
        } catch (err) {
            debug('[ProxyCreate]', 'create_proxy_onchain failed', errDetail(err));
            setDeviceError(err, isLedgerSigner);
            setLoading(false);
        }
    };

    const submitLabel = loading
        ? txOperation?.phase === 'submitting' || txOperation?.phase === 'in_block'
            ? BUTTON_LABEL_SUBMITTING
            : isDeviceSignerFlag
              ? isLedgerSigner
                  ? BUTTON_LABEL_SIGN_LEDGER
                  : selectedReal && isQrSigner(selectedReal)
                    ? BUTTON_LABEL_CONFIRM_VAULT
                    : BUTTON_LABEL_SIGNING
              : BUTTON_LABEL_SIGNING
        : isDeviceSignerFlag
          ? isLedgerSigner
              ? t('proxy.create.signLedgerCreate')
              : selectedReal && isQrSigner(selectedReal)
                ? t('proxy.create.signVaultCreate')
                : t('proxy.create.signCreate')
          : t('proxy.create.signCreate');

    if (stage === 'result') {
        const sent = ordered.current;
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        return (
            <OperationResultScreen
                txOperation={txOperation}
                {...buildSingleResult({
                    headerTitle: t('proxy.create.screenTitle'),
                    tone: 'success',
                    title: t('proxy.create.resultTitle'),
                    txHash: txHash || undefined,
                    blockHash: blockHash || undefined,
                    network,
                    details: [
                        {
                            value: `${sent.proxyType} proxy for ${resolveAddressLabel(sent.delegate, state.accounts, 8, 6)}`,
                        },
                    ],
                    primaryAction: {
                        label: i18n.t('common:operationResult.doneLabel'),
                        fullWidth: true,
                        onClick: () => {
                            if (accounts.some((a) => a.address === sent.delegate)) {
                                selectedProxyDetailId.value = sent.real;
                                selectAccount(sent.real);
                                pop();
                                swap('proxy-details');
                            } else {
                                pop();
                            }
                        },
                    },
                })}
            />
        );
    }

    const sortedTypes = fetchedTypes ? [...fetchedTypes].sort((a, b) => a.localeCompare(b)) : [];
    const realPickerContent = selectedReal ? (
        <>
            <Identicon address={selectedReal.address} size={28} />
            <div class="u-flex-1 u-min-w-0">
                <div class="account-label truncate">{selectedReal.label}</div>
                <TruncatedAddress address={selectedReal.address} class="account-address" />
            </div>
            <div class="font-medium u-color-2 u-text-sm u-nowrap u-flex u-items-center">
                {realBalance !== null ? (
                    `${formatAmount(realBalance)} TAO`
                ) : (
                    <>
                        <BalanceSpinner /> TAO
                    </>
                )}
            </div>
        </>
    ) : (
        <span class="u-flex-1 u-color-3 u-text-sm">{t('proxy.create.selectFromAccounts')}</span>
    );

    return (
        <div class="screen-body">
            <Header title={t('proxy.create.headerTitle')} showBack={loading ? false : undefined} onBack={() => pop()} />
            <div class="screen-content">
                <div>
                    <label class="form-label form-label--with-hint">
                        {realIsMultisig
                            ? t('proxy.create.realAccountMultisigLabel')
                            : t('proxy.create.realAccountLabel')}
                        <Tooltip text={t('proxy.create.realAccountTooltip')} position="top">
                            <HelpCircleIcon size={14} color="var(--text-3)" />
                        </Tooltip>
                    </label>
                    {realLocked ? (
                        <PickerDisplay surface="control">{realPickerContent}</PickerDisplay>
                    ) : (
                        <PickerTrigger surface="control" onClick={() => setShowRealPicker(true)}>
                            {realPickerContent}
                            <AccountsIcon size={16} color="var(--text-3)" class="u-flex-shrink-0" />
                        </PickerTrigger>
                    )}
                </div>

                <div>
                    <label class="form-label">{t('proxy.create.delegateAddressLabel')}</label>
                    <AddressField
                        value={delegateAddress}
                        onInput={(addr) => {
                            setDelegateAddress(addr);
                            clearDeviceError();
                        }}
                        error={delegateError || undefined}
                        showBalance
                        pickerFilter={(a) => hasCapability(a, 'can_be_proxy_delegate')}
                    />
                </div>

                <div>
                    <label class="form-label">{t('proxy.create.proxyTypeLabel')}</label>
                    {fetchedTypes === null ? (
                        <PickerDisplay surface="control">
                            <BalanceSpinner />
                            <span class="hint-text">{t('proxy.create.loadingProxyTypes')}</span>
                        </PickerDisplay>
                    ) : proxyTypesError ? (
                        <>
                            <PickerDisplay surface="control">
                                <div class="account-label">{t('proxy.create.proxyTypesUnavailable')}</div>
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

                {checkingProxies && <div class="hint-text">{t('proxy.create.checkingExisting')}</div>}

                {selectedPairExists && pairTrackedInWallet && (
                    <WarningCallout
                        messages={[
                            t('proxy.create.pairExistsTracked', { type: proxyType, delay: String(parsedDelay) }),
                        ]}
                    />
                )}

                {selectedPairExists && canImportInline && (
                    <WarningCallout class="u-justify-between u-items-center">
                        <div class="u-flex u-items-start u-gap-2">
                            <WarningTriangleIcon size={16} class="inline-warning__icon" />
                            <span>
                                {t('proxy.create.pairExistsNotTracked', {
                                    type: proxyType,
                                    delay: String(parsedDelay),
                                })}
                            </span>
                        </div>
                        <Button
                            variant="secondary"
                            size="sm"
                            class="u-flex-shrink-0 u-ml-2"
                            disabled={importing}
                            onClick={handleInlineImport}
                        >
                            {importing ? t('proxy.create.importingButton') : t('proxy.create.importToWallet')}
                        </Button>
                    </WarningCallout>
                )}

                {selectedPairExists && !pairTrackedInWallet && !canImportInline && (
                    <WarningCallout
                        messages={[
                            t('proxy.create.pairExistsChangeType', { type: proxyType, delay: String(parsedDelay) }),
                        ]}
                    />
                )}

                {reverseProxyWarning && <WarningCallout messages={[reverseProxyWarning]} />}

                {!realIsMultisig && (
                    <Checkbox
                        checked={withRealPaysFee}
                        onChange={(val) => setWithRealPaysFee(val)}
                        label={t('proxy.create.realPaysFeeLabel')}
                    />
                )}

                {!realIsMultisig && (
                    <FeeBreakdown
                        loading={estimatingFee}
                        items={
                            estimatedFee !== null
                                ? [
                                      { label: t('proxy.create.transactionFee'), amountRao: estimatedFee, type: 'fee' },
                                      ...(estimatedDeposit && estimatedDeposit !== '0'
                                          ? [
                                                {
                                                    label: <DepositLabel text={t('proxy.create.proxyDeposit')} />,
                                                    amountRao: estimatedDeposit,
                                                    type: 'deposit' as const,
                                                },
                                            ]
                                          : []),
                                      ...(realPaysFeeEstimateRao != null
                                          ? [
                                                {
                                                    label: t('proxy.create.setRealPaysFee'),
                                                    amountRao: realPaysFeeEstimateRao,
                                                    type: 'fee' as const,
                                                },
                                            ]
                                          : []),
                                  ]
                                : []
                        }
                    />
                )}

                {estimatedFee !== null && !isDeviceSignerFlag && (
                    <AuthConfirm
                        onAuth={handleAuth}
                        password={password}
                        onPasswordChange={(v) => {
                            setPassword(v);
                            clearDeviceError();
                        }}
                        loading={loading}
                        placeholder={t('proxy.create.passwordPlaceholder')}
                        autoFocus={false}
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
                            setStage('form');
                        }}
                        onRegeneratePayload={regeneratePayload}
                    />
                )}
            </div>
            {!showQrFlow && (
                <div class="screen-footer">
                    {realIsMultisig ? (
                        <Button
                            fullWidth
                            variant="primary"
                            disabled={!canContinueMultisig}
                            onClick={() => {
                                if (!selectedReal || !canContinueMultisig) return;
                                addProxyViaMultisig.value = {
                                    delegateAddress: trimmedDelegate,
                                    proxyType,
                                    delay: parsedDelay,
                                };
                                selectAccount(selectedReal.address);
                                swap('multisig-initiate');
                            }}
                        >
                            {t('proxy.create.continueButton')}
                        </Button>
                    ) : (
                        <Button
                            fullWidth
                            variant={selectedReal ? signerButtonVariant(selectedReal) : 'primary'}
                            disabled={!canSubmit || loading}
                            onClick={() => void handleSubmit()}
                        >
                            {signerButtonIcon(selectedReal)}
                            {resolveTranslation(submitLabel)}
                        </Button>
                    )}
                </div>
            )}

            {!realLocked &&
                createPortal(
                    <BottomSheet
                        open={showRealPicker}
                        onClose={() => setShowRealPicker(false)}
                        title={t('proxy.create.selectRealAccount')}
                    >
                        <div class="u-flex-col u-gap-2">
                            {eligibleSigners.map((acct) => (
                                <AccountListItem
                                    key={acct.address}
                                    account={acct}
                                    proxyRelationships={state.proxyRelationships}
                                    onClick={() => {
                                        setSelectedReal(acct);
                                        setShowRealPicker(false);
                                    }}
                                />
                            ))}
                        </div>
                    </BottomSheet>,
                    document.body,
                )}

            {createPortal(
                <BottomSheet
                    open={showTypePicker}
                    onClose={() => setShowTypePicker(false)}
                    title={t('proxy.create.selectProxyType')}
                >
                    <div class="u-flex-col u-gap-1">
                        {sortedTypes.map((entry) => {
                            const isSelected = proxyType === entry;
                            const existingDelays = existingPairs
                                .filter((p) => p.proxyType === entry)
                                .map((p) => p.delay);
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

            {(errorCode !== null || txOperation?.dispatchOutcome === 'unknown') && (
                <DeviceErrorSheet
                    txOperation={txOperation}
                    error={error}
                    errorCode={errorCode}
                    dismissLabel={t('common:back')}
                    isDevice={isDeviceSignerFlag}
                    isLedger={isLedgerSigner}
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
