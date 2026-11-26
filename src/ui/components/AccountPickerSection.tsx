/**
 * AccountPickerSection — reusable account picker trigger + BottomSheet.
 *
 * Renders a form-label, an AccountSummaryCard trigger, and a BottomSheet
 * with a sorted list of AccountListItems. Handles open/close state and
 * auto-scrolls to the active account when opened.
 */
import { useState, useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { activeAccount, walletState, selectAccount } from '../lib/store';
import { AccountSummaryCard } from './AccountSummaryCard';
import { AccountListItem } from './ui';
import { BottomSheet } from './BottomSheet';
import type { VaultAccountPublicInfo } from '../../shared/types';

interface AccountPickerSectionProps {
    label: string;
    sheetTitle: string;
    class?: string;
    hideBadges?: boolean;
    renderTrailing?: (account: VaultAccountPublicInfo) => ComponentChildren;
    renderSheetHeader?: () => ComponentChildren;
    filterAccounts?: (account: VaultAccountPublicInfo) => boolean;
    onOpen?: () => void;
}

export function AccountPickerSection({
    label,
    sheetTitle,
    class: cls,
    hideBadges,
    renderTrailing,
    renderSheetHeader,
    filterAccounts,
    onOpen,
}: AccountPickerSectionProps) {
    const account = activeAccount.value;
    const state = walletState.value;
    const accounts = state.accounts;

    const [open, setOpen] = useState(false);
    const activeCardRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (open && activeCardRef.current) {
            requestAnimationFrame(() => {
                activeCardRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            });
        }
    }, [open]);

    if (!account || accounts.length <= 1) return null;

    const handleOpen = () => {
        setOpen(true);
        onOpen?.();
    };

    const sortedAccounts = [...accounts].sort((a, b) => a.label.localeCompare(b.label));
    const visibleAccounts = filterAccounts ? sortedAccounts.filter(filterAccounts) : sortedAccounts;

    return (
        <>
            <div class={cls}>
                <div class="form-label">{label}</div>
                <AccountSummaryCard address={account.address} label={account.label} onClick={handleOpen} showChevron />
            </div>

            <BottomSheet open={open} onClose={() => setOpen(false)} title={sheetTitle}>
                {renderSheetHeader?.()}
                <div class="u-flex-col u-gap-1">
                    {visibleAccounts.map((acc) => {
                        const isSelected = acc.address === account.address;
                        return (
                            <div key={acc.address} ref={isSelected ? activeCardRef : undefined}>
                                <AccountListItem
                                    account={acc}
                                    selected={isSelected}
                                    allAccounts={accounts}
                                    proxyRelationships={state.proxyRelationships}
                                    hideBadges={hideBadges}
                                    trailing={renderTrailing?.(acc)}
                                    onClick={() => {
                                        selectAccount(acc.address);
                                        setOpen(false);
                                    }}
                                />
                            </div>
                        );
                    })}
                </div>
            </BottomSheet>
        </>
    );
}
