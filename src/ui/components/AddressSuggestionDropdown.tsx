/**
 * Lightweight fixed-position account suggestion list for AddressField.
 */
import { createPortal } from 'preact/compat';
import { useTranslation } from '../../i18n/useTranslation';
import type { VaultAccountPublicInfo } from '../../shared/types';
import { Identicon } from './ui';
import { TruncatedAddress } from './TruncatedAddress';
import { MenuItemButton, MenuSurface } from './Menu';

export interface AddressSuggestionPosition {
    top: number;
    left: number;
    width: number;
}

interface AddressSuggestionDropdownProps {
    suggestions: VaultAccountPublicInfo[];
    activeIndex: number;
    position: AddressSuggestionPosition;
    listboxId: string;
    onSelect: (address: string) => void;
}

/** Identicon size aligned with context-menu icon column width. */
const SUGGESTION_IDENTICON_SIZE = 20;

export function AddressSuggestionDropdown({
    suggestions,
    activeIndex,
    position,
    listboxId,
    onSelect,
}: AddressSuggestionDropdownProps) {
    const { t } = useTranslation('common');

    const list = (
        <MenuSurface
            id={listboxId}
            role="listbox"
            aria-label={t('addressMatchingAccounts')}
            class="addr-suggestion-dropdown"
            style={{
                top: `${position.top}px`,
                left: `${position.left}px`,
                width: `${position.width}px`,
            }}
        >
            {suggestions.map((account, index) => {
                const active = index === activeIndex;
                return (
                    <MenuItemButton
                        key={account.address}
                        id={`${listboxId}-opt-${index}`}
                        role="option"
                        tabIndex={-1}
                        selected={active}
                        aria-label={account.label}
                        class="addr-suggestion-dropdown__item"
                        onMouseDown={(e) => {
                            // Keep focus on the combobox input so selection click is not lost to blur.
                            e.preventDefault();
                        }}
                        onClick={() => onSelect(account.address)}
                    >
                        <Identicon address={account.address} size={SUGGESTION_IDENTICON_SIZE} />
                        <div class="addr-suggestion-dropdown__text">
                            <div class="addr-suggestion-dropdown__label">{account.label}</div>
                            <TruncatedAddress address={account.address} class="account-address" />
                        </div>
                    </MenuItemButton>
                );
            })}
        </MenuSurface>
    );

    return typeof document === 'undefined' ? list : createPortal(list, document.body);
}
