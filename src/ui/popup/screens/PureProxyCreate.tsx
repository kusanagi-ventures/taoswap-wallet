import type { PureProxyCreationQuote } from '../../../shared/messages';
/**
 * Popup screen: PureProxyCreate.
 * Handles both non-multisig and multisig pure proxy creation/attachment.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { pop, push, swap, switchTab } from '../../lib/navigate';
import { useIsMounted } from '../../lib/useIsMounted';
import { sendMessage } from '../../lib/api';
import {
    activeAccount,
    walletState,
    selectedProxyDetailId,
    selectAccount,
    pureProxySetupMultisigAddress,
    pureProxySetupPrefill,
} from '../../lib/store';
import { resolveAddressLabel, formatAmount } from '../../lib/format';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { FeeBreakdown, DepositLabel } from '../../components/FeeBreakdown';
import { Header } from '../../components/Header';
import { Button, Checkbox, Identicon, Input, Tooltip, AccountListItem, Badge } from '../../components/ui';
import { PickerDisplay, PickerTrigger, RadioRow } from '../../components/SurfaceButton';
import { BalanceSpinner } from '../../components/BalanceSpinner';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { BottomSheet } from '../../components/BottomSheet';
import { HelpCircleIcon, AccountsIcon } from '../../components/icons';
import { EcosystemIcon } from '../../components/EcosystemIcon';
import { TxProgressInline } from '../../components/TxProgressInline';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import { useDeviceError } from '../../lib/useDeviceError';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { buildErrorResult, buildSingleResult } from '../../lib/result-builders';
import { WALLET_MANAGED_PURE_PROXY_TYPE, getMultisigBoundPureAddresses, formatProxyBadge } from '../../../domain/proxy';
import {
    BUTTON_LABEL_SIGNING,
    BUTTON_LABEL_SIGN_LEDGER,
    BUTTON_LABEL_CONFIRM_VAULT,
    BUTTON_LABEL_SUBMITTING,
    BUTTON_LABEL_SIGN_LEDGER_TWO_STEP,
    LEDGER_TWO_STEP_HINT,
} from '../../../shared/tx-messages';
import { hasCapability } from '../../../domain/capabilities';
import {
    getPureProxyMeta,
    isDeviceSigner,
    isLedger,
    isMultisig,
    isPureProxy,
    isQrSigner,
    isWatchOnly,
    KIND,
} from '../../../shared/types';
import { signerButtonIcon, signerButtonVariant } from '../../lib/signer-ui';
import type { MultisigSigner, ProxyRelationship } from '../../../shared/types';
import { DelayInput } from '../../components/DelayInput';
import { isSoftwareSigningReady } from '../../lib/transaction-signing-ready';
import { proxyTypeDescription } from '../../lib/proxy-type-description';
import { BalanceAlertSheet } from '../../components/BalanceAlertSheet';
import { raoToTaoString } from '../../../shared/utils';
import { SegmentedControl } from '../../components/SegmentedControl';
import { SignatoryPicker } from '../components/SignatoryPicker';
import { catchDebug, debug, errDetail } from '../../../shared/logger';
import { i18n } from '../../../i18n';
import { useTranslation } from '../../../i18n/useTranslation';
import { resolveTranslation } from '../../../i18n/resolve-translation';

type Stage = 'form' | 'result';
type SetupMode = 'create' | 'existing';

const MODE_OPTIONS = [
    { value: 'create' as SetupMode, label: 'Create New' },
    { value: 'existing' as SetupMode, label: 'Use Existing' },
] as const;

function pureProxyHasAnyZeroDelay(
    pureAddr: string,
    controllerAddr: string,
    relationships: ProxyRelationship[],
): boolean {
    return relationships.some(
        (r) =>
            r.kind === KIND.pure_proxy &&
            r.delegateAddress === controllerAddr &&
            r.realAddress === pureAddr &&
            r.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE &&
            r.delay === 0,
    );
}

export function PureProxyCreate() {
    const isMounted = useIsMounted();
    const { t } = useTranslation('accounts');
    const [stage, setStage] = useState<Stage>('form');
    const [controllerAddress, setControllerAddress] = useState('');
    const proxyType = WALLET_MANAGED_PURE_PROXY_TYPE;
    const [delay, setDelay] = useState('0');
    const [realPaysFee, setRealPaysFee] = useState(false);
    const [label, setLabel] = useState('');
    const [password, setPassword] = useState('');
    const [estimatedFee, setEstimatedFee] = useState<string | null>(null);
    const [pureCreationQuote, setPureCreationQuote] = useState<PureProxyCreationQuote | undefined>();
    const [estimatedDeposit, setEstimatedDeposit] = useState<string | null>(null);
    const [realPaysFeeEstimateRao, setRealPaysFeeEstimateRao] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [activeOperationId, setActiveOperationId] = useState<string | null>(null);
    const [txHash, setTxHash] = useState('');
    const [blockHash, setBlockHash] = useState('');
    const { error, errorCode, setDeviceError, clearDeviceError, clearDeviceCode } = useDeviceError();
    const [passkeyAuthed, setPasskeyAuthed] = useState(false);
    const [controllerBalance, setControllerBalance] = useState<number | null>(null);
    const [showDelegatePicker, setShowDelegatePicker] = useState(false);
    const [estimatingFee, setEstimatingFee] = useState(false);

    // --- Multisig-specific state ---
    const [lockedDelegate, setLockedDelegate] = useState(false);
    const [msSignatoryAddress, setMsSignatoryAddress] = useState<string | null>(null);
    const [msMode, setMsMode] = useState<SetupMode>('create');
    const [msFeeData, setMsFeeData] = useState<{
        estimatedFeeRao: string;
        pureCreationQuote?: PureProxyCreationQuote;
        depositRao?: string;
        transferDepositRao?: string;
        proxyTypes?: Array<{ type: string; delay: number }>;
    } | null>(null);
    const [msSelectedPureProxy, setMsSelectedPureProxy] = useState<string | null>(null);
    const [showMsPureProxyPicker, setShowMsPureProxyPicker] = useState(false);
    const [msSignatoryBalanceRao, setMsSignatoryBalanceRao] = useState<string | null | undefined>(undefined);
    const [showMsBalanceAlert, setShowMsBalanceAlert] = useState(false);
    const [msResultMultisigAddress, setMsResultMultisigAddress] = useState('');
    const msLabelRef = useRef<HTMLDivElement>(null);
    const operationIsLedgerRef = useRef(false);
    const operationIsDeviceRef = useRef(false);
    /** What the order carries: the form may change before its end. */
    const ordered = useRef({ controller: '', isMultisig: false, msMode });
    const focusMsLabelInput = () => setTimeout(() => msLabelRef.current?.querySelector('input')?.focus(), 150);

    const { status: txOperation } = useTxOperationStatus({
        operationId: activeOperationId ?? undefined,
        enabled: Boolean(activeOperationId),
    });

    const isQrSignerFlag = useMemo(() => {
        const st = walletState.value;
        const accs = st?.accounts ?? [];
        if (!controllerAddress) return false;
        const selected = accs.find((a) => a.address === controllerAddress);
        if (!selected) return false;
        if (isMultisig(selected) && msSignatoryAddress) {
            const sig = accs.find((a) => a.address === msSignatoryAddress);
            return sig ? isQrSigner(sig) : false;
        }
        return isQrSigner(selected);
    }, [controllerAddress, msSignatoryAddress]);

    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId: activeOperationId,
        phase: txOperation?.phase,
        isQrSigner: isQrSignerFlag,
    });

    const state = walletState.value;
    const accounts = state?.accounts ?? [];
    const selectedController = controllerAddress ? accounts.find((a) => a.address === controllerAddress) : null;
    const controllerIsMultisig = selectedController ? isMultisig(selectedController) : false;
    const isLedgerSigner = selectedController ? isLedger(selectedController) : false;
    const isDeviceSignerFlag = selectedController ? isDeviceSigner(selectedController) : false;

    const eligibleDelegates = accounts
        .filter((a) => hasCapability(a, 'can_be_pure_controller'))
        .sort((a, b) => a.label.localeCompare(b.label));

    // --- Multisig derived ---
    const multisigAsMultisig = controllerIsMultisig && selectedController ? selectedController : null;
    const msSelectedSignatory = msSignatoryAddress ? accounts.find((a) => a.address === msSignatoryAddress) : null;
    const msIsLedgerSigner = Boolean(msSelectedSignatory && isLedger(msSelectedSignatory));
    const msIsDeviceSigner = Boolean(msSelectedSignatory && isDeviceSigner(msSelectedSignatory));

    const multisigBoundPureAddresses = getMultisigBoundPureAddresses(accounts, state?.proxyRelationships ?? []);
    const eligiblePureProxies = msSignatoryAddress
        ? accounts.filter(
              (a) =>
                  isPureProxy(a) &&
                  !multisigBoundPureAddresses.has(a.address) &&
                  getPureProxyMeta(a, state?.pureProxyMetas ?? [])?.spawner === msSignatoryAddress,
          )
        : [];
    const msSelectedPureProxyAccount = msSelectedPureProxy
        ? accounts.find((a) => a.address === msSelectedPureProxy)
        : null;

    const msBalanceInsufficient =
        msSignatoryBalanceRao === null ||
        (msSignatoryBalanceRao !== undefined &&
            msFeeData?.estimatedFeeRao != null &&
            BigInt(msSignatoryBalanceRao) <
                BigInt(msFeeData.estimatedFeeRao) +
                    BigInt(msFeeData.depositRao ?? '0') +
                    BigInt(msFeeData.pureCreationQuote?.permanentDepositRao ?? '0') +
                    BigInt(msFeeData.transferDepositRao ?? '0'));

    const msCanSubmit =
        multisigAsMultisig &&
        msSignatoryAddress &&
        msFeeData !== null &&
        (msMode === 'create' || msSelectedPureProxy) &&
        (msIsDeviceSigner || isSoftwareSigningReady(undefined, { password, passkeyAuthed }));

    // --- Non-multisig derived ---
    const parsedDelay = parseInt(delay, 10);
    const validDelay = !isNaN(parsedDelay) && parsedDelay >= 0;
    const canEstimate = selectedController && validDelay && !controllerIsMultisig;
    const canSubmit =
        canEstimate &&
        estimatedFee !== null &&
        (isDeviceSignerFlag || isSoftwareSigningReady(undefined, { password, passkeyAuthed }));

    // --- Mount effect: read signals and clear ---
    useEffect(() => {
        const ms = pureProxySetupMultisigAddress.value;
        if (ms) {
            setControllerAddress(ms);
            setLockedDelegate(true);
        }
        const prefill = pureProxySetupPrefill.value;
        if (prefill) {
            if (prefill.mode) setMsMode(prefill.mode);
            if (prefill.delay) setDelay(prefill.delay);
            if (prefill.label) setLabel(prefill.label);
            pureProxySetupPrefill.value = null;
        }
    }, []);

    // --- Controller balance fetch ---
    useEffect(() => {
        if (!controllerAddress) {
            setControllerBalance(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [controllerAddress] })
            .then((result) => {
                if (cancelled) return;
                const raw = result[controllerAddress];
                if (raw === null || raw === undefined) {
                    setControllerBalance(null);
                    return;
                }
                setControllerBalance(Number(BigInt(raw)) / 1_000_000_000);
            })
            .catch(
                catchDebug('[PureProxyCreate]', 'get_account_balances for controller failed', () => {
                    if (!cancelled) setControllerBalance(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [controllerAddress]);

    // --- Multisig: signatory balance fetch ---
    useEffect(() => {
        if (!msSignatoryAddress) {
            setMsSignatoryBalanceRao(undefined);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [msSignatoryAddress] })
            .then((result) => {
                if (cancelled) return;
                setMsSignatoryBalanceRao(result[msSignatoryAddress] ?? null);
            })
            .catch(
                catchDebug('[PureProxyCreate]', 'get_account_balances for multisig signatory failed', () => {
                    if (!cancelled) setMsSignatoryBalanceRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [msSignatoryAddress]);

    // --- Multisig: auto-select signatory from active account ---
    useEffect(() => {
        if (!multisigAsMultisig || msSignatoryAddress) return;
        const sigs = new Set((multisigAsMultisig.signer as MultisigSigner).signatories ?? []);
        const active = activeAccount.value;
        if (active && sigs.has(active.address) && !isMultisig(active) && !isWatchOnly(active)) {
            setMsSignatoryAddress(active.address);
        }
    }, [multisigAsMultisig, msSignatoryAddress]);

    // --- Multisig: fee estimation ---
    useEffect(() => {
        if (!controllerIsMultisig || !multisigAsMultisig || !msSignatoryAddress) {
            setMsFeeData(null);
            return;
        }
        if (msMode === 'existing' && !msSelectedPureProxy) {
            setMsFeeData(null);
            return;
        }
        setMsFeeData(null);
        clearDeviceError();
        let cancelled = false;
        void (async () => {
            try {
                if (msMode === 'create') {
                    const result = await sendMessage('estimate_pure_proxy_setup_fee', {
                        controllerAddress: msSignatoryAddress,
                        proxyType,
                        delay: parsedDelay,
                        multisigAddress: controllerAddress,
                    });
                    if (!cancelled) setMsFeeData(result);
                } else {
                    const result = await sendMessage('estimate_attach_pure_proxy_fee', {
                        controllerAddress: msSignatoryAddress,
                        pureProxyAddress: msSelectedPureProxy!,
                        multisigAddress: controllerAddress,
                    });
                    if (!cancelled) setMsFeeData(result);
                }
            } catch (err) {
                debug('[PureProxyCreate]', 'estimate Pure Proxy multisig setup fee failed', errDetail(err));
                if (!cancelled) {
                    setMsFeeData(null);
                    setDeviceError(err, false);
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [controllerIsMultisig, controllerAddress, msSignatoryAddress, msMode, msSelectedPureProxy, parsedDelay]);

    // --- Non-multisig: fee estimation ---
    useEffect(() => {
        if (!canEstimate || !selectedController) {
            setEstimatedFee(null);
            setEstimatedDeposit(null);
            setPureCreationQuote(undefined);
            setRealPaysFeeEstimateRao(null);
            return;
        }
        let cancelled = false;
        setEstimatingFee(true);
        setEstimatedFee(null);
        setEstimatedDeposit(null);
        setPureCreationQuote(undefined);
        setRealPaysFeeEstimateRao(null);
        clearDeviceError();
        void (async () => {
            try {
                const result = await sendMessage('estimate_pure_proxy_fee', {
                    controllerAddress: selectedController.address,
                    proxyType,
                    delay: parsedDelay,
                    withRealPaysFee: realPaysFee,
                });
                if (!cancelled) {
                    setEstimatedFee(result.estimatedFeeRao);
                    setEstimatedDeposit(result.depositRao ?? null);
                    setPureCreationQuote(result.pureCreationQuote);
                    setRealPaysFeeEstimateRao(
                        result.realPaysFeeEstimateRao != null ? result.realPaysFeeEstimateRao : null,
                    );
                }
            } catch (err) {
                debug('[PureProxyCreate]', 'estimate_pure_proxy_fee failed', errDetail(err));
                if (!cancelled) setDeviceError(err, false);
            } finally {
                if (!cancelled) setEstimatingFee(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [selectedController?.address, proxyType, parsedDelay, realPaysFee]);

    // --- txOperation effect (shared, multisig-aware) ---
    useEffect(() => {
        if (!txOperation || !activeOperationId) return;

        if (txOperation.phase === 'done') {
            if (txOperation.txHash) {
                setTxHash(txOperation.txHash);
                if (txOperation.blockHash) setBlockHash(txOperation.blockHash);
            }
            if (ordered.current.isMultisig) {
                setMsResultMultisigAddress(ordered.current.controller);
            }
            setStage('result');
            setLoading(false);
            setActiveOperationId(null);
            sendMessage('verify_proxy_relationships')
                .then((s) => {
                    walletState.value = s;
                })
                .catch(catchDebug('[PureProxyCreate]', 'verify_proxy_relationships after tx done failed'));
            return;
        }

        if (txOperation.phase === 'error') {
            const opError = txOperation.error || 'Operation failed.';
            const code = setDeviceError(opError, operationIsLedgerRef.current);
            setStage(code ? 'form' : 'result');
            setLoading(false);
            setActiveOperationId(null);
        }
    }, [txOperation, activeOperationId]);

    // --- handleAuth (dispatches to correct handler) ---
    const handleAuth = (auth: AuthResult) => {
        if (loading) return;
        if (auth.passkeyPrfOutput) setPasskeyAuthed(true);
        if (controllerIsMultisig) {
            void handleMsSubmit(auth);
        } else {
            void handleSubmit(auth);
        }
    };

    // --- Non-multisig submit ---
    const handleSubmit = async (auth?: AuthResult) => {
        if (!canEstimate || estimatedFee === null || !selectedController) return;
        if (!isDeviceSignerFlag && !isSoftwareSigningReady(auth, { password, passkeyAuthed })) return;
        if (activeOperationId) return;
        operationIsLedgerRef.current = isLedgerSigner;
        operationIsDeviceRef.current = isDeviceSignerFlag;
        ordered.current = { controller: selectedController.address, isMultisig: false, msMode };
        setLoading(true);
        clearDeviceError();
        try {
            const result = await sendMessage('create_pure_proxy_onchain', {
                pureCreationQuote,
                controllerAddress: selectedController.address,
                proxyType,
                delay: parsedDelay,
                label: label.trim() || undefined,
                realPaysFee: realPaysFee || undefined,
                ...(isDeviceSignerFlag
                    ? {}
                    : {
                          password: auth?.password ?? password,
                          passkeyPrfOutput: auth?.passkeyPrfOutput,
                      }),
            });
            setActiveOperationId(result.operationId);
        } catch (err) {
            debug('[PureProxyCreate]', 'create_pure_proxy_onchain failed', errDetail(err));
            setDeviceError(err, operationIsLedgerRef.current);
            setLoading(false);
        }
    };

    // --- Multisig submit ---
    const handleMsSubmit = async (auth?: AuthResult) => {
        if (!multisigAsMultisig || !controllerAddress || !msSignatoryAddress || msFeeData === null) return;
        if (msBalanceInsufficient) {
            setShowMsBalanceAlert(true);
            return;
        }
        if (!msIsDeviceSigner && !isSoftwareSigningReady(auth, { password, passkeyAuthed })) return;
        if (activeOperationId || loading) return;
        operationIsLedgerRef.current = msIsLedgerSigner;
        operationIsDeviceRef.current = msIsDeviceSigner;
        ordered.current = { controller: controllerAddress, isMultisig: true, msMode };
        setLoading(true);
        clearDeviceError();
        try {
            const authFields = msIsDeviceSigner
                ? {}
                : {
                      password: auth?.password ?? password,
                      passkeyPrfOutput: auth?.passkeyPrfOutput,
                  };
            const result =
                msMode === 'create'
                    ? await sendMessage('add_pure_proxy_to_multisig', {
                          pureCreationQuote: msFeeData.pureCreationQuote,
                          multisigAddress: controllerAddress,
                          controllerAddress: msSignatoryAddress,
                          proxyType,
                          delay: parsedDelay,
                          label: label.trim() || undefined,
                          ...authFields,
                      })
                    : await sendMessage('attach_pure_proxy_to_multisig', {
                          multisigAddress: controllerAddress,
                          pureProxyAddress: msSelectedPureProxy!,
                          controllerAddress: msSignatoryAddress,
                          ...authFields,
                      });
            setActiveOperationId(result.operationId);
        } catch (err) {
            debug(
                '[PureProxyCreate]',
                'add_pure_proxy_to_multisig / attach_pure_proxy_to_multisig failed',
                errDetail(err),
            );
            setDeviceError(err, operationIsLedgerRef.current);
            setLoading(false);
        }
    };

    // --- Submit label (non-multisig) ---
    const submitLabel = loading
        ? txOperation?.phase === 'submitting' || txOperation?.phase === 'in_block'
            ? BUTTON_LABEL_SUBMITTING
            : isDeviceSignerFlag
              ? isLedgerSigner
                  ? BUTTON_LABEL_SIGN_LEDGER
                  : selectedController && isQrSigner(selectedController)
                    ? BUTTON_LABEL_CONFIRM_VAULT
                    : BUTTON_LABEL_SIGNING
              : BUTTON_LABEL_SIGNING
        : isDeviceSignerFlag
          ? isLedgerSigner
              ? t('pureProxy.create.submitButtonLedger')
              : selectedController && isQrSigner(selectedController)
                ? t('pureProxy.create.submitButtonVault')
                : t('pureProxy.create.submitButton')
          : t('pureProxy.create.submitButton');

    // --- Submit label (multisig) ---
    const msSubmitLabel = loading
        ? txOperation?.phase === 'submitting' || txOperation?.phase === 'in_block'
            ? BUTTON_LABEL_SUBMITTING
            : msIsDeviceSigner
              ? msIsLedgerSigner
                  ? BUTTON_LABEL_SIGN_LEDGER
                  : msSelectedSignatory && isQrSigner(msSelectedSignatory)
                    ? BUTTON_LABEL_CONFIRM_VAULT
                    : BUTTON_LABEL_SIGNING
              : BUTTON_LABEL_SIGNING
        : msIsDeviceSigner
          ? msIsLedgerSigner
              ? msMode === 'create'
                  ? BUTTON_LABEL_SIGN_LEDGER_TWO_STEP
                  : t('pureProxy.create.msSubmitAttachLedger')
              : msSelectedSignatory && isQrSigner(msSelectedSignatory)
                ? msMode === 'create'
                    ? 'Sign with Vault'
                    : 'Attach with Vault'
                : msMode === 'create'
                  ? t('pureProxy.create.msSubmitCreate')
                  : t('pureProxy.create.msSubmitAttach')
          : msMode === 'create'
            ? t('pureProxy.create.msSubmitCreate')
            : t('pureProxy.create.msSubmitAttach');

    // =============================================
    // RESULT SCREEN
    // =============================================
    if (stage === 'result') {
        const { controller, msMode } = ordered.current;
        const isMultisigResult = !!msResultMultisigAddress;
        const isSuccess = !error;
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };

        const tryAgainAction = error
            ? {
                  secondaryActions: [
                      {
                          label: t('pureProxy.create.resultTryAgain'),
                          variant: 'primary' as const,
                          fullWidth: true,
                          onClick: () => {
                              clearDeviceError();
                              setStage('form');
                          },
                      },
                  ],
              }
            : {};

        if (isMultisigResult) {
            const title = isSuccess
                ? msMode === 'create'
                    ? t('pureProxy.create.msResultCreatedTitle')
                    : t('pureProxy.create.msResultAttachedTitle')
                : msMode === 'create'
                  ? t('pureProxy.create.msResultFailCreateTitle')
                  : t('pureProxy.create.msResultFailAttachTitle');
            const detailValue = isSuccess
                ? msMode === 'create'
                    ? t('pureProxy.create.msResultDetailCreated', {
                          proxyType,
                          multisig: resolveAddressLabel(msResultMultisigAddress, state.accounts, 8, 6),
                      })
                    : t('pureProxy.create.msResultDetailAttached', {
                          multisig: resolveAddressLabel(msResultMultisigAddress, state.accounts, 8, 6),
                      })
                : undefined;

            const resultProps = isSuccess
                ? buildSingleResult({
                      headerTitle: t('pureProxy.create.msResultHeaderTitle'),
                      tone: 'success',
                      title,
                      txHash: txHash || undefined,
                      blockHash: blockHash || undefined,
                      network,
                      details: detailValue ? [{ value: detailValue }] : undefined,
                      primaryAction: {
                          label: i18n.t('common:operationResult.doneLabel'),
                          fullWidth: true,
                          onClick: () => {
                              if (msResultMultisigAddress) {
                                  pureProxySetupMultisigAddress.value = '';
                                  selectAccount(msResultMultisigAddress);
                                  switchTab('home');
                                  push('multisig-details');
                              } else {
                                  pop();
                              }
                          },
                      },
                      ...tryAgainAction,
                  })
                : buildErrorResult({
                      headerTitle: t('pureProxy.create.msResultHeaderTitle'),
                      tone: 'warning',
                      title,
                      network,
                      error: error || undefined,
                      primaryAction: {
                          label: i18n.t('common:operationResult.doneLabel'),
                          variant: 'secondary',
                          fullWidth: true,
                          onClick: () => pop(),
                      },
                      ...tryAgainAction,
                  });

            return <OperationResultScreen txOperation={txOperation} {...resultProps} />;
        }

        const soloDone = async () => {
            let latestAccounts = walletState.value?.accounts ?? [];
            let pureProxyMetas = walletState.value?.pureProxyMetas ?? [];
            try {
                const freshState = await sendMessage('get_state');
                walletState.value = freshState;
                latestAccounts = freshState.accounts;
                pureProxyMetas = freshState.pureProxyMetas ?? [];
            } catch (err) {
                debug('[PureProxyCreate]', 'get_state on result done failed', errDetail(err));
            }
            if (!isMounted()) return;
            const newPure = latestAccounts
                .filter((a) => isPureProxy(a) && getPureProxyMeta(a, pureProxyMetas)?.spawner === controller)
                .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))[0];
            if (newPure) {
                selectedProxyDetailId.value = newPure.address;
                selectAccount(newPure.address);
                pop();
                swap('pure-proxy-details');
            } else {
                pop();
            }
        };

        const soloResultProps = isSuccess
            ? buildSingleResult({
                  headerTitle: t('pureProxy.create.headerTitle'),
                  tone: 'success',
                  title: t('pureProxy.create.resultSuccessTitle'),
                  txHash: txHash || undefined,
                  blockHash: blockHash || undefined,
                  network,
                  details: [
                      {
                          value: t('pureProxy.create.resultDetailSolo', {
                              proxyType,
                              controller: resolveAddressLabel(controller, state.accounts, 8, 6),
                          }),
                      },
                  ],
                  primaryAction: {
                      label: i18n.t('common:operationResult.doneLabel'),
                      fullWidth: true,
                      onClick: () => void soloDone(),
                  },
                  ...tryAgainAction,
              })
            : buildErrorResult({
                  headerTitle: t('pureProxy.create.headerTitle'),
                  tone: 'error',
                  title: t('pureProxy.create.resultFailTitle'),
                  network,
                  error: error || undefined,
                  primaryAction: {
                      label: i18n.t('common:operationResult.doneLabel'),
                      variant: 'secondary',
                      fullWidth: true,
                      onClick: () => void soloDone(),
                  },
                  ...tryAgainAction,
              });

        return <OperationResultScreen txOperation={txOperation} {...soloResultProps} />;
    }

    // =============================================
    // FORM SCREEN
    // =============================================
    const delegatePickerContent = selectedController ? (
        <>
            <Identicon address={selectedController.address} size={28} />
            <div class="u-flex-1 u-min-w-0">
                <div class="account-label truncate">{selectedController.label}</div>
                <TruncatedAddress address={selectedController.address} class="account-address" />
            </div>
            {!lockedDelegate && (
                <div class="font-medium u-color-2 u-text-sm u-nowrap u-flex u-items-center">
                    {controllerBalance !== null ? (
                        `${formatAmount(controllerBalance)} TAO`
                    ) : (
                        <>
                            <BalanceSpinner /> TAO
                        </>
                    )}
                </div>
            )}
        </>
    ) : (
        <span class="u-flex-1 u-color-3 u-text-sm">{t('pureProxy.create.delegatePlaceholder')}</span>
    );

    return (
        <div class="screen-body">
            <Header
                title={t('pureProxy.create.headerTitle')}
                showBack={loading ? false : undefined}
                onBack={() => pop()}
            />
            <div class="screen-content">
                {/* --- Delegate picker --- */}
                <div>
                    <label class="form-label form-label--with-hint">
                        {lockedDelegate
                            ? t('pureProxy.create.delegateLabelMultisig')
                            : controllerIsMultisig
                              ? t('pureProxy.create.delegateLabelMultisigManual')
                              : t('pureProxy.create.delegateLabel')}
                        {!lockedDelegate && (
                            <Tooltip text={i18n.t('accounts:pureProxy.delegateTooltip')} position="top">
                                <HelpCircleIcon size={14} color="var(--text-3)" />
                            </Tooltip>
                        )}
                    </label>
                    {lockedDelegate ? (
                        <PickerDisplay surface="control">{delegatePickerContent}</PickerDisplay>
                    ) : (
                        <PickerTrigger surface="control" onClick={() => setShowDelegatePicker(true)}>
                            {delegatePickerContent}
                            <AccountsIcon size={16} color="var(--text-3)" class="u-flex-shrink-0" />
                        </PickerTrigger>
                    )}
                </div>

                {/* --- Non-multisig form fields --- */}
                {!controllerIsMultisig && (
                    <>
                        <div>
                            <label class="form-label">{t('pureProxy.create.proxyTypeLabel')}</label>
                            <PickerDisplay surface="control" class="u-justify-between">
                                <div class="account-label">{proxyType}</div>
                                <div class="account-address">{proxyTypeDescription(proxyType)}</div>
                            </PickerDisplay>
                            <div class="hint-text u-mt-1">{t('pureProxy.create.proxyTypeHint')}</div>
                        </div>

                        <div>
                            <DelayInput value={delay} onChange={setDelay} />
                            <div class="hint-text u-mt-1">{t('pureProxy.create.delayHint')}</div>
                        </div>

                        <label class="u-flex u-items-center u-gap-2 u-cursor-pointer u-pt-1">
                            <Checkbox checked={realPaysFee} onChange={() => setRealPaysFee((v) => !v)} />
                            <span class="u-text-sm u-color-2">{t('pureProxy.create.realPaysFeeLabel')}</span>
                        </label>

                        <Input
                            label={t('pureProxy.create.nameLabel')}
                            placeholder={t('pureProxy.create.namePlaceholder')}
                            value={label}
                            onInput={(e) => setLabel((e.target as HTMLInputElement).value)}
                        />

                        <FeeBreakdown
                            loading={estimatingFee}
                            items={
                                estimatedFee !== null
                                    ? [
                                          {
                                              label: i18n.t('common:fee.defaultLabel'),
                                              amountRao: estimatedFee,
                                              type: 'fee',
                                          },
                                          ...(estimatedDeposit && estimatedDeposit !== '0'
                                              ? [
                                                    {
                                                        label: <DepositLabel text={i18n.t('common:pending.deposit')} />,
                                                        amountRao: estimatedDeposit,
                                                        type: 'deposit' as const,
                                                    },
                                                ]
                                              : []),
                                          ...(pureCreationQuote && pureCreationQuote.permanentDepositRao !== '0'
                                              ? [
                                                    {
                                                        label: t('pureProxy.create.permanentDeposit'),
                                                        amountRao: pureCreationQuote.permanentDepositRao,
                                                        type: 'deposit' as const,
                                                    },
                                                ]
                                              : []),
                                          ...(realPaysFeeEstimateRao != null
                                              ? [
                                                    {
                                                        label: 'Set real pays fee',
                                                        amountRao: realPaysFeeEstimateRao,
                                                        type: 'fee' as const,
                                                    },
                                                ]
                                              : []),
                                      ]
                                    : []
                            }
                        />

                        {estimatedFee !== null && !isDeviceSignerFlag && (
                            <AuthConfirm
                                onAuth={handleAuth}
                                password={password}
                                onPasswordChange={(v) => {
                                    setPassword(v);
                                    clearDeviceError();
                                }}
                                loading={loading}
                                placeholder={t('pureProxy.create.passwordPlaceholder')}
                                autoFocus={false}
                            />
                        )}

                        {error && errorCode === null && <div class="inline-error">{error}</div>}

                        {!showQrFlow && <TxProgressInline txOperation={txOperation ?? null} />}
                    </>
                )}

                {/* --- Multisig inline form --- */}
                {controllerIsMultisig && multisigAsMultisig && (
                    <>
                        <div>
                            <label class="form-label form-label--emphasis">
                                {t('pureProxy.create.msSignatoryLabel')}
                            </label>
                            <div class="description-text">
                                {msMode === 'create'
                                    ? t('pureProxy.create.msSignatoryDescCreate')
                                    : t('pureProxy.create.msSignatoryDescAttach')}
                            </div>
                            <SignatoryPicker
                                multisigAccount={multisigAsMultisig}
                                allAccounts={accounts}
                                proxyRelationships={state?.proxyRelationships}
                                selected={msSignatoryAddress}
                                onSelect={(address) => {
                                    setMsSignatoryAddress(address);
                                    setMsSelectedPureProxy(null);
                                    setMsFeeData(null);
                                    clearDeviceError();
                                    setShowMsBalanceAlert(false);
                                    focusMsLabelInput();
                                }}
                            />
                        </div>

                        {msSignatoryAddress && !lockedDelegate && (
                            <SegmentedControl
                                options={MODE_OPTIONS}
                                value={msMode}
                                onChange={(v) => {
                                    setMsMode(v);
                                    setMsSelectedPureProxy(null);
                                    setLabel('');
                                    setMsFeeData(null);
                                    clearDeviceError();
                                }}
                            />
                        )}

                        {msSignatoryAddress && msMode === 'create' && (
                            <>
                                <div>
                                    <label class="form-label form-label--emphasis">
                                        {t('pureProxy.create.msProxyTypeLabel')}
                                    </label>
                                    <PickerDisplay surface="control" class="u-justify-between">
                                        <span class="u-flex-1 u-min-w-0 u-role-medium u-text-sm">
                                            {i18n.t('accounts:pureProxy.proxyTypeAny')}
                                        </span>
                                        <span class="option-desc u-flex-shrink-0">
                                            {i18n.t('accounts:pureProxy.fullAccess')}
                                        </span>
                                    </PickerDisplay>
                                    <div class="hint-text" style={{ marginTop: 'var(--sp-micro)' }}>
                                        {t('pureProxy.create.msProxyTypeHint')}
                                    </div>
                                </div>

                                <DelayInput value={delay} onChange={setDelay} />

                                <div ref={msLabelRef}>
                                    <label class="form-label form-label--emphasis">
                                        {t('pureProxy.create.msNameLabel')}
                                    </label>
                                    <Input
                                        placeholder={t('pureProxy.create.msNamePlaceholder')}
                                        value={label}
                                        onInput={(e: Event) => setLabel((e.target as HTMLInputElement).value)}
                                    />
                                </div>
                            </>
                        )}

                        {msSignatoryAddress && msMode === 'existing' && (
                            <>
                                <div>
                                    <label class="form-label form-label--emphasis">
                                        {t('pureProxy.create.msPureProxyLabel')}
                                    </label>
                                    <PickerTrigger
                                        surface="control"
                                        type="button"
                                        onClick={() => setShowMsPureProxyPicker(true)}
                                    >
                                        {msSelectedPureProxyAccount ? (
                                            <>
                                                <Identicon address={msSelectedPureProxyAccount.address} size={28} />
                                                <div class="u-flex-1 u-min-w-0">
                                                    <div class="account-label truncate">
                                                        {msSelectedPureProxyAccount.label}
                                                    </div>
                                                    <TruncatedAddress
                                                        address={msSelectedPureProxyAccount.address}
                                                        class="account-address"
                                                    />
                                                </div>
                                            </>
                                        ) : (
                                            <span class="u-flex-1 u-color-3 u-text-sm">
                                                {t('pureProxy.create.msPureProxyPlaceholder')}
                                            </span>
                                        )}
                                        <EcosystemIcon
                                            name="pure-proxy"
                                            size={16}
                                            color="var(--text-3)"
                                            class="u-flex-shrink-0"
                                            strokeWidth={1.8}
                                        />
                                    </PickerTrigger>
                                    <div class="hint-text">{t('pureProxy.create.msPureProxyHint')}</div>
                                </div>
                                <div>
                                    <label class="form-label form-label--emphasis">
                                        {t('pureProxy.create.msProxyTypesLabel')}
                                    </label>
                                    <PickerDisplay surface="control" class="u-flex-col u-gap-2">
                                        {msFeeData?.proxyTypes?.length ? (
                                            msFeeData.proxyTypes.map((t) => (
                                                <div
                                                    key={`${t.type}-${t.delay}`}
                                                    class="u-flex u-items-center u-justify-between"
                                                >
                                                    <span class="u-role-medium u-text-sm">
                                                        {formatProxyBadge(t.type, t.delay)}
                                                    </span>
                                                    <span class="option-desc">{proxyTypeDescription(t.type)}</span>
                                                </div>
                                            ))
                                        ) : msSelectedPureProxy ? (
                                            <span class="u-color-3">{t('pureProxy.create.estimatingFee')}</span>
                                        ) : (
                                            <span class="u-color-3">
                                                {t('pureProxy.create.msPureProxySelectFirst')}
                                            </span>
                                        )}
                                    </PickerDisplay>
                                </div>
                            </>
                        )}

                        {msFeeData !== null && (
                            <FeeBreakdown
                                items={
                                    msMode === 'create'
                                        ? [
                                              {
                                                  label: 'Create Pure Proxy — Fee',
                                                  amountRao: msFeeData.estimatedFeeRao,
                                                  type: 'fee',
                                              },
                                              ...(msFeeData.pureCreationQuote &&
                                              msFeeData.pureCreationQuote.permanentDepositRao !== '0'
                                                  ? [
                                                        {
                                                            label: t('pureProxy.create.permanentDeposit'),
                                                            amountRao: msFeeData.pureCreationQuote.permanentDepositRao,
                                                            type: 'deposit' as const,
                                                        },
                                                    ]
                                                  : []),
                                              ...(msFeeData.depositRao
                                                  ? [
                                                        {
                                                            label: (
                                                                <DepositLabel
                                                                    text={i18n.t('accounts:pureProxy.proxyDeposit')}
                                                                />
                                                            ),
                                                            amountRao: msFeeData.depositRao,
                                                            type: 'deposit' as const,
                                                        },
                                                    ]
                                                  : []),
                                              ...(msFeeData.transferDepositRao && msFeeData.transferDepositRao !== '0'
                                                  ? [
                                                        {
                                                            label: 'Control Transfer Deposit',
                                                            amountRao: msFeeData.transferDepositRao,
                                                            type: 'transfer' as const,
                                                        },
                                                    ]
                                                  : []),
                                          ]
                                        : [
                                              {
                                                  label: 'Transfer Ownership — Fee',
                                                  amountRao: msFeeData.estimatedFeeRao,
                                                  type: 'fee',
                                              },
                                              ...(msFeeData.transferDepositRao && msFeeData.transferDepositRao !== '0'
                                                  ? [
                                                        {
                                                            label: (
                                                                <DepositLabel
                                                                    text={i18n.t('accounts:pureProxy.proxyDeposit')}
                                                                />
                                                            ),
                                                            amountRao: msFeeData.transferDepositRao,
                                                            type: 'deposit' as const,
                                                        },
                                                    ]
                                                  : []),
                                          ]
                                }
                                headerRow={
                                    msSignatoryAddress
                                        ? {
                                              label: t('pureProxy.create.msSignatoryBalance'),
                                              value:
                                                  msSignatoryBalanceRao != null
                                                      ? `${raoToTaoString(BigInt(msSignatoryBalanceRao))} TAO`
                                                      : undefined,
                                              loading: msSignatoryBalanceRao == null,
                                          }
                                        : undefined
                                }
                            />
                        )}

                        {msSignatoryAddress && msFeeData === null && !error && (
                            <div class="u-color-3">{t('pureProxy.create.estimatingFee')}</div>
                        )}

                        {msFeeData !== null && !msIsDeviceSigner && (
                            <AuthConfirm
                                onAuth={handleAuth}
                                password={password}
                                onPasswordChange={(v) => {
                                    setPassword(v);
                                    clearDeviceError();
                                }}
                                loading={loading}
                                placeholder={t('pureProxy.create.passwordPlaceholder')}
                                autoFocus={false}
                            />
                        )}

                        {error && errorCode === null && <div class="inline-error">{error}</div>}

                        {msIsLedgerSigner && msMode === 'create' && msFeeData !== null && !loading && (
                            <div class="hint-text u-color-warning">{resolveTranslation(LEDGER_TWO_STEP_HINT)}</div>
                        )}

                        {!showQrFlow && <TxProgressInline txOperation={txOperation ?? null} />}
                    </>
                )}

                {showQrFlow && uosPayloadHex && activeOperationId && (
                    <QrSigningFlow
                        uosPayloadHex={uosPayloadHex}
                        requestId={activeOperationId}
                        statusMessage={resolveTranslation(txOperation?.message)}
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

            {/* --- Footer --- */}
            {!showQrFlow && (
                <div class="screen-footer">
                    {controllerIsMultisig ? (
                        <Button
                            fullWidth
                            variant={msSelectedSignatory ? signerButtonVariant(msSelectedSignatory) : 'primary'}
                            disabled={!msCanSubmit || loading}
                            onClick={() => void handleMsSubmit()}
                        >
                            {signerButtonIcon(msSelectedSignatory)}
                            {resolveTranslation(msSubmitLabel)}
                        </Button>
                    ) : (
                        <Button
                            fullWidth
                            variant={selectedController ? signerButtonVariant(selectedController) : 'primary'}
                            disabled={!canSubmit || loading}
                            onClick={() => void handleSubmit()}
                        >
                            {signerButtonIcon(selectedController)}
                            {resolveTranslation(submitLabel)}
                        </Button>
                    )}
                </div>
            )}

            {/* --- Delegate picker BottomSheet --- */}
            {!lockedDelegate &&
                createPortal(
                    <BottomSheet
                        open={showDelegatePicker}
                        onClose={() => setShowDelegatePicker(false)}
                        title={i18n.t('accounts:pureProxy.selectDelegateAccount')}
                    >
                        {eligibleDelegates.length === 0 ? (
                            <div class="u-p-4 u-text-center u-color-3 u-text-sm">
                                {i18n.t('common:noAccountsAvailable')}
                            </div>
                        ) : (
                            <div class="u-flex-col u-gap-2">
                                {eligibleDelegates.map((acct) => (
                                    <AccountListItem
                                        key={acct.address}
                                        account={acct}
                                        proxyRelationships={state.proxyRelationships}
                                        onClick={() => {
                                            setControllerAddress(acct.address);
                                            clearDeviceError();
                                            setShowDelegatePicker(false);
                                        }}
                                    />
                                ))}
                            </div>
                        )}
                    </BottomSheet>,
                    document.body,
                )}

            {/* --- Pure proxy picker BottomSheet (multisig) --- */}
            {controllerIsMultisig &&
                createPortal(
                    <BottomSheet
                        open={showMsPureProxyPicker}
                        onClose={() => setShowMsPureProxyPicker(false)}
                        title={i18n.t('accounts:pureProxy.selectPureProxy')}
                    >
                        <div class="u-flex-col u-gap-2">
                            {eligiblePureProxies.length === 0 ? (
                                <div class="option-desc u-color-warning">
                                    No eligible pure proxies for this signing account.
                                </div>
                            ) : (
                                eligiblePureProxies.map((acct) => {
                                    const hasAny = pureProxyHasAnyZeroDelay(
                                        acct.address,
                                        msSignatoryAddress!,
                                        state?.proxyRelationships ?? [],
                                    );
                                    const rels = (state?.proxyRelationships ?? []).filter(
                                        (r) =>
                                            r.kind === KIND.pure_proxy &&
                                            r.realAddress === acct.address &&
                                            r.delegateAddress === msSignatoryAddress,
                                    );
                                    return (
                                        <RadioRow
                                            key={acct.address}
                                            type="button"
                                            role="button"
                                            selected={msSelectedPureProxy === acct.address}
                                            showIndicator={false}
                                            disabled={!hasAny}
                                            style={!hasAny ? { opacity: 0.4, cursor: 'default' } : undefined}
                                            onClick={() => {
                                                setMsSelectedPureProxy(acct.address);
                                                setShowMsPureProxyPicker(false);
                                                setMsFeeData(null);
                                                clearDeviceError();
                                            }}
                                        >
                                            <Identicon address={acct.address} size={24} />
                                            <div class="u-flex-1 u-min-w-0">
                                                <div class="account-label truncate">{acct.label}</div>
                                                <TruncatedAddress address={acct.address} class="account-address" />
                                            </div>
                                            <div
                                                style={{
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '2px',
                                                    flexShrink: 0,
                                                    alignItems: 'flex-end',
                                                }}
                                            >
                                                {rels.map((r) => (
                                                    <Badge key={r.id} variant="proxy">
                                                        {formatProxyBadge(r.proxyType, r.delay)}
                                                    </Badge>
                                                ))}
                                            </div>
                                        </RadioRow>
                                    );
                                })
                            )}
                        </div>
                    </BottomSheet>,
                    document.body,
                )}

            {/* --- BalanceAlertSheet (multisig) --- */}
            {controllerIsMultisig && msSignatoryAddress && (
                <BalanceAlertSheet
                    open={showMsBalanceAlert}
                    balanceRao={msSignatoryBalanceRao ?? null}
                    requiredRao={
                        msFeeData?.estimatedFeeRao != null
                            ? BigInt(msFeeData.estimatedFeeRao) +
                              BigInt(msFeeData.depositRao ?? '0') +
                              BigInt(msFeeData.pureCreationQuote?.permanentDepositRao ?? '0') +
                              BigInt(msFeeData.transferDepositRao ?? '0')
                            : undefined
                    }
                    accountLabel={t('pureProxy.create.msSignatoryBalance')}
                    recipientAddress={msSignatoryAddress}
                    onBack={() => setShowMsBalanceAlert(false)}
                />
            )}

            {/* --- DeviceErrorSheet (shared) --- */}
            {(errorCode !== null || txOperation?.dispatchOutcome === 'unknown') && (
                <DeviceErrorSheet
                    txOperation={txOperation}
                    error={error}
                    errorCode={errorCode}
                    dismissLabel={i18n.t('common:back')}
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
