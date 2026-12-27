import type { PreparedTransferQuote } from '../../../shared/messages';
import { RecipientRegistrationSheet } from '../../components/RecipientRegistrationSheet';
import { accountAddressesEqual, findAccountByAddress, isValidSS58Address } from '../../../shared/identity';
/**
 * Popup screen: SendTao.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { goBackOrHome, pop, push } from '../../lib/navigate';
import {
    isSuccessfulReviewOperation,
    recordReviewPromptSuccess,
    resetReviewPromptProgress,
} from '../../lib/review-prompt';
import { sendMessage } from '../../lib/api';
import { formatDelayedProxyConfirmWarning, formatDelayedProxyResultMessage } from '../../../shared/proxy-timelock';
import { i18n } from '../../../i18n';
import { resolveTranslation } from '../../../i18n/resolve-translation';
import { ROOT_SUBNET } from '../../../shared/constants';
import {
    activeAccount,
    walletState,
    requestPortfolioRefresh,
    sendTaoPrefilledRecipient,
    sendTaoPrefilledSender,
    selectAccount,
    newOperationPureProxy,
} from '../../lib/store';
import { truncateMiddle } from '../../lib/format';
import { buildTransferQuoteFeeItems } from '../../lib/transfer-quote-fee-items';
import { raoToTaoString, taoStringToRao } from '../../../shared/utils';
import { formatCallLabel } from '../../../shared/call-labels';
import { Header } from '../../components/Header';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { AlertSheet } from '../../components/AlertSheet';
import { BottomSheet } from '../../components/BottomSheet';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { OperationDetailsSheet } from '../../components/OperationDetailsSheet';
import { InfoCircleIcon } from '../../components/icons';
import { AccountListItem, Button, Identicon, OrbitSpinner, Tooltip } from '../../components/ui';
import { FeeBreakdown } from '../../components/FeeBreakdown';
import { AddressField } from '../../components/AddressField';
import { AccountSummaryCard } from '../../components/AccountSummaryCard';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { WarningCallout } from '../../components/WarningCallout';
import { TxProgressInline } from '../../components/TxProgressInline';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import {
    isDev,
    isLedger,
    isDeviceSigner,
    isQrSigner,
    isWatchOnly,
    isPureProxy,
    isMultisig,
    KIND,
} from '../../../shared/types';
import type { VaultAccountPublicInfo } from '../../../shared/types';
import { hasCapability } from '../../../domain/capabilities';
import { findPureProxyController, findBestDelegateForReal } from '../../../domain/proxy-signing-plan';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { buildAddressDetail, buildAnnouncementResult, buildSingleResult } from '../../lib/result-builders';
import {
    BUTTON_LABEL_SIGNING,
    BUTTON_LABEL_SIGN_LEDGER,
    BUTTON_LABEL_CONFIRM_VAULT,
    BUTTON_LABEL_SUBMITTING,
} from '../../../shared/tx-messages';
import { signerButtonVariant, signerButtonIcon } from '../../lib/signer-ui';
import { useDeviceError } from '../../lib/useDeviceError';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import { BalanceSpinner } from '../../components/BalanceSpinner';
import { AmountEntryCard } from '../../components/AmountEntryCard';
import { safeTaoStringToRao } from '../../lib/input-filters';
import { catchDebug, debug, errDetail } from '../../../shared/logger';

type Stage = 'form' | 'confirm' | 'result';

function validateAddress(address: string): string | null {
    if (!address) return null;
    if (!address.startsWith('tao_') && !isValidSS58Address(address)) return i18n.t('send:invalidAddress');
    return null;
}

export function SendTao() {
    const account = activeAccount.value;
    const state = walletState.value;
    const [unfitTypes, setUnfitTypes] = useState<readonly string[]>([]);
    useEffect(() => {
        if (state.proxyRelationships.length === 0) return;
        void sendMessage('get_proxy_types')
            .then((types) => setUnfitTypes(types.filter(({ sendsTao }) => !sendsTao).map(({ name }) => name)))
            .catch(catchDebug('[SendTao]', 'get_proxy_types failed'));
    }, [state.network.rpcEndpoint]);
    const sendingRelations = useMemo(
        () => state.proxyRelationships.filter(({ proxyType }) => !unfitTypes.includes(proxyType)),
        [state.proxyRelationships, unfitTypes],
    );
    const eligibleSenders = useMemo<VaultAccountPublicInfo[]>(() => {
        const direct = state.accounts.filter((a) => hasCapability(a, 'can_send_direct'));
        const pureWithController = state.accounts.filter(
            (a) => isPureProxy(a) && findPureProxyController(a.address, state.accounts, sendingRelations) !== null,
        );
        const proxyDelegated = state.accounts.filter(
            (a) =>
                !isPureProxy(a) &&
                !hasCapability(a, 'can_send_direct') &&
                findBestDelegateForReal(a.address, state.accounts, sendingRelations) !== null,
        );
        const multisigAccounts = state.accounts.filter(
            (a) => isMultisig(a) && !proxyDelegated.some((d) => d.address === a.address),
        );
        return [...direct, ...pureWithController, ...proxyDelegated, ...multisigAccounts];
    }, [state.accounts, sendingRelations]);

    const [senderAccount, setSenderAccount] = useState<VaultAccountPublicInfo | null>(() => {
        const prefilledRecipient = sendTaoPrefilledRecipient.peek();
        if (account && account.address !== prefilledRecipient && hasCapability(account, 'can_send_direct'))
            return account;
        if (
            account &&
            account.address !== prefilledRecipient &&
            eligibleSenders.some((a) => a.address === account.address)
        )
            return account;
        return eligibleSenders.find((a) => a.address !== prefilledRecipient) ?? eligibleSenders[0] ?? null;
    });
    const [senderBalance, setSenderBalance] = useState<{ identity: string; balanceRao: string } | null>(null);
    // A sender that no type can send for keeps its relations: the quote then names the type.
    const relations = sendingRelations.some((r) => accountAddressesEqual(r.realAddress, senderAccount?.address ?? ''))
        ? sendingRelations
        : state.proxyRelationships;
    const senderBalanceIdentity = JSON.stringify([
        state.network.genesisHash,
        state.network.rpcEndpoint,
        senderAccount?.address ?? '',
    ]);
    const senderBalanceRao = senderBalance?.identity === senderBalanceIdentity ? senderBalance.balanceRao : null;
    const [isMaxSend, setIsMaxSend] = useState(false);
    const [showSenderPicker, setShowSenderPicker] = useState(false);
    const [multisigRedirectTarget, setMultisigRedirectTarget] = useState<{
        pureAddress: string;
        multisigAddress: string;
        multisigLabel: string;
    } | null>(null);
    const [recipientBalanceRao, setRecipientBalanceRao] = useState<string | null>(null);
    const [signerBalanceRao, setSignerBalanceRao] = useState<string | null>(null);

    const [stage, setStage] = useState<Stage>('form');
    const reviewableResult = useRef(false);
    const resultClosed = useRef(false);
    const [toAddress, setToAddress] = useState('');
    const [amountStr, setAmountStr] = useState('');
    const [estimatedFee, setEstimatedFee] = useState('');
    const [transferQuote, setTransferQuote] = useState<PreparedTransferQuote>();
    const [requiredRegistration, setRequiredRegistration] = useState<string | null>(null);
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [txHash, setTxHash] = useState('');
    const [blockHash, setBlockHash] = useState('');
    const { error, errorCode, setDeviceError, clearDeviceError } = useDeviceError();
    const [activeOperationId, setActiveOperationId] = useState<string | null>(null);
    const feeRequestKeyRef = useRef('');
    /** What the order carries: the form may change before its end. */
    const ordered = useRef({ toAddress: '', amountStr: '', isMaxSend: false, proxyDelay: 0 });

    const { status: txOperation } = useTxOperationStatus({
        operationId: activeOperationId ?? undefined,
        enabled: Boolean(activeOperationId),
    });

    const isQrSignerAccount = useMemo(() => {
        if (!senderAccount) return false;
        let resolvedController: { controllerAddress: string } | null = null;
        if (isPureProxy(senderAccount)) {
            resolvedController = findPureProxyController(senderAccount.address, state.accounts, relations);
        } else if (!hasCapability(senderAccount, 'can_send_direct')) {
            const res = findBestDelegateForReal(senderAccount.address, state.accounts, relations);
            if (res) {
                resolvedController = { controllerAddress: res.delegateAddress };
            }
        }
        const signing = resolvedController
            ? (state.accounts.find((a) => a.address === resolvedController!.controllerAddress) ?? senderAccount)
            : senderAccount;
        return isQrSigner(signing);
    }, [senderAccount, state.accounts, relations]);

    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId: activeOperationId,
        phase: txOperation?.phase,
        isQrSigner: isQrSignerAccount,
    });

    useEffect(() => {
        const prefilledSender = sendTaoPrefilledSender.value;
        if (prefilledSender) {
            const found = eligibleSenders.find((a) => a.address === prefilledSender);
            if (found) setSenderAccount(found);
            sendTaoPrefilledSender.value = '';
        }
    }, []);

    useEffect(() => {
        if (!senderAccount) return;
        if (isMultisig(senderAccount)) {
            setMultisigRedirectTarget({
                pureAddress: '',
                multisigAddress: senderAccount.address,
                multisigLabel: senderAccount.label || '',
            });
            return;
        }
        const proxyKind = isPureProxy(senderAccount)
            ? KIND.pure_proxy
            : !hasCapability(senderAccount, 'can_send_direct')
              ? KIND.proxy
              : null;
        if (!proxyKind) return;
        const controllingMultisig = state.accounts.find(
            (a) =>
                isMultisig(a) &&
                state.proxyRelationships?.some(
                    (r) =>
                        r.kind === proxyKind &&
                        r.realAddress === senderAccount.address &&
                        r.delegateAddress === a.address,
                ),
        );
        if (controllingMultisig) {
            setMultisigRedirectTarget({
                pureAddress: senderAccount.address,
                multisigAddress: controllingMultisig.address,
                multisigLabel: controllingMultisig.label || '',
            });
        }
    }, []);

    if (!account || eligibleSenders.length === 0) {
        pop();
        return null;
    }

    const controllerInfo = useMemo(() => {
        if (!senderAccount) return null;
        if (isPureProxy(senderAccount)) {
            return findPureProxyController(senderAccount.address, state.accounts, relations);
        }
        if (!hasCapability(senderAccount, 'can_send_direct')) {
            const res = findBestDelegateForReal(senderAccount.address, state.accounts, relations);
            if (!res) return null;
            return {
                controllerAddress: res.delegateAddress,
                proxyFor: res.proxyFor,
                delay: res.delay,
                realPaysFee: false,
            };
        }
        return null;
    }, [senderAccount, state.accounts, relations]);

    const signingAccount = useMemo(() => {
        if (!controllerInfo) return senderAccount;
        return state.accounts.find((a) => a.address === controllerInfo.controllerAddress) ?? senderAccount;
    }, [controllerInfo, senderAccount, state.accounts]);

    const viaPureProxy = useMemo(() => {
        if (!controllerInfo || !senderAccount) return undefined;
        return { pureAddress: senderAccount.address, proxyType: controllerInfo.proxyFor.proxyType };
    }, [controllerInfo, senderAccount]);

    feeRequestKeyRef.current = JSON.stringify([
        state.network.genesisHash,
        state.network.rpcEndpoint,
        senderAccount?.address ?? '',
        controllerInfo?.controllerAddress ?? '',
        viaPureProxy?.pureAddress ?? '',
        viaPureProxy?.proxyType ?? '',
        toAddress,
        amountStr,
        isMaxSend,
        senderBalanceRao,
    ]);

    const proxyDelay = controllerInfo?.proxyFor.delay ?? 0;
    const isDelayedProxy = proxyDelay > 0;

    const isLedgerAccount = signingAccount ? isLedger(signingAccount) : false;
    const isDeviceAccount = signingAccount ? isDeviceSigner(signingAccount) : false;
    const isDevAccount = signingAccount ? isDev(signingAccount) : false;
    const skipAuth = isDeviceAccount || isDevAccount;

    useEffect(() => {
        const prefilled = sendTaoPrefilledRecipient.value;
        if (prefilled) {
            setToAddress(prefilled);
            sendTaoPrefilledRecipient.value = '';
        }
    }, []);

    useEffect(() => {
        if (!senderAccount) {
            setSenderBalance(null);
            return;
        }
        setSenderBalance(null);
        let cancelled = false;
        const identity = senderBalanceIdentity;
        void sendMessage('get_account_balances', { addresses: [senderAccount.address] })
            .then((result) => {
                if (cancelled) return;
                const raw = result[senderAccount.address];
                if (raw === null || raw === undefined) {
                    setSenderBalance(null);
                    return;
                }
                setSenderBalance({ identity, balanceRao: raw });
            })
            .catch(
                catchDebug('[SendTao]', 'get_account_balances for sender failed', () => {
                    if (!cancelled) {
                        setSenderBalance(null);
                    }
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [senderBalanceIdentity]);

    useEffect(() => {
        if (!controllerInfo || !signingAccount || signingAccount.address === senderAccount?.address) {
            setSignerBalanceRao(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [signingAccount.address] })
            .then((result) => {
                if (cancelled) return;
                const raw = result[signingAccount.address];
                setSignerBalanceRao(raw ?? null);
            })
            .catch(
                catchDebug('[SendTao]', 'get_account_balances for signer failed', () => {
                    if (!cancelled) setSignerBalanceRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [controllerInfo, signingAccount?.address]);

    useEffect(() => {
        if (!txOperation || !activeOperationId) return;

        if (txOperation.phase === 'done') {
            reviewableResult.current = isSuccessfulReviewOperation(txOperation);
            if (txOperation.error || txOperation.innerError) resetReviewPromptProgress();
            if (txOperation.txHash) {
                setTxHash(txOperation.txHash);
                if (txOperation.blockHash) setBlockHash(txOperation.blockHash);
            }
            requestPortfolioRefresh(senderAccount?.address ?? account?.address ?? '', { burst: true, force: true });
            if (controllerInfo) {
                requestPortfolioRefresh(controllerInfo.controllerAddress, { burst: true, force: true });
            }
            setStage('result');
            setLoading(false);
            setActiveOperationId(null);
            return;
        }

        if (txOperation.phase === 'error') {
            resetReviewPromptProgress();
            const opError = txOperation.error || i18n.t('send:sendFailedFallback');
            setDeviceError(opError, isLedgerAccount);
            setLoading(false);
            setActiveOperationId(null);
        }
    }, [activeOperationId, txOperation, senderAccount?.address, account?.address, isLedgerAccount, controllerInfo]);

    const shouldReturnToPreviousScreen =
        !account ||
        eligibleSenders.length === 0 ||
        (isWatchOnly(account) && !eligibleSenders.some((candidate) => candidate.address === account.address));

    useEffect(() => {
        if (shouldReturnToPreviousScreen) pop();
    }, [shouldReturnToPreviousScreen]);

    if (shouldReturnToPreviousScreen) {
        return (
            <div class="screen-body">
                <Header title={i18n.t('send:title')} showBack={false} />
                <div class="screen-content u-items-center u-justify-center u-text-center u-gap-3">
                    <OrbitSpinner size={48} />
                    <p class="u-text-sm u-color-2">{i18n.t('send:loadingAccount')}</p>
                </div>
            </div>
        );
    }

    const insufficientAmount =
        senderBalanceRao !== null &&
        amountStr.trim() !== '' &&
        safeTaoStringToRao(amountStr) > BigInt(senderBalanceRao);
    const directBalanceUnavailable = !controllerInfo && senderBalanceRao === null;
    const addressError = validateAddress(toAddress);
    const addressValid = toAddress.length > 0 && !addressError;
    const sameAddressWarning =
        addressValid &&
        senderAccount?.address &&
        accountAddressesEqual(transferQuote?.recipientAddress ?? toAddress, senderAccount.address)
            ? i18n.t('send:sameAddressWarning')
            : '';
    const recipientAccount = findAccountByAddress(state.accounts, transferQuote?.recipientAddress ?? toAddress);

    const handleMax = () => {
        if (senderBalanceRao && BigInt(senderBalanceRao) > 0n) {
            setAmountStr(raoToTaoString(BigInt(senderBalanceRao)));
            setIsMaxSend(true);
        }
    };

    const handleFraction = (percent: 25 | 50) => {
        if (!senderBalanceRao || BigInt(senderBalanceRao) <= 0n) return;
        const fractionRao = (BigInt(senderBalanceRao) * BigInt(percent)) / 100n;
        setAmountStr(raoToTaoString(fractionRao));
        setIsMaxSend(false);
        clearDeviceError();
    };

    // pureAddress is empty for direct multisig, non-empty for proxy-controlled accounts
    const dismissMultisigAlert = () => {
        const isDirect = !multisigRedirectTarget?.pureAddress;
        setMultisigRedirectTarget(null);
        if (isDirect) pop();
    };

    const handleContinue = async () => {
        if (!toAddress) {
            setDeviceError(i18n.t('send:recipientRequired'), false);
            return;
        }
        if (addressError) {
            setDeviceError(addressError, false);
            return;
        }
        if (directBalanceUnavailable) return;
        if (insufficientAmount) {
            setDeviceError(i18n.t('send:insufficientBalance'), false);
            return;
        }

        let amountRao: bigint;
        try {
            amountRao = taoStringToRao(amountStr);
        } catch (e) {
            debug('[SendTao]', 'taoStringToRao in handleContinue failed', errDetail(e));
            setDeviceError(e, false);
            return;
        }

        clearDeviceError();
        setActiveOperationId(null);
        setLoading(true);
        const feeRequestKey = feeRequestKeyRef.current;
        try {
            const result = await sendMessage('estimate_fee', {
                fromAddress: controllerInfo?.controllerAddress ?? senderAccount!.address,
                toAddress,
                amountRao: amountRao.toString(),
                isMaxSend,
                viaPureProxy,
            });
            if (feeRequestKey !== feeRequestKeyRef.current) return;
            setTransferQuote(result.transferQuote);
            if (result.transferQuote?.requiredRegistration) {
                setRequiredRegistration(result.transferQuote.requiredRegistration);
                return;
            }

            const estimatedFeeRao = BigInt(result.estimatedFeeRao);
            if (
                !isMaxSend &&
                !controllerInfo &&
                senderBalanceRao !== null &&
                amountRao + estimatedFeeRao > BigInt(senderBalanceRao)
            ) {
                setDeviceError(i18n.t('send:insufficientFee'), false);
                return;
            }

            setEstimatedFee(result.estimatedFeeRao);

            if (isMaxSend && result.transferQuote?.estimatedAmountRao !== undefined) {
                setAmountStr(raoToTaoString(BigInt(result.transferQuote.estimatedAmountRao)));
            }

            setStage('confirm');
        } catch (e) {
            debug('[SendTao]', 'estimate_fee in handleContinue failed', errDetail(e));
            setDeviceError(e, false);
        } finally {
            setLoading(false);
        }
    };

    const handleSend = async (auth?: AuthResult) => {
        if (!skipAuth && !password && !auth?.passkeyPrfOutput) {
            setDeviceError(i18n.t('send:passwordRequired'), false);
            return;
        }
        if (activeOperationId) return;
        ordered.current = { toAddress, amountStr, isMaxSend, proxyDelay };
        setLoading(true);
        clearDeviceError();
        try {
            const amountRao = taoStringToRao(amountStr);
            const result = await sendMessage('start_send_tao', {
                transferQuote,
                fromAddress: controllerInfo?.controllerAddress ?? senderAccount!.address,
                toAddress,
                amountRao: isMaxSend && transferQuote ? transferQuote.amountRao : amountRao.toString(),
                isMaxSend,
                viaPureProxy,
                ...(skipAuth
                    ? {}
                    : {
                          password: auth?.password ?? password,
                          passkeyPrfOutput: auth?.passkeyPrfOutput,
                      }),
            });
            setActiveOperationId(result.operationId);
        } catch (e) {
            debug('[SendTao]', 'start_send_tao failed', errDetail(e));
            resetReviewPromptProgress();
            setDeviceError(e, isLedgerAccount);
            setLoading(false);
        }
    };

    if (stage === 'result') {
        const sent = ordered.current;
        const isAnnounced = sent.proxyDelay > 0;
        const closeResult = () => {
            if (resultClosed.current) return;
            resultClosed.current = true;
            goBackOrHome();
            if (!isAnnounced && reviewableResult.current) recordReviewPromptSuccess();
        };
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        const sendResultDetails = [
            {
                value: sent.isMaxSend
                    ? i18n.t('send:maxEstimateNotice')
                    : i18n.t('send:resultSentTo', { amount: raoToTaoString(taoStringToRao(sent.amountStr)) }),
            },
            buildAddressDetail(sent.toAddress, state.accounts),
        ];
        const sendResultCommon = {
            headerTitle: i18n.t('send:screenTitle'),
            txHash: txHash || undefined,
            blockHash: blockHash || undefined,
            network,
            details: sendResultDetails,
            primaryAction: { label: i18n.t('common:operationResult.doneLabel'), fullWidth: true, onClick: closeResult },
        };
        const resultProps = isAnnounced
            ? buildAnnouncementResult({
                  ...sendResultCommon,
                  title: i18n.t('send:resultAnnouncedTitle'),
                  message: formatDelayedProxyResultMessage(sent.proxyDelay, walletState.value.blockTimeSeconds),
              })
            : buildSingleResult({
                  ...sendResultCommon,
                  tone: 'success',
                  title: i18n.t('send:resultTitle'),
              });
        return <OperationResultScreen txOperation={txOperation} {...resultProps} />;
    }

    const [showDetailsSheet, setShowDetailsSheet] = useState(false);

    const sendExtrinsic = isMaxSend ? 'balances.transferAll' : 'balances.transferKeepAlive';

    const detailsRows = useMemo(() => {
        const unit = ROOT_SUBNET.tokenName;
        let amountDisplay = amountStr || '0';
        if (amountStr) {
            try {
                amountDisplay = `${raoToTaoString(taoStringToRao(amountStr))} ${unit}`;
            } catch (err) {
                debug('[SendTao]', 'format amount for details', errDetail(err));
                amountDisplay = `${amountStr} ${unit}`;
            }
        }
        const rows = [
            {
                label: i18n.t('send:labelFrom'),
                value: truncateMiddle(senderAccount?.address ?? '', 8, 6),
                copyValue: senderAccount?.address,
                mono: true,
            },
            {
                label: i18n.t('send:labelTo'),
                value: truncateMiddle(toAddress, 8, 6),
                copyValue: toAddress,
                mono: true,
            },
            {
                label: i18n.t(isMaxSend ? 'send:estimatedAmount' : 'common:labelAmount'),
                value: amountDisplay,
            },
        ];
        if (estimatedFee) {
            rows.push({
                label: i18n.t('common:labelNetworkFee'),
                value: `${raoToTaoString(BigInt(estimatedFee))} ${unit}`,
            });
        }
        return rows;
    }, [amountStr, senderAccount?.address, toAddress, estimatedFee]);

    const detailsJson = useMemo<Record<string, unknown>>(() => {
        let amountRaoStr = '0';
        if (amountStr) {
            try {
                amountRaoStr = taoStringToRao(amountStr).toString();
            } catch (err) {
                debug('[SendTao]', 'format amountRao for details JSON', errDetail(err));
                amountRaoStr = amountStr;
            }
        }
        return {
            extrinsic: sendExtrinsic,
            from: senderAccount?.address ?? '',
            to: toAddress,
            amountRao: amountRaoStr,
            estimatedFeeRao: estimatedFee || null,
            isMaxSend,
        };
    }, [sendExtrinsic, senderAccount?.address, toAddress, amountStr, estimatedFee, isMaxSend]);

    if (stage === 'confirm') {
        const amountRao = taoStringToRao(amountStr);
        const defaultSubmitLabel = isDelayedProxy
            ? i18n.t('send:announceTransfer')
            : isDeviceAccount
              ? i18n.t('staking:confirm.confirmSign')
              : i18n.t('staking:confirm.confirmSend');
        const deviceConfirmLabel = isLedgerAccount ? BUTTON_LABEL_SIGN_LEDGER : BUTTON_LABEL_CONFIRM_VAULT;
        const submitLabel = loading
            ? txOperation?.phase === 'waiting_user'
                ? i18n.t('send:submitAwaitingConfirmation')
                : txOperation?.phase === 'submitting' || txOperation?.phase === 'in_block'
                  ? BUTTON_LABEL_SUBMITTING
                  : isDeviceAccount
                    ? deviceConfirmLabel
                    : BUTTON_LABEL_SIGNING
            : defaultSubmitLabel;
        return (
            <div class="screen-body">
                <Header
                    title={i18n.t('send:confirmTitle')}
                    showBack={loading ? false : undefined}
                    onBack={() => {
                        setStage('form');
                        setPassword('');
                        clearDeviceError();
                    }}
                    right={
                        <Tooltip text={i18n.t('common:operationDetails.title')} position="bottom">
                            <button
                                type="button"
                                class="u-btn-icon"
                                aria-label={i18n.t('common:operationDetails.title')}
                                onClick={() => setShowDetailsSheet(true)}
                            >
                                <InfoCircleIcon size={20} color="var(--text-3)" strokeWidth={2} />
                            </button>
                        </Tooltip>
                    }
                />
                <div class="screen-content">
                    <div class="u-flex-col u-gap-1">
                        <div class="form-label">{i18n.t('send:labelFrom')}</div>
                        <div class="confirm-info-card">
                            <Identicon address={senderAccount!.address} size={36} />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="u-text-sm u-role-medium">{senderAccount!.label}</div>
                                <TruncatedAddress
                                    address={senderAccount!.address}
                                    class="u-role-address u-text-xs u-color-3"
                                />
                            </div>
                            <span class="u-role-address u-text-xs u-color-2 u-flex-shrink-0">
                                {senderBalanceRao !== null ? (
                                    `${raoToTaoString(BigInt(senderBalanceRao))} TAO`
                                ) : (
                                    <>
                                        <BalanceSpinner /> TAO
                                    </>
                                )}
                            </span>
                        </div>
                    </div>

                    {controllerInfo && signingAccount && (
                        <div class="u-flex-col u-gap-1">
                            <div class="form-label">{i18n.t('send:labelSignedBy')}</div>
                            <div class="confirm-info-card">
                                <Identicon address={signingAccount.address} size={36} />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="u-text-sm u-role-medium">{signingAccount.label}</div>
                                    <TruncatedAddress
                                        address={signingAccount.address}
                                        class="u-role-address u-text-xs u-color-3"
                                    />
                                </div>
                                <span class="u-role-address u-text-xs u-color-2 u-flex-shrink-0">
                                    {signerBalanceRao !== null ? (
                                        `${raoToTaoString(BigInt(signerBalanceRao))} TAO`
                                    ) : (
                                        <>
                                            <BalanceSpinner /> TAO
                                        </>
                                    )}
                                </span>
                            </div>
                        </div>
                    )}

                    <div class="u-flex-col u-gap-1">
                        <div class="form-label">{i18n.t('send:labelTo')}</div>
                        <div class="confirm-info-card">
                            <Identicon address={toAddress} size={36} />
                            <div class="u-flex-1 u-min-w-0">
                                {recipientAccount && (
                                    <div class="u-text-sm u-role-medium">{recipientAccount.label}</div>
                                )}
                                <TruncatedAddress address={toAddress} class="u-role-address u-text-xs u-color-3" />
                            </div>
                            <span class="u-role-address u-text-xs u-color-2 u-flex-shrink-0">
                                {recipientBalanceRao !== null ? (
                                    `${raoToTaoString(BigInt(recipientBalanceRao))} TAO`
                                ) : (
                                    <>
                                        <BalanceSpinner /> TAO
                                    </>
                                )}
                            </span>
                        </div>
                    </div>

                    {controllerInfo ? (
                        <FeeBreakdown
                            headerRow={{
                                label: i18n.t(isMaxSend ? 'send:estimatedAmount' : 'common:labelAmount'),
                                value: `${raoToTaoString(amountRao)} TAO`,
                            }}
                            items={
                                estimatedFee
                                    ? [
                                          {
                                              label: i18n.t('common:labelNetworkFee'),
                                              amountRao: estimatedFee,
                                              type: 'fee' as const,
                                          },
                                          ...(transferQuote && BigInt(transferQuote.announcementDepositRao || '0') > 0n
                                              ? [
                                                    {
                                                        label: i18n.t('accounts:multisig.initiate.depositAnnouncement'),
                                                        amountRao: transferQuote.announcementDepositRao,
                                                        type: 'deposit' as const,
                                                    },
                                                ]
                                              : []),
                                      ]
                                    : []
                            }
                            loading={!estimatedFee}
                        />
                    ) : (
                        <FeeBreakdown
                            items={[
                                {
                                    label: i18n.t(isMaxSend ? 'send:estimatedAmount' : 'common:labelAmount'),
                                    amountRao: amountRao.toString(),
                                    type: 'transfer' as const,
                                },
                                ...(transferQuote && BigInt(transferQuote.registrationDepositRao) > 0n
                                    ? [
                                          {
                                              label: i18n.t('accounts:recipientRegistration.reserve'),
                                              amountRao: transferQuote.registrationDepositRao,
                                              type: 'deposit' as const,
                                          },
                                      ]
                                    : []),
                                ...(estimatedFee
                                    ? [
                                          {
                                              label: i18n.t('common:labelNetworkFee'),
                                              amountRao: estimatedFee,
                                              type: 'fee' as const,
                                          },
                                      ]
                                    : []),
                            ]}
                            totalLabel={i18n.t('common:labelTotal')}
                            loading={!estimatedFee}
                        />
                    )}

                    {transferQuote && (
                        <FeeBreakdown
                            items={[
                                ...buildTransferQuoteFeeItems(transferQuote, true),
                                ...(transferQuote.registrationSponsor
                                    ? [
                                          {
                                              label: i18n.t('send:registrationSponsor'),
                                              displayValue: transferQuote.registrationSponsor,
                                              valueRole: 'address' as const,
                                              type: 'info' as const,
                                          },
                                      ]
                                    : []),
                                ...(controllerInfo && BigInt(transferQuote.registrationDepositRao) > 0n
                                    ? [
                                          {
                                              label: i18n.t('accounts:recipientRegistration.reserve'),
                                              amountRao: transferQuote.registrationDepositRao,
                                              type: 'deposit' as const,
                                          },
                                      ]
                                    : []),
                            ]}
                        />
                    )}
                    {isDelayedProxy && (
                        <div class="announcement-delay-warning">
                            {formatDelayedProxyConfirmWarning(
                                proxyDelay,
                                walletState.value.blockTimeSeconds,
                                'transfer',
                            )}
                        </div>
                    )}

                    {!skipAuth && (
                        <AuthConfirm
                            onAuth={(auth) => void handleSend(auth)}
                            password={password}
                            onPasswordChange={setPassword}
                            loading={loading}
                            placeholder={i18n.t('send:passwordPlaceholder')}
                        />
                    )}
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
                                setStage('form');
                                setPassword('');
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
                    <div class="screen-footer u-flex-col u-gap-2">
                        <Button
                            fullWidth
                            variant={signingAccount ? signerButtonVariant(signingAccount) : 'primary'}
                            onClick={() => void handleSend()}
                            disabled={loading || (!skipAuth && !password)}
                        >
                            {signerButtonIcon(signingAccount)}
                            {resolveTranslation(submitLabel)}
                        </Button>
                        <Button
                            fullWidth
                            variant="secondary"
                            onClick={() => {
                                setStage('form');
                                setPassword('');
                                clearDeviceError();
                            }}
                            disabled={loading}
                        >
                            {i18n.t('common:back')}
                        </Button>
                    </div>
                )}
                <DeviceErrorSheet
                    txOperation={txOperation}
                    error={error}
                    errorCode={errorCode}
                    fallbackTitle={i18n.t('send:failedTitle')}
                    dismissLabel={i18n.t('common:back')}
                    isDevice={isDeviceAccount}
                    isLedger={isLedgerAccount}
                    onRetry={() => clearDeviceError()}
                    onDismiss={() => {
                        clearDeviceError();
                        setStage('form');
                        setPassword('');
                    }}
                />
                <OperationDetailsSheet
                    open={showDetailsSheet}
                    onClose={() => setShowDetailsSheet(false)}
                    title={i18n.t('common:operationDetails.title')}
                    rows={detailsRows}
                    jsonData={detailsJson}
                    operationLabel={formatCallLabel(sendExtrinsic)}
                />
            </div>
        );
    }

    return (
        <div class="screen-body">
            <RecipientRegistrationSheet
                recipient={requiredRegistration}
                onClose={() => {
                    setRequiredRegistration(null);
                    setTransferQuote(undefined);
                }}
            />
            <Header title={i18n.t('send:screenTitle')} />
            <div class="screen-content">
                <div>
                    <label class="form-label">{i18n.t('common:labelSender')}</label>
                    <AccountSummaryCard
                        address={senderAccount!.address}
                        label={senderAccount!.label}
                        balanceRao={senderBalanceRao}
                        onClick={eligibleSenders.length > 1 ? () => setShowSenderPicker(true) : undefined}
                        showChevron={eligibleSenders.length > 1}
                        subline={
                            controllerInfo && signingAccount ? (
                                <div class="u-text-xs u-color-3 u-mt-1">
                                    {i18n.t('send:signedByPrefix', { label: signingAccount.label })}
                                </div>
                            ) : undefined
                        }
                    />
                </div>

                <div>
                    <label class="form-label">{i18n.t('common:labelRecipient')}</label>
                    <AddressField
                        allowReceivingAddress
                        value={toAddress}
                        onInput={(addr) => {
                            setToAddress(addr.trim());
                            clearDeviceError();
                        }}
                        error={addressError || undefined}
                        showBalance
                        onBalanceChange={(rao) => setRecipientBalanceRao(rao)}
                    />
                    {sameAddressWarning && <WarningCallout messages={[sameAddressWarning]} />}
                </div>

                <div>
                    <label class="form-label">{i18n.t('common:labelAmount')}</label>
                    <AmountEntryCard
                        value={amountStr}
                        onInput={(v) => {
                            setAmountStr(v);
                            setIsMaxSend(false);
                            clearDeviceError();
                        }}
                        symbol={ROOT_SUBNET.tokenSymbol}
                        ariaLabel={i18n.t('common:labelAmount')}
                        insufficient={insufficientAmount}
                        isMaxActive={isMaxSend}
                        onFraction={(percent) => handleFraction(percent as 25 | 50)}
                        onMax={handleMax}
                        onEnter={() => {
                            if (
                                toAddress &&
                                amountStr &&
                                !addressError &&
                                !directBalanceUnavailable &&
                                !insufficientAmount &&
                                !loading
                            )
                                handleContinue();
                        }}
                    />
                </div>

                {error && <div class="inline-danger">{error}</div>}
            </div>
            <div class="screen-footer">
                <Button
                    fullWidth
                    variant={signingAccount ? signerButtonVariant(signingAccount) : 'primary'}
                    onClick={handleContinue}
                    disabled={
                        loading ||
                        !toAddress ||
                        !amountStr ||
                        !!addressError ||
                        directBalanceUnavailable ||
                        insufficientAmount
                    }
                >
                    {signerButtonIcon(signingAccount)}
                    {loading ? i18n.t('send:estimatingFee') : i18n.t('send:continue')}
                </Button>
            </div>

            <BottomSheet
                open={showSenderPicker}
                onClose={() => setShowSenderPicker(false)}
                title={i18n.t('send:selectSender')}
            >
                <div class="u-flex-col u-gap-1">
                    {[...eligibleSenders]
                        .sort((a, b) => a.label.localeCompare(b.label))
                        .map((acc) => (
                            <AccountListItem
                                key={acc.address}
                                account={acc}
                                proxyRelationships={state.proxyRelationships}
                                selected={acc.address === senderAccount?.address}
                                onClick={() => {
                                    if (isMultisig(acc)) {
                                        setMultisigRedirectTarget({
                                            pureAddress: '',
                                            multisigAddress: acc.address,
                                            multisigLabel: acc.label || '',
                                        });
                                        setShowSenderPicker(false);
                                        return;
                                    }
                                    const senderProxyKind = isPureProxy(acc)
                                        ? KIND.pure_proxy
                                        : !hasCapability(acc, 'can_send_direct')
                                          ? KIND.proxy
                                          : null;
                                    if (senderProxyKind) {
                                        const controllingMultisig = state.accounts.find(
                                            (a) =>
                                                isMultisig(a) &&
                                                state.proxyRelationships?.some(
                                                    (r) =>
                                                        r.kind === senderProxyKind &&
                                                        r.realAddress === acc.address &&
                                                        r.delegateAddress === a.address,
                                                ),
                                        );
                                        if (controllingMultisig) {
                                            setMultisigRedirectTarget({
                                                pureAddress: acc.address,
                                                multisigAddress: controllingMultisig.address,
                                                multisigLabel: controllingMultisig.label || '',
                                            });
                                            setShowSenderPicker(false);
                                            return;
                                        }
                                    }
                                    setSenderAccount(acc);
                                    selectAccount(acc.address);
                                    setShowSenderPicker(false);
                                    setAmountStr('');
                                    setIsMaxSend(false);
                                }}
                            />
                        ))}
                </div>
            </BottomSheet>

            <AlertSheet
                open={Boolean(multisigRedirectTarget)}
                onClose={dismissMultisigAlert}
                tone="info"
                title={
                    multisigRedirectTarget?.pureAddress
                        ? i18n.t('common:multisigControlledAccountTitle')
                        : i18n.t('common:multisigAccountTitle')
                }
                description={
                    multisigRedirectTarget?.pureAddress
                        ? i18n.t('send:multisigAlertDesc', {
                              label:
                                  multisigRedirectTarget.multisigLabel ||
                                  truncateMiddle(multisigRedirectTarget.multisigAddress, 6, 4),
                          })
                        : i18n.t('send:multisigDirectDesc')
                }
                actions={[
                    {
                        label: i18n.t('common:createOperation'),
                        variant: 'primary',
                        onClick: () => {
                            const target = multisigRedirectTarget!;
                            setMultisigRedirectTarget(null);
                            selectAccount(target.multisigAddress);
                            newOperationPureProxy.value = target.pureAddress || null;
                            push('multisig-initiate');
                        },
                    },
                    {
                        label: i18n.t('common:cancel'),
                        variant: 'secondary',
                        onClick: dismissMultisigAlert,
                    },
                ]}
            />
        </div>
    );
}
