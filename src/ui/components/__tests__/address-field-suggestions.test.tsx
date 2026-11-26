/**
 * Unit tests for AddressField suggestion dropdown.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});

import { useState } from 'preact/hooks';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { isMultisig, KIND, type VaultAccountPublicInfo } from '../../../shared/types';
import { AddressField, filterAddressSuggestions } from '../AddressField';

const ALICE: VaultAccountPublicInfo = {
    id: 'acct_alice',
    label: 'Alice',
    address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};
const BOB: VaultAccountPublicInfo = {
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
};
const CHARLIE: VaultAccountPublicInfo = {
    id: 'acct_charlie',
    label: 'Charlie',
    address: '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.watch_only },
};
const ACCOUNTS = [ALICE, BOB, CHARLIE];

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
                    signer: { kind: 'software' },
                },
                {
                    id: 'acct_bob',
                    label: 'Bob',
                    address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: {
                        kind: 'multisig',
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
                    signer: { kind: 'watch_only' },
                },
            ],
            locked: false,
            initialized: true,
            pendingRequests: [],
            authorizedSites: [],
            network: { rpcEndpoint: '' },
            proxyRelationships: [],
        }),
    };
});

vi.mock('../BottomSheet', () => ({
    BottomSheet: ({ open, children }: { open: boolean; children: preact.ComponentChildren }) =>
        open ? <div data-testid="picker-sheet">{children}</div> : null,
}));

vi.mock('../../lib/api', () => ({
    sendMessage: vi.fn(),
}));

function makeRect(overrides: Partial<DOMRect> = {}): DOMRect {
    return {
        top: 100,
        bottom: 140,
        left: 50,
        right: 350,
        width: 300,
        height: 40,
        x: 50,
        y: 100,
        toJSON: () => ({}),
        ...overrides,
    } as DOMRect;
}

function ControlledAddressField(
    props: Omit<Parameters<typeof AddressField>[0], 'value' | 'onInput'> & {
        initial?: string;
        onInputSpy?: (address: string) => void;
    },
) {
    const { initial = '', onInputSpy, ...rest } = props;
    const [value, setValue] = useState(initial);
    return (
        <AddressField
            {...rest}
            value={value}
            onInput={(addr) => {
                setValue(addr);
                onInputSpy?.(addr);
            }}
        />
    );
}

afterEach(cleanup);
afterEach(() => vi.restoreAllMocks());

beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(makeRect());
});

describe('filterAddressSuggestions', () => {
    it('returns empty for blank query', () => {
        expect(filterAddressSuggestions(ACCOUNTS, '')).toEqual([]);
        expect(filterAddressSuggestions(ACCOUNTS, '   ')).toBe(filterAddressSuggestions(ACCOUNTS, ''));
    });

    it('returns empty when showCard is true', () => {
        expect(filterAddressSuggestions(ACCOUNTS, 'Al', { showCard: true })).toEqual([]);
    });

    it('returns empty when hidePicker is true', () => {
        expect(filterAddressSuggestions(ACCOUNTS, 'Al', { hidePicker: true })).toEqual([]);
    });

    it('matches by label (case-insensitive)', () => {
        const result = filterAddressSuggestions(ACCOUNTS, 'al');
        expect(result.map((a) => a.label)).toEqual(['Alice']);
    });

    it('matches by address prefix', () => {
        const result = filterAddressSuggestions(ACCOUNTS, '5Grw');
        expect(result.map((a) => a.label)).toEqual(['Alice']);
    });

    it('applies pickerFilter before query match', () => {
        const result = filterAddressSuggestions(ACCOUNTS, '5', { pickerFilter: isMultisig });
        expect(result.map((a) => a.label)).toEqual(['Bob']);
    });

    it('sorts matches alphabetically by label', () => {
        const result = filterAddressSuggestions(ACCOUNTS, '5');
        expect(result.map((a) => a.label)).toEqual(['Alice', 'Bob', 'Charlie']);
    });
});

describe('AddressField suggestion dropdown', () => {
    it('associates the visible label with the address combobox', () => {
        render(<ControlledAddressField label="Destination account" />);
        expect(screen.getByLabelText('Destination account')).toBe(screen.getByRole('combobox'));
    });

    it('does not show dropdown when the field is empty', () => {
        render(<ControlledAddressField />);
        fireEvent.focus(screen.getByPlaceholderText('5...'));
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('does not show dropdown when a full valid SS58 is entered', () => {
        render(<ControlledAddressField initial={ALICE.address} />);
        expect(screen.queryByRole('listbox')).toBeNull();
        expect(screen.getByText('Alice')).toBeDefined();
    });

    it('shows matching accounts by label while typing', () => {
        render(<ControlledAddressField />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: 'Al' } });
        expect(screen.getByRole('listbox')).toBeDefined();
        expect(screen.getByText('Alice')).toBeDefined();
        expect(screen.queryByText('Bob')).toBeNull();
    });

    it('shows matching accounts by address prefix while typing', () => {
        render(<ControlledAddressField />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: '5Grw' } });
        expect(screen.getByRole('listbox')).toBeDefined();
        expect(screen.getByText('Alice')).toBeDefined();
    });

    it('applies pickerFilter to suggestions', () => {
        render(<ControlledAddressField pickerFilter={isMultisig} />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: '5' } });
        expect(screen.getByText('Bob')).toBeDefined();
        expect(screen.queryByText('Alice')).toBeNull();
        expect(screen.queryByText('Charlie')).toBeNull();
    });

    it('does not show suggestions when hidePicker is set', () => {
        render(<ControlledAddressField hidePicker />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: 'Al' } });
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('selects a suggestion on click and closes the dropdown', () => {
        const onInputSpy = vi.fn();
        render(<ControlledAddressField onInputSpy={onInputSpy} />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: 'Al' } });
        fireEvent.mouseDown(screen.getByRole('option', { name: /Alice/i }));
        fireEvent.click(screen.getByRole('option', { name: /Alice/i }));
        expect(onInputSpy).toHaveBeenCalledWith(ALICE.address);
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('navigates with ArrowDown/ArrowUp and selects with Enter', () => {
        const onInputSpy = vi.fn();
        render(<ControlledAddressField onInputSpy={onInputSpy} />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: '5' } });
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onInputSpy).toHaveBeenCalledWith(BOB.address);
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('clamps activeIndex when suggestions shrink before Enter', async () => {
        const onInputSpy = vi.fn();
        function ShrinkHarness() {
            const [value, setValue] = useState('');
            const [onlyAlice, setOnlyAlice] = useState(false);
            return (
                <>
                    <button type="button" onClick={() => setOnlyAlice(true)}>
                        shrink
                    </button>
                    <AddressField
                        value={value}
                        onInput={(addr) => {
                            setValue(addr);
                            onInputSpy(addr);
                        }}
                        pickerFilter={onlyAlice ? (account) => account.address === ALICE.address : undefined}
                    />
                </>
            );
        }
        render(<ShrinkHarness />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        await act(async () => {
            fireEvent.input(input, { target: { value: '5' } });
        });
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'shrink' }));
        });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onInputSpy).toHaveBeenCalledWith(ALICE.address);
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('closes on Escape and reopens on the next keystroke', () => {
        render(<ControlledAddressField />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: 'Al' } });
        expect(screen.getByRole('listbox')).toBeDefined();
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(screen.queryByRole('listbox')).toBeNull();
        fireEvent.input(input, { target: { value: 'Ali' } });
        expect(screen.getByRole('listbox')).toBeDefined();
    });

    it('closes on outside pointerdown', () => {
        render(<ControlledAddressField />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: 'Al' } });
        expect(screen.getByRole('listbox')).toBeDefined();
        fireEvent.pointerDown(document.body);
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('keeps the dropdown open when scrolling inside the listbox', async () => {
        render(<ControlledAddressField />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        await act(async () => {
            fireEvent.input(input, { target: { value: '5' } });
        });
        const listbox = screen.getByRole('listbox');
        await act(async () => {
            listbox.dispatchEvent(new Event('scroll', { bubbles: false }));
        });
        expect(screen.getByRole('listbox')).toBeDefined();
    });

    it('closes when scrolling outside the listbox', async () => {
        render(<ControlledAddressField />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        await act(async () => {
            fireEvent.input(input, { target: { value: '5' } });
        });
        expect(screen.getByRole('listbox')).toBeDefined();
        const pageScroller = document.createElement('div');
        document.body.appendChild(pageScroller);
        await act(async () => {
            pageScroller.dispatchEvent(new Event('scroll', { bubbles: false }));
        });
        pageScroller.remove();
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('shows suggestions in embedded mode', () => {
        render(<ControlledAddressField embedded />);
        const input = screen.getByPlaceholderText('5...');
        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: 'Bob' } });
        expect(screen.getByRole('listbox')).toBeDefined();
        expect(screen.getByText('Bob')).toBeDefined();
    });
});
