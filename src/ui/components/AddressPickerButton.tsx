/**
 * Reusable popup/approval UI: AddressPickerButton.
 */
import { useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { walletState } from '../lib/store';
import { sortAccountsByLabel } from '../lib/account-order';
import { BottomSheet } from './BottomSheet';
import { AccountListItem, Tooltip } from './ui';
import { AccountsIcon } from './icons';
import { useTranslation } from '../../i18n/useTranslation';
import type { VaultAccountPublicInfo } from '../../shared/types';

interface AddressPickerButtonProps {
    onSelect: (address: string) => void;
    filter?: (account: VaultAccountPublicInfo) => boolean;
    disabled?: boolean;
    title?: string;
}

export function AddressPickerButton({ onSelect, filter, disabled, title }: AddressPickerButtonProps) {
    const { t } = useTranslation('common');
    const resolvedTitle = title ?? t('selectAccountSheetTitle');
    const [open, setOpen] = useState(false);

    const accounts = walletState.value.accounts;
    const filtered = filter ? accounts.filter(filter) : accounts;
    const sorted = sortAccountsByLabel(filtered);

    const handleClick = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        if (!disabled) setOpen(true);
    };

    const handleSelect = (address: string) => {
        onSelect(address);
        setOpen(false);
    };

    const sheet = (
        <BottomSheet open={open} onClose={() => setOpen(false)} title={resolvedTitle}>
            {sorted.length === 0 ? (
                <div class="u-p-4 u-text-center u-color-3 u-text-sm">{t('noAccountsAvailable')}</div>
            ) : (
                <div class="u-flex-col u-gap-2">
                    {sorted.map((acc) => (
                        <AccountListItem
                            key={acc.address}
                            account={acc}
                            proxyRelationships={walletState.value.proxyRelationships}
                            onClick={() => handleSelect(acc.address)}
                        />
                    ))}
                </div>
            )}
        </BottomSheet>
    );

    return (
        <>
            <Tooltip text={t('selectFromAccounts')} position="bottom">
                <button
                    type="button"
                    onClick={handleClick}
                    aria-label={t('selectFromAccounts')}
                    class={`account-action-btn u-color-3 ${disabled ? '' : 'u-cursor-pointer'}`}
                    disabled={disabled}
                    style={{ cursor: disabled ? 'not-allowed' : undefined, opacity: disabled ? 0.4 : 1 }}
                >
                    <AccountsIcon size={16} color="currentColor" />
                </button>
            </Tooltip>
            {createPortal(sheet, document.body)}
        </>
    );
}
