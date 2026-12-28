/** The amount of the staking form, from the keys pressed in its boxes to the order that is reviewed. */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { initLanguage } from '../../../../../i18n';
import { buildStakingExecutionModel } from '../../../../../domain/staking-proxy-routes';
import { DEFAULT_NETWORK } from '../../../../../shared/constants';
import { KIND, type VaultAccountPublicInfo } from '../../../../../shared/types';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));
vi.mock('../../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));
vi.mock('../../../../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../../shared/constants')>()),
    READ_AGAIN_MS: 20,
}));
vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) } },
    i18n: { getUILanguage: () => 'en' },
    runtime: { getURL: (path: string) => path, sendMessage: vi.fn(async () => undefined) },
});

import { StakeAction } from '../../StakeAction';
import {
    selectedAddress,
    stakingEntryIntentPrefill,
    stakingHotkeyPrefill,
    stakingNetuidPrefill,
    walletState,
} from '../../../../lib/store';

const [SAVINGS, SPARE] = [
    ['Savings', '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY'],
    ['Spare', '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y'],
].map(([label, address]): VaultAccountPublicInfo => ({
    id: label,
    label,
    address,
    createdAt: '2026-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
}));
const FIRST = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const SECOND = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';

type Held = [netuid: number, hotkey: string, alpha: number];
/** What each account holds, which is read once `answer` is called when the network is slow. */
let held: Record<string, Held[]>;
let reading: (() => void)[];
let isSlow: boolean;
/** Whether the node gives none of its positions. */
let isSilent: boolean;
const answer = () =>
    act(async () => {
        isSlow = false;
        reading.splice(0).forEach((read) => read());
    });

const sent = (action: string) =>
    sendMessageMock.mock.calls.filter(([type]) => type === action).map(([, payload]) => payload);
const box = (name: 'Source amount' | 'Destination amount') => screen.getByRole<HTMLInputElement>('textbox', { name });
const pays = () => box('Source amount');
const gets = () => box('Destination amount');
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const review = () => screen.findByRole<HTMLButtonElement>('button', { name: 'Review order' });
/** Keys pressed one by one: a box that is held takes none. */
const type = (into: HTMLInputElement, text: string) => {
    for (const key of text) if (!into.disabled) fireEvent.input(into, { target: { value: into.value + key } });
};
const empty = (it: HTMLInputElement) => fireEvent.input(it, { target: { value: '' } });

function open(intent: 'stake' | 'unstake' | 'swap' | 'transfer', netuid: number | null = 9) {
    stakingEntryIntentPrefill.value = intent;
    stakingNetuidPrefill.value = netuid;
    stakingHotkeyPrefill.value = null;
    render(<StakeAction />);
}
const settles = () => waitFor(() => expect(reading.length).toBeGreaterThan(0));
async function openRead(...args: Parameters<typeof open>) {
    isSlow = false;
    open(...args);
    await waitFor(() => expect(pays().value).not.toBe(''));
}

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    held = { [SAVINGS.address]: [[9, FIRST, 20]], [SPARE.address]: [[9, FIRST, 500]] };
    reading = [];
    isSlow = true;
    isSilent = false;
    walletState.value = {
        ...walletState.value,
        hasVault: true,
        isLocked: false,
        accounts: [SAVINGS, SPARE],
        network: { ...DEFAULT_NETWORK },
        minStakeRao: '2000000',
    };
    selectedAddress.value = SAVINGS.address;
    sendMessageMock.mockReset().mockImplementation(async (action: string, payload: any) => {
        switch (action) {
            case 'get_staking_execution_model':
                return buildStakingExecutionModel({
                    input: payload,
                    accounts: [SAVINGS, SPARE],
                    proxyRelationships: [],
                    pureProxyChainStatuses: {},
                    proxyFilter: null,
                } as never);
            case 'get_account_balances':
                return Object.fromEntries(payload.addresses.map((address: string) => [address, '5000000000']));
            case 'get_stake_positions': {
                const positions = held[payload.address].map(([netuid, hotkey, alphaAmount]) => ({
                    netuid,
                    hotkey,
                    alphaAmount,
                    taoValue: alphaAmount,
                    alphaAmountRao: String(alphaAmount * 1e9),
                }));
                if (isSilent) return { positions: [], error: 'Failed to load stake positions.' };
                if (isSlow) await new Promise<void>((resolve) => reading.push(resolve));
                return { positions };
            }
            case 'get_alpha_prices':
                return { prices: { '9': 1, '64': 1 } };
            case 'get_subnet_metadata':
                return [0, 9, 64].map((netuid) => ({ netuid, name: `SN${netuid}`, tokenSymbol: 'α', logoUrl: '' }));
            case 'get_validator_names':
                return { [FIRST]: 'First', [SECOND]: 'Second' };
            case 'simulate_swap':
                return {
                    taoAmountRao: payload.amountRao,
                    alphaAmountRao: payload.amountRao,
                    price: 1,
                    priceAfter: 1,
                    feeRate: 0,
                    taoReserveRao: '1000000000000000',
                    alphaReserveRao: '1000000000000000',
                };
            case 'estimate_stake_fee':
            case 'estimate_swap_stake_fee':
                return { estimatedFeeRao: '1000', callJson: {} };
            default:
                return {};
        }
    });
});

afterEach(cleanup);

describe('typed while the positions of the account that sells are read', () => {
    it.each([
        ['to sell', pays],
        ['to receive', gets],
    ])('an amount %s is the one reviewed', async (_, into) => {
        open('unstake');
        await settles();
        type(into(), '7');
        await answer();
        expect(into().value).toBe('7');
        fireEvent.click(await review());
        await waitFor(() => expect(sent('estimate_stake_fee').at(-1)).toMatchObject({ operation: 'unstake' }));
        const { amountRao, hotkey, unstakeAll, batchEntries } = sent('estimate_stake_fee').at(-1);
        expect(Number(amountRao) / 1e9).toBeCloseTo(7, 1);
        expect([hotkey, unstakeAll ?? false, batchEntries]).toEqual([FIRST, false, undefined]);
    });

    it('an amount is kept whichever of several validators is then picked', async () => {
        held[SAVINGS.address] = [
            [9, FIRST, 20],
            [9, SECOND, 30],
        ];
        open('unstake');
        await settles();
        type(pays(), '7');
        await answer();
        expect(pays()).toMatchObject({ value: '7', disabled: false });
        await press(/Select validator/);
        fireEvent.click(await screen.findByText('Second'));
        await review();
        expect(pays().value).toBe('7');
    });

    it('an amount is kept for an account picked since', async () => {
        await openRead('unstake');
        expect(Number(pays().value)).toBe(20);
        isSlow = true;
        await press(/Savings/);
        fireEvent.click(await screen.findByText('Spare'));
        await settles();
        type(pays(), '7');
        await answer();
        await review();
        expect(pays().value).toBe('7');
    });

    it.each<[string, Held[], RegExp]>([
        ['the maximum of a purchase', [], /Available TAO/],
        ['the whole of a position elsewhere', [[64, FIRST, 30]], /SN64/],
        [
            'every position elsewhere',
            [
                [64, FIRST, 30],
                [64, SECOND, 40],
            ],
            /SN64/,
        ],
    ])('an amount does not become %s, for an account without this subnet', async (_, elsewhere, token) => {
        held[SPARE.address] = elsewhere;
        await openRead('unstake');
        isSlow = true;
        await press(/Savings/);
        fireEvent.click(await screen.findByText('Spare'));
        await settles();
        type(pays(), '7');
        await answer();
        const card = () => within(pays().closest('.card') as HTMLElement);
        await waitFor(() => expect(card().getByRole('button', { name: token })).toBeDefined());
        await waitFor(() => expect(pays().disabled).toBe(false));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Enter amount' })).toBeDefined());
        if (!elsewhere.length) await waitFor(() => expect(sent('estimate_stake_fee')).not.toHaveLength(0));
        await act(async () => {});
        expect(pays().value).toBe('');
    });
});

describe('a sale that holds the whole of a position', () => {
    it('stays empty once it is emptied, and takes the keys that follow', async () => {
        await openRead('unstake');
        empty(pays());
        await act(async () => {});
        expect(pays().value).toBe('');
        type(pays(), '3.5');
        expect(pays().value).toBe('3.5');
    });

    it('holds every one when the arrow comes from a purchase at Max', async () => {
        held[SAVINGS.address] = [
            [9, FIRST, 20],
            [9, SECOND, 30],
        ];
        await openRead('stake');
        empty(pays());
        await press('Max');
        await press('Flip source and destination');
        await waitFor(() => expect(pays().disabled).toBe(true));
        expect(Number(pays().value)).toBe(50);
    });

    it('holds the whole of the next one after Max', async () => {
        held[SAVINGS.address] = [
            [9, FIRST, 20],
            [9, SECOND, 30],
        ];
        open('unstake');
        await settles();
        type(pays(), '7');
        await answer();
        await press(/Select validator/);
        fireEvent.click(await screen.findByText('Second'));
        await press('Max');
        expect(Number(pays().value)).toBe(30);
        await press(/Second/);
        fireEvent.click(await screen.findByText('First'));
        await waitFor(() => expect(Number(pays().value)).toBe(20));
    });
});

describe('a purchase that the arrow turns into a sale and back', () => {
    const flips = async (token: RegExp) => {
        const arrow = await screen.findByRole<HTMLButtonElement>('button', { name: 'Flip source and destination' });
        await waitFor(() => expect(arrow.disabled).toBe(false));
        fireEvent.click(arrow);
        const card = within(pays().closest('.card') as HTMLElement);
        await waitFor(() => card.getByRole('button', { name: token }));
    };
    const flipsTwice = async () => {
        await flips(/SN9/);
        sendMessageMock.mockClear();
        await flips(/Available TAO/);
        await waitFor(() => expect(sent('estimate_stake_fee')).not.toHaveLength(0), { timeout: 3_000 });
        await act(async () => {});
    };

    it.each([
        ['an empty box', '', ''],
        ['the amount typed for it', '0.5', '0.5'],
    ])('holds %s', async (_, typed, kept) => {
        await openRead('stake');
        empty(pays());
        type(pays(), typed);
        await flipsTwice();
        expect(pays().value).toBe(kept);
    });

    it('holds its maximum, with two validators held and none picked for the sale', async () => {
        held[SAVINGS.address] = [
            [9, FIRST, 20],
            [9, SECOND, 30],
        ];
        // An amount typed for the sale is for one of them: the form no longer sells both.
        open('unstake');
        await settles();
        type(pays(), '7');
        await answer();
        await waitFor(() => expect(gets().value).not.toBe(''));
        await flips(/Available TAO/);
        await press('Max');
        const maximum = pays().value;
        expect(Number(maximum)).toBeGreaterThan(4);
        await flipsTwice();
        expect(pays().value).toBe(maximum);
    });
});

describe('a form opened without a subnet', () => {
    it.each(['unstake', 'swap', 'transfer'] as const)(
        'to %s takes an amount once its sides are known',
        async (intent) => {
            held[SAVINGS.address] = [
                [9, FIRST, 20],
                [64, SECOND, 30],
            ];
            open(intent, null);
            await settles();
            if (intent !== 'transfer') await waitFor(() => expect(sent('estimate_stake_fee')).not.toHaveLength(0));
            await act(async () => {});
            type(pays(), '7');
            type(gets(), '7');
            expect([pays(), gets()]).toMatchObject([
                { value: '', disabled: true },
                { value: '', disabled: true },
            ]);
            expect(screen.queryByRole('button', { name: 'Max' })).toBeNull();
            await answer();
            await waitFor(() => expect(pays().disabled).toBe(false));
            await waitFor(() => expect(Number(pays().value)).toBe(intent === 'transfer' ? 0 : 30));
        },
    );

    it('takes one for the side picked meanwhile', async () => {
        open('swap', null);
        await settles();
        fireEvent.click(within(pays().closest('.card') as HTMLElement).getByRole('button', { name: /Available TAO/ }));
        const sheet = await screen.findByRole('dialog');
        fireEvent.click(within(sheet).getByText('Available TAO'));
        expect(pays().disabled).toBe(false);
        type(pays(), '2');
        await answer();
        expect(pays().value).toBe('2');
    });

    const card = (box: HTMLInputElement) => within(box.closest('.card') as HTMLElement);
    const opensSilent = async (...args: Parameters<typeof open>) => {
        isSilent = true;
        isSlow = false;
        open(...args);
        await waitFor(() => expect(sent('get_stake_positions').length).toBeGreaterThan(1));
    };
    const answers = async () => {
        isSilent = false;
        const asked = sent('get_stake_positions').length;
        await waitFor(() => expect(sent('get_stake_positions').length).toBeGreaterThan(asked));
        await act(async () => {});
    };

    it.each(['unstake', 'swap'] as const)(
        'to %s takes a purchase while the positions cannot be read, then holds the largest',
        async (intent) => {
            await opensSilent(intent, null);
            await waitFor(() => expect(Number(pays().value)).toBeGreaterThan(4));
            expect(pays().disabled).toBe(false);
            await answers();
            await waitFor(() => expect(Number(pays().value)).toBe(20));
            card(pays()).getByRole('button', { name: /SN9/ });
        },
    );

    it.each<[string, () => Promise<unknown>, string]>([
        ['an amount to pay', async () => type(pays(), '2'), '2'],
        ['an amount to receive', async () => type(gets(), '3'), '3'],
        ['no amount', async () => {}, ''],
        ['its maximum', () => press('Max'), '4.99'],
    ])('keeps a purchase that was given %s meanwhile', async (what, give, given) => {
        await opensSilent('swap', null);
        await waitFor(() => expect(Number(pays().value)).toBeGreaterThan(4));
        empty(pays());
        await give();
        await answers();
        expect((what.endsWith('receive') ? gets() : pays()).value.startsWith(given)).toBe(true);
        expect(pays().value === '').toBe(given === '');
        card(pays()).getByRole('button', { name: /Available TAO/ });
        await press('Max');
        card(pays()).getByRole('button', { name: /Available TAO/ });
        expect(Number(pays().value)).toBeGreaterThan(4);
    });

    it('to transfer waits for the positions, however late they are', async () => {
        await opensSilent('transfer', null);
        expect(pays().disabled).toBe(true);
        await answers();
        await waitFor(() => expect(pays().disabled).toBe(false));
        card(pays()).getByRole('button', { name: /SN9/ });
    });
});

describe('what is staked', () => {
    const cards = () => [...document.querySelectorAll('.card')].map((card) => card.textContent ?? '');
    const staked = () => cards().flatMap((text) => /Staked\s*:\s*([\d.,]*)/.exec(text)?.[1] ?? []);

    it.each<[Parameters<typeof open>[0], string[]]>([
        ['stake', ['20']],
        ['unstake', ['20']],
        ['swap', ['20', '0']],
    ])('is unknown, not zero, until the node gives it: %s', async (intent, known) => {
        isSilent = true;
        isSlow = false;
        open(intent);
        await waitFor(() => expect(sent('get_stake_positions').length).toBeGreaterThan(1));
        expect(staked()).toEqual(known.map(() => ''));
        isSilent = false;
        await waitFor(() => expect(staked().map(Number)).toEqual(known.map(Number)));
    });
});
