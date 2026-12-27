import { buildTransferQuoteFeeItems } from '../../lib/transfer-quote-fee-items';
import type { EstimateFeeResult, PreparedTransferQuote } from '../../../shared/messages';
import { RecipientRegistrationSheet } from '../../components/RecipientRegistrationSheet';
/**
 * Popup screen: Multisig Initiate.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Header } from '../../components/Header';
import { Badge, Button, Checkbox, CopyButton, Identicon, Input } from '../../components/ui';
import { PickerTrigger, RadioRow } from '../../components/SurfaceButton';
import { ToggleRow } from '../../components/ToggleRow';
import { i18n } from '../../../i18n';
import { ROOT_SUBNET, SUBTENSOR_MODULE_PALLET } from '../../../shared/constants';
import { resolveAmountUnit } from '../../../shared/call-labels';
import { useTranslation } from '../../../i18n/useTranslation';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { BottomSheet } from '../../components/BottomSheet';
import {
    activeAccount,
    walletState,
    killPureProxyTarget,
    withdrawPureProxyTarget,
    newOperationPureProxy,
    newOperationRegularProxy,
    addProxyViaMultisig,
    revokeProxyViaMultisig,
    newOperationCallData,
    newOperationPrefilledType,
} from '../../lib/store';
import { pop, push, switchTab } from '../../lib/navigate';
import { DepositLabel, FeeBreakdown, InfoLabel } from '../../components/FeeBreakdown';
import { BalanceAlertSheet } from '../../components/BalanceAlertSheet';
import { useHoldingsGate } from '../../components/HoldingsGate';
import { TxProgressInline } from '../../components/TxProgressInline';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { sendMessage } from '../../lib/api';
import { ErrorSheet } from '../../components/ErrorSheet';
import { resolveUiErrorMessage } from '../../lib/error-message';
import type {
    MultisigOperationType,
    MultisigSigner,
    PureProxyHoldings,
    StakePositionEntry,
    VaultAccountPublicInfo,
} from '../../../shared/types';
import {
    getPureProxyMeta,
    isDeviceSigner,
    isLedger,
    isMultisig,
    isPureProxy,
    isQrSigner,
    KIND,
} from '../../../shared/types';
import { signerButtonIcon, signerButtonVariant } from '../../lib/signer-ui';
import { hasCapability } from '../../../domain/capabilities';
import { getLinkedPureProxies, getLinkedRegularProxies, formatProxyBadge } from '../../../domain/proxy';
import { SignatoryPicker } from '../components/SignatoryPicker';
import { raoToTaoString, taoStringToRao } from '../../../shared/utils';
import { formatStakingLimit, hasOwnArgs, truncateMiddle, resolveAddressLabel } from '../../lib/format';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import {
    BUTTON_LABEL_SIGN_LEDGER,
    BUTTON_LABEL_CONFIRM_VAULT,
    BUTTON_LABEL_SUBMITTING,
} from '../../../shared/tx-messages';
import { useDeviceError } from '../../lib/useDeviceError';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import { AddressField } from '../../components/AddressField';
import { accountAddressesEqual, isValidSS58Address as isValidSS58 } from '../../../shared/identity';
import { useDecodeCallData } from '../../lib/useDecodeCallData';
import { InnerCallsSheet } from '../../components/InnerCallsSheet';
import { CallSummary } from '../../components/CallSummary';
import { DataSummary } from '../../components/DataSummary';
import { MAX_U64 } from '../../../shared/constants';
import { resolveTranslation } from '../../../i18n/resolve-translation';
import {
    DEFAULT_SLIPPAGE_SETTING,
    quotedTolerance,
    slippageRefusal,
    type SlippageSetting,
    type LimitPriceDescriptor,
} from './stake/slippage';
import { slippageRefusalMessage } from './stake/stakeConstants';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { buildSingleResult } from '../../lib/result-builders';
import { BalanceSpinner } from '../../components/BalanceSpinner';
import { SweptRestCallout } from '../../components/SweptRestCallout';
import { WarningCallout } from '../../components/WarningCallout';
import { filterDecimalInput, filterIntegerInput, safeTaoStringToRao } from '../../lib/input-filters';
import { proxyTypeDescription } from '../../lib/proxy-type-description';
import { multisigReserveItems } from '../../lib/multisig-reserve-items';
import { ChevronDownIcon, WarningTriangleIcon } from '../../components/icons';
import { catchDebug, debug, errDetail } from '../../../shared/logger';
import { useStakingQuote } from './stake/useStakingQuote';
import { calcLimitPriceUnstake } from './stake/limitPrice';
import { StakingSlippageControl } from './stake/StakingSlippageControl';
import {
    effectiveAllowPartial,
    stakingRouteSupportsAllowPartial,
    stakingRouteSupportsLimitPrice,
} from './stake/stakingSafety';

type Stage = 'form' | 'confirm' | 'result';

const MULTISIG_SLIPPAGE_DESCRIPTOR: LimitPriceDescriptor = {
    available: false,
    currentRate: null,
    direction: 'ceiling',
    unitSymbol: 'τ',
    unitLabel: 'τ',
};

export function isMultisigStakeTransferSelfDestination(destination: string, multisigAddress: string): boolean {
    const normalized = destination.trim();
    return normalized.length > 0 && accountAddressesEqual(normalized, multisigAddress);
}

type FundingAccount = 'operational' | 'signatory' | 'announcement';

interface FundingBlocker {
    account: FundingAccount;
    balanceRao: string | null;
    requiredRao?: bigint;
}

interface FundingWarning {
    account: 'operational' | 'announcement';
    balanceRao: string;
    requiredRao: bigint;
}

interface FundingDecision {
    canSubmit: boolean;
    blocker: FundingBlocker | null;
    warnings: FundingWarning[];
}

function parseFundingRao(value: string, field: string): bigint | null {
    try {
        return BigInt(value);
    } catch (err) {
        debug('[MultisigInitiate]', `${field} parse failed`, errDetail(err));
        return null;
    }
}

function parseRequestedRao(value: string): bigint | null {
    try {
        return taoStringToRao(value);
    } catch (err) {
        debug('[MultisigInitiate]', 'requested amount parse failed', errDetail(err));
        return null;
    }
}

function deriveFundingDecision({
    threshold,
    operationType,
    amountTao,
    estimatedFeeRao,
    multisigDepositRao,
    operationalFreeBalanceRao,
    signatoryFreeBalanceRao,
    announcementDepositRao,
    multisigFreeBalanceRao,
}: {
    threshold: number;
    operationType: MultisigOperationType;
    amountTao: string;
    estimatedFeeRao: string;
    multisigDepositRao: string | undefined;
    operationalFreeBalanceRao: string | undefined;
    signatoryFreeBalanceRao: string | null;
    announcementDepositRao: string | undefined;
    multisigFreeBalanceRao: string | undefined;
}): FundingDecision {
    const warnings: FundingWarning[] = [];
    let operationalBlocker: FundingBlocker | null = null;

    /** Every other operation moves alpha, or nothing a free balance pays for. */
    const spendsTao = operationType === 'transfer' || operationType === 'stake';

    if (threshold > 1) {
        if (spendsTao) {
            if (operationalFreeBalanceRao === undefined) {
                operationalBlocker = { account: 'operational', balanceRao: null };
            } else {
                const freeRao = parseFundingRao(operationalFreeBalanceRao, 'operational free balance');
                const requestedRao = parseRequestedRao(amountTao);
                if (freeRao === null || requestedRao === null) {
                    operationalBlocker = { account: 'operational', balanceRao: null };
                } else if (freeRao < requestedRao) {
                    warnings.push({
                        account: 'operational',
                        balanceRao: operationalFreeBalanceRao,
                        requiredRao: requestedRao,
                    });
                }
            }
        }
    } else if (operationalFreeBalanceRao === undefined) {
        operationalBlocker = { account: 'operational', balanceRao: null };
    } else if (spendsTao) {
        const freeRao = parseFundingRao(operationalFreeBalanceRao, 'operational free balance');
        const requestedRao = parseRequestedRao(amountTao);
        if (freeRao !== null && requestedRao !== null && freeRao < requestedRao) {
            operationalBlocker = {
                account: 'operational',
                balanceRao: operationalFreeBalanceRao,
                requiredRao: requestedRao,
            };
        }
    }

    const feeRao = parseFundingRao(estimatedFeeRao, 'estimated fee');
    const unread = threshold > 1 && multisigDepositRao === undefined;
    const reserveRao = unread ? null : parseFundingRao(multisigDepositRao ?? '0', 'multisig deposit');
    let signatoryBlocker: FundingBlocker | null = null;
    if (signatoryFreeBalanceRao === null || feeRao === null || reserveRao === null) {
        signatoryBlocker = { account: 'signatory', balanceRao: null };
    } else {
        const freeRao = parseFundingRao(signatoryFreeBalanceRao, 'signatory free balance');
        const requiredRao = feeRao + reserveRao;
        if (freeRao === null) {
            signatoryBlocker = { account: 'signatory', balanceRao: null, requiredRao };
        } else if (freeRao < requiredRao) {
            signatoryBlocker = { account: 'signatory', balanceRao: signatoryFreeBalanceRao, requiredRao };
        }
    }

    let announcementBlocker: FundingBlocker | null = null;
    if (announcementDepositRao !== undefined) {
        const requiredRao = parseFundingRao(announcementDepositRao, 'announcement deposit');
        if (multisigFreeBalanceRao === undefined || requiredRao === null) {
            announcementBlocker = { account: 'announcement', balanceRao: null, requiredRao: requiredRao ?? undefined };
        } else {
            const freeRao = parseFundingRao(multisigFreeBalanceRao, 'multisig free balance');
            if (freeRao === null) {
                announcementBlocker = { account: 'announcement', balanceRao: null, requiredRao };
            } else if (freeRao < requiredRao) {
                if (threshold > 1) {
                    warnings.push({ account: 'announcement', balanceRao: multisigFreeBalanceRao, requiredRao });
                } else {
                    announcementBlocker = {
                        account: 'announcement',
                        balanceRao: multisigFreeBalanceRao,
                        requiredRao,
                    };
                }
            }
        }
    }

    const blocker = operationalBlocker ?? signatoryBlocker ?? announcementBlocker;
    return { canSubmit: blocker === null, blocker, warnings };
}

export function MultisigInitiate() {
    const { t } = useTranslation('accounts');
    const state = walletState.value;
    const selectedAccount = activeAccount.value;
    const multisigAccount = useMemo<VaultAccountPublicInfo | null>(() => {
        if (selectedAccount && isMultisig(selectedAccount)) return selectedAccount;
        return state.accounts.find((account) => isMultisig(account)) ?? null;
    }, [selectedAccount, state.accounts]);

    const [stage, setStage] = useState<Stage>('form');
    const [operationType, setOperationType] = useState<MultisigOperationType>('transfer');
    const [toAddress, setToAddress] = useState('');
    const feeRequestKey = useRef('');
    const approvedRequestKey = useRef('');
    const [transferQuote, setTransferQuote] = useState<PreparedTransferQuote>();
    const [requiredRegistration, setRequiredRegistration] = useState<string | null>(null);
    const [amountTao, setAmountTao] = useState('');
    const [hotkey, setHotkey] = useState('');
    const [destinationHotkey, setDestinationHotkey] = useState('');
    const [netuid, setNetuid] = useState('');
    const [callDataHex, setCallDataHex] = useState('');
    const [unstakeAll, setUnstakeAll] = useState(false);
    const [allowPartial, setAllowPartial] = useState(false);
    const [slippageSetting, setSlippageSetting] = useState<SlippageSetting>(DEFAULT_SLIPPAGE_SETTING);
    const slippagePercent = quotedTolerance(slippageSetting, MULTISIG_SLIPPAGE_DESCRIPTOR);
    const [destColdkey, setDestColdkey] = useState('');
    const [destNetuid, setDestNetuid] = useState('');
    const [selectedSignatory, setSelectedSignatory] = useState<string | null>(null);
    const [password, setPassword] = useState('');
    const [estimatedFeeRao, setEstimatedFeeRao] = useState<string>('0');
    const [announcementDepositRao, setAnnouncementDepositRao] = useState<string | undefined>(undefined);
    const [proxyDeposits, setProxyDeposits] = useState<Pick<EstimateFeeResult, 'depositRao' | 'depositRefundRao'>>({});
    const [multisigDepositRao, setMultisigDepositRao] = useState<string | undefined>(undefined);
    const [loading, setLoading] = useState(false);
    const [operationalFreeBalanceRao, setOperationalFreeBalanceRao] = useState<string | undefined>(undefined);
    const [multisigFreeBalanceRao, setMultisigFreeBalanceRao] = useState<string | undefined>(undefined);
    const [signatoryFreeBalanceRao, setSignatoryFreeBalanceRao] = useState<string | null>(null);
    const [operationalAddress, setOperationalAddress] = useState<string>('');
    const [operationId, setOperationId] = useState<string | null>(null);
    const [showOpSheet, setShowOpSheet] = useState(false);
    const [viaPureProxy, setViaPureProxy] = useState(false);
    const [selectedPureProxy, setSelectedPureProxy] = useState<string | null>(null);
    const [showPureProxySheet, setShowPureProxySheet] = useState(false);
    const [showSafetySheet, setShowSafetySheet] = useState(false);
    const { error: submitError, errorCode: submitErrorCode, setDeviceError, clearDeviceError } = useDeviceError();
    const [error, setError] = useState('');
    const [txHash, setTxHash] = useState('');
    const [blockHash, setBlockHash] = useState('');
    const [alphaPrices, setAlphaPrices] = useState<Record<string, number>>({});

    const { status: operationStatus } = useTxOperationStatus({
        operationId: operationId ?? undefined,
        enabled: Boolean(operationId),
    });

    const selectedSignatoryAccount = useMemo(
        () => (selectedSignatory ? (state.accounts.find((a) => a.address === selectedSignatory) ?? null) : null),
        [selectedSignatory, state.accounts],
    );

    const signatoryIsQrSigner = selectedSignatoryAccount ? isQrSigner(selectedSignatoryAccount) : false;

    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId,
        phase: operationStatus?.phase,
        isQrSigner: signatoryIsQrSigner,
    });

    const signatoryAccounts = useMemo(
        () =>
            state.accounts.filter(
                (account) =>
                    hasCapability(account, 'can_be_multisig_signatory') &&
                    (multisigAccount?.signer.kind === KIND.multisig
                        ? (multisigAccount.signer as MultisigSigner).signatories
                        : []
                    ).includes(account.address),
            ),
        [state.accounts, multisigAccount],
    );

    const callDataError = useMemo(() => {
        if (operationType !== 'raw') return null;
        const v = callDataHex.trim();
        if (!v) return null;
        if (!v.startsWith('0x')) return t('multisig.initiate.validationMustStartWith0x');
        const hex = v.slice(2);
        if (hex.length === 0) return t('multisig.initiate.validationIncompleteCallData');
        if (!/^[0-9a-fA-F]+$/.test(hex)) return t('multisig.initiate.validationInvalidHex');
        if (hex.length % 2 !== 0) return t('multisig.initiate.validationHexEvenLength');
        if (hex.length < 4) return t('multisig.initiate.validationMinimum2Bytes');
        return null;
    }, [operationType, callDataHex]);

    const decodedHexForHook =
        operationType === 'raw' && !callDataError && callDataHex.trim() ? callDataHex.trim() : null;
    const { data: decodedCallData } = useDecodeCallData(decodedHexForHook, '');

    useEffect(() => {
        if (!selectedSignatory && signatoryAccounts.length > 0) {
            setSelectedSignatory(signatoryAccounts[0].address);
        }
    }, [selectedSignatory, signatoryAccounts]);

    useEffect(() => {
        if (!multisigAccount) return;
        void sendMessage('get_account_balances', { addresses: [multisigAccount.address] })
            .then((r) => {
                if (r[multisigAccount.address]) setMultisigFreeBalanceRao(r[multisigAccount.address]!);
            })
            .catch(catchDebug('[MultisigInitiate]', 'get multisig free balance failed'));
    }, [multisigAccount?.address]);

    useEffect(() => {
        if (operationType !== 'stake' && operationType !== 'unstake' && operationType !== 'swapStake') return;
        void sendMessage('get_alpha_prices', {})
            .then((result) => setAlphaPrices(result.prices ?? {}))
            .catch(catchDebug('[MultisigInitiate]', 'get alpha prices failed'));
    }, [operationType]);

    useEffect(() => {
        if (!operationId || !operationStatus) return;
        if (operationStatus.phase === 'done') {
            if (operationStatus.txHash) {
                setTxHash(operationStatus.txHash);
                if (operationStatus.blockHash) setBlockHash(operationStatus.blockHash);
            }
            setLoading(false);
            setStage('result');
            setOperationId(null);
            return;
        }
        if (operationStatus.phase === 'error') {
            setLoading(false);
            setOperationId(null);
            const errorMsg = operationStatus.error ?? t('multisig.initiate.multisigOperationFailed');
            setDeviceError(errorMsg, selectedSignatoryAccount ? isLedger(selectedSignatoryAccount) : false);
        }
    }, [operationId, operationStatus]);

    if (!multisigAccount) {
        return (
            <div class="screen-body">
                <RecipientRegistrationSheet
                    recipient={requiredRegistration}
                    onClose={() => {
                        setRequiredRegistration(null);
                        setTransferQuote(undefined);
                    }}
                />
                <Header title={t('multisig.initiate.screenTitle')} onBack={() => pop()} />
                <div class="center u-flex-1 u-min-w-0 u-color-3">{t('multisig.initiate.noMultisig')}</div>
            </div>
        );
    }

    const threshold = (multisigAccount.signer as MultisigSigner).threshold ?? 1;
    const signatoryCount = ((multisigAccount.signer as MultisigSigner).signatories ?? []).length;
    const pureProxyEntries = getLinkedPureProxies(
        multisigAccount.address,
        state.accounts,
        state.proxyRelationships ?? [],
    );
    const uniquePureProxies = useMemo(() => {
        const map = new Map<
            string,
            {
                account: (typeof pureProxyEntries)[number]['account'];
                relationships: (typeof pureProxyEntries)[number][];
            }
        >();
        for (const entry of pureProxyEntries) {
            const existing = map.get(entry.account.address);
            if (existing) existing.relationships.push(entry);
            else map.set(entry.account.address, { account: entry.account, relationships: [entry] });
        }
        return [...map.values()];
    }, [pureProxyEntries]);
    const regularProxyEntries = getLinkedRegularProxies(
        multisigAccount.address,
        state.accounts,
        state.proxyRelationships ?? [],
    );
    const hasPureProxy = uniquePureProxies.length > 0;
    const hasAnyProxy = hasPureProxy || regularProxyEntries.length > 0;
    const selectedEntry =
        pureProxyEntries.find((e) => e.account.address === selectedPureProxy) ??
        regularProxyEntries.find((e) => e.account.address === selectedPureProxy) ??
        null;
    /** The operation goes through the one of these that its call allows, chosen when it is built. */
    const pickedRelationships = [...pureProxyEntries, ...regularProxyEntries]
        .filter(({ account }) => account.address === selectedPureProxy)
        .map(({ relationship }) => relationship);
    const isPureProxySelected = pureProxyEntries.some((e) => e.account.address === selectedPureProxy);
    /** Gone from the wallet, it asks for another: the multisig does not act in its place. */
    const routeAddress = viaPureProxy ? selectedEntry?.account.address : undefined;

    useEffect(() => {
        const totalProxies = uniquePureProxies.length + regularProxyEntries.length;
        if (totalProxies === 1) {
            const [only] = [...uniquePureProxies, ...regularProxyEntries];
            setSelectedPureProxy((picked) => picked ?? only.account.address);
        }
    }, [uniquePureProxies.length, regularProxyEntries.length]);

    useEffect(() => {
        if (!killPureProxyTarget.value || !multisigAccount) return;
        setOperationType('kill_pure_proxy');
        setViaPureProxy(false);
    }, [multisigAccount?.address]);

    useEffect(() => {
        if (!withdrawPureProxyTarget.value || !multisigAccount) return;
        setOperationType('transfer');
        setViaPureProxy(true);
        setSelectedPureProxy(withdrawPureProxyTarget.value);
    }, [multisigAccount?.address]);

    useEffect(() => {
        if (!newOperationPureProxy.value || !multisigAccount) return;
        setViaPureProxy(true);
        setSelectedPureProxy(newOperationPureProxy.value);
    }, [multisigAccount?.address]);

    useEffect(() => {
        if (!newOperationRegularProxy.value || !multisigAccount) return;
        setViaPureProxy(true);
        setSelectedPureProxy(newOperationRegularProxy.value);
    }, [multisigAccount?.address]);

    useEffect(() => {
        if (!addProxyViaMultisig.value || !multisigAccount) return;
        setOperationType('add_proxy_type');
        setViaPureProxy(false);
    }, [multisigAccount?.address]);

    useEffect(() => {
        if (!revokeProxyViaMultisig.value || !multisigAccount) return;
        setOperationType('revoke_proxy_type');
        setViaPureProxy(false);
    }, [multisigAccount?.address]);

    useEffect(() => {
        if (newOperationPrefilledType.value && multisigAccount) {
            setOperationType(newOperationPrefilledType.value);
            newOperationPrefilledType.value = null;
        }
        if (newOperationCallData.value && multisigAccount) {
            setCallDataHex(newOperationCallData.value);
            newOperationCallData.value = null;
        }
    }, [multisigAccount?.address]);

    useEffect(() => {
        return () => {
            killPureProxyTarget.value = null;
            withdrawPureProxyTarget.value = null;
            newOperationPureProxy.value = null;
            newOperationRegularProxy.value = null;
            addProxyViaMultisig.value = null;
            revokeProxyViaMultisig.value = null;
            newOperationPrefilledType.value = null;
            newOperationCallData.value = null;
        };
    }, []);

    const operationLabel = (type: MultisigOperationType) => t(`multisig.initiate.operation.${type}`);
    const operationDesc = (type: MultisigOperationType) => t(`multisig.initiate.operation.${type}Desc`);
    const OPERATION_TYPES: MultisigOperationType[] = [
        'transfer',
        'stake',
        'unstake',
        'transferStake',
        'swapStake',
        'raw',
    ];

    const parsedNetuid = netuid.trim() ? Number(netuid) : null;
    const parsedDestNetuid = destNetuid.trim() ? Number(destNetuid) : null;
    const trimmedHotkey = hotkey.trim();
    const sellsWholeStake = operationType === 'unstake' && unstakeAll;
    const actingAddress = routeAddress ?? multisigAccount.address;
    const [stakes, setStakes] = useState<StakePositionEntry[]>([]);
    useEffect(() => {
        if (!sellsWholeStake) return;
        let cancelled = false;
        setStakes([]);
        void sendMessage('get_stake_positions', { address: actingAddress })
            .then(({ positions }) => {
                if (!cancelled) setStakes(positions);
            })
            .catch(catchDebug('[MultisigInitiate]', 'get stake positions failed'));
        return () => {
            cancelled = true;
        };
    }, [sellsWholeStake, actingAddress]);
    const wholeStake = stakes.find(
        (held) => held.netuid === parsedNetuid && accountAddressesEqual(held.hotkey, trimmedHotkey),
    );
    const wholeStakeTao = wholeStake ? raoToTaoString(BigInt(wholeStake.alphaAmountRao)) : '';
    const stakingQuote = useStakingQuote({
        operation: operationType === 'unstake' ? 'unstake' : operationType === 'swapStake' ? 'swap' : 'stake',
        selectedNetuid:
            operationType === 'stake' || operationType === 'unstake' || operationType === 'swapStake'
                ? parsedNetuid
                : null,
        destNetuid: operationType === 'swapStake' ? parsedDestNetuid : null,
        amountStr: sellsWholeStake ? wholeStakeTao : amountTao,
        outputAmountStr: '',
        lastEditedField: 'input',
        alphaPrices,
        slippagePercent,
    });
    const trimmedDestinationHotkey = destinationHotkey.trim();
    const swapUsesMoveStake =
        operationType === 'swapStake' &&
        parsedNetuid !== null &&
        parsedDestNetuid !== null &&
        trimmedDestinationHotkey !== '' &&
        (parsedNetuid === parsedDestNetuid || trimmedDestinationHotkey !== trimmedHotkey);
    const stakingSafetyRoute = {
        operation:
            operationType === 'unstake'
                ? ('unstake' as const)
                : operationType === 'swapStake'
                  ? ('swap' as const)
                  : ('stake' as const),
        selectedNetuid: parsedNetuid,
        destinationNetuid: parsedDestNetuid,
        unstakeAll,
        usesMoveStake: swapUsesMoveStake,
    };
    const supportsStakingLimitPrice =
        (operationType === 'stake' || operationType === 'unstake' || operationType === 'swapStake') &&
        stakingRouteSupportsLimitPrice(stakingSafetyRoute);
    const supportsStakingAllowPartial =
        (operationType === 'stake' || operationType === 'unstake' || operationType === 'swapStake') &&
        stakingRouteSupportsAllowPartial(stakingSafetyRoute);
    const effectiveStakingAllowPartial = effectiveAllowPartial(stakingSafetyRoute, allowPartial);
    const unstakeAllFallbackLimitPrice =
        sellsWholeStake && parsedNetuid !== null
            ? calcLimitPriceUnstake(alphaPrices[String(parsedNetuid)] ?? 0, slippagePercent)
            : '0';
    const stakingLimitPrice = supportsStakingLimitPrice
        ? (stakingQuote.limitPriceRao ?? unstakeAllFallbackLimitPrice)
        : '0';
    const refusedSlippage = supportsStakingLimitPrice
        ? slippageRefusal(slippageSetting, MULTISIG_SLIPPAGE_DESCRIPTOR)
        : null;
    const slippageSummary = refusedSlippage
        ? slippageRefusalMessage(refusedSlippage, slippageSetting, MULTISIG_SLIPPAGE_DESCRIPTOR)
        : t('multisig.initiate.slippageSummary', { percent: slippagePercent });
    const safetySummary = supportsStakingLimitPrice
        ? supportsStakingAllowPartial
            ? `${slippageSummary} · ${
                  effectiveStakingAllowPartial ? t('multisig.initiate.partialOn') : t('multisig.initiate.partialOff')
              }`
            : slippageSummary
        : t('multisig.initiate.priceProtectionUnavailable');
    const requiresLimitPrice = supportsStakingLimitPrice;

    const stakingCall = {
        callName:
            operationType === 'stake'
                ? 'addStakeLimit'
                : operationType === 'swapStake'
                  ? 'swapStakeLimit'
                  : 'removeStakeLimit',
        netuid: parsedNetuid ?? NaN,
        destinationNetuid: operationType === 'swapStake' ? (parsedDestNetuid ?? NaN) : undefined,
    };
    const amountUnit =
        operationType === 'transfer'
            ? ROOT_SUBNET.tokenName
            : resolveAmountUnit(
                  SUBTENSOR_MODULE_PALLET,
                  stakingCall.callName,
                  [{ name: 'netuid', value: String(parsedNetuid) }],
                  'amount',
              );
    const reviewedAmount = raoToTaoString(safeTaoStringToRao(amountTao));
    // Out of root the price is quoted as the purchase it is, in TAO per alpha: the call alone holds the inverse.
    const quotedCall =
        operationType === 'swapStake' && parsedNetuid === ROOT_SUBNET.netuid
            ? { callName: 'addStakeLimit', netuid: parsedDestNetuid ?? NaN }
            : stakingCall;
    const limitText = supportsStakingLimitPrice
        ? formatStakingLimit({ ...quotedCall, limitPriceRao: stakingLimitPrice })
        : t('multisig.initiate.priceProtectionUnavailable');

    const buildParams = (): Record<string, unknown> => {
        if (operationType === 'transfer') {
            return {
                toAddress: toAddress.trim(),
                amountRao: taoStringToRao(amountTao).toString(),
            };
        }
        if (operationType === 'stake' || operationType === 'unstake') {
            const amountRao =
                operationType === 'unstake' && unstakeAll ? MAX_U64 : taoStringToRao(amountTao).toString();
            return {
                hotkey: hotkey.trim(),
                netuid: Number(netuid),
                amountRao,
                unstakeAll: operationType === 'unstake' ? unstakeAll : undefined,
                limitPrice: stakingLimitPrice,
                allowPartial: effectiveStakingAllowPartial,
            };
        }
        if (operationType === 'transferStake') {
            return {
                destColdkey: destColdkey.trim(),
                hotkey: hotkey.trim(),
                origNetuid: Number(netuid),
                destNetuid: Number(destNetuid),
                amountRao: taoStringToRao(amountTao).toString(),
            };
        }
        if (operationType === 'swapStake') {
            return {
                hotkey: hotkey.trim(),
                destinationHotkey: destinationHotkey.trim() || undefined,
                origNetuid: Number(netuid),
                destNetuid: Number(destNetuid),
                amountRao: taoStringToRao(amountTao).toString(),
                limitPrice: stakingLimitPrice,
                allowPartial: effectiveStakingAllowPartial,
            };
        }
        if (operationType === 'add_proxy_type' && addProxyViaMultisig.value) {
            return {
                delegateAddress: addProxyViaMultisig.value.delegateAddress,
                proxyType: addProxyViaMultisig.value.proxyType,
                delay: addProxyViaMultisig.value.delay,
            };
        }
        if (operationType === 'revoke_proxy_type' && revokeProxyViaMultisig.value) {
            return {
                definitions: revokeProxyViaMultisig.value.definitions,
            };
        }
        if (operationType === 'kill_pure_proxy' && killPureProxyTarget.value) {
            const m = getPureProxyMeta(killPureProxyTarget.value, state?.pureProxyMetas ?? [])!;
            return {
                pureAddress: killPureProxyTarget.value.address,
                spawner: m.spawner,
                proxyType: m.proxyType,
                spawnerIndex: m.spawnerIndex,
                creationHeight: m.creationHeight,
                creationExtrinsicIndex: m.creationExtrinsicIndex,
            };
        }
        return { callDataHex: callDataHex.trim() };
    };

    const destColdkeyError =
        destColdkey.trim() && !isValidSS58(destColdkey.trim()) ? t('multisig.initiate.validationInvalidSS58') : null;
    const destColdkeySelfWarning =
        !destColdkeyError && isMultisigStakeTransferSelfDestination(destColdkey, multisigAccount.address);

    const limitPriceError = (): string | null => {
        if (refusedSlippage) return slippageSummary;
        return requiresLimitPrice && stakingLimitPrice === '0'
            ? t('multisig.initiate.validationLimitPriceNotReady')
            : null;
    };

    const validateForm = (): string | null => {
        if (!selectedSignatory) return t('multisig.initiate.validationSelectSignatory');
        if (operationType === 'add_proxy_type' && addProxyViaMultisig.value) return null;
        if (operationType === 'revoke_proxy_type' && revokeProxyViaMultisig.value) return null;
        if (operationType === 'kill_pure_proxy') {
            if (!(killPureProxyTarget.value && isPureProxy(killPureProxyTarget.value))) {
                return t('multisig.initiate.validationPureProxyMissing');
            }
            return null;
        }
        if (viaPureProxy && !routeAddress) return t('multisig.initiate.validationSelectProxy');
        if (operationType === 'transfer') {
            if (!toAddress.trim()) return t('multisig.initiate.validationRecipientRequired');
            if (!toAddress.trim().startsWith('tao_') && !isValidSS58(toAddress.trim()))
                return t('multisig.initiate.validationRecipientInvalid');
            if (!amountTao.trim()) return t('multisig.initiate.validationAmountRequired');
            return null;
        }
        if (operationType === 'stake' || operationType === 'unstake') {
            if (!hotkey.trim()) return t('multisig.initiate.validationHotkeyRequired');
            if (!isValidSS58(hotkey.trim())) return t('multisig.initiate.validationHotkeyInvalid');
            if (!netuid.trim()) return t('multisig.initiate.validationSubnetRequired');
            if (!(operationType === 'unstake' && unstakeAll) && !amountTao.trim())
                return t('multisig.initiate.validationAmountRequired');
            return limitPriceError();
        }
        if (operationType === 'transferStake') {
            if (!destColdkey.trim()) return t('multisig.initiate.validationDestColdkeyRequired');
            if (!isValidSS58(destColdkey.trim())) return t('multisig.initiate.validationDestColdkeyInvalid');
            if (destColdkeySelfWarning) return t('multisig.initiate.ownAddressWarning');
            if (!hotkey.trim()) return t('multisig.initiate.validationHotkeyRequired');
            if (!isValidSS58(hotkey.trim())) return t('multisig.initiate.validationHotkeyInvalid');
            if (!netuid.trim()) return t('multisig.initiate.validationOriginSubnetRequired');
            if (!destNetuid.trim()) return t('multisig.initiate.validationDestSubnetRequired');
            if (!amountTao.trim()) return t('multisig.initiate.validationAmountRequired');
            return null;
        }
        if (operationType === 'swapStake') {
            if (!hotkey.trim()) return t('multisig.initiate.validationHotkeyRequired');
            if (!isValidSS58(hotkey.trim())) return t('multisig.initiate.validationHotkeyInvalid');
            if (destinationHotkey.trim() && !isValidSS58(destinationHotkey.trim())) {
                return t('multisig.initiate.validationDestinationHotkeyInvalid');
            }
            if (!netuid.trim()) return t('multisig.initiate.validationOriginSubnetRequired');
            if (!destNetuid.trim()) return t('multisig.initiate.validationDestSubnetRequired');
            if (
                Number(netuid) === Number(destNetuid) &&
                (!destinationHotkey.trim() || destinationHotkey.trim() === hotkey.trim())
            ) {
                return t('multisig.initiate.validationSameSubnetDestinationRequired');
            }
            if (!amountTao.trim()) return t('multisig.initiate.validationAmountRequired');
            return limitPriceError();
        }
        if (operationType === 'raw') {
            if (!callDataHex.trim()) return t('multisig.initiate.validationCallDataRequired');
            if (callDataError) return callDataError;
            return null;
        }
        return null;
    };

    feeRequestKey.current = JSON.stringify([
        state.network.genesisHash,
        state.network.rpcEndpoint,
        selectedSignatory,
        operationType,
        toAddress,
        amountTao,
        multisigAccount.address,
        viaPureProxy,
        routeAddress,
    ]);
    // Read again from the form, whatever is proposed: nobody has picked what it would sign now. An operation under way, or
    // the error it ended on, is told here first.
    const isBusy = loading || Boolean(submitError) || submitErrorCode !== null;
    useLayoutEffect(() => {
        if (stage === 'confirm' && !isBusy && approvedRequestKey.current !== feeRequestKey.current) {
            setStage('form');
            setTransferQuote(undefined);
            setPassword('');
        }
    }, [
        state.network.genesisHash,
        state.network.rpcEndpoint,
        selectedSignatory,
        operationType,
        toAddress,
        amountTao,
        multisigAccount.address,
        viaPureProxy,
        routeAddress,
        stage,
        isBusy,
    ]);

    const handleContinue = async () => {
        const validationError = validateForm();
        if (validationError) {
            setError(validationError);
            return;
        }

        setLoading(true);
        const requestKey = feeRequestKey.current;
        try {
            const feeResult = await sendMessage('estimate_multisig_fee', {
                multisigAddress: multisigAccount.address,
                signatoryAddress: selectedSignatory,
                operationType,
                params: buildParams(),
                viaPureProxy: operationType === 'kill_pure_proxy' ? killPureProxyTarget.value?.address : routeAddress,
            });
            if (requestKey !== feeRequestKey.current) return;
            approvedRequestKey.current = requestKey;
            setTransferQuote(feeResult.transferQuote);
            if (feeResult.transferQuote?.requiredRegistration) {
                setRequiredRegistration(feeResult.transferQuote.requiredRegistration);
                return;
            }
            setEstimatedFeeRao(feeResult.estimatedFeeRao);
            setAnnouncementDepositRao(feeResult.announcementDepositRao);
            setProxyDeposits(feeResult);
            setOperationalFreeBalanceRao(feeResult.operationalFreeBalanceRao);
            setMultisigFreeBalanceRao(feeResult.multisigFreeBalanceRao);
            setSignatoryFreeBalanceRao(feeResult.signatoryFreeBalanceRao ?? null);
            setOperationalAddress(feeResult.operationalAddress ?? multisigAccount.address);
            setMultisigDepositRao(feeResult.multisigDepositRao);
            setStage('confirm');
        } catch (err) {
            debug('[MultisigInitiate]', 'estimate fee / deposit for multisig operation failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
        } finally {
            setLoading(false);
        }
    };

    const fundingDecision = useMemo(
        () =>
            deriveFundingDecision({
                threshold,
                operationType,
                amountTao,
                estimatedFeeRao,
                multisigDepositRao,
                operationalFreeBalanceRao,
                signatoryFreeBalanceRao,
                announcementDepositRao,
                multisigFreeBalanceRao,
            }),
        [
            threshold,
            operationType,
            amountTao,
            estimatedFeeRao,
            multisigDepositRao,
            operationalFreeBalanceRao,
            signatoryFreeBalanceRao,
            announcementDepositRao,
            multisigFreeBalanceRao,
        ],
    );

    const holdingsGate = useHoldingsGate({ onCancel: () => setLoading(false) });

    const handleSubmitError = (err: unknown) => {
        debug('[MultisigInitiate]', 'start multisig operation failed', errDetail(err));
        setLoading(false);
        setDeviceError(err, selectedSignatoryAccount ? isLedger(selectedSignatoryAccount) : false);
    };

    const handleSubmit = async (auth?: AuthResult) => {
        if (!selectedSignatory || !fundingDecision.canSubmit) return;
        const target =
            operationType === 'kill_pure_proxy' && killPureProxyTarget.value
                ? { pureProxyAddress: killPureProxyTarget.value.address }
                : operationType === 'raw'
                  ? { callDataHex: callDataHex.trim() }
                  : null;
        if (!target) return submit(auth);
        setLoading(true);
        try {
            await holdingsGate.check(target, (givenUp) => void submit(auth, givenUp));
        } catch (err) {
            handleSubmitError(err);
        }
    };

    const submit = async (auth?: AuthResult, givenUp?: PureProxyHoldings[]) => {
        if (!selectedSignatory || approvedRequestKey.current !== feeRequestKey.current) return setLoading(false);
        setLoading(true);
        try {
            const isSoftware = state.accounts.some(
                (account) => account.address === selectedSignatory && !isDeviceSigner(account),
            );
            const result = await sendMessage('start_multisig_operation', {
                transferQuote: operationType === 'transfer' ? transferQuote : undefined,
                multisigAddress: multisigAccount.address,
                signatoryAddress: selectedSignatory,
                operationType,
                params: buildParams(),
                ...(givenUp?.length ? { givenUp } : {}),
                viaPureProxy: operationType === 'kill_pure_proxy' ? killPureProxyTarget.value?.address : routeAddress,
                ...(isSoftware
                    ? {
                          password: auth?.password ?? password,
                          passkeyPrfOutput: auth?.passkeyPrfOutput,
                      }
                    : {}),
            });
            setOperationId(result.operationId);
        } catch (err) {
            handleSubmitError(err);
        }
    };

    const operationalFundingLabel =
        viaPureProxy && selectedEntry
            ? selectedEntry.account.label || truncateMiddle(selectedEntry.account.address, 8, 6)
            : multisigAccount.label || truncateMiddle(multisigAccount.address, 8, 6);
    const fundingWarningMessages = useMemo(
        () =>
            fundingDecision.warnings.map((warning) =>
                warning.account === 'announcement'
                    ? t('multisig.initiate.futureAnnouncementDepositWarning', {
                          balance: raoToTaoString(BigInt(warning.balanceRao)),
                          required: raoToTaoString(warning.requiredRao),
                      })
                    : t('multisig.initiate.futureBalanceWarning', {
                          account: operationalFundingLabel,
                          balance: raoToTaoString(BigInt(warning.balanceRao)),
                          required: raoToTaoString(warning.requiredRao),
                      }),
            ),
        [fundingDecision.warnings, operationalFundingLabel, t],
    );

    if (stage === 'result') {
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        return (
            <OperationResultScreen
                txOperation={operationStatus}
                {...buildSingleResult({
                    headerTitle: t('multisig.initiate.resultTitle'),
                    tone: 'success',
                    title: t('multisig.initiate.resultTitle'),
                    message: t('multisig.initiate.resultMessage'),
                    txHash: txHash || undefined,
                    blockHash: blockHash || undefined,
                    network,
                    primaryAction: {
                        label: t('multisig.initiate.resultAction'),
                        fullWidth: true,
                        onClick: () => {
                            switchTab('home');
                            push('multisig-details');
                        },
                    },
                })}
            />
        );
    }

    if (stage === 'confirm') {
        const soldStake =
            operationType === 'raw'
                ? { address: operationalAddress, callDataHex: callDataHex.trim() }
                : operationType === 'unstake' && !unstakeAll
                  ? {
                        address: operationalAddress,
                        hotkey: hotkey.trim(),
                        netuid: Number(netuid),
                        amountRao: taoStringToRao(amountTao).toString(),
                        limitPriceRao: stakingLimitPrice,
                    }
                  : null;
        const needsPassword = Boolean(
            selectedSignatory &&
            state.accounts.find((account) => account.address === selectedSignatory && !isDeviceSigner(account)),
        );

        return (
            <div class="screen-body">
                <RecipientRegistrationSheet
                    recipient={requiredRegistration}
                    onClose={() => {
                        setRequiredRegistration(null);
                        setTransferQuote(undefined);
                    }}
                />
                <Header
                    title={t('multisig.initiate.confirmTitle')}
                    showBack={loading ? false : undefined}
                    onBack={() => setStage('form')}
                />
                <div class="screen-content multisig-confirm">
                    <div class="u-flex u-items-center u-justify-between">
                        <Badge variant="accent">
                            {t('multisig.initiate.labelOperation')}
                            {operationLabel(operationType)}
                        </Badge>
                        <Badge variant="default">
                            {t('multisig.initiate.labelThreshold')}
                            {threshold}
                            {t('multisig.initiate.thresholdOf')}
                            {signatoryCount}
                        </Badge>
                    </div>

                    {viaPureProxy && selectedEntry && (
                        <div class="confirm-info-card">
                            <Identicon address={selectedEntry.account.address} size={36} />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="card-role-label">{t('multisig.initiate.labelMakeTransactionAs')}</div>
                                <div class="u-text-sm u-role-medium">
                                    {selectedEntry.account.label || truncateMiddle(selectedEntry.account.address, 8, 6)}
                                </div>
                            </div>
                            <span class="u-role-address u-text-xs u-color-2 u-flex-shrink-0">
                                {operationalFreeBalanceRao !== undefined ? (
                                    `${raoToTaoString(BigInt(operationalFreeBalanceRao))} ${ROOT_SUBNET.tokenName}`
                                ) : (
                                    <>
                                        <BalanceSpinner /> {ROOT_SUBNET.tokenName}
                                    </>
                                )}
                            </span>
                        </div>
                    )}

                    <div class="confirm-info-card">
                        <Identicon address={multisigAccount.address} size={36} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="card-role-label">{t('multisig.initiate.labelExecuteVia')}</div>
                            <div class="u-text-sm u-role-medium">
                                {multisigAccount.label ?? truncateMiddle(multisigAccount.address, 8, 8)}
                            </div>
                        </div>
                        <span class="u-role-address u-text-xs u-color-2 u-flex-shrink-0">
                            {multisigFreeBalanceRao !== undefined ? (
                                `${raoToTaoString(BigInt(multisigFreeBalanceRao))} ${ROOT_SUBNET.tokenName}`
                            ) : (
                                <>
                                    <BalanceSpinner /> {ROOT_SUBNET.tokenName}
                                </>
                            )}
                        </span>
                    </div>

                    {selectedSignatoryAccount &&
                        (() => {
                            return (
                                <div class="confirm-info-card">
                                    <Identicon address={selectedSignatoryAccount.address} size={36} />
                                    <div class="u-flex-1 u-min-w-0">
                                        <div class="card-role-label">{t('multisig.initiate.labelSigningAs')}</div>
                                        <div class="u-text-sm u-role-medium">
                                            {selectedSignatoryAccount.label ??
                                                truncateMiddle(selectedSignatoryAccount.address, 8, 8)}
                                        </div>
                                    </div>
                                    <span class="u-role-address u-text-xs u-color-2 u-flex-shrink-0">
                                        {signatoryFreeBalanceRao != null ? (
                                            `${raoToTaoString(BigInt(signatoryFreeBalanceRao))} ${ROOT_SUBNET.tokenName}`
                                        ) : (
                                            <>
                                                <BalanceSpinner /> {ROOT_SUBNET.tokenName}
                                            </>
                                        )}
                                    </span>
                                </div>
                            );
                        })()}

                    <DataSummary>
                        {operationType === 'transfer' && (
                            <>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelTo')}</span>
                                    <div class="u-flex u-items-center u-gap-1">
                                        <Identicon address={toAddress} size={16} />
                                        <span class="u-text-xs u-color-2">
                                            {resolveAddressLabel(toAddress, state.accounts)}
                                        </span>
                                        <CopyButton
                                            text={toAddress}
                                            ariaLabel={t('multisig.initiate.ariaCopyRecipient')}
                                            size="sm"
                                        />
                                    </div>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{i18n.t('common:labelAmount')}</span>
                                    <span class="account-label u-color-2 u-text-xs">
                                        {reviewedAmount} {ROOT_SUBNET.tokenName}
                                    </span>
                                </div>
                            </>
                        )}
                        {(operationType === 'stake' || operationType === 'unstake') && (
                            <>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelHotkey')}</span>
                                    <div class="u-flex u-items-center u-gap-1">
                                        <Identicon address={hotkey} size={16} />
                                        <span class="u-text-xs u-color-2">
                                            {resolveAddressLabel(hotkey, state.accounts)}
                                        </span>
                                        <CopyButton
                                            text={hotkey}
                                            ariaLabel={t('multisig.initiate.ariaCopyHotkey')}
                                            size="sm"
                                        />
                                    </div>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelSubnet')}</span>
                                    <span class="account-label u-color-2 u-text-xs">{netuid}</span>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{i18n.t('common:labelAmount')}</span>
                                    <span class="account-label u-color-2 u-text-xs">
                                        {operationType === 'unstake' && unstakeAll
                                            ? t('multisig.initiate.amountAll')
                                            : `${reviewedAmount} ${amountUnit}`}
                                    </span>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelLimitPrice')}</span>
                                    <span class="account-label u-color-2 u-text-xs">{limitText}</span>
                                </div>
                                {supportsStakingAllowPartial && (
                                    <div class="u-flex u-items-center u-justify-between">
                                        <span class="card-role-label">{i18n.t('common:allowPartial')}</span>
                                        <span class="account-label u-color-2 u-text-xs">
                                            {t(effectiveStakingAllowPartial ? 'common:yes' : 'common:no')}
                                        </span>
                                    </div>
                                )}
                            </>
                        )}
                        {operationType === 'transferStake' && (
                            <>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelDestination')}</span>
                                    <div class="u-flex u-items-center u-gap-1">
                                        <Identicon address={destColdkey} size={16} />
                                        <span class="u-text-xs u-color-2">
                                            {resolveAddressLabel(destColdkey, state.accounts)}
                                        </span>
                                        <CopyButton
                                            text={destColdkey}
                                            ariaLabel={t('multisig.initiate.ariaCopyDestColdkey')}
                                            size="sm"
                                        />
                                    </div>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelHotkey')}</span>
                                    <div class="u-flex u-items-center u-gap-1">
                                        <Identicon address={hotkey} size={16} />
                                        <span class="u-text-xs u-color-2">
                                            {resolveAddressLabel(hotkey, state.accounts)}
                                        </span>
                                        <CopyButton
                                            text={hotkey}
                                            ariaLabel={t('multisig.initiate.ariaCopyHotkey')}
                                            size="sm"
                                        />
                                    </div>
                                </div>
                                {destinationHotkey.trim() && (
                                    <div class="u-flex u-items-center u-justify-between">
                                        <span class="card-role-label">
                                            {t('multisig.initiate.labelDestinationHotkey')}
                                        </span>
                                        <div class="u-flex u-items-center u-gap-1">
                                            <Identicon address={destinationHotkey} size={16} />
                                            <span class="u-text-xs u-color-2">
                                                {resolveAddressLabel(destinationHotkey, state.accounts)}
                                            </span>
                                            <CopyButton
                                                text={destinationHotkey}
                                                ariaLabel={t('multisig.initiate.ariaCopyHotkey')}
                                                size="sm"
                                            />
                                        </div>
                                    </div>
                                )}
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelOriginSubnet')}</span>
                                    <span class="account-label u-color-2 u-text-xs">{netuid}</span>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelDestSubnet')}</span>
                                    <span class="account-label u-color-2 u-text-xs">{destNetuid}</span>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{i18n.t('common:labelAmount')}</span>
                                    <span class="account-label u-color-2 u-text-xs">
                                        {`${reviewedAmount} ${amountUnit}`}
                                    </span>
                                </div>
                            </>
                        )}
                        {operationType === 'swapStake' && (
                            <>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelHotkey')}</span>
                                    <div class="u-flex u-items-center u-gap-1">
                                        <Identicon address={hotkey} size={16} />
                                        <span class="u-text-xs u-color-2">
                                            {resolveAddressLabel(hotkey, state.accounts)}
                                        </span>
                                        <CopyButton
                                            text={hotkey}
                                            ariaLabel={t('multisig.initiate.ariaCopyHotkey')}
                                            size="sm"
                                        />
                                    </div>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelOriginSubnet')}</span>
                                    <span class="account-label u-color-2 u-text-xs">{netuid}</span>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelDestSubnet')}</span>
                                    <span class="account-label u-color-2 u-text-xs">{destNetuid}</span>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{i18n.t('common:labelAmount')}</span>
                                    <span class="account-label u-color-2 u-text-xs">
                                        {`${reviewedAmount} ${amountUnit}`}
                                    </span>
                                </div>
                                <div class="u-flex u-items-center u-justify-between">
                                    <span class="card-role-label">{t('multisig.initiate.labelLimitPrice')}</span>
                                    <span class="account-label u-color-2 u-text-xs">{limitText}</span>
                                </div>
                                {supportsStakingAllowPartial && (
                                    <div class="u-flex u-items-center u-justify-between">
                                        <span class="card-role-label">{i18n.t('common:allowPartial')}</span>
                                        <span class="account-label u-color-2 u-text-xs">
                                            {t(effectiveStakingAllowPartial ? 'common:yes' : 'common:no')}
                                        </span>
                                    </div>
                                )}
                            </>
                        )}
                        {operationType === 'raw' && (
                            <>
                                <div class="card-role-label">{t('multisig.initiate.labelCallDataHex')}</div>
                                <div class="u-flex u-items-center u-gap-1">
                                    <span class="account-address u-role-address u-text-xs truncate u-flex-1 u-min-w-0">
                                        {callDataHex}
                                    </span>
                                    <CopyButton
                                        text={callDataHex}
                                        ariaLabel={t('multisig.initiate.ariaCopyCallData')}
                                        size="sm"
                                    />
                                </div>
                                {decodedCallData &&
                                    (!decodedCallData.innerCalls?.length || hasOwnArgs(decodedCallData)) && (
                                        <CallSummary call={decodedCallData} presentation="data-summary" />
                                    )}
                            </>
                        )}
                        {operationType === 'kill_pure_proxy' &&
                            killPureProxyTarget.value &&
                            (() => {
                                const target = killPureProxyTarget.value;
                                return (
                                    <>
                                        <div class="u-flex u-items-center u-justify-between">
                                            <span class="card-role-label">{t('multisig.initiate.labelPureProxy')}</span>
                                            <div class="u-flex u-items-center u-gap-1">
                                                <Identicon address={target.address} size={16} />
                                                <span class="u-text-xs u-role-address u-color-2">
                                                    {target.label || truncateMiddle(target.address, 8, 8)}
                                                </span>
                                            </div>
                                        </div>
                                        <div class="inline-danger">{t('multisig.initiate.killWarning')}</div>
                                    </>
                                );
                            })()}
                        {operationType === 'add_proxy_type' &&
                            addProxyViaMultisig.value &&
                            (() => {
                                const d = addProxyViaMultisig.value;
                                return (
                                    <>
                                        <div class="u-flex u-items-center u-justify-between">
                                            <span class="card-role-label">{t('multisig.initiate.labelDelegate')}</span>
                                            <div class="u-flex u-items-center u-gap-1">
                                                <Identicon address={d.delegateAddress} size={16} />
                                                <span class="u-text-xs u-color-2">
                                                    {resolveAddressLabel(d.delegateAddress, state.accounts)}
                                                </span>
                                                <CopyButton
                                                    text={d.delegateAddress}
                                                    ariaLabel={t('common:copyDelegateAddress')}
                                                    size="sm"
                                                />
                                            </div>
                                        </div>
                                        <div class="u-flex u-items-center u-justify-between">
                                            <span class="card-role-label">{t('multisig.initiate.labelProxyType')}</span>
                                            <span class="account-label u-color-2 u-text-xs">{d.proxyType}</span>
                                        </div>
                                        <div class="option-desc">{proxyTypeDescription(d.proxyType)}</div>
                                        <div class="u-flex u-items-center u-justify-between">
                                            <span class="card-role-label">{t('multisig.initiate.labelDelay')}</span>
                                            <span class="account-label u-color-2 u-text-xs">
                                                {t('multisig.initiate.unitBlocks', { count: d.delay })}
                                            </span>
                                        </div>
                                    </>
                                );
                            })()}
                        {operationType === 'revoke_proxy_type' &&
                            revokeProxyViaMultisig.value &&
                            (() => {
                                const defs = revokeProxyViaMultisig.value.definitions;
                                return (
                                    <>
                                        {defs.map((def, i) => (
                                            <div key={i} class="u-flex u-items-center u-justify-between">
                                                <div class="u-flex u-items-center u-gap-1">
                                                    <Identicon address={def.delegate} size={16} />
                                                    <span class="u-text-xs u-color-2">
                                                        {resolveAddressLabel(def.delegate, state.accounts)}
                                                    </span>
                                                    <CopyButton
                                                        text={def.delegate}
                                                        ariaLabel={t('common:copyDelegateAddress')}
                                                        size="sm"
                                                    />
                                                </div>
                                                <Badge variant="proxy">
                                                    {formatProxyBadge(def.proxyType, def.delay)}
                                                </Badge>
                                            </div>
                                        ))}
                                    </>
                                );
                            })()}
                    </DataSummary>

                    {operationType === 'raw' && decodedCallData && (decodedCallData.innerCalls?.length ?? 0) > 0 && (
                        <InnerCallsSheet root={decodedCallData} count={decodedCallData.innerCalls!.length} />
                    )}

                    <FeeBreakdown
                        items={[
                            ...(transferQuote && operationType === 'transfer'
                                ? buildTransferQuoteFeeItems(transferQuote)
                                : []),
                            {
                                label:
                                    threshold > 1 ? (
                                        <InfoLabel
                                            text={t('multisig.initiate.labelEstimatedFee')}
                                            tooltip={t('multisig.initiate.estimatedFeeTooltip')}
                                        />
                                    ) : (
                                        t('multisig.initiate.labelEstimatedFee')
                                    ),
                                amountRao: estimatedFeeRao,
                                type: 'fee',
                            },
                            ...multisigReserveItems({ multisigDepositRao, announcementDepositRao }),
                            ...(proxyDeposits.depositRao
                                ? [
                                      {
                                          label: <DepositLabel text={t('pureProxy.addType.depositLabel')} />,
                                          amountRao: proxyDeposits.depositRao,
                                          type: 'deposit' as const,
                                          excludeFromTotal: multisigDepositRao !== undefined,
                                      },
                                  ]
                                : []),
                            ...(proxyDeposits.depositRefundRao
                                ? [
                                      {
                                          label: t('pureProxy.details.depositRefund'),
                                          amountRao: proxyDeposits.depositRefundRao,
                                          type: 'refund' as const,
                                      },
                                  ]
                                : []),
                        ]}
                    />

                    {fundingWarningMessages.length > 0 && <WarningCallout messages={fundingWarningMessages} />}
                    <SweptRestCallout sale={soldStake} />

                    {needsPassword && (
                        <AuthConfirm
                            onAuth={(auth) => void handleSubmit(auth)}
                            password={password}
                            onPasswordChange={setPassword}
                            loading={loading}
                            placeholder={t('multisig.initiate.passwordPlaceholder')}
                            disabled={!fundingDecision.canSubmit}
                        />
                    )}
                    {!showQrFlow && <TxProgressInline txOperation={operationStatus ?? null} />}

                    {showQrFlow && uosPayloadHex && operationId && (
                        <QrSigningFlow
                            uosPayloadHex={uosPayloadHex}
                            requestId={operationId}
                            onCancel={() => {
                                dismissQrFlow();
                                clearDeviceError();
                                setLoading(false);
                                setOperationId(null);
                                setStage('form');
                            }}
                            onBack={() => {
                                dismissQrFlow();
                                clearDeviceError();
                                setLoading(false);
                                setOperationId(null);
                            }}
                            onRegeneratePayload={regeneratePayload}
                        />
                    )}
                </div>
                {!showQrFlow && (
                    <div class="screen-footer u-flex-col u-gap-2 ">
                        {(() => {
                            const devSig = selectedSignatoryAccount && isDeviceSigner(selectedSignatoryAccount);
                            const ledgerSig = selectedSignatoryAccount && isLedger(selectedSignatoryAccount);
                            const qrSig = selectedSignatoryAccount && isQrSigner(selectedSignatoryAccount);
                            return (
                                <Button
                                    variant={
                                        selectedSignatoryAccount
                                            ? signerButtonVariant(selectedSignatoryAccount)
                                            : 'primary'
                                    }
                                    fullWidth
                                    onClick={() => void handleSubmit()}
                                    disabled={loading || (needsPassword && !password) || !fundingDecision.canSubmit}
                                >
                                    {signerButtonIcon(selectedSignatoryAccount)}
                                    {resolveTranslation(
                                        loading
                                            ? devSig
                                                ? ledgerSig
                                                    ? BUTTON_LABEL_SIGN_LEDGER
                                                    : qrSig
                                                      ? BUTTON_LABEL_CONFIRM_VAULT
                                                      : BUTTON_LABEL_SUBMITTING
                                                : BUTTON_LABEL_SUBMITTING
                                            : devSig
                                              ? ledgerSig
                                                  ? t('multisig.initiate.buttonConfirmLedger')
                                                  : qrSig
                                                    ? t('multisig.initiate.buttonConfirmVault')
                                                    : t('multisig.initiate.buttonConfirmSign')
                                              : t('multisig.initiate.buttonConfirmSign'),
                                    )}
                                </Button>
                            );
                        })()}
                        <Button variant="secondary" fullWidth onClick={() => setStage('form')} disabled={loading}>
                            {t('common:back')}
                        </Button>
                    </div>
                )}

                {(() => {
                    const goBack = () => setStage('form');
                    const blocker = fundingDecision.blocker;
                    if (!blocker) return null;

                    const accountLabel =
                        blocker.account === 'signatory'
                            ? t('multisig.initiate.balanceLabelSignatory')
                            : blocker.account === 'announcement'
                              ? t('multisig.initiate.balanceLabelMultisig')
                              : blocker.balanceRao === null
                                ? viaPureProxy
                                    ? isPureProxySelected
                                        ? t('multisig.initiate.balanceLabelPureProxy')
                                        : t('multisig.initiate.balanceLabelProxy')
                                    : t('multisig.initiate.balanceLabelMultisig')
                                : operationalFundingLabel;
                    const recipientAddress =
                        blocker.account === 'signatory'
                            ? selectedSignatory!
                            : blocker.account === 'announcement'
                              ? multisigAccount.address
                              : operationalAddress || multisigAccount.address;
                    const insufficientMessage =
                        blocker.account === 'announcement' && blocker.balanceRao !== null && blocker.requiredRao
                            ? t('multisig.initiate.announcementDepositMessage', {
                                  balance: raoToTaoString(BigInt(blocker.balanceRao)),
                                  required: raoToTaoString(blocker.requiredRao),
                              })
                            : undefined;

                    return (
                        <BalanceAlertSheet
                            open
                            balanceRao={blocker.balanceRao}
                            requiredRao={blocker.requiredRao}
                            accountLabel={accountLabel}
                            recipientAddress={recipientAddress}
                            onBack={goBack}
                            insufficientMessage={insufficientMessage}
                        />
                    );
                })()}

                {holdingsGate.sheet}

                <DeviceErrorSheet
                    txOperation={operationStatus}
                    error={submitError}
                    errorCode={submitErrorCode}
                    dismissLabel={t('common:back')}
                    isDevice={!!(selectedSignatoryAccount && isDeviceSigner(selectedSignatoryAccount))}
                    isLedger={!!(selectedSignatoryAccount && isLedger(selectedSignatoryAccount))}
                    onRetry={() => clearDeviceError()}
                    onDismiss={() => {
                        clearDeviceError();
                        setStage('form');
                    }}
                />
            </div>
        );
    }

    if (killPureProxyTarget.value && stage === 'form') {
        const kpt = killPureProxyTarget.value;
        const kptName = kpt.label || truncateMiddle(kpt.address, 8, 6);
        const kptRelationship = pureProxyEntries.find((e) => e.account.address === kpt.address)?.relationship;
        return (
            <div class="screen-body">
                <RecipientRegistrationSheet
                    recipient={requiredRegistration}
                    onClose={() => {
                        setRequiredRegistration(null);
                        setTransferQuote(undefined);
                    }}
                />
                <Header
                    title={t('multisig.initiate.killTitle')}
                    onBack={() => {
                        killPureProxyTarget.value = null;
                        pop();
                    }}
                />
                <div class="screen-content">
                    <div class="confirm-info-card">
                        <Identicon address={kpt.address} size={24} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label truncate">{kptName}</div>
                            <TruncatedAddress address={kpt.address} class="account-address" />
                        </div>
                        <Badge variant="proxy">
                            {formatProxyBadge(kptRelationship?.proxyType ?? 'Any', kptRelationship?.delay ?? 0)}
                        </Badge>
                    </div>

                    {signatoryAccounts.length === 0 ? (
                        <div class="u-color-3 u-text-center u-p-4">{t('multisig.initiate.noSignatories')}</div>
                    ) : (
                        <div>
                            <div class="form-label">{t('multisig.initiate.labelSelectSignatory')}</div>
                            <SignatoryPicker
                                multisigAccount={multisigAccount}
                                allAccounts={state.accounts}
                                proxyRelationships={state.proxyRelationships}
                                selected={selectedSignatory}
                                onSelect={setSelectedSignatory}
                            />
                        </div>
                    )}
                </div>
                <div class="screen-footer ">
                    <Button
                        variant={selectedSignatoryAccount ? signerButtonVariant(selectedSignatoryAccount) : 'primary'}
                        fullWidth
                        onClick={() => void handleContinue()}
                        disabled={loading || !selectedSignatory}
                    >
                        {signerButtonIcon(selectedSignatoryAccount)}
                        {loading ? t('multisig.initiate.buttonPreparing') : t('multisig.initiate.buttonContinue')}
                    </Button>
                </div>
                <ErrorSheet txOperation={operationStatus} error={error} onClose={() => setError('')} />
            </div>
        );
    }

    if (addProxyViaMultisig.value && stage === 'form') {
        const proxyData = addProxyViaMultisig.value;
        return (
            <div class="screen-body">
                <RecipientRegistrationSheet
                    recipient={requiredRegistration}
                    onClose={() => {
                        setRequiredRegistration(null);
                        setTransferQuote(undefined);
                    }}
                />
                <Header
                    title={t('multisig.initiate.addProxyTitle')}
                    onBack={() => {
                        addProxyViaMultisig.value = null;
                        pop();
                    }}
                />
                <div class="screen-content multisig-confirm">
                    <div class="confirm-info-card">
                        <Identicon address={multisigAccount.address} size={36} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="card-role-label">{t('multisig.initiate.labelMultisigReal')}</div>
                            <div class="u-text-sm u-role-medium">
                                {multisigAccount.label ?? truncateMiddle(multisigAccount.address, 8, 8)}
                            </div>
                        </div>
                        <span class="u-role-address u-text-xs u-color-2 u-flex-shrink-0">
                            {multisigFreeBalanceRao !== undefined ? (
                                `${raoToTaoString(BigInt(multisigFreeBalanceRao))} ${ROOT_SUBNET.tokenName}`
                            ) : (
                                <>
                                    <BalanceSpinner /> {ROOT_SUBNET.tokenName}
                                </>
                            )}
                        </span>
                    </div>

                    <DataSummary>
                        <div class="u-flex u-items-center u-justify-between">
                            <span class="card-role-label">{t('multisig.initiate.labelDelegate')}</span>
                            <div class="u-flex u-items-center u-gap-1">
                                <Identicon address={proxyData.delegateAddress} size={16} />
                                <span class="u-text-xs u-color-2">
                                    {resolveAddressLabel(proxyData.delegateAddress, state.accounts)}
                                </span>
                                <CopyButton
                                    text={proxyData.delegateAddress}
                                    ariaLabel={t('common:copyDelegateAddress')}
                                    size="sm"
                                />
                            </div>
                        </div>
                        <div class="u-flex u-items-center u-justify-between">
                            <span class="card-role-label">{t('multisig.initiate.labelProxyType')}</span>
                            <span class="account-label u-color-2 u-text-xs">{proxyData.proxyType}</span>
                        </div>
                        <div class="u-flex u-items-center u-justify-between">
                            <span class="card-role-label">{t('multisig.initiate.labelDelay')}</span>
                            <span class="account-label u-color-2 u-text-xs">
                                {t('multisig.initiate.unitBlocks', { count: proxyData.delay })}
                            </span>
                        </div>
                    </DataSummary>

                    {signatoryAccounts.length === 0 ? (
                        <div class="u-color-3 u-text-center u-p-4">{t('multisig.initiate.noSignatories')}</div>
                    ) : (
                        <div>
                            <div class="form-label">{t('multisig.initiate.labelSelectSignatory')}</div>
                            <SignatoryPicker
                                multisigAccount={multisigAccount}
                                allAccounts={state.accounts}
                                proxyRelationships={state.proxyRelationships}
                                selected={selectedSignatory}
                                onSelect={setSelectedSignatory}
                            />
                        </div>
                    )}
                </div>
                <div class="screen-footer ">
                    <Button
                        variant={selectedSignatoryAccount ? signerButtonVariant(selectedSignatoryAccount) : 'primary'}
                        fullWidth
                        onClick={() => void handleContinue()}
                        disabled={loading || !selectedSignatory}
                    >
                        {signerButtonIcon(selectedSignatoryAccount)}
                        {loading ? t('multisig.initiate.buttonPreparing') : t('multisig.initiate.buttonContinue')}
                    </Button>
                </div>
                <ErrorSheet txOperation={operationStatus} error={error} onClose={() => setError('')} />
            </div>
        );
    }

    if (revokeProxyViaMultisig.value && stage === 'form') {
        const revokeData = revokeProxyViaMultisig.value;
        return (
            <div class="screen-body">
                <RecipientRegistrationSheet
                    recipient={requiredRegistration}
                    onClose={() => {
                        setRequiredRegistration(null);
                        setTransferQuote(undefined);
                    }}
                />
                <Header
                    title={t('multisig.initiate.revokeProxyTitle')}
                    onBack={() => {
                        revokeProxyViaMultisig.value = null;
                        pop();
                    }}
                />
                <div class="screen-content multisig-confirm">
                    <div class="confirm-info-card">
                        <Identicon address={multisigAccount.address} size={36} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="card-role-label">{t('multisig.initiate.labelMultisigReal')}</div>
                            <div class="u-text-sm u-role-medium">
                                {multisigAccount.label ?? truncateMiddle(multisigAccount.address, 8, 8)}
                            </div>
                        </div>
                        <span class="u-role-address u-text-xs u-color-2 u-flex-shrink-0">
                            {multisigFreeBalanceRao !== undefined ? (
                                `${raoToTaoString(BigInt(multisigFreeBalanceRao))} ${ROOT_SUBNET.tokenName}`
                            ) : (
                                <>
                                    <BalanceSpinner /> {ROOT_SUBNET.tokenName}
                                </>
                            )}
                        </span>
                    </div>

                    <DataSummary>
                        {revokeData.definitions.map((def, i) => (
                            <div key={i} class="u-flex u-items-center u-justify-between">
                                <div class="u-flex u-items-center u-gap-1">
                                    <Identicon address={def.delegate} size={16} />
                                    <span class="u-text-xs u-color-2">
                                        {resolveAddressLabel(def.delegate, state.accounts)}
                                    </span>
                                </div>
                                <Badge variant="proxy">{formatProxyBadge(def.proxyType, def.delay)}</Badge>
                            </div>
                        ))}
                    </DataSummary>

                    {signatoryAccounts.length === 0 ? (
                        <div class="u-color-3 u-text-center u-p-4">{t('multisig.initiate.noSignatories')}</div>
                    ) : (
                        <div>
                            <div class="form-label">{t('multisig.initiate.labelSelectSignatory')}</div>
                            <SignatoryPicker
                                multisigAccount={multisigAccount}
                                allAccounts={state.accounts}
                                proxyRelationships={state.proxyRelationships}
                                selected={selectedSignatory}
                                onSelect={setSelectedSignatory}
                            />
                        </div>
                    )}
                </div>
                <div class="screen-footer ">
                    <Button
                        variant={selectedSignatoryAccount ? signerButtonVariant(selectedSignatoryAccount) : 'primary'}
                        fullWidth
                        onClick={() => void handleContinue()}
                        disabled={loading || !selectedSignatory}
                    >
                        {signerButtonIcon(selectedSignatoryAccount)}
                        {loading ? t('multisig.initiate.buttonPreparing') : t('multisig.initiate.buttonContinue')}
                    </Button>
                </div>
                <ErrorSheet txOperation={operationStatus} error={error} onClose={() => setError('')} />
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
            <Header title={t('multisig.initiate.screenTitle')} onBack={() => pop()} />
            <div class="screen-content">
                <div class="u-flex-col u-gap-1">
                    <div class="form-label">{t('multisig.initiate.labelMultisig')}</div>
                    <div class="confirm-info-card">
                        <Identicon address={multisigAccount.address} size={36} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="u-text-sm u-role-medium">
                                {multisigAccount.label ?? truncateMiddle(multisigAccount.address, 8, 8)}
                            </div>
                            <div class="u-role-address u-text-xs u-color-3">
                                {truncateMiddle(multisigAccount.address, 8, 6)}
                            </div>
                        </div>
                        <span class="u-role-address u-text-xs u-color-2 u-flex-shrink-0">
                            {multisigFreeBalanceRao !== undefined ? (
                                `${raoToTaoString(BigInt(multisigFreeBalanceRao))} ${ROOT_SUBNET.tokenName}`
                            ) : (
                                <>
                                    <BalanceSpinner /> {ROOT_SUBNET.tokenName}
                                </>
                            )}
                        </span>
                    </div>
                </div>
                <div class="u-flex-col u-gap-1">
                    <div class="form-label">{t('multisig.initiate.operationTypeTitle')}</div>
                    <button
                        type="button"
                        data-surface="control"
                        data-interactive="true"
                        onClick={() => setShowOpSheet(true)}
                        class="multisig-op-trigger"
                    >
                        <div class="u-flex-col u-gap-1 u-flex-1 u-min-w-0">
                            <span class="u-role-medium">{operationLabel(operationType)}</span>
                            <span class="u-text-xs u-color-3">{operationDesc(operationType)}</span>
                        </div>
                        <ChevronDownIcon size={16} color="var(--text-3)" class="u-flex-shrink-0" />
                    </button>
                </div>

                {(hasAnyProxy || viaPureProxy) && (
                    <div class="section-card">
                        <div class="u-uppercase">
                            <Checkbox
                                checked={viaPureProxy}
                                onChange={setViaPureProxy}
                                label={t('multisig.initiate.executeViaProxy')}
                            />
                        </div>
                        {viaPureProxy && (
                            <PickerTrigger surface="control" class="u-mt-2" onClick={() => setShowPureProxySheet(true)}>
                                {selectedEntry ? (
                                    <>
                                        <Identicon address={selectedEntry.account.address} size={24} />
                                        <div class="u-flex u-flex-wrap u-items-center u-justify-between u-gap-1 u-flex-1 u-min-w-0">
                                            <span class="u-role-address u-text-sm truncate">
                                                {selectedEntry.account.label ||
                                                    truncateMiddle(selectedEntry.account.address, 8, 6)}
                                            </span>
                                            <div class="u-flex u-gap-1 u-flex-wrap">
                                                {pickedRelationships.map(({ id, proxyType, delay }) => (
                                                    <Badge key={id} variant="proxy">
                                                        {formatProxyBadge(proxyType, delay)}
                                                    </Badge>
                                                ))}
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <span class="u-flex-1 u-color-3 u-text-sm">
                                        {t('multisig.initiate.selectProxy')}
                                    </span>
                                )}
                                <ChevronDownIcon size={16} color="var(--text-3)" />
                            </PickerTrigger>
                        )}
                    </div>
                )}

                {operationType === 'transfer' && (
                    <>
                        <AddressField
                            label={i18n.t('common:labelRecipient')}
                            allowReceivingAddress
                            value={toAddress}
                            onInput={setToAddress}
                            showBalance
                        />
                        <Input
                            label={i18n.t('common:labelAmountTao')}
                            placeholder={t('multisig.initiate.placeholderAmount')}
                            value={amountTao}
                            startIcon={<span class="u-color-3 u-text-base">{ROOT_SUBNET.tokenSymbol}</span>}
                            onInput={(e: Event) => filterDecimalInput(e, setAmountTao)}
                        />
                    </>
                )}

                {(operationType === 'stake' ||
                    operationType === 'unstake' ||
                    operationType === 'transferStake' ||
                    operationType === 'swapStake') && (
                    <>
                        {operationType === 'transferStake' && (
                            <AddressField
                                label={t('multisig.initiate.labelDestColdkey')}
                                value={destColdkey}
                                onInput={setDestColdkey}
                                showBalance
                            >
                                {destColdkeySelfWarning && (
                                    <div class="u-mt-1 u-text-xs u-flex u-items-center u-gap-1 u-color-warning">
                                        <WarningTriangleIcon size={12} strokeWidth={3} />
                                        <span>{t('multisig.initiate.ownAddressWarning')}</span>
                                    </div>
                                )}
                            </AddressField>
                        )}
                        <AddressField
                            label={t('multisig.initiate.labelHotkey')}
                            value={hotkey}
                            onInput={setHotkey}
                            showBalance
                        />
                        {operationType === 'swapStake' && (
                            <AddressField
                                label={t('multisig.initiate.labelDestinationHotkey')}
                                value={destinationHotkey}
                                onInput={setDestinationHotkey}
                                showBalance
                            />
                        )}
                        <Input
                            label={
                                operationType === 'transferStake' || operationType === 'swapStake'
                                    ? t('multisig.initiate.labelOriginSubnetId')
                                    : t('multisig.initiate.labelSubnetId')
                            }
                            placeholder={t('multisig.initiate.placeholderSubnet')}
                            value={netuid}
                            inputMode="numeric"
                            onInput={(e: Event) => filterIntegerInput(e, setNetuid)}
                        />
                        {(operationType === 'transferStake' || operationType === 'swapStake') && (
                            <Input
                                label={t('multisig.initiate.labelDestSubnetId')}
                                placeholder={t('multisig.initiate.placeholderSubnet')}
                                value={destNetuid}
                                inputMode="numeric"
                                onInput={(e: Event) => filterIntegerInput(e, setDestNetuid)}
                            />
                        )}
                        {operationType === 'unstake' && (
                            <Checkbox
                                checked={unstakeAll}
                                onChange={setUnstakeAll}
                                label={t('multisig.initiate.unstakeAll')}
                            />
                        )}
                        {!(operationType === 'unstake' && unstakeAll) && (
                            <Input
                                label={`${i18n.t('common:labelAmount')} (${amountUnit})`}
                                placeholder={t('multisig.initiate.placeholderAmount')}
                                value={amountTao}
                                onInput={(e: Event) => filterDecimalInput(e, setAmountTao)}
                            />
                        )}
                        {(operationType === 'stake' ||
                            operationType === 'unstake' ||
                            operationType === 'swapStake') && (
                            <button
                                type="button"
                                data-surface="control"
                                data-interactive="true"
                                class="multisig-op-trigger"
                                onClick={() => setShowSafetySheet(true)}
                            >
                                <div class="u-flex-col u-gap-1 u-flex-1 u-min-w-0">
                                    <span class="u-role-medium">{t('multisig.initiate.labelAdvanced')}</span>
                                    <span class="u-text-xs u-color-3">{safetySummary}</span>
                                </div>
                                <ChevronDownIcon size={16} color="var(--text-3)" class="u-flex-shrink-0" />
                            </button>
                        )}
                    </>
                )}

                {operationType === 'raw' && (
                    <>
                        <div class="inline-warning">
                            <WarningTriangleIcon size={16} class="inline-warning__icon" />
                            <div>
                                <div class="u-role-medium">{t('multisig.initiate.rawTitle')}</div>
                                <div class="u-color-2 u-mt-1">{t('multisig.initiate.rawDescription')}</div>
                            </div>
                        </div>
                        <div>
                            <Input
                                label={t('multisig.initiate.labelCallDataHex')}
                                placeholder={t('multisig.initiate.placeholderCallData')}
                                value={callDataHex}
                                onInput={(event) => setCallDataHex((event.target as HTMLInputElement).value)}
                                class="u-role-address u-text-xs"
                            />
                            {callDataError && <div class="u-color-danger u-text-xs u-mt-1">{callDataError}</div>}
                        </div>
                    </>
                )}

                <div>
                    <div class="form-label">{t('multisig.initiate.labelSelectSignatory')}</div>
                    <SignatoryPicker
                        multisigAccount={multisigAccount}
                        allAccounts={state.accounts}
                        proxyRelationships={state.proxyRelationships}
                        selected={selectedSignatory}
                        onSelect={setSelectedSignatory}
                    />
                </div>
            </div>
            <div class="screen-footer ">
                <Button
                    variant={selectedSignatoryAccount ? signerButtonVariant(selectedSignatoryAccount) : 'primary'}
                    fullWidth
                    onClick={() => void handleContinue()}
                    disabled={loading || validateForm() !== null}
                >
                    {signerButtonIcon(selectedSignatoryAccount)}
                    {loading ? t('multisig.initiate.buttonPreparing') : t('multisig.initiate.buttonContinue')}
                </Button>
            </div>

            <BottomSheet
                open={showOpSheet}
                onClose={() => setShowOpSheet(false)}
                title={t('multisig.initiate.operationTypeTitle')}
            >
                <div class="u-flex-col u-gap-2">
                    {OPERATION_TYPES.map((type) => {
                        const active = operationType === type;
                        return (
                            <RadioRow
                                key={type}
                                role="button"
                                onClick={() => {
                                    setOperationType(type);
                                    setShowOpSheet(false);
                                }}
                                selected={active}
                            >
                                <div class="u-flex-1 u-min-w-0 u-text-left">
                                    <div class="account-label">{operationLabel(type)}</div>
                                    <div class="u-color-3 u-text-xs">{operationDesc(type)}</div>
                                </div>
                            </RadioRow>
                        );
                    })}
                </div>
            </BottomSheet>

            <BottomSheet
                open={showPureProxySheet}
                onClose={() => setShowPureProxySheet(false)}
                title={t('multisig.initiate.selectProxyTitle')}
            >
                <div class="u-flex-col u-gap-1">
                    {uniquePureProxies.length > 0 && (
                        <div class="card-role-label u-mb-1">{t('multisig.initiate.balanceLabelPureProxy')}</div>
                    )}
                    {uniquePureProxies.map(({ account, relationships }) => {
                        const isSelected = selectedPureProxy === account.address;
                        return (
                            <RadioRow
                                key={account.address}
                                role="button"
                                onClick={() => {
                                    setSelectedPureProxy(account.address);
                                    setShowPureProxySheet(false);
                                }}
                                selected={isSelected}
                                showIndicator={false}
                            >
                                <Identicon address={account.address} size={24} />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="u-role-address u-text-sm">
                                        {account.label || truncateMiddle(account.address, 10, 8)}
                                    </div>
                                    <TruncatedAddress address={account.address} class="account-address" />
                                </div>
                                <div class="u-flex u-gap-1 u-flex-wrap">
                                    {relationships.map((r) => (
                                        <Badge
                                            key={`${r.relationship.proxyType}:${r.relationship.delay}`}
                                            variant="proxy"
                                        >
                                            {formatProxyBadge(r.relationship.proxyType, r.relationship.delay)}
                                        </Badge>
                                    ))}
                                </div>
                            </RadioRow>
                        );
                    })}
                    {regularProxyEntries.length > 0 && (
                        <div class="card-role-label u-mb-1 u-mt-2">{t('multisig.initiate.balanceLabelProxy')}</div>
                    )}
                    {regularProxyEntries.map(({ account, relationship }) => {
                        const isSelected = selectedPureProxy === account.address;
                        return (
                            <RadioRow
                                key={account.address}
                                role="button"
                                onClick={() => {
                                    setSelectedPureProxy(account.address);
                                    setShowPureProxySheet(false);
                                }}
                                selected={isSelected}
                                showIndicator={false}
                            >
                                <Identicon address={account.address} size={24} />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="u-role-address u-text-sm">
                                        {account.label || truncateMiddle(account.address, 10, 8)}
                                    </div>
                                    <TruncatedAddress address={account.address} class="account-address" />
                                </div>
                                <Badge variant="proxy">
                                    {formatProxyBadge(relationship.proxyType, relationship.delay)}
                                </Badge>
                            </RadioRow>
                        );
                    })}
                </div>
            </BottomSheet>
            <BottomSheet
                open={showSafetySheet}
                onClose={() => setShowSafetySheet(false)}
                title={t('multisig.initiate.safetySettingsTitle')}
            >
                <div class="u-flex-col u-gap-2">
                    {!supportsStakingLimitPrice ? (
                        <div class="inline-warning">{t('multisig.initiate.priceProtectionUnavailable')}</div>
                    ) : (
                        <>
                            <StakingSlippageControl
                                setting={slippageSetting}
                                onSlippageChange={setSlippageSetting}
                                descriptor={MULTISIG_SLIPPAGE_DESCRIPTOR}
                            />
                            {supportsStakingAllowPartial && (
                                <ToggleRow
                                    label={i18n.t('common:allowPartial')}
                                    tip={i18n.t('common:allowPartialTip')}
                                    checked={allowPartial}
                                    onChange={setAllowPartial}
                                />
                            )}
                        </>
                    )}
                </div>
            </BottomSheet>
            <ErrorSheet txOperation={operationStatus} error={error} onClose={() => setError('')} />
        </div>
    );
}
