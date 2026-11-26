// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KIND, type VaultAccountPublicInfo } from '../../../shared/types';
import { RenameInput } from '../RenameInput';
import { AccountListItem, CopyButton } from '../ui';

afterEach(cleanup);

const LEDGER_ACCOUNT: VaultAccountPublicInfo = {
    id: 'ledger-account',
    label: 'Ledger account',
    address: '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: {
        kind: KIND.ledger,
        publicKeyHex: '0x00',
        derivationPath: "m/44'/354'/0'/0'/0'",
        ledgerAccountIndex: 0,
        ledgerAddressOffset: 0,
    },
};

function renderCompoundAccount(overrides: { disabled?: boolean } = {}) {
    const onPrimary = vi.fn();
    const onBadge = vi.fn();
    const onCopied = vi.fn();
    const onTrailing = vi.fn();

    Object.defineProperty(window.navigator, 'clipboard', {
        value: { writeText: vi.fn(async () => undefined) },
        configurable: true,
    });

    const view = render(
        <AccountListItem
            account={LEDGER_ACCOUNT}
            ariaLabel={overrides.disabled ? 'Unavailable Ledger account' : 'Select Ledger account'}
            onClick={onPrimary}
            selected={!overrides.disabled}
            disabled={overrides.disabled}
            badgeClickable
            badgeHandlers={{ onLedgerClick: onBadge }}
            trailing={
                <>
                    <CopyButton text={LEDGER_ACCOUNT.address} ariaLabel="Copy account address" onCopied={onCopied} />
                    <button type="button" aria-label="Open account actions" onClick={onTrailing} />
                </>
            }
        />,
    );

    return { ...view, onPrimary, onBadge, onCopied, onTrailing };
}

describe('AccountListItem', () => {
    it('renders primary, badge, copy, and trailing actions as independent sibling controls', () => {
        const { container } = renderCompoundAccount();

        const row = container.querySelector<HTMLElement>('[data-list-row="true"]');
        const primary = screen.getByRole('button', { name: 'Select Ledger account' });
        const badge = screen.getByRole('button', { name: /LEDGER/ });
        const copy = screen.getByRole('button', { name: 'Copy account address' });
        const trailing = screen.getByRole('button', { name: 'Open account actions' });

        expect(row).not.toBeNull();
        const boundary = row!;
        expect(boundary.getAttribute('data-interactive')).toBe('false');
        expect(boundary.getAttribute('role')).toBeNull();
        expect(boundary.getAttribute('tabindex')).toBeNull();

        const controls = [primary, badge, copy, trailing];
        for (const control of controls) {
            expect(control.tagName).toBe('BUTTON');
            expect(boundary.contains(control)).toBe(true);
            for (const otherControl of controls) {
                if (control === otherControl) continue;
                expect(control.contains(otherControl)).toBe(false);
            }
        }
    });

    it('isolates primary, badge, copy, and trailing callbacks', async () => {
        const { onPrimary, onBadge, onCopied, onTrailing } = renderCompoundAccount();
        const primary = screen.getByRole('button', { name: 'Select Ledger account' });
        const expectCallbackCounts = (expected: [number, number, number, number]) => {
            expect([
                onPrimary.mock.calls.length,
                onBadge.mock.calls.length,
                onCopied.mock.calls.length,
                onTrailing.mock.calls.length,
            ]).toEqual(expected);
        };

        fireEvent.click(screen.getByRole('button', { name: /LEDGER/ }));
        expectCallbackCounts([0, 1, 0, 0]);

        fireEvent.click(screen.getByRole('button', { name: 'Copy account address' }));
        await waitFor(() => expect(onCopied).toHaveBeenCalledOnce());
        expectCallbackCounts([0, 1, 1, 0]);

        fireEvent.click(screen.getByRole('button', { name: 'Open account actions' }));
        expectCallbackCounts([0, 1, 1, 1]);

        fireEvent.click(primary);
        expectCallbackCounts([1, 1, 1, 1]);
    });

    it('exposes selected and disabled state through ARIA on the primary control', () => {
        const selectedView = renderCompoundAccount();
        const selectedPrimary = screen.getByRole('button', { name: 'Select Ledger account' });

        expect(selectedPrimary.tagName).toBe('BUTTON');
        expect(selectedPrimary.getAttribute('aria-pressed')).toBe('true');
        expect(selectedPrimary.getAttribute('aria-disabled')).toBeNull();

        selectedView.unmount();
        const { onPrimary } = renderCompoundAccount({ disabled: true });
        const disabledPrimary = screen.getByRole('button', { name: 'Unavailable Ledger account' });

        expect(disabledPrimary.tagName).toBe('BUTTON');
        expect(disabledPrimary.getAttribute('aria-pressed')).toBe('false');
        expect(disabledPrimary.getAttribute('aria-disabled')).toBe('true');

        fireEvent.click(disabledPrimary);
        expect(onPrimary).not.toHaveBeenCalled();
    });

    it('renders read-only account summaries without a selectable button', () => {
        const { container } = render(<AccountListItem account={LEDGER_ACCOUNT} selected />);

        expect(screen.queryByRole('button', { name: 'Select Ledger account' })).toBeNull();
        expect(container.querySelector('.account-list-item__main')?.tagName).toBe('DIV');
    });

    it('keeps a selection indicator inside the primary action', () => {
        const onPrimary = vi.fn();
        const { container } = render(
            <AccountListItem
                account={LEDGER_ACCOUNT}
                ariaLabel="Select Ledger account"
                onClick={onPrimary}
                showSelectionIndicator
            />,
        );

        const primary = screen.getByRole('button', { name: 'Select Ledger account' });
        const indicator = container.querySelector<HTMLElement>('.select-checkbox');
        expect(indicator).not.toBeNull();
        expect(primary.contains(indicator)).toBe(true);

        fireEvent.click(indicator!);
        expect(onPrimary).toHaveBeenCalledOnce();
    });

    it('renders the real rename input outside selection controls while editing', () => {
        const onPrimary = vi.fn();
        const onSave = vi.fn();
        const onTrailing = vi.fn();
        render(
            <AccountListItem
                account={LEDGER_ACCOUNT}
                ariaLabel="Select Ledger account"
                onClick={onPrimary}
                editing
                nameContent={
                    <RenameInput
                        value="Renaming Ledger account"
                        onInput={vi.fn()}
                        onSave={onSave}
                        onCancel={vi.fn()}
                        autoFocus={false}
                    />
                }
                trailing={<button type="button" aria-label="Open editing actions" onClick={onTrailing} />}
            />,
        );

        const input = screen.getByRole('textbox');
        const trailing = screen.getByRole('button', { name: 'Open editing actions' });

        input.focus();
        expect(document.activeElement).toBe(input);
        expect(input.closest('button')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Select Ledger account' })).toBeNull();

        fireEvent.click(input);
        expect(onPrimary).not.toHaveBeenCalled();

        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onSave).toHaveBeenCalledOnce();
        expect(onPrimary).not.toHaveBeenCalled();

        fireEvent.click(trailing);
        expect(onTrailing).toHaveBeenCalledOnce();
        expect(onPrimary).not.toHaveBeenCalled();
    });

    it('selects the account when a badge without a handler of its own is clicked', () => {
        const onPrimary = vi.fn();
        const watchOnly: VaultAccountPublicInfo = {
            ...LEDGER_ACCOUNT,
            id: 'watch-account',
            label: 'Watched account',
            signer: { kind: KIND.watch_only },
        };
        render(
            <AccountListItem
                account={watchOnly}
                ariaLabel="Select Watched account"
                onClick={onPrimary}
                badgeClickable
            />,
        );

        const badge = screen.getByText('WATCH').closest('.badge-block') as HTMLElement;
        expect(badge.tagName).toBe('DIV');

        fireEvent.click(badge);

        expect(onPrimary).toHaveBeenCalledOnce();
    });

    it('leaves a disabled row inert when its handler-less badge is clicked', () => {
        const onPrimary = vi.fn();
        const watchOnly: VaultAccountPublicInfo = {
            ...LEDGER_ACCOUNT,
            id: 'watch-account',
            label: 'Watched account',
            signer: { kind: KIND.watch_only },
        };
        render(
            <AccountListItem
                account={watchOnly}
                ariaLabel="Unavailable Watched account"
                onClick={onPrimary}
                disabled
                badgeClickable
            />,
        );

        fireEvent.click(screen.getByText('WATCH').closest('.badge-block') as HTMLElement);

        expect(onPrimary).not.toHaveBeenCalled();
    });
});
