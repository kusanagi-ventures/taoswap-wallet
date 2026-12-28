/**
 * Unit tests for LedgerConnect component navigation.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { initLanguage } from '../../../../i18n';

const LEDGER_ADDRESS = '5LedgerAddrXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX';

const { sendMessageMock, navigateToAccountByAddressMock, walletStateSig, ledgerFlow } = vi.hoisted(() => {
    const { signal: sig } = require('@preact/signals') as typeof import('@preact/signals');
    const account = {
        address: '5LedgerAddrXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
        accountIndex: 0,
        addressOffset: 0,
        publicKeyHex: '0xpub',
        derivationPath: "m/44'/354'/0'/0'/0'",
        exists: false,
        watchOnly: false,
    };
    return {
        sendMessageMock: vi.fn(),
        navigateToAccountByAddressMock: vi.fn(),
        walletStateSig: sig({ accounts: [] as unknown[] }),
        ledgerFlow: {
            capabilities: { ledgerSupported: true },
            devices: [{ vendorId: 1, productId: 2, productName: 'Ledger Nano' }],
            deviceName: 'Ledger Nano',
            keyHint: 'hint',
            appOpen: true,
            accounts: [account],
            selectedAccounts: [account],
            selectedAddresses: new Set([account.address]),
            sequentialCount: 5,
            byIndexInput: '',
            loading: false,
            error: '',
            errorCode: null,
            accountLabels: {} as Record<string, string>,
            balanceMap: new Map(),
            balancesLoading: false,
            setByIndexInput: vi.fn(),
            authorizeDevice: vi.fn(),
            checkAppOpen: vi.fn(),
            loadMoreSequential: vi.fn(),
            loadByIndex: vi.fn(),
            toggleSelectedAddress: vi.fn(),
            renameAccount: vi.fn(),
            resetFlow: vi.fn(),
        },
    };
});

vi.mock('../../hooks/useLedgerFlow', () => ({
    useLedgerFlow: () => ledgerFlow,
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
}));

vi.mock('../../../lib/account-navigation', () => ({
    navigateToAccountByAddress: (...args: unknown[]) => navigateToAccountByAddressMock(...args),
}));

vi.mock('../../../../shared/logger', () => ({
    debug: vi.fn(),
    error: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
    catchDebug: vi.fn((_t: string, _m: string, fallback?: (e: unknown) => void) => (e: unknown) => {
        fallback?.(e);
    }),
}));

import { LedgerConnect } from '../LedgerConnect';

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    walletStateSig.value = { accounts: [] as unknown[] };
    ledgerFlow.accounts = [
        {
            address: LEDGER_ADDRESS,
            accountIndex: 0,
            addressOffset: 0,
            publicKeyHex: '0xpub',
            derivationPath: "m/44'/354'/0'/0'/0'",
            exists: false,
            watchOnly: false,
        },
    ];
    ledgerFlow.selectedAccounts = [...ledgerFlow.accounts];
    ledgerFlow.accountLabels = {};
    ledgerFlow.devices = [{ vendorId: 1, productId: 2, productName: 'Ledger Nano' }];
});

describe('LedgerConnect', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    it('uses localized header titles on connect and choose-accounts steps', () => {
        ledgerFlow.accounts = [];
        ledgerFlow.devices = [];

        const { unmount } = render(<LedgerConnect />);
        expect(screen.getByText('Connect your Ledger')).toBeTruthy();
        unmount();

        ledgerFlow.accounts = [
            {
                address: LEDGER_ADDRESS,
                accountIndex: 0,
                addressOffset: 0,
                publicKeyHex: '0xpub',
                derivationPath: "m/44'/354'/0'/0'/0'",
                exists: false,
                watchOnly: false,
            },
        ];
        ledgerFlow.devices = [{ vendorId: 1, productId: 2, productName: 'Ledger Nano' }];

        render(<LedgerConnect />);
        expect(screen.getByText('Choose Ledger accounts')).toBeTruthy();
    });

    it('shows localized default ledger account label when none is set', async () => {
        render(<LedgerConnect />);

        expect(await screen.findByText('Ledger 0')).toBeTruthy();
    });

    it('takes up a failed import at the account it failed on', async () => {
        const second = { ...ledgerFlow.accounts[0], address: '5Second', accountIndex: 1 };
        ledgerFlow.selectedAccounts = [...ledgerFlow.selectedAccounts, second];
        const inWallet: { address: string }[] = [];
        let refuses = true;
        sendMessageMock.mockImplementation(async (_action: string, { address }: { address: string }) => {
            if (inWallet.some((a) => a.address === address)) throw new Error('This account already exists.');
            if (address === second.address && refuses) throw new Error('storage failed');
            inWallet.push({ address });
            return { accounts: [...inWallet] };
        });
        render(<LedgerConnect />);
        const add = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Add 2 account(s)' });
        fireEvent.click(add());
        await vi.waitFor(() => expect(sendMessageMock).toHaveBeenCalledTimes(2));
        await vi.waitFor(() => expect(add().disabled).toBe(false));
        refuses = false;
        fireEvent.click(add());
        await vi.waitFor(() => expect(navigateToAccountByAddressMock).toHaveBeenCalled());
        expect(inWallet.map((a) => a.address)).toEqual([LEDGER_ADDRESS, second.address]);
    });

    it('opens an account a failed import had added, once the one that failed is unselected', async () => {
        const known = { ...ledgerFlow.accounts[0], address: '5Known', accountIndex: 1 };
        ledgerFlow.selectedAccounts = [...ledgerFlow.selectedAccounts, known];
        sendMessageMock.mockImplementation(async (_action: string, { address }: { address: string }) => {
            if (address !== known.address) return { accounts: [{ address }] };
            ledgerFlow.selectedAccounts = ledgerFlow.selectedAccounts.slice(0, 1);
            throw new Error('An account with this address already exists.');
        });
        render(<LedgerConnect />);
        fireEvent.click(screen.getByRole('button', { name: 'Add 2 account(s)' }));
        await vi.waitFor(() => expect(sendMessageMock).toHaveBeenCalledTimes(2));
        const add = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Add 1 account(s)' });
        await vi.waitFor(() => expect(add().disabled).toBe(false));
        fireEvent.click(add());
        await vi.waitFor(() =>
            expect(navigateToAccountByAddressMock).toHaveBeenCalledWith([{ address: LEDGER_ADDRESS }], LEDGER_ADDRESS),
        );
    });

    it('adds the account and moves nothing once it was left', async () => {
        let answer!: (state: unknown) => void;
        sendMessageMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        const { unmount } = render(<LedgerConnect />);
        fireEvent.click(await screen.findByRole('button', { name: 'Add 1 account(s)' }));
        unmount();
        await act(async () => answer({ accounts: [{ address: LEDGER_ADDRESS }] }));
        expect(navigateToAccountByAddressMock).not.toHaveBeenCalled();
    });

    it('activates the first selected ledger account and routes home after adding', async () => {
        ledgerFlow.accountLabels = { [LEDGER_ADDRESS]: 'Ledger 0' };
        sendMessageMock.mockResolvedValue({ accounts: [{ address: LEDGER_ADDRESS }] });

        render(<LedgerConnect />);

        const addButton = await screen.findByRole('button', { name: 'Add 1 account(s)' });
        fireEvent.click(addButton);

        await vi.waitFor(() => {
            expect(navigateToAccountByAddressMock).toHaveBeenCalledWith([{ address: LEDGER_ADDRESS }], LEDGER_ADDRESS);
        });

        expect(sendMessageMock).toHaveBeenCalledWith(
            'add_account_ledger',
            expect.objectContaining({ label: 'Ledger 0' }),
        );
    });
});
