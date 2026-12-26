/** A limit price typed in the stake screen, from its box to the message that the background signs. */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { initLanguage } from '../../../../../i18n';
import { buildStakingExecutionModel } from '../../../../../domain/staking-proxy-routes';
import { DEFAULT_NETWORK } from '../../../../../shared/constants';
import { KIND, type VaultAccountPublicInfo } from '../../../../../shared/types';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));
vi.mock('../../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));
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

const SAVINGS: VaultAccountPublicInfo = {
    id: 'savings',
    label: 'Savings',
    address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    createdAt: '2026-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};
const VALIDATOR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
let market: number;
/** Where an order leaves the price, from the market it finds. */
let move: number;

const sent = (action: string) =>
    sendMessageMock.mock.calls.filter(([type]) => type === action).map(([, payload]) => payload);
const button = (name: string | RegExp) => screen.findByRole<HTMLButtonElement>('button', { name });
const type = (box: HTMLInputElement, text: string) => {
    fireEvent.focus(box);
    fireEvent.input(box, { target: { value: '' } });
    for (const key of text) fireEvent.input(box, { target: { value: box.value + key } });
};

/** The Advanced sheet of an order whose limit is a price, with the market as it stands. */
async function openLimit(side: 'stake' | 'unstake', price: number) {
    market = price;
    stakingEntryIntentPrefill.value = side;
    stakingNetuidPrefill.value = 1;
    stakingHotkeyPrefill.value = VALIDATOR;
    const view = render(<StakeAction />);
    await waitFor(() => expect(sent('get_alpha_prices')).not.toHaveLength(0));
    type(view.container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!, '0.5');
    fireEvent.click(await button('Advanced settings'));
    const sheet = await screen.findByRole('dialog', { name: 'Advanced settings' });
    fireEvent.click(await within(sheet).findByRole('button', { name: /^τ\// }));
    const box = within(sheet).getByRole<HTMLInputElement>('textbox', { name: 'Custom slippage tolerance' });
    return { ...view, sheet, box, apply: within(sheet).getByRole<HTMLButtonElement>('button', { name: 'Apply' }) };
}

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    move = 1;
    walletState.value = {
        ...walletState.value,
        hasVault: true,
        isLocked: false,
        accounts: [SAVINGS],
        network: { ...DEFAULT_NETWORK },
    };
    selectedAddress.value = SAVINGS.address;
    sendMessageMock.mockReset().mockImplementation(async (action: string, payload: any) => {
        switch (action) {
            case 'get_staking_execution_model':
                return buildStakingExecutionModel({
                    input: payload,
                    accounts: [SAVINGS],
                    proxyRelationships: [],
                    pureProxyChainStatuses: {},
                    proxyFilter: null,
                } as never);
            case 'get_account_balances':
                return { [SAVINGS.address]: '5000000000' };
            case 'get_stake_positions':
                return {
                    positions: [
                        {
                            netuid: 1,
                            hotkey: VALIDATOR,
                            alphaAmount: 20,
                            taoValue: 20 * market,
                            alphaAmountRao: '20000000000',
                        },
                    ],
                };
            case 'get_alpha_prices':
                return { prices: { '1': market } };
            case 'get_subnet_metadata':
                return [{ netuid: 1, name: 'Subnet', tokenSymbol: 'α', logoUrl: '' }];
            case 'simulate_swap':
                return {
                    taoAmountRao: '500000000',
                    alphaAmountRao: '500000000',
                    price: market,
                    priceAfter: market * move,
                    feeRate: 33,
                    taoReserveRao: '1000000000000',
                    alphaReserveRao: '1000000000000',
                };
            case 'estimate_stake_fee':
                return { estimatedFeeRao: '123', callJson: {} };
            case 'start_stake':
            case 'start_unstake':
                return { operationId: 'op' };
            case 'save_staking_preferences':
                return walletState.value;
            default:
                return {};
        }
    });
});

afterEach(cleanup);

describe('a limit price typed in the stake screen', () => {
    it.each([
        ['stake', 0.025, '0.0251', '25100000'],
        ['stake', 0.1098, '0.1109', '110900000'],
        ['unstake', 0.025, '0.0249', '24900000'],
        ['unstake', 0.11002, '0.1099', '109900000'],
        ['unstake', 0.0207, '0.0206', '20600000'],
    ] as const)('%s at a market of %s: %s is the limit asked for', async (side, price, typed, limitPrice) => {
        const { box, apply } = await openLimit(side, price);
        type(box, typed);
        expect(box.value).toBe(typed);
        expect(apply.disabled).toBe(false);
        fireEvent.click(apply);
        expect(screen.queryByRole('dialog', { name: 'Advanced settings' })).toBeNull();
        await waitFor(async () => expect((await button('Review order')).disabled).toBe(false));
        fireEvent.click(await button('Review order'));
        await waitFor(() => expect(sent('estimate_stake_fee').at(-1)).toMatchObject({ operation: side, limitPrice }));
    });

    it.each([
        ['stake', 1.02, '0.0251', false, 'the network will refuse it'],
        ['stake', 1.02, '0.0251', true, 'only part of it will go through'],
        ['unstake', 0.98, '0.0249', false, 'the network will refuse it'],
        ['stake', 1.02, '0.0256', false, null],
        ['unstake', 0.98, '0.0244', true, null],
    ] as const)(
        '%s that moves the price by a factor of %s, with a limit of %s, partial or not (%s): %j is said of it',
        async (side, factor, typed, isPartial, said) => {
            move = factor;
            const { box, apply, sheet } = await openLimit(side, 0.025);
            type(box, typed);
            if (isPartial) fireEvent.click(within(sheet).getByRole('switch', { name: 'Allow Partial' }));
            fireEvent.click(apply);
            await waitFor(async () => expect((await button('Review order')).disabled).toBe(false));
            fireEvent.click(await button('Review order'));
            await button('Confirm & Send');
            const sign = screen.queryByRole('button', { name: '1 warning' });
            if (!said) return expect(sign).toBeNull();
            fireEvent.click(sign!);
            expect(await screen.findByText(new RegExp(`past your limit: ${said}`))).toBeDefined();
        },
    );

    it.each([
        ['stake', '0.02'],
        ['stake', '0.024'],
        ['unstake', '0.03'],
        ['unstake', '0.0024'],
        ['stake', ''],
    ] as const)('%s at a market of 0.025: %j is applied by nothing and reviewed by nothing', async (side, typed) => {
        const { box, apply, sheet } = await openLimit(side, 0.025);
        const before = sent('estimate_stake_fee').length;
        type(box, typed);
        expect(within(sheet).getByRole('alert').textContent).toMatch(/0\.025|0\.0225/);
        fireEvent.blur(box);
        expect(apply.disabled).toBe(true);
        apply.click();
        fireEvent.keyDown(sheet, { key: 'Escape' });
        expect(screen.queryByRole('dialog', { name: 'Advanced settings' })).toBeNull();
        const review = await button('Check your slippage');
        expect(review.disabled).toBe(true);
        review.click();
        expect(sent('estimate_stake_fee')).toHaveLength(before);

        fireEvent.click(await button('Advanced settings'));
        expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Custom slippage tolerance' }).value).toBe(typed);
    });

    it.each(['25', '10.01', '9'.repeat(21)])('a tolerance of %j is neither applied nor reviewed', async (typed) => {
        const { box, apply, sheet } = await openLimit('stake', 0.025);
        fireEvent.click(within(sheet).getByRole('button', { name: '%' }));
        const before = sent('estimate_stake_fee').length;
        type(box, typed);
        expect(box.value).toBe(typed);
        expect(within(sheet).getByRole('alert').textContent).toBe('From 0.1 to 10%.');
        expect(apply.disabled).toBe(true);
        fireEvent.keyDown(sheet, { key: 'Escape' });
        expect((await button('Check your slippage')).disabled).toBe(true);
        expect(sent('estimate_stake_fee')).toHaveLength(before);
    });
});
