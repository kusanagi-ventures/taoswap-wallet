/**
 * Mount request sequencing for MultisigDetails
 * (src/ui/popup/screens/__tests__/multisig-details-mount-sequence.test.tsx).
 *
 * Contract: on a cold mount the screen fires its primary ops request (`refresh_pending`,
 * scoped to the multisig) first, and the secondary multisig chain reads
 * (`sync_pure_proxy_delegates`, `verify_proxy_relationships`) must NOT be sent until that
 * primary request settles, so those two heaviest reads never pile onto the shared
 * WebSocket connection during the unlock-time burst.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../../i18n';
import { KIND } from '../../../../shared/types';
import { makePopupState } from '../../../../test-helpers/popup-state';
import { selectedAddress, walletState } from '../../../lib/store';
import { MultisigDetails } from '../MultisigDetails';

beforeAll(async () => {
    await initLanguage();
});

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...(args as [])),
}));

vi.mock('../../../../platform/browser', () => ({
    webext: {
        runtime: {
            getURL: () => 'mock://icon-128.png',
        },
        storage: { local: { get: vi.fn(() => Promise.resolve({})) } },
    },
}));

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

const MULTISIG_ADDRESS = 'MSIG_ADDR';
const PURE_PROXY_ADDRESS = 'PURE_ADDR';

function makeMultisigState() {
    const base = makePopupState();
    return {
        ...base,
        accounts: [
            ...base.accounts,
            {
                id: 'acct_msig',
                label: 'Treasury',
                address: MULTISIG_ADDRESS,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: {
                    kind: KIND.multisig,
                    threshold: 2,
                    signatories: ['ADDR_A', 'ADDR_B', 'ADDR_C'],
                },
            },
            {
                id: 'acct_pure',
                label: 'Pure',
                address: PURE_PROXY_ADDRESS,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.pure_proxy },
            },
        ],
        pendingMultisigOps: {},
    };
}

function calledActions(): string[] {
    return sendMessageMock.mock.calls.map((call) => call[0] as string);
}

/** Long enough for a read that must not go out to have gone out. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 40));

describe('MultisigDetails mount request sequencing', () => {
    it('defers secondary chain reads until the initial refresh_pending settles', async () => {
        const state = makeMultisigState();
        walletState.value = state;
        selectedAddress.value = MULTISIG_ADDRESS;

        let resolveRefresh!: (value: unknown) => void;
        const refreshDeferred = new Promise((resolve) => {
            resolveRefresh = resolve;
        });

        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'refresh_pending') return refreshDeferred;
            if (action === 'get_account_balances') return Promise.resolve({});
            if (action === 'get_portfolio') {
                return Promise.resolve({ address: MULTISIG_ADDRESS, available: 0, staked: 0 });
            }
            return Promise.resolve(state);
        });

        render(<MultisigDetails />);
        // Primary request went out; secondary reads are held back while it is in flight.
        await waitFor(() => expect(calledActions()).toContain('refresh_pending'));
        await aWhile();
        expect(calledActions()).not.toContain('sync_pure_proxy_delegates');
        expect(calledActions()).not.toContain('verify_proxy_relationships');

        resolveRefresh(state);

        // The pure proxy account exists, so the delegate sync must fire once unblocked.
        await waitFor(() => expect(calledActions()).toContain('sync_pure_proxy_delegates'));
    });

    it('scopes the initial refresh_pending to the opened multisig', async () => {
        const state = makeMultisigState();
        walletState.value = state;
        selectedAddress.value = MULTISIG_ADDRESS;

        sendMessageMock.mockImplementation(() => Promise.resolve(state));

        render(<MultisigDetails />);
        await waitFor(() => expect(calledActions()).toContain('refresh_pending'));

        const refreshCall = sendMessageMock.mock.calls.find((call) => call[0] === 'refresh_pending');
        expect(refreshCall?.[1]).toEqual({ multisigAddress: MULTISIG_ADDRESS });
    });

    it('shows every grant an ownership transfer moves, who keeps access, and what it reserves', async () => {
        const state = makeMultisigState();
        const relation = (delegateAddress: string, proxyType: string, delay: number) => ({
            id: `${delegateAddress}:${proxyType}`,
            kind: KIND.pure_proxy,
            delegateAddress,
            realAddress: PURE_PROXY_ADDRESS,
            proxyType,
            delay,
            createdAt: '2024-01-01T00:00:00.000Z',
            realPaysFee: false,
        });
        state.proxyRelationships = [
            relation(MULTISIG_ADDRESS, 'Any', 7_200),
            relation(MULTISIG_ADDRESS, 'Transfer', 0),
            relation('OLD_ADDR', 'Staking', 0),
        ];
        state.accounts.push({
            id: 'acct_former',
            label: 'Former',
            address: 'OLD_ADDR',
            createdAt: '2024-01-01T00:00:00.000Z',
            signer: { kind: KIND.software },
        });
        walletState.value = state;
        selectedAddress.value = MULTISIG_ADDRESS;
        const costs = {
            estimatedFeeRao: '1000',
            multisigDepositRao: '196000000',
            depositRao: '33000000',
            operationalFreeBalanceRao: '0',
        };
        let tellCosts!: () => void;
        const told = new Promise<object>((resolve) => (tellCosts = () => resolve(costs)));
        sendMessageMock.mockImplementation((action: string) =>
            action === 'estimate_multisig_fee' ? told : Promise.resolve(state),
        );

        render(<MultisigDetails />);
        fireEvent.click((await screen.findAllByLabelText('More actions')).at(-1)!);
        fireEvent.click(await screen.findByText('Transfer ownership'));
        // Who signs, then who receives.
        for (let step = 0; step < 2; step++) fireEvent.click((await screen.findAllByText('Main')).at(-1)!);

        const password = await screen.findByPlaceholderText('Enter wallet password');
        fireEvent.input(password, { target: { value: 'pw' } });
        fireEvent.keyDown(password, { key: 'Enter' });
        expect(calledActions()).not.toContain('transfer_pure_proxy_ownership');
        tellCosts();
        expect(
            await screen.findByText(/These accounts keep their own access to this Pure Proxy: Former\./),
        ).toBeDefined();
        expect(await screen.findByText('0.196 TAO')).toBeDefined();
        expect(screen.getByText('Pure Proxy has insufficient balance for the proxy deposit.')).toBeDefined();
        const [, sent] = sendMessageMock.mock.calls.filter((call) => call[0] === 'estimate_multisig_fee').at(-1)!;
        expect((sent as { params: unknown }).params).toMatchObject({
            newOwnerAddress: 'ADDR_A',
            definitions: [
                { delegate: MULTISIG_ADDRESS, proxyType: 'Any', delay: 7_200 },
                { delegate: MULTISIG_ADDRESS, proxyType: 'Transfer', delay: 0 },
                { delegate: 'OLD_ADDR', proxyType: 'Staking', delay: 0 },
            ],
        });
    });

    it('omits Reject after the card-level Cancel for a Pure Proxy owned by a multisig', async () => {
        const state = makeMultisigState();
        state.proxyRelationships = [
            {
                id: 'pure_rel',
                kind: KIND.pure_proxy,
                delegateAddress: MULTISIG_ADDRESS,
                realAddress: PURE_PROXY_ADDRESS,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2024-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        state.pendingAnnouncements = [
            {
                id: 'ann_1',
                realAddress: PURE_PROXY_ADDRESS,
                delegateAddress: MULTISIG_ADDRESS,
                callHash: '0x1234',
                callDataHex: '0x0400',
                description: 'proxy.proxy',
                announcedAtBlock: 100,
                delay: 10,
                proxyType: 'Any',
                status: 'pending',
                createdAt: '2024-01-01T00:00:00.000Z',
            },
        ];
        walletState.value = state;
        selectedAddress.value = MULTISIG_ADDRESS;
        sendMessageMock.mockImplementation(() => Promise.resolve(state));

        render(<MultisigDetails />);

        fireEvent.click(await screen.findByText('Cancel'));
        expect(await screen.findByText('Withdraw announcement')).toBeDefined();
        expect(screen.queryByText('Reject as account owner')).toBeNull();
        expect(screen.queryByText('Reject announcement')).toBeNull();
    });
});
