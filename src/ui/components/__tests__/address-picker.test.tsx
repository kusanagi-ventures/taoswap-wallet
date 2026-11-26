/**
 * Unit tests for address-pickerx (src/ui/components/__tests__/address-picker.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { isMultisig, KIND } from '../../../shared/types';

vi.mock('../../lib/store', () => {
    const { signal } = require('@preact/signals');
    return {
        walletState: signal({
            accounts: [
                {
                    id: 'acct_alice',
                    label: 'Alice',
                    address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
                {
                    id: 'acct_bob',
                    label: 'Bob',
                    address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: {
                        kind: KIND.multisig,
                        signatories: [
                            '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                            '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy',
                        ],
                        threshold: 2,
                    },
                },
                {
                    id: 'acct_charlie',
                    label: 'Charlie',
                    address: '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy',
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.watch_only },
                },
            ],
            locked: false,
            initialized: true,
            pendingRequests: [],
            authorizedSites: [],
            network: { rpcEndpoint: '' },
        }),
    };
});

vi.mock('../BottomSheet', () => ({
    BottomSheet: ({ open, children, title }: { open: boolean; children: any; title: string }) =>
        open ? (
            <div data-testid="picker-sheet" data-title={title}>
                {children}
            </div>
        ) : null,
}));

import { AddressPickerButton } from '../AddressPickerButton';

afterEach(cleanup);

describe('AddressPickerButton', () => {
    it('opens sheet on click and shows all accounts', () => {
        const onSelect = vi.fn();
        render(<AddressPickerButton onSelect={onSelect} />);

        fireEvent.click(screen.getByLabelText('Select from accounts'));

        expect(screen.getByTestId('picker-sheet')).toBeDefined();
        expect(screen.getByText('Alice')).toBeDefined();
        expect(screen.getByText('Bob')).toBeDefined();
        expect(screen.getByText('Charlie')).toBeDefined();
    });

    it('filters accounts with filter prop', () => {
        const onSelect = vi.fn();
        render(<AddressPickerButton onSelect={onSelect} filter={(acc) => !isMultisig(acc)} />);

        fireEvent.click(screen.getByLabelText('Select from accounts'));

        expect(screen.getByText('Alice')).toBeDefined();
        expect(screen.queryByText('Bob')).toBeNull();
        expect(screen.getByText('Charlie')).toBeDefined();
    });

    it('calls onSelect with address when account is clicked', () => {
        const onSelect = vi.fn();
        render(<AddressPickerButton onSelect={onSelect} />);

        fireEvent.click(screen.getByLabelText('Select from accounts'));
        fireEvent.click(screen.getByText('Alice'));

        expect(onSelect).toHaveBeenCalledWith('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY');
    });

    it('shows empty state when all accounts are filtered out', () => {
        const onSelect = vi.fn();
        render(<AddressPickerButton onSelect={onSelect} filter={() => false} />);

        fireEvent.click(screen.getByLabelText('Select from accounts'));

        expect(screen.getByText('No accounts available')).toBeDefined();
    });

    it('sorts accounts alphabetically by name', () => {
        const onSelect = vi.fn();
        render(<AddressPickerButton onSelect={onSelect} />);

        fireEvent.click(screen.getByLabelText('Select from accounts'));

        const sheet = screen.getByTestId('picker-sheet');
        const names = Array.from(sheet.querySelectorAll('.account-label')).map((el) => el.textContent);
        expect(names[0]).toBe('Alice');
        expect(names[1]).toBe('Bob');
        expect(names[2]).toBe('Charlie');
    });

    it('does not open when disabled', () => {
        const onSelect = vi.fn();
        render(<AddressPickerButton onSelect={onSelect} disabled />);

        fireEvent.click(screen.getByLabelText('Select from accounts'));

        expect(screen.queryByTestId('picker-sheet')).toBeNull();
    });
});
