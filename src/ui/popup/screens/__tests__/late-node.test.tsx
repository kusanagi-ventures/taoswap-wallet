/** The forms opened while the node does not answer yet, as they fill once it does. */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { fromBufferToBase58 } from '@polkadot-api/substrate-bindings';
import { initLanguage } from '../../../../i18n';
import { buildStakingExecutionModel } from '../../../../domain/staking-proxy-routes';
import { DEFAULT_NETWORK } from '../../../../shared/constants';
import { KIND, type VaultAccountPublicInfo } from '../../../../shared/types';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));
vi.mock('../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));
vi.mock('../../../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../shared/constants')>()),
    READ_AGAIN_MS: 20,
}));
vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) } },
    i18n: { getUILanguage: () => 'en' },
    runtime: { getURL: (path: string) => path, sendMessage: vi.fn(async () => undefined) },
});

import {
    lockActionMode,
    lockHotkeyPrefill,
    lockNetuidPrefill,
    newOperationPrefilledType,
    selectedAddress,
    stakingEntryIntentPrefill,
    walletState,
} from '../../../lib/store';
import { LockAction } from '../LockAction';
import { MultisigInitiate } from '../MultisigInitiate';
import { SendTao } from '../SendTao';
import { StakeAction } from '../StakeAction';
import { stakingProxyFilter } from '../stake/__tests__/staking-action-proxy-fixtures';

const [OWN, OTHER, TEAM, VALIDATOR] = [1, 2, 3, 4].map((byte) => fromBufferToBase58(42)(new Uint8Array(32).fill(byte)));
const account = (label: string, address: string, signer: object): VaultAccountPublicInfo => ({
    id: label,
    label,
    address,
    createdAt: '2026-01-01T00:00:00.000Z',
    signer: signer as never,
});

/** What the node gives once it answers; an error, or a reading without its figures, until then. */
const given: Record<string, (payload: any) => unknown> = {
    get_account_balances: ({ addresses }) => Object.fromEntries(addresses.map((one: string) => [one, '5000000000'])),
    get_stake_positions: () => ({
        positions: [{ netuid: 9, hotkey: VALIDATOR, alphaAmount: 20, taoValue: 20, alphaAmountRao: '20000000000' }],
    }),
    get_stake_availability: () => ({
        9: { totalRao: '20000000000', lockedRao: '4000000000', availableRao: '16000000000' },
    }),
    get_subnet_metadata: () => [{ netuid: 9, name: 'Ninth', tokenSymbol: 'N9', logoUrl: '' }],
    get_alpha_prices: () => ({ prices: { '9': 0.5 } }),
};
const unread: Record<string, (payload: any) => unknown> = {
    get_account_balances: ({ addresses }) => Object.fromEntries(addresses.map((one: string) => [one, null])),
    get_stake_positions: () => ({ positions: [], error: 'Failed to load stake positions.' }),
    get_alpha_prices: () => ({ prices: {} }),
};
/** What the node does not answer yet. */
let silent: string[];
const asked = (action: string) => sendMessageMock.mock.calls.filter(([type]) => type === action).length;
/** Lets the node answer, once each of `reads` has failed. */
async function answers(...reads: string[]) {
    await waitFor(() => reads.forEach((read) => expect(asked(read), read).toBeGreaterThan(1)));
    silent = [];
}
const text = () => document.body.textContent ?? '';
const type = (into: HTMLElement, value: string) => fireEvent.input(into, { target: { value } });

beforeAll(async () => {
    await initLanguage();
});
beforeEach(() => {
    silent = Object.keys(given);
    sendMessageMock.mockReset().mockImplementation(async (action: string, payload: unknown) => {
        if (action in given) {
            if (!silent.includes(action)) return given[action](payload);
            if (action in unread) return unread[action](payload);
            throw new Error('The node does not answer.');
        }
        if (action === 'get_locks_with_hotkeys') return [];
        if (action === 'get_staking_execution_model')
            return buildStakingExecutionModel({
                input: payload as never,
                accounts: walletState.value.accounts,
                proxyRelationships: [],
                pureProxyChainStatuses: {},
                proxyFilter: stakingProxyFilter(),
            });
        return action === 'get_validators_for_subnet' ? { validators: [] } : {};
    });
    walletState.value = {
        ...walletState.value,
        hasVault: true,
        isLocked: false,
        accounts: [
            account('Own', OWN, { kind: KIND.software }),
            account('Team', TEAM, { kind: KIND.multisig, threshold: 2, signatories: [OWN, OTHER] }),
        ],
        network: { ...DEFAULT_NETWORK },
    };
    selectedAddress.value = OWN;
});
afterEach(() => {
    cleanup();
    lockActionMode.value = null;
    lockNetuidPrefill.value = null;
    lockHotkeyPrefill.value = null;
    newOperationPrefilledType.value = null;
    stakingEntryIntentPrefill.value = null;
});

describe('a form opened before the node answers', () => {
    it('sends what was typed once the balance is read', async () => {
        render(<SendTao />);
        type(screen.getByPlaceholderText('5...'), OTHER);
        type(screen.getByPlaceholderText('0.00'), '1.5');
        const review = screen.getByRole<HTMLButtonElement>('button', { name: 'Review transfer' });
        expect(review.disabled).toBe(true);
        await answers('get_account_balances');
        await waitFor(() => expect(review.disabled).toBe(false));
        expect(screen.getByPlaceholderText<HTMLInputElement>('0.00').value).toBe('1.5');
        await waitFor(() => expect(text().match(/5(\.0+)? TAO/g), 'the sender and the recipient').toHaveLength(2));
    });

    it('locks what was typed once what is free is read', async () => {
        lockActionMode.value = 'lock';
        lockNetuidPrefill.value = 9;
        lockHotkeyPrefill.value = VALIDATOR;
        render(<LockAction />);
        const amount = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Amount' });
        const most = screen.getByRole<HTMLButtonElement>('button', { name: 'Max' });
        type(amount, '3');
        await waitFor(() => expect(asked('get_stake_availability')).toBeGreaterThan(1));
        expect(most.disabled).toBe(true);
        expect(text(), 'unknown, not zero').not.toMatch(/\b0(\.0+)? SN9/);
        await answers('get_account_balances', 'get_stake_positions', 'get_stake_availability', 'get_subnet_metadata');
        await waitFor(() => expect(most.disabled).toBe(false));
        for (const read of ['Ninth', '5 TAO']) await waitFor(() => expect(text()).toContain(read));
        expect(amount.value).toBe('3');
        fireEvent.click(most);
        expect(amount.value).toBe('16');
    });

    it.each([
        ['locked', LockAction, () => (lockActionMode.value = 'lock'), 'Select subnet'],
        ['sold', StakeAction, () => (stakingEntryIntentPrefill.value = 'swap'), 'Available TAO'],
    ])(
        'waits for what can be %s before it lists it, and does not say that there is none',
        async (_, Form, opens, chip) => {
            silent = ['get_stake_positions'];
            opens();
            render(<Form />);
            fireEvent.click((await screen.findAllByText(chip)).at(-1)!);
            const list = within(await screen.findByRole('dialog'));
            await waitFor(() => expect(asked('get_stake_positions')).toBeGreaterThan(2));
            expect(list.getByRole('status', { name: 'Loading...' })).toBeTruthy();
            expect(list.queryByText(/^No /)).toBeNull();
            silent = [];
            expect(await list.findByText('Ninth')).toBeTruthy();
            expect(list.getByText('20.000000000 N9')).toBeTruthy();
            expect(list.queryByRole('status')).toBeNull();
        },
    );

    it('holds a sale of a multisig to a price once it is read, and shows its balance', async () => {
        selectedAddress.value = TEAM;
        newOperationPrefilledType.value = 'unstake';
        render(<MultisigInitiate />);
        await waitFor(() => expect(screen.getAllByText('Own').length).toBeGreaterThan(0));
        type(await screen.findByLabelText(/Hotkey/), VALIDATOR);
        type(screen.getByLabelText(/Subnet|Netuid/i), '9');
        fireEvent.click(screen.getByLabelText('Unstake all'));
        const go = screen.getByRole<HTMLButtonElement>('button', { name: 'Continue' });
        await answers('get_account_balances', 'get_stake_positions', 'get_alpha_prices');
        await waitFor(() => expect(text()).toContain('5 TAO'));
        await waitFor(() => {
            fireEvent.click(go);
            expect(asked('estimate_multisig_fee')).toBeGreaterThan(0);
        });
        const [, { params }] = sendMessageMock.mock.calls.find(([action]) => action === 'estimate_multisig_fee')!;
        expect(params).toMatchObject({ netuid: 9, unstakeAll: true });
        expect(Number(params.limitPrice)).toBeGreaterThan(0);
    });
});
