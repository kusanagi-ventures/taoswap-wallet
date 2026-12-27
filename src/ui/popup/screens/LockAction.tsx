/**
 * Popup screen: LockAction — full-screen wizard for lock/move/toggle-perpetual.
 * Stages: form → confirm → result.
 * Follows SendTao.tsx / StakeConfirmStep.tsx patterns for consistency.
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'preact/hooks';
import {
    activeAccount,
    walletState,
    requestPortfolioRefresh,
    selectAccount,
    lockActionMode,
    lockNetuidPrefill,
    lockHotkeyPrefill,
    lockPerpetualPrefill,
} from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { Header } from '../../components/Header';
import { Button, Badge, Checkbox, Identicon, CopyButton, AccountListItem, Tooltip } from '../../components/ui';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { OperationDetailsSheet } from '../../components/OperationDetailsSheet';
import { InfoCircleIcon } from '../../components/icons';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { AlertSheet } from '../../components/AlertSheet';
import { BottomSheet } from '../../components/BottomSheet';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { TxProgressInline } from '../../components/TxProgressInline';
import { resolveTranslation } from '../../../i18n/resolve-translation';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import { WizardSteps } from '../../components/WizardSteps';
import { SegmentedControl } from '../../components/SegmentedControl';
import { WarningCallout } from '../../components/WarningCallout';
import { AccountSummaryCard } from '../../components/AccountSummaryCard';
import { SubnetSummaryCard, ContextRow } from '../../components/SubnetSummaryCard';
import { SubnetIcon } from '../../components/SubnetIcon';
import { FeeBreakdown, type FeeLineItem } from '../../components/FeeBreakdown';
import { SubnetPicker } from './stake/SubnetPicker';
import { ValidatorPicker } from './stake/ValidatorPicker';
import { AmountEntryCard } from '../../components/AmountEntryCard';
import { PickerDisplay } from '../../components/SurfaceButton';
import { pop } from '../../lib/navigate';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { useDeviceError } from '../../lib/useDeviceError';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { truncateMiddle, formatAmount } from '../../lib/format';
import { signerButtonVariant, signerButtonIcon } from '../../lib/signer-ui';
import { safeTaoStringToRao } from '../../lib/input-filters';
import { isValidSS58Address } from '../../../shared/identity';
import { raoToTaoString } from '../../../shared/utils';
import { formatConviction } from '../../../shared/lock-helpers';
import { formatCallLabel } from '../../../shared/call-labels';
import { isDeviceSigner, isDev, isLedger, isQrSigner } from '../../../shared/types';
import { hasCapability } from '../../../domain/capabilities';
import { FINNEY_GENESIS_HASH, RAO_PER_TAO, ROOT_SUBNET, RECOMMENDED_VALIDATOR } from '../../../shared/constants';
import type {
    StakePositionEntry,
    SubnetMeta,
    SubnetStakeAvailability,
    LockInfo,
    VaultAccountPublicInfo,
} from '../../../shared/types';
import type { OperationResultModel } from '../../lib/result-builders';
import { buildResultHashes } from '../../lib/result-builders';
import { debug, errDetail } from '../../../shared/logger';
import { BUTTON_LABEL_SIGN_LEDGER, BUTTON_LABEL_CONFIRM_VAULT } from '../../../shared/tx-messages';
import { i18n } from '../../../i18n';
type Stage = 'form' | 'confirm' | 'result';
type LockMode = 'lock' | 'move' | 'toggle-perpetual';

const WIZARD_STEPS = () => [i18n.t('lock:wizardDetails'), i18n.t('lock:wizardConfirm'), i18n.t('lock:wizardDone')];
const TOGGLE_WIZARD_STEPS = () => [i18n.t('lock:wizardConfirm'), i18n.t('lock:wizardDone')];
const MODE_OPTIONS: readonly { value: 'decaying' | 'perpetual'; label: string }[] = [
    {
        get label() {
            return i18n.t('lock:modeDecaying');
        },
        value: 'decaying',
    },
    {
        get label() {
            return i18n.t('lock:modePerpetual');
        },
        value: 'perpetual',
    },
];

const LOCK_EXCLUDED_NETUIDS = [ROOT_SUBNET.netuid];

function getTitleForMode(mode: LockMode): string {
    switch (mode) {
        case 'lock':
            return i18n.t('lock:lockTitle');
        case 'move':
            return i18n.t('lock:moveTitle');
        case 'toggle-perpetual':
            return i18n.t('lock:togglePerpetualTitle');
    }
}

function getSubmitLabel(mode: LockMode): string {
    switch (mode) {
        case 'lock':
            return i18n.t('lock:lockBtn');
        case 'move':
            return i18n.t('lock:moveBtn');
        case 'toggle-perpetual':
            return i18n.t('lock:toggleBtn');
    }
}

function getLockExtrinsic(mode: LockMode): string {
    switch (mode) {
        case 'move':
            return 'subtensorModule.moveLock';
        case 'toggle-perpetual':
            return 'subtensorModule.setPerpetualLock';
        case 'lock':
            return 'subtensorModule.lockStake';
    }
}

function stageIndex(stage: Stage): number {
    switch (stage) {
        case 'form':
            return 0;
        case 'confirm':
            return 1;
        case 'result':
            return 2;
    }
}

export function LockAction() {
    const account = activeAccount.value;
    const ws = walletState.value;
    const mode = lockActionMode.value ?? 'lock';
    const prefillNetuid = lockNetuidPrefill.value;
    const prefillHotkey = lockHotkeyPrefill.value;
    const prefillPerpetual = lockPerpetualPrefill.value;

    const eligibleAccounts = useMemo(
        () => (ws ? ws.accounts.filter((a) => hasCapability(a, 'can_sign')) : []),
        [ws?.accounts],
    );
    // A lock is its account's alone: only a first lock may be signed by another one, which the form then names.
    const initialSender =
        eligibleAccounts.find((a) => a.address === account?.address) ??
        (mode === 'lock' && prefillNetuid === null ? (eligibleAccounts[0] ?? account) : null);

    useEffect(() => {
        if (!initialSender) pop();
        return () => {
            lockActionMode.value = null;
            lockNetuidPrefill.value = null;
            lockHotkeyPrefill.value = null;
            lockPerpetualPrefill.value = null;
        };
    }, []);

    if (!initialSender || !ws) return null;

    return (
        <LockWizard
            mode={mode}
            account={initialSender}
            accounts={eligibleAccounts}
            network={ws.network}
            prefillNetuid={prefillNetuid}
            prefillHotkey={prefillHotkey}
            prefillPerpetual={prefillPerpetual}
        />
    );
}

interface LockWizardProps {
    mode: LockMode;
    account: VaultAccountPublicInfo;
    accounts: VaultAccountPublicInfo[];
    network: { rpcEndpoint: string; genesisHash: string };
    prefillNetuid: number | null;
    prefillHotkey: string | null;
    prefillPerpetual: boolean | null;
}

function LockWizard({
    mode,
    account: initialAccount,
    accounts,
    network,
    prefillNetuid,
    prefillHotkey,
    prefillPerpetual,
}: LockWizardProps) {
    const isToggleMode = mode === 'toggle-perpetual';
    const ws = walletState.value;
    const featuredValidatorHotkey = network.genesisHash === FINNEY_GENESIS_HASH ? RECOMMENDED_VALIDATOR : undefined;
    const [senderAccount, setSenderAccount] = useState<VaultAccountPublicInfo>(initialAccount);
    const [showAccountPicker, setShowAccountPicker] = useState(false);
    const [senderBalanceRao, setSenderBalanceRao] = useState<string | null>(null);
    const [stage, setStage] = useState<Stage>(isToggleMode ? 'confirm' : 'form');
    const [netuid, setNetuid] = useState<number | null>(prefillNetuid);
    const [hotkey, setHotkey] = useState(prefillHotkey ?? '');
    const [hotkeyName, setHotkeyName] = useState('');
    const [destHotkey, setDestHotkey] = useState('');
    const [destHotkeyName, setDestHotkeyName] = useState('');
    const [amountInput, setAmountInput] = useState('');
    const [isMaxLock, setIsMaxLock] = useState(false);
    const [perpetual, setPerpetual] = useState(prefillPerpetual ?? false);
    const [confirmed, setConfirmed] = useState(false);
    const [feeRao, setFeeRao] = useState<string | null>(null);
    const [feeEstimated, setFeeEstimated] = useState(false);
    const [positions, setPositions] = useState<StakePositionEntry[]>([]);
    const [availability, setAvailability] = useState<Record<number, SubnetStakeAvailability> | null>(null);
    /** Null until they are read: a lock nobody could read is not a first one. */
    const [locks, setLocks] = useState<Array<{ netuid: number; lock: LockInfo }> | null>(null);
    const [locksFailed, setLocksFailed] = useState(false);
    const [locksAttempt, setLocksAttempt] = useState(0);
    const [subnetMeta, setSubnetMeta] = useState<SubnetMeta[]>([]);
    const [toggleLockAmountRao, setToggleLockAmountRao] = useState<string | null>(null);
    const [toggleLockConviction, setToggleLockConviction] = useState<string | null>(null);
    const [showDetailsSheet, setShowDetailsSheet] = useState(false);
    const [operationId, setOperationId] = useState<string | null>(null);
    const [txHash, setTxHash] = useState<string | null>(null);
    const [blockHash, setBlockHash] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [password, setPassword] = useState('');
    const [subnetPickerOpen, setSubnetPickerOpen] = useState(false);
    const submittingRef = useRef(false);
    const reviewedGenesis = useRef(network.genesisHash);

    const isDeviceAccount = isDeviceSigner(senderAccount);
    const isLedgerAccount = isLedger(senderAccount);
    const isQrAccount = isQrSigner(senderAccount);
    const isDevAccount = isDev(senderAccount);
    const skipAuth = isDeviceAccount || isDevAccount;

    const { error: deviceError, errorCode, setDeviceError, clearDeviceError } = useDeviceError();

    const { status: txOperation } = useTxOperationStatus({
        operationId: operationId ?? undefined,
        enabled: !!operationId,
    });

    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId,
        phase: txOperation?.phase,
        isQrSigner: isQrAccount,
    });

    useEffect(() => {
        if (!txOperation || !operationId) return;

        if (txOperation.phase === 'done') {
            if (txOperation.txHash) setTxHash(txOperation.txHash);
            if (txOperation.blockHash) setBlockHash(txOperation.blockHash);
            requestPortfolioRefresh(senderAccount.address, { burst: true, force: true });
            setStage('result');
            setLoading(false);
            submittingRef.current = false;
            return;
        }

        if (txOperation.phase === 'error') {
            setDeviceError(txOperation.error || i18n.t('lock:failedFallback'), isLedgerAccount);
            setLoading(false);
            submittingRef.current = false;
            setOperationId(null);
        }
    }, [txOperation, operationId, senderAccount.address, isLedgerAccount, setDeviceError]);

    useEffect(() => {
        async function load() {
            const [posSettled, metaSettled] = await Promise.allSettled([
                sendMessage('get_stake_positions', { address: senderAccount.address }),
                sendMessage('get_subnet_metadata', {}),
            ]);
            if (posSettled.status === 'fulfilled') {
                setPositions(posSettled.value?.positions ?? []);
            } else {
                debug('[lock-action]', 'load stake positions failed', errDetail(posSettled.reason));
            }
            if (metaSettled.status === 'fulfilled') {
                setSubnetMeta(metaSettled.value);
            } else {
                debug('[lock-action]', 'load subnet metadata failed', errDetail(metaSettled.reason));
            }
        }
        load();
    }, [senderAccount.address]);

    useEffect(() => {
        if (!hotkey || hotkeyName) return;
        let cancelled = false;
        void sendMessage('get_validator_names', { hotkeys: [hotkey] })
            .then((names) => {
                if (!cancelled && names[hotkey]) setHotkeyName(names[hotkey]);
            })
            .catch((err) => {
                debug('[lock-action]', 'resolve validator name failed', errDetail(err));
            });
        return () => {
            cancelled = true;
        };
    }, [hotkey, hotkeyName]);

    useEffect(() => {
        if (!isToggleMode || netuid === null) return;
        let cancelled = false;
        void sendMessage('get_locks_with_hotkeys', { address: senderAccount.address })
            .then((locks) => {
                if (cancelled) return;
                const match = locks.find((l) => l.netuid === netuid);
                if (match) {
                    setToggleLockAmountRao(match.lock.lockedMassRao);
                    setToggleLockConviction(match.lock.conviction);
                }
            })
            .catch((err) => {
                debug('[lock-action]', 'fetch lock info for toggle failed', errDetail(err));
            });
        return () => {
            cancelled = true;
        };
    }, [isToggleMode, netuid, senderAccount.address]);

    useEffect(() => {
        if (!isToggleMode || netuid === null) return;
        let cancelled = false;
        setFeeEstimated(false);
        void sendMessage('estimate_set_perpetual_lock_fee', {
            fromAddress: senderAccount.address,
            netuid,
            enabled: !prefillPerpetual,
        })
            .then((result) => {
                if (!cancelled) setFeeRao(result.estimatedFeeRao);
            })
            .catch((err) => {
                debug('[lock-action]', 'toggle fee estimate failed', errDetail(err));
                if (!cancelled) setFeeRao(null);
            })
            .finally(() => {
                if (!cancelled) setFeeEstimated(true);
            });
        return () => {
            cancelled = true;
        };
    }, [isToggleMode, netuid, prefillPerpetual, senderAccount.address]);

    useEffect(() => {
        let cancelled = false;
        setSenderBalanceRao(null);
        void sendMessage('get_account_balances', { addresses: [senderAccount.address] })
            .then((result) => {
                if (!cancelled) setSenderBalanceRao(result[senderAccount.address] ?? null);
            })
            .catch((err) => {
                debug('[lock-action]', 'fetch balance failed', errDetail(err));
                if (!cancelled) setSenderBalanceRao(null);
            });
        return () => {
            cancelled = true;
        };
    }, [senderAccount.address]);

    useEffect(() => {
        if (mode !== 'lock') return;
        let cancelled = false;
        setAvailability(null);
        void sendMessage('get_stake_availability', { address: senderAccount.address })
            .then((result) => {
                if (!cancelled) setAvailability(result);
            })
            .catch((err) => {
                debug('[lock-action]', 'fetch stake availability failed', errDetail(err));
                if (!cancelled) setAvailability({});
            });
        return () => {
            cancelled = true;
        };
    }, [mode, senderAccount.address]);

    useEffect(() => {
        if (mode !== 'lock') return;
        let cancelled = false;
        setLocks(null);
        setLocksFailed(false);
        void sendMessage('get_locks_with_hotkeys', { address: senderAccount.address })
            .then((result) => {
                if (!cancelled) setLocks(result);
            })
            .catch((err) => {
                debug('[lock-action]', 'fetch locks failed', errDetail(err));
                if (!cancelled) setLocksFailed(true);
            });
        return () => {
            cancelled = true;
        };
    }, [mode, senderAccount.address, locksAttempt]);

    const metaMap = useMemo(() => {
        const m = new Map<number, SubnetMeta>();
        for (const s of subnetMeta) m.set(s.netuid, s);
        return m;
    }, [subnetMeta]);

    const selectedMeta = netuid !== null ? metaMap.get(netuid) : undefined;
    const tokenSymbol = selectedMeta?.tokenSymbol ?? (netuid !== null ? `SN${netuid}` : '');

    const amountRao = useMemo(() => {
        return safeTaoStringToRao(amountInput).toString();
    }, [amountInput]);

    const lockDetailsRows = useMemo(() => {
        const unit = ROOT_SUBNET.tokenName;
        const rows = [];
        if (mode === 'lock') {
            rows.push({
                label: i18n.t('staking:details.hotkey'),
                value: truncateMiddle(hotkey, 8, 6),
                copyValue: hotkey,
                mono: true,
            });
            rows.push({ label: i18n.t('staking:details.netuid'), value: String(netuid) });
            rows.push({
                label: i18n.t('staking:details.amount'),
                value: `${raoToTaoString(BigInt(amountRao))} ${tokenSymbol}`,
            });
            rows.push({
                label: i18n.t('lock:modeLabel'),
                value: perpetual ? i18n.t('lock:perpetualLabel') : i18n.t('lock:decayingLabel'),
            });
        } else if (mode === 'move') {
            rows.push({
                label: i18n.t('lock:from'),
                value: truncateMiddle(hotkey, 8, 6),
                copyValue: hotkey,
                mono: true,
            });
            rows.push({
                label: i18n.t('lock:to'),
                value: truncateMiddle(destHotkey, 8, 6),
                copyValue: destHotkey,
                mono: true,
            });
            rows.push({ label: i18n.t('staking:details.netuid'), value: String(netuid) });
        } else {
            rows.push({ label: i18n.t('staking:details.netuid'), value: String(netuid) });
            rows.push({
                label: i18n.t('lock:modeLabel'),
                value: prefillPerpetual ? i18n.t('lock:decayingLabel') : i18n.t('lock:perpetualLabel'),
            });
        }
        if (feeRao) {
            rows.push({
                label: i18n.t('lock:feeLabel'),
                value: `${raoToTaoString(BigInt(feeRao))} ${unit}`,
            });
        }
        return rows;
    }, [mode, hotkey, destHotkey, netuid, amountRao, tokenSymbol, perpetual, prefillPerpetual, feeRao]);

    const lockDetailsJson = useMemo<Record<string, unknown>>(
        () => ({
            mode,
            netuid,
            hotkey: hotkey || undefined,
            destHotkey: mode === 'move' ? destHotkey : undefined,
            amountRao: mode === 'lock' ? amountRao : undefined,
            perpetual: mode !== 'move' ? (mode === 'toggle-perpetual' ? !prefillPerpetual : perpetual) : undefined,
            estimatedFeeRao: feeRao ?? undefined,
        }),
        [mode, netuid, hotkey, destHotkey, amountRao, perpetual, prefillPerpetual, feeRao],
    );

    const fromNames = useMemo(() => ({ [hotkey]: hotkeyName }), [hotkey, hotkeyName]);

    // The chain enforces a single lock per (coldkey, netuid). When one already
    // exists on the selected subnet, the hotkey and mode are pre-filled from it but
    // remain editable: changing the hotkey relocates the lock (move_lock) and
    // changing the mode toggles it (set_perpetual_lock), composed as one batch.
    const existingLock = useMemo(
        () => (netuid === null ? undefined : locks?.find((l) => l.netuid === netuid)),
        [locks, netuid],
    );

    // Initialize the editable hotkey/mode from the existing lock once per subnet
    // selection. User edits (tracked via the "touched" refs) are never clobbered,
    // even if the lock data arrives after the user has already interacted.
    const lockInitNetuid = useRef<number | null>(null);
    const lockHotkeyTouched = useRef(false);
    const lockModeTouched = useRef(false);
    useEffect(() => {
        if (mode !== 'lock' || !existingLock || netuid === null) return;
        if (lockInitNetuid.current === netuid) return;
        lockInitNetuid.current = netuid;
        if (!lockHotkeyTouched.current && existingLock.lock.hotkey && existingLock.lock.hotkey !== hotkey) {
            setHotkey(existingLock.lock.hotkey);
            setHotkeyName('');
        }
        if (!lockModeTouched.current) setPerpetual(existingLock.lock.perpetual);
    }, [mode, existingLock, netuid]);

    useEffect(() => {
        lockInitNetuid.current = null;
        lockHotkeyTouched.current = false;
        lockModeTouched.current = false;
    }, [netuid]);

    // Lockable balance is the coldkey's free (non-locked) stake on the selected
    // subnet — the chain's `available_stake` — which is the real ceiling for both
    // a first lock and a "Lock More" top-up.
    const lockableRao = useMemo<bigint | null>(() => {
        if (netuid === null || availability === null) return null;
        return BigInt(availability[netuid]?.availableRao ?? '0');
    }, [netuid, availability]);

    const balanceDisplay = useMemo<string | null | undefined>(() => {
        if (netuid === null) return undefined;
        if (lockableRao === null) return null;
        return formatAmount(Number(lockableRao) / RAO_PER_TAO, 2);
    }, [netuid, lockableRao]);

    const insufficientAmount = lockableRao !== null && BigInt(amountRao) > lockableRao;

    const handleMax = useCallback(() => {
        if (lockableRao !== null && lockableRao > 0n) {
            setAmountInput(raoToTaoString(lockableRao));
            setIsMaxLock(true);
        }
    }, [lockableRao]);

    const handleFraction = useCallback(
        (percent: number) => {
            if (lockableRao === null || lockableRao <= 0n) return;
            setAmountInput(raoToTaoString((lockableRao * BigInt(percent)) / 100n));
            setIsMaxLock(false);
        },
        [lockableRao],
    );

    // Subnet total/locked context for the summary card; available-to-lock
    // (`balanceDisplay`) is surfaced as the card's third row and drives Max/fractions.
    const subnetTotalDisplay = useMemo<string | null | undefined>(() => {
        if (netuid === null) return undefined;
        if (availability === null) return null;
        return formatAmount(Number(BigInt(availability[netuid]?.totalRao ?? '0')) / RAO_PER_TAO, 2);
    }, [netuid, availability]);

    const subnetLockedDisplay = useMemo<string | null | undefined>(() => {
        if (netuid === null) return undefined;
        if (availability === null) return null;
        return formatAmount(Number(BigInt(availability[netuid]?.lockedRao ?? '0')) / RAO_PER_TAO, 2);
    }, [netuid, availability]);

    const hotkeyValid = isValidSS58Address(hotkey.trim());
    const destHotkeyValid = isValidSS58Address(destHotkey.trim());

    // Lock-mode deltas vs the existing on-chain lock. These drive the batch the
    // controller composes: [moveLock?, lockStake, setPerpetualLock?].
    const lockHotkeyChanged = !!existingLock?.lock.hotkey && hotkeyValid && hotkey.trim() !== existingLock.lock.hotkey;
    const lockModeChanged = existingLock ? perpetual !== existingLock.lock.perpetual : perpetual;
    const moveExistingLockArg = lockHotkeyChanged;
    // A first lock says its mode: the chain applies the one it kept from a former lock on this subnet otherwise.
    const setPerpetualArg = existingLock && perpetual === existingLock.lock.perpetual ? undefined : perpetual;

    // The pair of hotkeys whose owners determine whether conviction resets:
    // lock-more relocates existing→new; move relocates from→destination.
    const convictionPair = useMemo<{ origin: string; target: string } | null>(() => {
        if (mode === 'lock' && existingLock?.lock.hotkey && lockHotkeyChanged) {
            return { origin: existingLock.lock.hotkey, target: hotkey.trim() };
        }
        if (
            mode === 'move' &&
            isValidSS58Address(hotkey) &&
            isValidSS58Address(destHotkey) &&
            hotkey.trim() !== destHotkey.trim()
        ) {
            return { origin: hotkey.trim(), target: destHotkey.trim() };
        }
        return null;
    }, [mode, existingLock, lockHotkeyChanged, hotkey, destHotkey]);

    // null = unknown (owners not resolved yet), true/false = resolved verdict.
    const [convictionWillReset, setConvictionWillReset] = useState<boolean | null>(null);
    useEffect(() => {
        if (!convictionPair) {
            setConvictionWillReset(null);
            return;
        }
        let cancelled = false;
        setConvictionWillReset(null);
        void sendMessage('get_hotkey_owners', { hotkeys: [convictionPair.origin, convictionPair.target] })
            .then((owners) => {
                if (cancelled) return;
                const originOwner = owners[convictionPair.origin];
                const targetOwner = owners[convictionPair.target];
                setConvictionWillReset(originOwner && targetOwner ? originOwner !== targetOwner : null);
            })
            .catch((err) => {
                debug('[lock-action]', 'fetch hotkey owners failed', errDetail(err));
                if (!cancelled) setConvictionWillReset(null);
            });
        return () => {
            cancelled = true;
        };
    }, [convictionPair?.origin, convictionPair?.target]);

    const convictionWarning = useMemo<string | null>(() => {
        if (!convictionPair) return null;
        if (convictionWillReset === true) return i18n.t('lock:convictionResetWarning');
        if (convictionWillReset === null) return i18n.t('lock:convictionMayResetWarning');
        return null;
    }, [convictionPair, convictionWillReset]);

    // Same messages surface inline (under the changed control) and aggregated on
    // the confirm page (compact callout + sheet).
    const confirmWarnings = useMemo<string[]>(() => {
        // Ordered by priority: irreversible conviction reset first, then structural
        // changes (relocation / mode). The general "locked stake decays" note is
        // covered by the explicit confirmation checkbox, so it is not repeated here.
        if (mode === 'lock') {
            return [
                convictionWarning,
                lockHotkeyChanged ? i18n.t('lock:moveLockNote') : null,
                existingLock && lockModeChanged ? i18n.t('lock:modeChangeNote') : null,
            ].filter((m): m is string => Boolean(m));
        }
        if (mode === 'move') {
            return convictionWarning ? [convictionWarning] : [];
        }
        return [];
    }, [mode, lockHotkeyChanged, convictionWarning, existingLock, lockModeChanged]);

    const handleContinue = useCallback(async () => {
        reviewedGenesis.current = network.genesisHash;
        setFeeEstimated(false);
        try {
            if (mode === 'lock') {
                if (netuid === null || !hotkeyValid || BigInt(amountRao) <= 0n) return;
                const result = await sendMessage('estimate_lock_stake_fee', {
                    fromAddress: senderAccount.address,
                    hotkey: hotkey.trim(),
                    netuid,
                    amountRao,
                    setPerpetual: setPerpetualArg,
                    moveExistingLock: moveExistingLockArg,
                });
                setFeeRao(result.estimatedFeeRao);
            } else {
                if (netuid === null || !destHotkeyValid) return;
                const result = await sendMessage('estimate_move_lock_fee', {
                    fromAddress: senderAccount.address,
                    destinationHotkey: destHotkey.trim(),
                    netuid,
                });
                setFeeRao(result.estimatedFeeRao);
            }
        } catch (err) {
            debug('[lock-action]', 'fee estimate failed', errDetail(err));
            setFeeRao(null);
        } finally {
            setFeeEstimated(true);
        }
        setStage('confirm');
    }, [
        mode,
        netuid,
        hotkey,
        hotkeyValid,
        amountRao,
        setPerpetualArg,
        moveExistingLockArg,
        destHotkey,
        destHotkeyValid,
        senderAccount.address,
        network.genesisHash,
    ]);

    const handleSubmit = useCallback(
        async (auth?: AuthResult) => {
            if (mode === 'lock' && !confirmed) return;
            if (!skipAuth && !password && !auth?.passkeyPrfOutput) {
                setDeviceError(i18n.t('lock:passwordRequired'), false);
                return;
            }
            if (operationId || submittingRef.current) return;
            submittingRef.current = true;
            setLoading(true);
            clearDeviceError();
            try {
                const authFields = skipAuth
                    ? {}
                    : { password: auth?.password ?? password, passkeyPrfOutput: auth?.passkeyPrfOutput };

                if (mode === 'toggle-perpetual') {
                    const result = await sendMessage('start_set_perpetual_lock', {
                        fromAddress: senderAccount.address,
                        netuid: netuid!,
                        enabled: !prefillPerpetual,
                        genesisHash: reviewedGenesis.current,
                        ...authFields,
                    });
                    setOperationId(result.operationId);
                } else if (mode === 'lock') {
                    const result = await sendMessage('start_lock_stake', {
                        fromAddress: senderAccount.address,
                        hotkey: hotkey.trim(),
                        netuid: netuid!,
                        amountRao,
                        setPerpetual: setPerpetualArg,
                        moveExistingLock: moveExistingLockArg,
                        genesisHash: reviewedGenesis.current,
                        ...authFields,
                    });
                    setOperationId(result.operationId);
                } else {
                    const result = await sendMessage('start_move_lock', {
                        fromAddress: senderAccount.address,
                        destinationHotkey: destHotkey.trim(),
                        netuid: netuid!,
                        genesisHash: reviewedGenesis.current,
                        ...authFields,
                    });
                    setOperationId(result.operationId);
                }
            } catch (err) {
                debug('[lock-action]', 'submit failed', errDetail(err));
                setDeviceError(err, isLedgerAccount);
                setLoading(false);
                submittingRef.current = false;
            }
        },
        [
            mode,
            confirmed,
            senderAccount.address,
            hotkey,
            netuid,
            amountRao,
            setPerpetualArg,
            moveExistingLockArg,
            destHotkey,
            skipAuth,
            password,
            operationId,
            isLedgerAccount,
        ],
    );

    const handleBack = useCallback(() => {
        if (stage === 'confirm' && !isToggleMode) {
            setStage('form');
            setConfirmed(false);
            setFeeRao(null);
            setFeeEstimated(false);
            setPassword('');
            clearDeviceError();
        } else {
            pop();
        }
    }, [stage, isToggleMode]);

    // A lock opened with a pre-selected hotkey is a "Lock More" top-up on an
    // existing position; a first lock has no prefill.
    const title = mode === 'lock' && prefillHotkey ? i18n.t('lock:lockMoreTitle') : getTitleForMode(mode);
    const modeValue: 'decaying' | 'perpetual' = perpetual ? 'perpetual' : 'decaying';

    // --- Result stage (terminal success only; progress and errors stay inline) ---
    if (stage === 'result') {
        const successModel: OperationResultModel = {
            tone: 'success',
            title: i18n.t('lock:resultConfirmed'),
            hashes: buildResultHashes(network, txHash ?? undefined, blockHash ?? undefined),
        };
        return (
            <OperationResultScreen
                txOperation={txOperation}
                headerTitle={i18n.t('lock:resultTitle')}
                useNavStackBack
                onBack={() => pop()}
                model={successModel}
                primaryAction={{ label: i18n.t('common:done'), fullWidth: true, onClick: () => pop() }}
            />
        );
    }

    // --- Confirm stage ---
    if (stage === 'confirm') {
        const defaultSubmitLabel = getSubmitLabel(mode);
        const deviceConfirmLabel = isLedgerAccount ? BUTTON_LABEL_SIGN_LEDGER : BUTTON_LABEL_CONFIRM_VAULT;
        const submitLabel = loading
            ? txOperation?.phase === 'waiting_user'
                ? deviceConfirmLabel
                : txOperation?.phase === 'submitting' || txOperation?.phase === 'in_block'
                  ? i18n.t('common:submitting')
                  : i18n.t('common:signing')
            : defaultSubmitLabel;

        const feeItems: FeeLineItem[] = feeEstimated
            ? [{ label: i18n.t('lock:feeLabel'), amountRao: feeRao ?? '0', type: 'fee' }]
            : [];

        return (
            <div class="screen-body">
                <Header
                    title={title}
                    showBack={loading ? false : undefined}
                    onBack={handleBack}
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
                <div class="screen-content u-flex-col u-gap-3">
                    <WizardSteps
                        steps={isToggleMode ? TOGGLE_WIZARD_STEPS() : WIZARD_STEPS()}
                        currentIndex={isToggleMode ? 0 : stageIndex('confirm')}
                    />

                    {confirmWarnings.length > 0 && <WarningCallout mode="compact" messages={confirmWarnings} />}

                    <div class="u-flex-col u-gap-1">
                        <div class="form-label">{i18n.t('lock:subnetLabel')}</div>
                        <div
                            class={`confirm-info-card u-flex u-items-center u-gap-3${isToggleMode ? ' subnet-summary-card' : ''}`}
                        >
                            <SubnetIcon logoUrl={selectedMeta?.logoUrl ?? ''} tokenSymbol={tokenSymbol} />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="u-text-sm u-role-medium">{selectedMeta?.name ?? `Subnet ${netuid}`}</div>
                                <div class="u-text-xs u-color-3">SN{netuid}</div>
                            </div>
                            {isToggleMode && (toggleLockAmountRao !== null || toggleLockConviction !== null) && (
                                <div class="subnet-summary__ctx u-flex-shrink-0">
                                    {toggleLockAmountRao !== null && (
                                        <ContextRow
                                            label={i18n.t('lock:lockedStakeLabel')}
                                            value={raoToTaoString(BigInt(toggleLockAmountRao))}
                                            symbol={tokenSymbol}
                                            emphasis
                                        />
                                    )}
                                    {toggleLockConviction !== null && (
                                        <ContextRow
                                            label={i18n.t('lock:convictionLabel')}
                                            value={formatConviction(toggleLockConviction)}
                                            symbol={tokenSymbol}
                                        />
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    {mode === 'lock' && (
                        <>
                            <div class="u-flex-col u-gap-1">
                                <div class="form-label">{i18n.t('lock:validatorLabel')}</div>
                                <div class="confirm-info-card u-flex u-items-center u-gap-3">
                                    <Identicon address={hotkey} size={24} />
                                    <div class="u-flex-1 u-min-w-0">
                                        <div class="u-text-sm u-role-medium">
                                            {hotkeyName || truncateMiddle(hotkey, 8, 6)}
                                        </div>
                                        {hotkeyName && (
                                            <TruncatedAddress
                                                address={hotkey}
                                                class="u-role-address u-text-xs u-color-3"
                                            />
                                        )}
                                    </div>
                                    <CopyButton
                                        text={hotkey}
                                        ariaLabel={i18n.t('common:copyValidatorAddress')}
                                        size="sm"
                                    />
                                </div>
                            </div>

                            <div class="u-flex-col u-gap-1">
                                <div class="form-label">{i18n.t('lock:amountLabel')}</div>
                                <div class="confirm-info-card">
                                    <span class="u-text-sm u-role-amount">
                                        {raoToTaoString(BigInt(amountRao))} {tokenSymbol}
                                    </span>
                                </div>
                            </div>

                            <div class="u-flex-col u-gap-1">
                                <div class="form-label">{i18n.t('lock:modeLabel')}</div>
                                <div class="confirm-info-card">
                                    <Badge variant="info">
                                        {perpetual ? i18n.t('lock:perpetualLabel') : i18n.t('lock:decayingLabel')}
                                    </Badge>
                                </div>
                            </div>

                            <Checkbox checked={confirmed} onChange={setConfirmed} label={i18n.t('lock:confirmCheck')} />
                        </>
                    )}

                    {isToggleMode && hotkey && (
                        <div class="u-flex-col u-gap-1">
                            <div class="form-label">{i18n.t('lock:validatorLabel')}</div>
                            <div class="confirm-info-card u-flex u-items-center u-gap-3">
                                <Identicon address={hotkey} size={24} />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="u-text-sm u-role-medium">
                                        {hotkeyName || truncateMiddle(hotkey, 8, 6)}
                                    </div>
                                    {hotkeyName && (
                                        <TruncatedAddress address={hotkey} class="u-role-address u-text-xs u-color-3" />
                                    )}
                                </div>
                                <CopyButton text={hotkey} ariaLabel={i18n.t('common:copyValidatorAddress')} size="sm" />
                            </div>
                        </div>
                    )}

                    {isToggleMode && (
                        <div class="u-flex-col u-gap-1">
                            <div class="form-label">{i18n.t('lock:modeLabel')}</div>
                            <div class="confirm-info-card u-flex u-items-center u-justify-center u-gap-2">
                                <Badge variant="info">
                                    {prefillPerpetual ? i18n.t('lock:perpetualLabel') : i18n.t('lock:decayingLabel')}
                                </Badge>
                                <span class="u-text-xs u-color-3">→</span>
                                <Badge variant="info">
                                    {prefillPerpetual ? i18n.t('lock:decayingLabel') : i18n.t('lock:perpetualLabel')}
                                </Badge>
                            </div>
                            <div class="u-text-xs u-color-3 u-mt-1 u-text-center">
                                {prefillPerpetual ? i18n.t('lock:decayingHint') : i18n.t('lock:perpetualHint')}
                            </div>
                        </div>
                    )}

                    {mode === 'move' && (
                        <>
                            <div class="u-flex-col u-gap-1">
                                <div class="form-label">{i18n.t('lock:from')}</div>
                                <div class="confirm-info-card u-flex u-items-center u-gap-3">
                                    <Identicon address={hotkey} size={24} />
                                    <div class="u-flex-1 u-min-w-0">
                                        <div class="u-text-sm u-role-medium">
                                            {hotkeyName || truncateMiddle(hotkey, 8, 6)}
                                        </div>
                                        {hotkeyName && (
                                            <TruncatedAddress
                                                address={hotkey}
                                                class="u-role-address u-text-xs u-color-3"
                                            />
                                        )}
                                    </div>
                                    <CopyButton
                                        text={hotkey}
                                        ariaLabel={i18n.t('common:copyValidatorAddress')}
                                        size="sm"
                                    />
                                </div>
                            </div>
                            <div class="u-flex-col u-gap-1">
                                <div class="form-label">{i18n.t('lock:to')}</div>
                                <div class="confirm-info-card u-flex u-items-center u-gap-3">
                                    <Identicon address={destHotkey} size={24} />
                                    <div class="u-flex-1 u-min-w-0">
                                        <div class="u-text-sm u-role-medium">
                                            {destHotkeyName || truncateMiddle(destHotkey, 8, 6)}
                                        </div>
                                        {destHotkeyName && (
                                            <TruncatedAddress
                                                address={destHotkey}
                                                class="u-role-address u-text-xs u-color-3"
                                            />
                                        )}
                                    </div>
                                    <CopyButton
                                        text={destHotkey}
                                        ariaLabel={i18n.t('common:copyDestinationValidatorAddress')}
                                        size="sm"
                                    />
                                </div>
                            </div>
                        </>
                    )}

                    <FeeBreakdown items={feeItems} loading={!feeEstimated} />

                    {!skipAuth && (
                        <AuthConfirm
                            onAuth={(auth) => void handleSubmit(auth)}
                            password={password}
                            onPasswordChange={setPassword}
                            loading={loading}
                            disabled={mode === 'lock' && !confirmed}
                        />
                    )}

                    {!showQrFlow && <TxProgressInline txOperation={txOperation ?? null} />}

                    {showQrFlow && uosPayloadHex && operationId && (
                        <QrSigningFlow
                            uosPayloadHex={uosPayloadHex}
                            requestId={operationId}
                            onCancel={() => {
                                dismissQrFlow();
                                clearDeviceError();
                                setLoading(false);
                                setOperationId(null);
                            }}
                            onBack={() => {
                                dismissQrFlow();
                                clearDeviceError();
                                setLoading(false);
                                setOperationId(null);
                                if (isToggleMode) {
                                    pop();
                                } else {
                                    setStage('form');
                                }
                            }}
                            onRegeneratePayload={regeneratePayload}
                        />
                    )}
                </div>

                {!showQrFlow && (
                    <div class="screen-footer u-flex-col u-gap-2">
                        <Button
                            fullWidth
                            variant={signerButtonVariant(senderAccount)}
                            onClick={() => void handleSubmit()}
                            disabled={loading || (mode === 'lock' && !confirmed) || (!skipAuth && !password)}
                        >
                            {signerButtonIcon(senderAccount)}
                            {resolveTranslation(submitLabel)}
                        </Button>
                        <Button fullWidth variant="secondary" onClick={handleBack} disabled={loading}>
                            {i18n.t('common:back')}
                        </Button>
                    </div>
                )}

                <DeviceErrorSheet
                    txOperation={txOperation}
                    error={deviceError}
                    errorCode={errorCode}
                    fallbackTitle={i18n.t('lock:failedTitle')}
                    isDevice={isDeviceAccount}
                    isLedger={isLedgerAccount}
                    onRetry={() => clearDeviceError()}
                    onDismiss={() => {
                        clearDeviceError();
                        if (isToggleMode) {
                            pop();
                        } else {
                            setStage('form');
                        }
                        setPassword('');
                    }}
                />

                <OperationDetailsSheet
                    open={showDetailsSheet}
                    onClose={() => setShowDetailsSheet(false)}
                    title={i18n.t('common:operationDetails.title')}
                    rows={lockDetailsRows}
                    jsonData={lockDetailsJson}
                    operationLabel={formatCallLabel(getLockExtrinsic(mode))}
                />
            </div>
        );
    }

    // --- Form stage ---
    if (mode === 'move') {
        return (
            <div class="screen-body">
                <Header title={title} onBack={() => pop()} />
                <div class="screen-content u-flex-col u-gap-3">
                    <WizardSteps steps={WIZARD_STEPS()} currentIndex={stageIndex('form')} />

                    <div class="u-flex-col u-gap-1">
                        <div class="form-label">{i18n.t('lock:subnetLabel')}</div>
                        <PickerDisplay surface="card">
                            <SubnetIcon logoUrl={selectedMeta?.logoUrl ?? ''} tokenSymbol={tokenSymbol} />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="u-text-sm u-role-primary">{selectedMeta?.name ?? `Subnet ${netuid}`}</div>
                                <div class="u-text-xs u-color-3">SN{netuid}</div>
                            </div>
                        </PickerDisplay>
                    </div>

                    {netuid !== null && (
                        <>
                            <ValidatorPicker
                                netuid={netuid}
                                value={hotkey}
                                onChange={(h, n) => {
                                    setHotkey(h);
                                    setHotkeyName(n);
                                }}
                                positions={positions}
                                tokenSymbol={tokenSymbol}
                                label={i18n.t('lock:from')}
                                source="positions"
                                names={fromNames}
                                locked={!!prefillHotkey}
                            />

                            <div class="u-flex-col u-gap-1">
                                <ValidatorPicker
                                    netuid={netuid}
                                    value={destHotkey}
                                    onChange={(h, n) => {
                                        setDestHotkey(h);
                                        setDestHotkeyName(n);
                                    }}
                                    positions={positions}
                                    tokenSymbol={tokenSymbol}
                                    label={i18n.t('lock:toValidatorLabel')}
                                    placeholder={i18n.t('lock:hotkeyPlaceholder')}
                                    sheetTitle={i18n.t('lock:hotkeySheetTitle')}
                                    source="rpc"
                                    allowManualInput
                                    featuredHotkey={featuredValidatorHotkey}
                                    excludeHotkey={hotkey}
                                />
                                {convictionWarning && <WarningCallout messages={[convictionWarning]} />}
                            </div>
                        </>
                    )}
                </div>

                <div class="screen-footer">
                    <Button
                        variant="primary"
                        fullWidth
                        disabled={!netuid || !hotkeyValid || !destHotkeyValid || hotkey.trim() === destHotkey.trim()}
                        onClick={handleContinue}
                    >
                        {i18n.t('lock:continueBtn')}
                    </Button>
                </div>
            </div>
        );
    }

    // mode === 'lock'
    return (
        <div class="screen-body">
            <Header title={title} onBack={() => pop()} />
            <div class="screen-content u-flex-col u-gap-3">
                <WizardSteps steps={WIZARD_STEPS()} currentIndex={stageIndex('form')} />

                <div>
                    <label class="form-label">{i18n.t('lock:accountLabel')}</label>
                    <AccountSummaryCard
                        address={senderAccount.address}
                        label={senderAccount.label}
                        balanceRao={senderBalanceRao}
                        onClick={accounts.length > 1 ? () => setShowAccountPicker(true) : undefined}
                        showChevron={accounts.length > 1}
                    />
                </div>

                <div>
                    <label class="form-label">{i18n.t('lock:subnetLabel')}</label>
                    <SubnetSummaryCard
                        netuid={netuid}
                        name={selectedMeta?.name}
                        logoUrl={selectedMeta?.logoUrl}
                        tokenSymbol={tokenSymbol}
                        totalDisplay={subnetTotalDisplay}
                        lockedDisplay={subnetLockedDisplay}
                        availableDisplay={balanceDisplay}
                        totalLabel={i18n.t('lock:subnetTotalLabel')}
                        lockedLabel={i18n.t('common:locked')}
                        availableLabel={i18n.t('common:available')}
                        onClick={() => setSubnetPickerOpen(true)}
                    />
                </div>

                <SubnetPicker
                    value={netuid}
                    onChange={(n) => {
                        // Reselecting the same subnet is a no-op: clearing here would
                        // wipe the (pre-filled) hotkey while the once-per-subnet init
                        // effect would not re-run, leaving Continue disabled.
                        if (n === netuid) return;
                        setNetuid(n);
                        setHotkey('');
                        setHotkeyName('');
                    }}
                    positions={positions}
                    open={subnetPickerOpen}
                    onClose={() => setSubnetPickerOpen(false)}
                    renderTrigger={false}
                    forceStakedOnly
                    excludeNetuids={LOCK_EXCLUDED_NETUIDS}
                />

                {netuid !== null && (
                    <>
                        <div class="u-flex-col u-gap-1">
                            <ValidatorPicker
                                netuid={netuid}
                                value={hotkey}
                                onChange={(h, n) => {
                                    lockHotkeyTouched.current = true;
                                    setHotkey(h);
                                    setHotkeyName(n);
                                }}
                                positions={positions}
                                tokenSymbol={tokenSymbol}
                                label={i18n.t('lock:hotkeyLabel')}
                                placeholder={i18n.t('lock:hotkeyPlaceholder')}
                                sheetTitle={i18n.t('lock:hotkeySheetTitle')}
                                source="rpc"
                                allowManualInput
                                featuredHotkey={featuredValidatorHotkey}
                                lockedHotkey={existingLock?.lock.hotkey}
                            />
                            {lockHotkeyChanged && <WarningCallout messages={[i18n.t('lock:moveLockNote')]} />}
                            {convictionWarning && <WarningCallout messages={[convictionWarning]} />}
                        </div>

                        <div>
                            <label class="form-label">{i18n.t('lock:amountLabel')}</label>
                            <AmountEntryCard
                                value={amountInput}
                                onInput={(v) => {
                                    setAmountInput(v);
                                    setIsMaxLock(false);
                                }}
                                symbol={tokenSymbol}
                                name="amount"
                                ariaLabel={i18n.t('lock:amountLabel')}
                                insufficient={insufficientAmount}
                                isMaxActive={isMaxLock}
                                disabled={lockableRao === null || lockableRao <= 0n}
                                onFraction={handleFraction}
                                onMax={handleMax}
                            />
                        </div>

                        <div>
                            <label class="form-label">{i18n.t('lock:modeLabel')}</label>
                            <SegmentedControl
                                options={MODE_OPTIONS}
                                value={modeValue}
                                onChange={(v) => {
                                    lockModeTouched.current = true;
                                    setPerpetual(v === 'perpetual');
                                }}
                            />
                            <p class="u-text-xs u-color-3 u-mt-1">
                                {perpetual ? i18n.t('lock:perpetualHint') : i18n.t('lock:decayingHint')}
                            </p>
                            {existingLock && lockModeChanged && (
                                <WarningCallout messages={[i18n.t('lock:modeChangeNote')]} />
                            )}
                        </div>
                    </>
                )}
            </div>

            <div class="screen-footer">
                <Button
                    variant="primary"
                    fullWidth
                    disabled={!netuid || !hotkeyValid || BigInt(amountRao) <= 0n || insufficientAmount || !locks}
                    onClick={handleContinue}
                >
                    {i18n.t('lock:continueBtn')}
                </Button>
            </div>

            <AlertSheet
                open={locksFailed}
                onClose={() => pop()}
                tone="warning"
                title={i18n.t('lock:lockedStake.fetchErrorTitle')}
                description={i18n.t('lock:lockedStake.networkError')}
                actions={[
                    {
                        label: i18n.t('lock:lockedStake.retry'),
                        variant: 'primary',
                        onClick: () => setLocksAttempt((attempt) => attempt + 1),
                    },
                    { label: i18n.t('common:back'), variant: 'secondary', onClick: () => pop() },
                ]}
            />

            {accounts.length > 1 && (
                <BottomSheet
                    open={showAccountPicker}
                    onClose={() => setShowAccountPicker(false)}
                    title={i18n.t('lock:selectAccount')}
                >
                    <div class="u-flex-col u-gap-1">
                        {accounts.map((a) => (
                            <AccountListItem
                                key={a.address}
                                account={a}
                                selected={a.address === senderAccount.address}
                                allAccounts={ws.accounts}
                                proxyRelationships={ws.proxyRelationships}
                                onClick={() => {
                                    setSenderAccount(a);
                                    selectAccount(a.address);
                                    setShowAccountPicker(false);
                                    setNetuid(null);
                                    setHotkey('');
                                    setHotkeyName('');
                                    setAmountInput('');
                                }}
                            />
                        ))}
                    </div>
                </BottomSheet>
            )}
        </div>
    );
}
