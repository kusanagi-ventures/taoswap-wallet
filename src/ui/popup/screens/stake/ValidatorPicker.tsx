/**
 * ValidatorPicker — unified validator selection for Buy/Sell/Swap.
 *
 * Modes (via props):
 *   source='rpc'       — fetches validators from blockchain RPC (Buy flow).
 *   source='positions'  — derives list from user's stake positions (Sell/Swap).
 *
 *   allowManualInput    — enables inline text input for manual SS58 entry (Buy + toggle OFF).
 */
import { useMemo, useState, useEffect, useRef } from 'preact/hooks';
import { sendMessage } from '../../../lib/api';
import { walletState } from '../../../lib/store';
import { isValidSS58Address } from '../../../../shared/identity';
import { BottomSheet } from '../../../components/BottomSheet';
import { AddressValidationHint, Button, Identicon, Input, OrbitSpinner, Tooltip } from '../../../components/ui';
import { ListRowButton, PickerDisplay, PickerTrigger } from '../../../components/SurfaceButton';
import { TruncatedAddress } from '../../../components/TruncatedAddress';
import { ChevronDownIcon, InfoCircleIcon } from '../../../components/icons';
import { Badge } from '../../../components/ui';
import { truncateMiddle, formatAmount } from '../../../lib/format';
import { ROOT_SUBNET, RECOMMENDED_VALIDATOR, RECOMMENDED_VALIDATOR_LABEL } from '../../../../shared/constants';
import type { StakePositionEntry } from '../../../../shared/types';
import { debug, errDetail } from '../../../../shared/logger';
import { isDustPosition } from './stakeHelpers';
import { i18n } from '../../../../i18n';

const UNREAD: StakePositionEntry[] = [];

interface ValidatorPickerProps {
    netuid: number | null;
    value: string;
    onChange: (hotkey: string, name: string) => void;
    /** Undefined until they are read: no stake is stated then. */
    positions: StakePositionEntry[] | undefined;
    tokenSymbol: string;
    label?: string;
    disabled?: boolean;
    source?: 'rpc' | 'positions';
    allowManualInput?: boolean;
    locked?: boolean;
    names?: Record<string, string>;
    variant?: 'default' | 'pill';
    /** When set, this hotkey is omitted from the picker list (e.g. source validator on same-subnet swap). */
    excludeHotkey?: string;
    /** RPC mode: validator pinned to the top of the manual list, injected when RPC omits it. */
    featuredHotkey?: string;
    /** Placeholder shown when no value is selected. */
    placeholder?: string;
    /** Title of the selection BottomSheet. */
    sheetTitle?: string;
    /**
     * Hotkey that already holds a locked stake on this subnet. It is pinned to the
     * top of the list (injected if absent) and flagged with a "Locked" badge.
     */
    lockedHotkey?: string;
    /** When true, the pill trigger briefly shakes to draw attention. */
    nudge?: boolean;
    /** Parent-owned RPC list. When provided, this component does not fetch its own copy. */
    rpcValidators?: readonly string[];
    rpcLoading?: boolean;
    rpcError?: boolean;
    onRetry?: () => void;
    /** Optional controlled state for callers that must open the picker as part of a recovery action. */
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
}

export function ValidatorPicker({
    netuid,
    value,
    onChange,
    positions: read,
    tokenSymbol,
    label = i18n.t('staking:form.validatorLabel'),
    disabled = false,
    source = 'rpc',
    allowManualInput = false,
    locked = false,
    names: externalNames,
    variant = 'default',
    excludeHotkey,
    featuredHotkey,
    placeholder = i18n.t('staking:picker.selectValidator'),
    sheetTitle = i18n.t('staking:picker.selectValidatorSheetTitle'),
    lockedHotkey,
    nudge = false,
    rpcValidators,
    rpcLoading = false,
    rpcError = false,
    onRetry,
    open: controlledOpen,
    onOpenChange,
}: ValidatorPickerProps) {
    const state = walletState.value;
    const positions = read ?? UNREAD;

    const [internalOpen, setInternalOpen] = useState(false);
    const [fetchedValidators, setFetchedValidators] = useState<string[]>([]);
    const [fetchedNames, setFetchedNames] = useState<Record<string, string>>({});
    const [fetchLoading, setFetchLoading] = useState(false);
    const [fetchError, setFetchError] = useState(false);
    const [search, setSearch] = useState('');

    const fetchedForNetuid = useRef<number | null>(null);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const trimmed = value.trim();
    const isValidValue = trimmed.length > 0 && isValidSS58Address(trimmed);
    const canOpen = !disabled && !locked && netuid !== null;
    const validators = rpcValidators ?? fetchedValidators;
    const namesState = externalNames ?? fetchedNames;
    const loading = rpcValidators !== undefined ? rpcLoading : fetchLoading;
    const error = rpcValidators !== undefined ? rpcError : fetchError;
    const open = controlledOpen ?? internalOpen;

    function setPickerOpen(nextOpen: boolean) {
        if (controlledOpen === undefined) setInternalOpen(nextOpen);
        onOpenChange?.(nextOpen);
    }

    // --- Data: RPC fetch on netuid (picker owns fetch; selection remains user-owned) ---
    useEffect(() => {
        if (rpcValidators !== undefined) return;
        if (source !== 'rpc' || netuid === null) {
            if (source === 'rpc') {
                setFetchedValidators([]);
                setFetchedNames({});
                fetchedForNetuid.current = null;
            }
            return;
        }

        let cancelled = false;
        fetchValidatorList(netuid, () => cancelled);
        return () => {
            cancelled = true;
        };
    }, [netuid, source, rpcValidators]);

    async function fetchValidatorList(nid: number, isCancelled: () => boolean = () => false) {
        setFetchLoading(true);
        setFetchError(false);
        try {
            const { validators: hotkeys } = await sendMessage('get_validators_for_subnet', { netuid: nid });
            if (isCancelled()) return;
            setFetchedValidators(hotkeys);
            fetchedForNetuid.current = nid;

            const selectable = excludeHotkey ? hotkeys.filter((hk) => hk !== excludeHotkey) : hotkeys;
            const currentOk = Boolean(trimmed && selectable.includes(trimmed));

            if (hotkeys.length > 0) {
                const resolvedNames = await sendMessage('get_validator_names', { hotkeys });
                if (isCancelled()) return;
                setFetchedNames(resolvedNames);
                if (currentOk && trimmed && resolvedNames[trimmed]) {
                    onChangeRef.current(trimmed, resolvedNames[trimmed]);
                }
            }
        } catch (err) {
            if (isCancelled()) return;
            debug('[ValidatorPicker]', 'load validators failed', errDetail(err));
            setFetchError(true);
        } finally {
            if (!isCancelled()) setFetchLoading(false);
        }
    }

    async function handleOpen() {
        if (!canOpen) return;
        setSearch('');
        setPickerOpen(true);
        if (rpcValidators === undefined && source === 'rpc' && fetchedForNetuid.current !== netuid && netuid !== null) {
            setFetchLoading(true);
            setFetchError(false);
            try {
                const { validators: hotkeys } = await sendMessage('get_validators_for_subnet', { netuid });
                setFetchedValidators(hotkeys);
                fetchedForNetuid.current = netuid;
                if (hotkeys.length > 0) {
                    const resolvedNames = await sendMessage('get_validator_names', { hotkeys });
                    setFetchedNames(resolvedNames);
                }
            } catch (err) {
                debug('[ValidatorPicker]', 'load validators on open failed', errDetail(err));
                setFetchError(true);
            } finally {
                setFetchLoading(false);
            }
        }
    }

    // --- Data helpers ---
    const getPositionEntry = (hk: string): StakePositionEntry | undefined =>
        netuid !== null ? positions.find((p) => p.netuid === netuid && p.hotkey === hk) : undefined;

    const getUserStake = (hk: string): number => getPositionEntry(hk)?.alphaAmount ?? 0;

    const getDisplayName = (hk: string): string => {
        if (hk === RECOMMENDED_VALIDATOR) return RECOMMENDED_VALIDATOR_LABEL;
        return namesState[hk] || '';
    };

    const displayName = value ? getDisplayName(value) || truncateMiddle(value, 8, 6) : placeholder;
    const userStake = value ? getUserStake(value) : 0;

    // --- Validator lists ---
    const allValidators = useMemo(() => {
        if (source !== 'rpc') return [];
        return featuredHotkey && !validators.includes(featuredHotkey)
            ? [featuredHotkey, ...validators]
            : [...validators];
    }, [featuredHotkey, source, validators]);

    const positionValidators = useMemo(() => {
        if (source !== 'positions' || netuid === null) return [];
        return [...new Set(positions.filter((p) => p.netuid === netuid).map((p) => p.hotkey))];
    }, [source, positions, netuid]);

    // --- Unified display list for BottomSheet ---
    const displayList = useMemo(() => {
        const baseList = source === 'rpc' ? allValidators : positionValidators;
        // Surface the already-locked hotkey for top-ups: inject it when absent so
        // it is always selectable; the sort below pins it first without duplication.
        const list = lockedHotkey && !baseList.includes(lockedHotkey) ? [lockedHotkey, ...baseList] : baseList;
        const sorted = [...list].sort((a, b) => {
            if (lockedHotkey) {
                if (a === lockedHotkey) return -1;
                if (b === lockedHotkey) return 1;
            }
            if (featuredHotkey) {
                if (a === featuredHotkey) return -1;
                if (b === featuredHotkey) return 1;
            }
            if (source === 'rpc') {
                const stakeA = getUserStake(a);
                const stakeB = getUserStake(b);
                if (stakeA > 0 && stakeB === 0) return -1;
                if (stakeA === 0 && stakeB > 0) return 1;
                if (stakeA > 0 && stakeB > 0) return stakeB - stakeA;
                const nameA = getDisplayName(a);
                const nameB = getDisplayName(b);
                if (nameA && !nameB) return -1;
                if (!nameA && nameB) return 1;
                return (nameA || a).localeCompare(nameB || b);
            }
            return getUserStake(b) - getUserStake(a);
        });
        const withoutExcluded = excludeHotkey ? sorted.filter((hk) => hk !== excludeHotkey) : sorted;
        if (!search.trim()) return withoutExcluded;
        const q = search.toLowerCase();
        return withoutExcluded.filter((hk) => {
            const n = getDisplayName(hk);
            return n.toLowerCase().includes(q) || hk.toLowerCase().includes(q);
        });
    }, [
        source,
        allValidators,
        positionValidators,
        namesState,
        externalNames,
        search,
        positions,
        netuid,
        excludeHotkey,
        lockedHotkey,
        featuredHotkey,
    ]);

    // Unified identity block: resolved name on top (truncated), width-aware SS58
    // address below. When no name is known, the address becomes the primary line.
    // Keeps name/address from overlapping the trailing balance.
    const renderIdentity = (addr: string) => {
        const name = addr ? getDisplayName(addr) : '';
        return (
            <div class="u-flex-1 u-min-w-0">
                {name && <div class="u-text-sm u-role-primary truncate">{name}</div>}
                {addr && (
                    <TruncatedAddress
                        address={addr}
                        class={name ? 'u-role-address u-text-xs u-color-3' : 'u-text-sm u-role-primary'}
                    />
                )}
            </div>
        );
    };

    // --- Trigger rendering ---
    const renderTrigger = () => {
        const isDisabled = disabled || netuid === null;

        // Branch 1: locked — static card
        if (locked) {
            return (
                <PickerDisplay surface="card" class={isDisabled ? 'u-opacity-50' : undefined}>
                    {value && <Identicon address={value} size={32} />}
                    {renderIdentity(value)}
                    <div class="u-text-right u-flex u-items-center u-gap-1 u-flex-shrink-0">
                        {userStake > 0 && (
                            <span class="value-amount u-nowrap">
                                {formatAmount(userStake)} {tokenSymbol}
                            </span>
                        )}
                        {value &&
                            getPositionEntry(value) &&
                            isDustPosition(getPositionEntry(value)!, state.minStakeRao) && (
                                <Badge variant="warning">{i18n.t('staking:picker.dust')}</Badge>
                            )}
                    </div>
                </PickerDisplay>
            );
        }

        // Branch 2: allowManualInput + valid value — editable card
        if (allowManualInput && isValidValue) {
            return (
                <>
                    <div data-surface="card" class={`picker-surface${isDisabled ? ' u-opacity-50' : ''}`}>
                        <button
                            type="button"
                            class="u-flex u-items-center u-gap-3 u-flex-1 u-min-w-0 u-cursor-pointer u-text-left"
                            aria-label={i18n.t('staking:picker.clearSelectedValidator')}
                            disabled={isDisabled}
                            onClick={() => onChange('', '')}
                        >
                            <Identicon address={trimmed} size={32} />
                            {renderIdentity(trimmed)}
                        </button>
                        <div class="u-text-right u-flex u-items-center u-gap-1 u-flex-shrink-0">
                            {userStake > 0 && (
                                <span class="value-amount u-nowrap">
                                    {formatAmount(userStake)} {tokenSymbol}
                                </span>
                            )}
                            {value &&
                                getPositionEntry(value) &&
                                isDustPosition(getPositionEntry(value)!, state.minStakeRao) && (
                                    <Badge variant="warning">{i18n.t('staking:picker.dust')}</Badge>
                                )}
                        </div>
                        <button
                            type="button"
                            aria-label={i18n.t('staking:picker.selectValidator')}
                            onClick={(e) => {
                                e.stopPropagation();
                                void handleOpen();
                            }}
                        >
                            <ChevronDownIcon size={16} color="var(--text-3)" />
                        </button>
                    </div>
                </>
            );
        }

        // Branch 3: allowManualInput + invalid/empty — input mode
        if (allowManualInput) {
            return (
                <>
                    <Input
                        placeholder="5..."
                        value={value}
                        onInput={(e: Event) => onChange((e.target as HTMLInputElement).value, '')}
                        inputClass="mono u-text-xs"
                        suffix={
                            <button
                                type="button"
                                aria-label={i18n.t('staking:picker.selectValidator')}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    void handleOpen();
                                }}
                                class="u-flex u-items-center"
                            >
                                <ChevronDownIcon size={16} color="var(--text-3)" />
                            </button>
                        }
                    />
                    {trimmed.length > 0 && <AddressValidationHint valid={false} />}
                </>
            );
        }

        // Branch 4: value set, not allowManualInput — clickable card
        if (value) {
            return (
                <PickerTrigger
                    class={isDisabled ? 'u-opacity-50' : undefined}
                    aria-label={i18n.t('staking:picker.selectValidator')}
                    disabled={isDisabled}
                    onClick={() => void handleOpen()}
                >
                    <Identicon address={value} size={32} />
                    {renderIdentity(value)}
                    <div class="u-text-right u-flex u-items-center u-gap-1 u-flex-shrink-0">
                        {userStake > 0 && (
                            <span class="value-amount u-nowrap">
                                {formatAmount(userStake)} {tokenSymbol}
                            </span>
                        )}
                        {getPositionEntry(value) && isDustPosition(getPositionEntry(value)!, state.minStakeRao) && (
                            <Badge variant="warning">{i18n.t('staking:picker.dust')}</Badge>
                        )}
                    </div>
                    <ChevronDownIcon size={16} color="var(--text-3)" />
                </PickerTrigger>
            );
        }

        // Branch 5: no value, not allowManualInput — placeholder card
        return (
            <PickerTrigger
                class={isDisabled ? 'u-opacity-50' : undefined}
                aria-label={i18n.t('staking:picker.selectValidator')}
                disabled={isDisabled}
                onClick={() => void handleOpen()}
            >
                <div class="u-flex-1 u-min-w-0">
                    <div class="u-text-sm u-color-3">{placeholder}</div>
                </div>
                <ChevronDownIcon size={16} color="var(--text-3)" />
            </PickerTrigger>
        );
    };

    const renderPillTrigger = () => {
        const pillClass = locked
            ? 'validator-pill validator-pill--locked'
            : `validator-pill${nudge ? ' shake validator-pill--nudge' : ''}`;

        if (locked) {
            return (
                <button type="button" data-surface="control" data-interactive="true" class={pillClass} disabled>
                    {value && <Identicon address={value} size={16} />}
                    <span class="validator-pill__name">{displayName}</span>
                </button>
            );
        }

        return (
            <button
                type="button"
                data-surface="control"
                data-interactive="true"
                class={pillClass}
                onClick={() => void handleOpen()}
            >
                {value && <Identicon address={value} size={16} />}
                <span class="validator-pill__name">{displayName}</span>
                <ChevronDownIcon size={10} color="currentColor" />
            </button>
        );
    };

    const customAddressMatch =
        allowManualInput &&
        search.trim().length > 0 &&
        isValidSS58Address(search.trim()) &&
        !displayList.includes(search.trim());

    const renderCustomAddressRow = () =>
        customAddressMatch ? (
            <ListRowButton
                type="button"
                class=" u-w-full u-text-left"
                onClick={() => {
                    onChange(search.trim(), '');
                    setPickerOpen(false);
                    setSearch('');
                }}
            >
                <Identicon address={search.trim()} size={20} />
                <div class="u-flex-1 u-min-w-0">
                    <div class="u-text-sm u-role-primary">
                        {i18n.t('staking:picker.useCustom')} {truncateMiddle(search.trim(), 8, 6)}
                    </div>
                </div>
            </ListRowButton>
        ) : null;

    const renderValidatorRows = () => (
        <div class="list-group token-row-group">
            {renderCustomAddressRow()}
            {displayList.map((hk) => {
                const name = getDisplayName(hk);
                const pos = getPositionEntry(hk);
                const stake = pos?.alphaAmount ?? 0;
                const taoVal = pos?.taoValue ?? null;
                return (
                    <ListRowButton
                        key={hk}
                        type="button"
                        class=" u-w-full u-text-left"
                        onClick={() => {
                            onChange(hk, name);
                            setPickerOpen(false);
                        }}
                    >
                        <Identicon address={hk} size={20} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="u-text-sm u-role-primary">{name || truncateMiddle(hk, 8, 6)}</div>
                            {name && <TruncatedAddress address={hk} class="u-text-xs u-color-3" />}
                        </div>
                        {hk === lockedHotkey && <Badge variant="warning">{i18n.t('common:locked')}</Badge>}
                        {pos && isDustPosition(pos, state.minStakeRao) && (
                            <Badge variant="warning">{i18n.t('staking:picker.dust')}</Badge>
                        )}
                        {read && (
                            <div class="u-text-right">
                                <div class="value-amount u-nowrap">
                                    {formatAmount(stake)} {tokenSymbol}
                                </div>
                                {taoVal !== null && (
                                    <div class="value-amount u-color-3 u-nowrap">
                                        {formatAmount(taoVal)} {ROOT_SUBNET.tokenSymbol}
                                    </div>
                                )}
                                {taoVal === null && <div class="u-text-xs">&nbsp;</div>}
                            </div>
                        )}
                    </ListRowButton>
                );
            })}
            {displayList.length === 0 && !customAddressMatch && (
                <div class="u-text-sm u-color-3 u-text-center u-p-4">{i18n.t('staking:picker.noValidators')}</div>
            )}
        </div>
    );

    const renderPickerContent = () => {
        if (source === 'rpc' ? loading : !read) {
            return (
                <>
                    <div class="center u-p-4">
                        <OrbitSpinner />
                    </div>
                    {customAddressMatch && <div class="list-group">{renderCustomAddressRow()}</div>}
                </>
            );
        }
        if (error && source === 'rpc') {
            return (
                <>
                    <div class="u-text-center u-p-4" role="alert">
                        <div class="u-text-xs u-color-danger u-mb-2">
                            {i18n.t('staking:picker.loadValidatorsFailed')}
                        </div>
                        {onRetry && (
                            <Button variant="secondary" fullWidth onClick={onRetry}>
                                {i18n.t('staking:picker.retry')}
                            </Button>
                        )}
                    </div>
                    {customAddressMatch && <div class="list-group">{renderCustomAddressRow()}</div>}
                </>
            );
        }
        return renderValidatorRows();
    };

    if (variant === 'pill') {
        return (
            <>
                {renderPillTrigger()}
                <BottomSheet
                    open={open}
                    onClose={() => setPickerOpen(false)}
                    title={sheetTitle}
                    footer={
                        <Button variant="secondary" fullWidth onClick={() => setPickerOpen(false)}>
                            {i18n.t('staking:picker.cancel')}
                        </Button>
                    }
                >
                    <div class="u-sheet-sticky-top u-pb-3">
                        <Input
                            aria-label={
                                allowManualInput
                                    ? i18n.t('staking:picker.searchOrPaste')
                                    : i18n.t('staking:picker.searchValidators')
                            }
                            placeholder={
                                allowManualInput
                                    ? i18n.t('staking:picker.searchOrPaste')
                                    : i18n.t('staking:picker.searchValidators')
                            }
                            value={search}
                            onInput={(e: Event) => setSearch((e.target as HTMLInputElement).value)}
                        />
                    </div>

                    {renderPickerContent()}
                </BottomSheet>
            </>
        );
    }

    return (
        <>
            <div>
                <label class="form-label form-label--with-hint">
                    {label}
                    {locked && value && (
                        <Tooltip text={i18n.t('staking:picker.lockBoundTooltip')} position="top">
                            <InfoCircleIcon size={12} color="var(--text-3)" />
                        </Tooltip>
                    )}
                </label>
                {renderTrigger()}
            </div>

            <BottomSheet
                open={open}
                onClose={() => setPickerOpen(false)}
                title={sheetTitle}
                footer={
                    <Button variant="secondary" fullWidth onClick={() => setPickerOpen(false)}>
                        {i18n.t('staking:picker.cancel')}
                    </Button>
                }
            >
                <div class="u-sheet-sticky-top u-pb-3">
                    <Input
                        aria-label={
                            allowManualInput
                                ? i18n.t('staking:picker.searchOrPaste')
                                : i18n.t('staking:picker.searchValidators')
                        }
                        placeholder={i18n.t('staking:picker.searchValidators')}
                        value={search}
                        onInput={(e: Event) => setSearch((e.target as HTMLInputElement).value)}
                    />
                </div>

                {renderPickerContent()}
            </BottomSheet>
        </>
    );
}
