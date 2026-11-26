import { i18n } from '../../i18n';
import { findAccountByAddress } from '../../shared/identity';
import { decodeReceivingAddress, CRYPTO_PROFILES, isCryptoProfile } from '../../platform/subtensor-crypto';
import { encodeAddress } from '@polkadot/util-crypto';
import { BITTENSOR_SS58_PREFIX } from '../../shared/constants';
/**
 * Reusable popup/approval UI: AddressField.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren, JSX } from 'preact';
import { sendMessage } from '../lib/api';
import { walletState } from '../lib/store';
import { compareAccountsByLabel } from '../lib/account-order';
import { isValidSS58Address } from '../../shared/utils';
import { truncateMiddle, formatAmount } from '../lib/format';
import { catchDebug } from '../../shared/logger';
import { Input, Identicon, AddressValidationHint } from './ui';
import { TruncatedAddress } from './TruncatedAddress';
import { AddressPickerButton } from './AddressPickerButton';
import { AddressSuggestionDropdown, type AddressSuggestionPosition } from './AddressSuggestionDropdown';
import { BalanceSpinner } from './BalanceSpinner';
import { PickerDisplay } from './SurfaceButton';
import type { VaultAccountPublicInfo } from '../../shared/types';

interface AddressFieldProps {
    allowReceivingAddress?: boolean;
    label?: string;
    value: string;
    onInput: (address: string) => void;
    onReset?: () => void;
    placeholder?: string;
    showBalance?: boolean;
    onBalanceChange?: (rao: string | null) => void;
    pickerFilter?: (account: VaultAccountPublicInfo) => boolean;
    pickerTitle?: string;
    error?: string;
    badge?: ComponentChildren;
    embedded?: boolean;
    hidePicker?: boolean;
    children?: ComponentChildren;
}

/** Stable empty list — never use inline `[]` in render/deps paths. */
const EMPTY_ADDRESS_SUGGESTIONS: VaultAccountPublicInfo[] = [];

/** Gap between the field and the suggestion list; mirrors --sp-1. */
const ADDRESS_SUGGESTION_GAP_PX = 4;

function areSuggestionPositionsEqual(a: AddressSuggestionPosition, b: AddressSuggestionPosition): boolean {
    return a.top === b.top && a.left === b.left && a.width === b.width;
}

/**
 * Pure suggestion filter for AddressField.
 * Applies picker scoping first, then label/address substring match, then label sort.
 */
export function filterAddressSuggestions(
    accounts: VaultAccountPublicInfo[],
    query: string,
    options: {
        hidePicker?: boolean;
        showCard?: boolean;
        pickerFilter?: (account: VaultAccountPublicInfo) => boolean;
    } = {},
): VaultAccountPublicInfo[] {
    const { hidePicker = false, showCard = false, pickerFilter } = options;
    const trimmed = query.trim();
    if (hidePicker || showCard || trimmed.length === 0) {
        return EMPTY_ADDRESS_SUGGESTIONS;
    }
    const scoped = pickerFilter ? accounts.filter(pickerFilter) : accounts;
    const needle = trimmed.toLowerCase();
    return scoped
        .filter(
            (account) => account.label.toLowerCase().includes(needle) || account.address.toLowerCase().includes(needle),
        )
        .sort(compareAccountsByLabel);
}

export function AddressField({
    allowReceivingAddress = false,
    label,
    value,
    onInput,
    onReset,
    placeholder = '5...',
    showBalance = false,
    onBalanceChange,
    pickerFilter,
    pickerTitle,
    error,
    badge,
    embedded = false,
    hidePicker = false,
    children,
}: AddressFieldProps) {
    const selectionVersion = useRef(0);
    const [selectionError, setSelectionError] = useState(false);
    useEffect(
        () => () => {
            selectionVersion.current++;
        },
        [],
    );
    const setAddress = (address: string) => {
        selectionVersion.current++;
        setSelectionError(false);
        onInput(address);
    };
    const inputId = useId();
    const dropdownId = useId();
    const trimmed = value.trim();
    const [decodedReceiver, setDecodedReceiver] = useState<{ input: string; address: string } | null>(null);
    useEffect(() => {
        let cancelled = false;
        setDecodedReceiver(null);
        if (allowReceivingAddress && trimmed.startsWith('tao_')) {
            void decodeReceivingAddress(trimmed)
                .then((receiver) => {
                    if (!cancelled)
                        setDecodedReceiver({
                            input: trimmed,
                            address: encodeAddress(receiver.accountId, BITTENSOR_SS58_PREFIX),
                        });
                })
                .catch(catchDebug('[AddressField]', 'Invalid receiving descriptor'));
        }
        return () => {
            cancelled = true;
        };
    }, [trimmed, allowReceivingAddress]);
    const resolvedAddress =
        allowReceivingAddress && decodedReceiver?.input === trimmed ? decodedReceiver.address : trimmed;
    const isValid = isValidSS58Address(resolvedAddress);
    const showCard = isValid && !error;

    const accounts = walletState.value.accounts;
    const matchedAccount = showCard ? accounts.find((a) => a.address === resolvedAddress) : null;

    const [balanceRao, setBalanceRao] = useState<string | null>(null);
    const balanceCallbackRef = useRef(onBalanceChange);
    balanceCallbackRef.current = onBalanceChange;

    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);
    const [dropdownPos, setDropdownPos] = useState<AddressSuggestionPosition | null>(null);
    const wrapperRef = useRef<HTMLDivElement>(null);

    const suggestions = filterAddressSuggestions(accounts, value, {
        hidePicker,
        showCard,
        pickerFilter,
    });
    const showDropdown = open && suggestions.length > 0;

    useEffect(() => {
        if (!showCard || !showBalance) {
            setBalanceRao(null);
            balanceCallbackRef.current?.(null);
            return;
        }
        setBalanceRao(null);
        balanceCallbackRef.current?.(null);
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [resolvedAddress] })
            .then((r) => {
                if (cancelled) return;
                const val = String(r[resolvedAddress] ?? '0');
                setBalanceRao(val);
                balanceCallbackRef.current?.(val);
            })
            .catch(
                catchDebug('[AddressField]', 'get_account_balances failed', () => {
                    if (!cancelled) {
                        setBalanceRao(null);
                        balanceCallbackRef.current?.(null);
                    }
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [resolvedAddress, showCard, showBalance]);

    useLayoutEffect(() => {
        if (!showDropdown || !wrapperRef.current) {
            setDropdownPos((current) => (current === null ? current : null));
            return;
        }
        const rect = wrapperRef.current.getBoundingClientRect();
        const next: AddressSuggestionPosition = {
            top: rect.bottom + ADDRESS_SUGGESTION_GAP_PX,
            left: rect.left,
            width: rect.width,
        };
        setDropdownPos((current) => (current && areSuggestionPositionsEqual(current, next) ? current : next));
    }, [showDropdown, suggestions.length, trimmed]);

    useEffect(() => {
        if (!showDropdown) return;
        const close = () => setOpen(false);
        const isInsideListbox = (target: EventTarget | null): boolean => {
            const listbox = document.getElementById(dropdownId);
            return Boolean(listbox && target instanceof Node && (target === listbox || listbox.contains(target)));
        };
        const onScroll = (event: Event) => {
            // Keep the list open when the user scrolls inside the portaled suggestions.
            if (isInsideListbox(event.target)) return;
            setOpen(false);
        };
        const onPointerDown = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) {
                setOpen(false);
                return;
            }
            if (wrapperRef.current?.contains(target)) return;
            if (isInsideListbox(target)) return;
            setOpen(false);
        };
        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', close);
        document.addEventListener('pointerdown', onPointerDown, true);
        return () => {
            window.removeEventListener('scroll', onScroll, true);
            window.removeEventListener('resize', close);
            document.removeEventListener('pointerdown', onPointerDown, true);
        };
    }, [showDropdown, dropdownId]);

    useEffect(() => {
        setActiveIndex((index) => (index === -1 ? index : -1));
    }, [trimmed]);

    useEffect(() => {
        setActiveIndex((index) => {
            if (index < 0) return index;
            if (suggestions.length === 0) return -1;
            const clamped = Math.min(index, suggestions.length - 1);
            return clamped === index ? index : clamped;
        });
    }, [suggestions.length]);

    const handleCardClick = () => {
        setAddress('');
        onReset?.();
    };

    const handleSelectSuggestion = (address: string) => {
        setOpen(false);
        const account = findAccountByAddress(accounts, address);
        if (
            !allowReceivingAddress ||
            !account ||
            !isCryptoProfile(account.cryptoType) ||
            CRYPTO_PROFILES[account.cryptoType].mode !== 'rotating'
        ) {
            setAddress(address);
            return;
        }
        setAddress('');
        const version = selectionVersion.current;
        void sendMessage('get_receiving_address', { address: account.address })
            .then((receiver) => {
                if (version === selectionVersion.current) setAddress(receiver);
            })
            .catch(
                catchDebug('[AddressField]', 'Receiving address lookup failed', () => {
                    if (version === selectionVersion.current) setSelectionError(true);
                }),
            );
    };

    const handleKeyDown = (e: JSX.TargetedKeyboardEvent<HTMLInputElement>) => {
        if (!showDropdown) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((index) => Math.min(index + 1, suggestions.length - 1));
            return;
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((index) => Math.max(index - 1, 0));
            return;
        }
        if (e.key === 'Enter') {
            const selected = suggestions[activeIndex];
            if (!selected) return;
            e.preventDefault();
            handleSelectSuggestion(selected.address);
            return;
        }
        if (e.key === 'Escape') {
            setOpen(false);
        }
    };

    const handleFocusOut = (e: JSX.TargetedFocusEvent<HTMLDivElement>) => {
        const next = e.relatedTarget;
        if (next instanceof Node) {
            if (wrapperRef.current?.contains(next)) return;
            const listbox = document.getElementById(dropdownId);
            if (listbox?.contains(next)) return;
        }
        setOpen(false);
    };

    const suggestionDropdown =
        showDropdown && dropdownPos ? (
            <AddressSuggestionDropdown
                suggestions={suggestions}
                activeIndex={activeIndex}
                position={dropdownPos}
                listboxId={dropdownId}
                onSelect={handleSelectSuggestion}
            />
        ) : null;

    const pickerEl = hidePicker ? null : pickerFilter ? (
        <AddressPickerButton onSelect={handleSelectSuggestion} filter={pickerFilter} title={pickerTitle} />
    ) : (
        <AddressPickerButton onSelect={handleSelectSuggestion} title={pickerTitle} />
    );

    const labelContent = matchedAccount ? matchedAccount.label : truncateMiddle(trimmed, 10, 8);

    const balanceEl = showBalance && (
        <div class="font-medium u-color-2 u-text-sm u-nowrap u-flex u-items-center">
            {balanceRao !== null ? (
                `${formatAmount(Number(BigInt(balanceRao)) / 1_000_000_000)} TAO`
            ) : (
                <>
                    <BalanceSpinner /> TAO
                </>
            )}
        </div>
    );

    const comboboxAria = {
        role: 'combobox' as const,
        'aria-expanded': showDropdown,
        'aria-haspopup': 'listbox' as const,
        'aria-autocomplete': 'list' as const,
        'aria-controls': dropdownId,
        'aria-activedescendant': activeIndex >= 0 ? `${dropdownId}-opt-${activeIndex}` : undefined,
    };

    if (embedded) {
        if (showCard) {
            return (
                <div class="u-flex u-flex-1 u-min-w-0 u-items-center u-gap-3">
                    <button
                        type="button"
                        class="u-flex u-flex-1 u-min-w-0 u-items-center u-gap-3 u-cursor-pointer u-text-left u-p-0"
                        aria-label={`Clear ${label ?? 'address'}`}
                        onClick={handleCardClick}
                    >
                        <Identicon address={resolvedAddress} size={24} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label truncate u-text-xs u-color-accent u-role-medium">
                                {badge ? (
                                    <span class="u-flex u-items-center u-gap-1">
                                        {labelContent} {badge}
                                    </span>
                                ) : (
                                    labelContent
                                )}
                            </div>
                            <TruncatedAddress address={trimmed} class="account-address" />
                        </div>
                        {balanceEl}
                    </button>
                    {pickerEl}
                </div>
            );
        }
        return (
            <div ref={wrapperRef} class="u-flex u-flex-1 u-min-w-0 u-items-center u-gap-3" onFocusOut={handleFocusOut}>
                <div class="u-flex-1 u-min-w-0">
                    <input
                        id={inputId}
                        value={value}
                        placeholder={placeholder}
                        class="msig-signatory-input"
                        {...comboboxAria}
                        onInput={(e) => {
                            setAddress((e.target as HTMLInputElement).value);
                            setOpen(true);
                        }}
                        onFocus={() => setOpen(true)}
                        onKeyDown={handleKeyDown}
                    />
                </div>
                {pickerEl}
                {suggestionDropdown}
            </div>
        );
    }

    if (showCard) {
        return (
            <div>
                {label && <label class="form-label">{label}</label>}
                <PickerDisplay surface="control">
                    <button
                        type="button"
                        class="u-flex u-flex-1 u-min-w-0 u-items-center u-gap-3 u-text-left u-p-0"
                        aria-label={`Clear ${label ?? 'address'}`}
                        onClick={handleCardClick}
                    >
                        <Identicon address={resolvedAddress} size={28} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label truncate">
                                {badge ? (
                                    <span class="u-flex u-items-center u-gap-1">
                                        {labelContent} {badge}
                                    </span>
                                ) : (
                                    labelContent
                                )}
                            </div>
                            <TruncatedAddress address={trimmed} class="account-address" />
                        </div>
                        {balanceEl}
                    </button>
                    {pickerEl}
                </PickerDisplay>
                {children}
            </div>
        );
    }

    return (
        <div>
            {label && (
                <label htmlFor={inputId} class="form-label">
                    {label}
                </label>
            )}
            <div ref={wrapperRef} onFocusOut={handleFocusOut}>
                <Input
                    id={inputId}
                    placeholder={placeholder}
                    value={value}
                    inputClass="mono u-text-xs"
                    suffix={pickerEl}
                    {...comboboxAria}
                    onInput={(e) => {
                        setAddress((e.target as HTMLInputElement).value);
                        setOpen(true);
                    }}
                    onFocus={() => setOpen(true)}
                    onKeyDown={handleKeyDown}
                />
            </div>
            {selectionError && (
                <AddressValidationHint valid={false} invalidText={i18n.t('accounts:recovery.invalid')} />
            )}
            {trimmed.length > 0 &&
                (error ? (
                    <AddressValidationHint valid={false} invalidText={error} />
                ) : (
                    <AddressValidationHint valid={false} />
                ))}
            {children}
            {suggestionDropdown}
        </div>
    );
}
