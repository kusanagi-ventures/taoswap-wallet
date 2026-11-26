/**
 * Unit tests for ledger-choose-account-rowx (src/ui/popup/components/__tests__/ledger-choose-account-row.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { LedgerChooseAccountRow } from '../LedgerChooseAccountRow';
import type { LedgerAccountCandidate } from '../../../../shared/types';

const baseAccount = (over: Partial<LedgerAccountCandidate> = {}): LedgerAccountCandidate => ({
    address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    publicKeyHex: '0x00',
    derivationPath: "m/44'/354'/0'/0'/0'",
    accountIndex: 0,
    addressOffset: 0,
    exists: false,
    watchOnly: false,
    ...over,
});

describe('LedgerChooseAccountRow', () => {
    afterEach(cleanup);

    it('toggles selection when clicking the row body for a new account', () => {
        const onToggle = vi.fn();
        render(
            <LedgerChooseAccountRow
                account={baseAccount()}
                label="Ledger 0"
                isSelected={false}
                isEditing={false}
                editValue=""
                onEditValue={() => {}}
                onSaveRename={() => {}}
                onCancelRename={() => {}}
                onStartRename={() => {}}
                onToggleSelect={onToggle}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: /Select account Ledger 0/i }));
        expect(onToggle).toHaveBeenCalledTimes(1);
    });

    it('does not toggle when clicking the row body for an already-added account', () => {
        const onToggle = vi.fn();
        render(
            <LedgerChooseAccountRow
                account={baseAccount({ exists: true })}
                label="Ledger 0"
                isSelected={false}
                isEditing={false}
                editValue=""
                onEditValue={() => {}}
                onSaveRename={() => {}}
                onCancelRename={() => {}}
                onStartRename={() => {}}
                onToggleSelect={onToggle}
            />,
        );

        fireEvent.click(screen.getByText('Ledger 0'));
        expect(onToggle).not.toHaveBeenCalled();
    });

    it('shows Added badge in the actions column when account exists', () => {
        render(
            <LedgerChooseAccountRow
                account={baseAccount({ exists: true })}
                label="Ledger 0"
                isSelected={false}
                isEditing={false}
                editValue=""
                onEditValue={() => {}}
                onSaveRename={() => {}}
                onCancelRename={() => {}}
                onStartRename={() => {}}
                onToggleSelect={() => {}}
            />,
        );

        const added = screen.getByText('Added');
        const copy = screen.getByRole('button', { name: /Copy address/i });
        expect(added.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('renders BalanceSpinner when balanceLoading is true and no balance data', () => {
        render(
            <LedgerChooseAccountRow
                account={baseAccount()}
                label="Ledger 0"
                isSelected={false}
                isEditing={false}
                editValue=""
                onEditValue={() => {}}
                onSaveRename={() => {}}
                onCancelRename={() => {}}
                onStartRename={() => {}}
                onToggleSelect={() => {}}
                balanceLoading={true}
            />,
        );

        expect(screen.getByLabelText('Loading balance')).toBeTruthy();
    });

    it('renders formatted balance and stake when balance data is provided', () => {
        render(
            <LedgerChooseAccountRow
                account={baseAccount()}
                label="Ledger 0"
                isSelected={false}
                isEditing={false}
                editValue=""
                onEditValue={() => {}}
                onSaveRename={() => {}}
                onCancelRename={() => {}}
                onStartRename={() => {}}
                onToggleSelect={() => {}}
                balance={{ available: 123.4567, staked: 45.6789 }}
            />,
        );

        expect(screen.getByText(/123\.4567/)).toBeTruthy();
        expect(screen.getByText(/45\.6789/)).toBeTruthy();
    });

    it('renders nothing for balance area when no balance props are provided', () => {
        const { container } = render(
            <LedgerChooseAccountRow
                account={baseAccount()}
                label="Ledger 0"
                isSelected={false}
                isEditing={false}
                editValue=""
                onEditValue={() => {}}
                onSaveRename={() => {}}
                onCancelRename={() => {}}
                onStartRename={() => {}}
                onToggleSelect={() => {}}
            />,
        );

        expect(container.querySelector('.balance-dots')).toBeNull();
        expect(screen.queryByText('Balance:')).toBeNull();
        expect(screen.queryByText('Stake:')).toBeNull();
    });
});
