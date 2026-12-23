// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { KIND, type VaultAccountPublicInfo } from '../../../../shared/types';
import { initLanguage } from '../../../../i18n';

const ADDR = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const HK = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_main',
    label: 'Main',
    address: ADDR,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const activeAccountSig = signal<VaultAccountPublicInfo | null>(ACCOUNT);
const showBalancesSig = signal(true);

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));

vi.mock('../../../lib/api', () => ({ sendMessage: (...a: unknown[]) => sendMessageMock(...a) }));
vi.mock('../../../lib/navigate', () => ({ pop: vi.fn(), push: vi.fn() }));
const walletStateSig = signal({
    accounts: [ACCOUNT],
    hasVault: true,
    isLocked: false,
});
const selectAccountMock = vi.fn();

vi.mock('../../../lib/store', () => ({
    activeAccount: activeAccountSig,
    walletState: walletStateSig,
    selectAccount: (...args: unknown[]) => selectAccountMock(...args),
    showBalances: showBalancesSig,
    lockActionMode: signal(null),
    lockNetuidPrefill: signal(null),
    lockHotkeyPrefill: signal(null),
    lockPerpetualPrefill: signal(null),
}));

vi.mock('../../../components/Header', () => ({ Header: () => <div data-testid="header" /> }));
vi.mock('../../../components/AccountSummaryCard', () => ({
    AccountSummaryCard: () => <div data-testid="account-summary-card" />,
}));
vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ children, footer, open }: any) => (
        <div data-testid="bottom-sheet">
            {open && children}
            {open && footer}
        </div>
    ),
}));
vi.mock('../../../components/SubnetIcon', () => ({ SubnetIcon: () => <span data-testid="subnet-icon" /> }));
vi.mock('../../../components/ui', () => ({
    OrbitSpinner: () => <span data-testid="spinner" />,
    Button: ({ children, ...p }: any) => <button {...p}>{children}</button>,
    Badge: ({ children }: any) => <span>{children}</span>,
    Identicon: () => <span data-testid="identicon" />,
    CopyButton: () => <span data-testid="copy-btn" />,
    AccountListItem: ({ account, onClick }: any) => (
        <button data-testid={`account-item-${account.address.slice(0, 6)}`} onClick={onClick}>
            {account.label}
        </button>
    ),
}));

const ROW_LOCK = {
    netuid: 1,
    lock: { lockedMassRao: '1000000000', conviction: '0', lastUpdate: 0, perpetual: false, hotkey: HK },
};

function mockMessages(locks: unknown[]) {
    sendMessageMock.mockImplementation((action: string) => {
        switch (action) {
            case 'get_locks_with_hotkeys':
                return Promise.resolve(locks);
            case 'get_subnet_metadata':
                return Promise.resolve([]);
            case 'get_unlock_rate':
                return Promise.resolve({ unlockRate: 0 });
            case 'get_validator_names':
                return Promise.resolve({});
            default:
                return Promise.resolve({});
        }
    });
}

let LockedStake: typeof import('../LockedStake').LockedStake;

beforeAll(async () => {
    await initLanguage();
});

beforeEach(async () => {
    sendMessageMock.mockReset();
    activeAccountSig.value = ACCOUNT;
    showBalancesSig.value = true;
    ({ LockedStake } = await import('../LockedStake'));
});

afterEach(cleanup);

describe('LockedStake — Lock Stake CTA placement', () => {
    it('pins the Lock Stake CTA to a screen footer when locks exist', async () => {
        mockMessages([ROW_LOCK]);
        const { container, getByText } = render(<LockedStake />);

        await waitFor(() => expect(getByText('Lock Stake')).toBeTruthy());
        const footer = container.querySelector('.screen-footer');
        expect(footer).toBeTruthy();
        expect(footer?.textContent).toContain('Lock Stake');
    });

    it('renders empty-state message with footer CTA when there are no locks', async () => {
        mockMessages([]);
        const { container, getByText } = render(<LockedStake />);

        await waitFor(() => expect(getByText('No active locks')).toBeTruthy());
        expect(container.querySelector('.screen-footer')).toBeTruthy();
        expect(getByText('Lock Stake')).toBeTruthy();
    });
});

describe('LockedStake — whose locks they are', () => {
    const OTHER: VaultAccountPublicInfo = { ...ACCOUNT, id: 'acct_other', label: 'Other', address: HK };

    it("keeps an account's locks when a former account's arrive after them", async () => {
        const answers: Record<string, (locks: unknown[]) => void> = {};
        sendMessageMock.mockImplementation((action: string, payload: { address: string }) => {
            if (action === 'get_locks_with_hotkeys')
                return new Promise((resolve) => {
                    answers[payload.address] = resolve;
                });
            return Promise.resolve(action === 'get_subnet_metadata' ? [] : { unlockRate: 0 });
        });
        const { findByText, queryByText } = render(<LockedStake />);
        await act(async () => {
            activeAccountSig.value = OTHER;
        });
        await act(async () => answers[OTHER.address]([{ ...ROW_LOCK, netuid: 64 }]));
        await findByText('Subnet 64');
        await act(async () => {
            answers[ACCOUNT.address]([ROW_LOCK]);
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(queryByText('Subnet 1')).toBeNull();
        expect(queryByText('Subnet 64')).not.toBeNull();
    });

    it.each([
        ['an account that signs', KIND.software, false],
        ['a watched account', KIND.watch_only, true],
    ])('offers to act on the lock of %s', async (_, kind, disabled) => {
        mockMessages([ROW_LOCK]);
        activeAccountSig.value = { ...ACCOUNT, signer: { kind } } as VaultAccountPublicInfo;
        const { findByText, getByText } = render(<LockedStake />);
        fireEvent.click(await findByText('Subnet 1'));
        for (const action of ['Lock More', 'Move Lock', 'Switch to Perpetual'])
            expect((getByText(action) as HTMLButtonElement).disabled).toBe(disabled);
    });
});

describe('LockedStake — error resilience', () => {
    it('shows locks with fallback subnet names when get_subnet_metadata fails', async () => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_locks_with_hotkeys') return Promise.resolve([ROW_LOCK]);
            if (action === 'get_subnet_metadata') return Promise.reject(new Error('meta failed'));
            if (action === 'get_unlock_rate') return Promise.resolve({ unlockRate: 0 });
            if (action === 'get_validator_names') return Promise.resolve({});
            return Promise.resolve({});
        });
        const { getByText } = render(<LockedStake />);
        await waitFor(() => expect(getByText('Subnet 1')).toBeTruthy());
    });

    it('shows locks when get_unlock_rate fails', async () => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_locks_with_hotkeys') return Promise.resolve([ROW_LOCK]);
            if (action === 'get_subnet_metadata') return Promise.resolve([]);
            if (action === 'get_unlock_rate') return Promise.reject(new Error('rate failed'));
            if (action === 'get_validator_names') return Promise.resolve({});
            return Promise.resolve({});
        });
        const { container } = render(<LockedStake />);
        await waitFor(() => expect(container.querySelector('.list-group')).toBeTruthy());
    });

    it('shows empty state (no locks list) when get_locks_with_hotkeys fails', async () => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_locks_with_hotkeys') return Promise.reject(new Error('rpc down'));
            return Promise.resolve({});
        });
        const { container, getByText } = render(<LockedStake />);
        await waitFor(() => expect(getByText('No active locks')).toBeTruthy());
        // locks list is not shown
        expect(container.querySelector('.list-group')).toBeNull();
    });

    it('shows AlertSheet with error description and retry button when get_locks_with_hotkeys fails', async () => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_locks_with_hotkeys') return Promise.reject(new Error('rpc down'));
            return Promise.resolve({});
        });
        const { getByText } = render(<LockedStake />);

        // AlertSheet description — rendered inside BottomSheet children when open=true
        await waitFor(() =>
            expect(
                getByText('Network error. The network may be temporarily overloaded. Please try again.'),
            ).toBeTruthy(),
        );
        // Retry action button from lockedStake.retry key
        expect(getByText('Try again')).toBeTruthy();
    });

    it('availability fetch failure does not show error sheet', async () => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_locks_with_hotkeys') return Promise.resolve([ROW_LOCK]);
            if (action === 'get_subnet_metadata') return Promise.resolve([]);
            if (action === 'get_unlock_rate') return Promise.resolve({ unlockRate: 0 });
            if (action === 'get_validator_names') return Promise.resolve({});
            if (action === 'get_stake_availability') return Promise.reject(new Error('avail failed'));
            return Promise.resolve({});
        });
        const { container, queryByText } = render(<LockedStake />);
        await waitFor(() => expect(container.querySelector('.list-group')).toBeTruthy());
        expect(queryByText('Retry')).toBeNull();
    });
});

describe('LockedStake — useCallback stability', () => {
    it('does not re-fetch when account object reference changes but address stays the same', async () => {
        mockMessages([]);
        render(<LockedStake />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());
        const callCount = sendMessageMock.mock.calls.length;
        act(() => {
            activeAccountSig.value = { ...ACCOUNT, createdAt: '2099-01-01T00:00:00.000Z' };
        });
        await new Promise((r) => setTimeout(r, 50));
        expect(sendMessageMock.mock.calls.length).toBe(callCount);
    });
});

describe('LockedStake — decay projection i18n', () => {
    it('renders decay projection from i18n for decaying lock', async () => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_locks_with_hotkeys')
                return Promise.resolve([{ netuid: 1, lock: { ...ROW_LOCK.lock, perpetual: false } }]);
            if (action === 'get_subnet_metadata') return Promise.resolve([]);
            if (action === 'get_unlock_rate') return Promise.resolve({ unlockRate: 648_000 });
            if (action === 'get_validator_names') return Promise.resolve({});
            return Promise.resolve({});
        });

        const { container, queryByText } = render(<LockedStake />);
        await waitFor(() => expect(container.querySelector('.list-group')).toBeTruthy());

        // Click the first lock row to open the detail sheet
        const lockRow = container.querySelector('.list-row') as HTMLElement;
        expect(lockRow).toBeTruthy();
        fireEvent.click(lockRow);

        // Decay projection should show ~62d (unlockRate=648000, block=12s → ~62.4 days)
        await waitFor(() => expect(queryByText(/~\d+d/)).toBeTruthy());
    });
});
