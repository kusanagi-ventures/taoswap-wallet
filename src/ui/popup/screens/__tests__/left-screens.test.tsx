/** A screen left while it adds or removes an account ends without moving what was opened since. */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { initLanguage } from '../../../../i18n';
import { KIND, type VaultAccountPublicInfo } from '../../../../shared/types';
import { makePopupState } from '../../../../test-helpers/popup-state';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));
vi.mock('../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));

import { PREFIX } from '../../../../background/multisig-sharing';
import { replaceStack, screenStack } from '../../../lib/navigate';
import { selectAccount, selectedAddress, selectedProxyDetailId, walletState } from '../../../lib/store';
import { Accounts } from '../Accounts';
import { ImportAccount } from '../ImportAccount';
import { LedgerDetails } from '../LedgerDetails';
import { MultisigCreate } from '../MultisigCreate';
import { MultisigDetails } from '../MultisigDetails';
import { MultisigImportSetup } from '../MultisigImportSetup';
import { ProxyDetails } from '../ProxyDetails';
import { WatchAdd } from '../WatchAdd';

const [MAIN, SPARE, ADDED] = [
    '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y',
];
const PHRASE = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
const account = (address: string, signer: object = { kind: KIND.software }): VaultAccountPublicInfo => ({
    id: address,
    label: address.slice(0, 6),
    address,
    createdAt: '2026-01-01T00:00:00.000Z',
    signer: signer as never,
});
const multisig = { kind: KIND.multisig, signatories: [MAIN, SPARE], threshold: 2 };
const ledger = { kind: KIND.ledger, ledger: { derivationPath: "m/44'/354'/0'/0'/0'", accountIndex: 0 } };

const press = (name: string | RegExp) => fireEvent.click(screen.getAllByRole('button', { name }).at(-1)!);
const type = (field: Element, value: string) => fireEvent.input(field, { target: { value } });

const works: [string, ComponentType, VaultAccountPublicInfo[], string, () => Promise<void> | void][] = [
    [
        'watch-only account',
        WatchAdd,
        [account(MAIN), account(SPARE)],
        'add_watch_only_account',
        () => {
            type(screen.getByPlaceholderText('5...'), ADDED);
            press('Add Watch Only');
        },
    ],
    [
        'imported account',
        ImportAccount,
        [account(MAIN), account(SPARE)],
        'add_account_import',
        async () => {
            type(screen.getByRole('textbox', { name: /phrase/i }), PHRASE);
            await vi.waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('derive_address', expect.anything()));
            await act(async () => undefined);
            press(/^Import/);
        },
    ],
    [
        'new multisig',
        MultisigCreate,
        [account(MAIN), account(SPARE)],
        'add_multisig_account',
        async () => {
            const [first, second] = screen.getAllByPlaceholderText('5...');
            type(first, MAIN);
            type(second, SPARE);
            press('Preview');
            await vi.waitFor(() => press('Create Multisig'));
        },
    ],
    [
        'multisig setup',
        MultisigImportSetup,
        [account(MAIN), account(SPARE)],
        'import_multisig_setup',
        () => {
            type(screen.getByRole('textbox'), `${PREFIX}${ADDED}:x`);
            type(document.querySelector('input[type=password]')!, 'words');
            press(/^Import/);
        },
    ],
    [
        'removed multisig',
        MultisigDetails,
        [account(ADDED, multisig), account(MAIN), account(SPARE)],
        'remove_account',
        async () => {
            press(/menu|options|actions/i);
            fireEvent.click(await screen.findByText(/Remove from wallet/i));
            await vi.waitFor(() => press(/^Remove/));
        },
    ],
    [
        'removed Ledger account',
        LedgerDetails,
        [account(ADDED, ledger), account(MAIN), account(SPARE)],
        'remove_account',
        async () => {
            press(/menu|options|actions/i);
            fireEvent.click(await screen.findByText(/^Remove/));
            await vi.waitFor(() => press(/^Remove/));
        },
    ],
    [
        'last account removed',
        Accounts,
        [account(ADDED)],
        'remove_account',
        async () => {
            press(/menu|options|actions/i);
            fireEvent.click(await screen.findByText(/^Remove/));
            await vi.waitFor(() => press(/^Remove/));
        },
    ],
    [
        'forgotten proxy',
        ProxyDetails,
        [account(MAIN), account(SPARE)],
        'remove_proxy_relationship',
        () => void fireEvent.click(document.querySelector('.screen-footer button')!),
    ],
];

describe('a screen left while it works', () => {
    beforeAll(async () => {
        await initLanguage();
    });
    beforeEach(() => {
        sendMessageMock.mockReset();
        replaceStack(['home', 'add-account']);
    });
    afterEach(cleanup);

    it.each(works)('ends without a word of the %s', async (_, Screen, accounts, action, start) => {
        const before = makePopupState();
        before.accounts = accounts;
        const proxy = {
            id: 'p1',
            kind: KIND.proxy,
            realAddress: ADDED,
            delegateAddress: MAIN,
            proxyType: 'Any',
            delay: 0,
        };
        if (Screen === ProxyDetails) before.proxyRelationships = [proxy as never];
        walletState.value = before;
        selectedProxyDetailId.value = ADDED;
        selectAccount(accounts[0].address);
        const after = { ...before, accounts: [...accounts.filter((a) => a.address !== ADDED), account(ADDED)] };
        let end = (_: unknown) => undefined as void;
        sendMessageMock.mockImplementation((asked: string) =>
            asked === action
                ? new Promise((resolve) => (end = resolve as typeof end))
                : asked === 'derive_address' || asked === 'derive_multisig_preview'
                  ? Promise.resolve({ address: ADDED })
                  : Promise.reject(new Error('unread')),
        );
        const { unmount } = render(<Screen />);
        await start();
        await vi.waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith(action, expect.anything()));

        unmount();
        replaceStack(['home', 'send']);
        selectAccount(SPARE);
        await act(async () => end(action === 'import_multisig_setup' ? { state: after } : after));
        expect([screenStack.value, selectedAddress.value]).toEqual([['home', 'send'], SPARE]);
    });
});
