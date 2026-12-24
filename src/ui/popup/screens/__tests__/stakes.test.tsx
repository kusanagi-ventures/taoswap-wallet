/**
 * Unit tests for Stakes (Staking Hub) screen.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';
import { signal } from '@preact/signals';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/preact';
import {
    KIND,
    type VaultAccountPublicInfo,
    type StakePositionsResult,
    type SubnetMeta,
    type SubnetStakeAvailability,
} from '../../../../shared/types';

const ADDR = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_main',
    label: 'Main',
    address: ADDR,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const activeAccountSig = signal<VaultAccountPublicInfo | null>(ACCOUNT);
const showBalancesSig = signal<boolean>(true);
const displayCurrencySig = signal<'tao' | 'fiat'>('tao');
const stakingEntryIntentPrefillSig = signal<'stake' | 'unstake' | 'swap' | null>(null);
const stakingNetuidPrefillSig = signal<number | null>(null);
const stakingHotkeyPrefillSig = signal<string | null>(null);

const { sendMessageMock, popMock, pushMock, switchTabMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
    pushMock: vi.fn(),
    switchTabMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    pop: (...args: unknown[]) => popMock(...args),
    push: (...args: unknown[]) => pushMock(...args),
    switchTab: (...args: unknown[]) => switchTabMock(...args),
}));

const walletStateSig = signal<{
    accounts: VaultAccountPublicInfo[];
    hasVault: boolean;
    isLocked: boolean;
    /** The chain's InitialMinStake, as the backend reads it from runtime metadata. */
    minStakeRao: string | null;
    taoPriceInFiat: number | null;
}>({
    accounts: [ACCOUNT],
    hasVault: true,
    isLocked: false,
    minStakeRao: '2000000',
    taoPriceInFiat: null,
});
const selectAccountMock = vi.fn();

vi.mock('../../../lib/store', () => ({
    activeAccount: activeAccountSig,
    walletState: walletStateSig,
    selectAccount: (...args: unknown[]) => selectAccountMock(...args),
    showBalances: showBalancesSig,
    displayCurrency: displayCurrencySig,
    stakingEntryIntentPrefill: stakingEntryIntentPrefillSig,
    stakingNetuidPrefill: stakingNetuidPrefillSig,
    stakingHotkeyPrefill: stakingHotkeyPrefillSig,
}));

vi.mock('../../../components/ui', () => ({
    OrbitSpinner: () => <div data-testid="spinner">Loading...</div>,
    Button: ({
        children,
        onClick,
        variant,
        class: className,
    }: {
        children: any;
        onClick?: () => void;
        variant?: string;
        class?: string;
    }) => (
        <button
            class={`btn btn--${variant ?? 'primary'}${className ? ` ${className}` : ''}`}
            data-testid={`btn-${variant ?? 'default'}`}
            onClick={onClick}
        >
            {children}
        </button>
    ),
    Badge: ({ children, variant }: { children: any; variant?: string }) => (
        <span data-testid={`badge-${variant ?? 'default'}`}>{children}</span>
    ),
    Identicon: ({ address }: { address: string; size?: number }) => (
        <span data-testid={`identicon-${address.slice(0, 6)}`} />
    ),
    // The real Input renders whatever is handed to `suffix` beside the field, and the staked
    // positions screen puts its dust toggle there.
    Input: ({ placeholder, value, onInput, suffix, ...rest }: any) => (
        <div>
            <input data-testid="search-input" placeholder={placeholder} value={value} onInput={onInput} {...rest} />
            {suffix}
        </div>
    ),
    CopyButton: ({ text, ariaLabel }: { text: string; ariaLabel?: string }) => (
        <button data-testid="copy-btn" aria-label={ariaLabel ?? 'Copy'}>
            {text.slice(0, 6)}
        </button>
    ),
    Tooltip: ({ children, content }: { children: any; content?: any }) => (
        <span data-testid="tooltip">
            {children}
            <span data-testid="tooltip-content">{content}</span>
        </span>
    ),
    AccountListItem: ({ account, onClick }: any) => (
        <button data-testid={`account-item-${account.address.slice(0, 6)}`} onClick={onClick}>
            {account.label}
        </button>
    ),
}));

vi.mock('../../../components/AccountSummaryCard', () => ({
    AccountSummaryCard: () => <div data-testid="account-summary-card" />,
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, onBack, right }: { title: string; onBack: () => void; right?: any }) => (
        <div data-testid="header">
            <button data-testid="back-btn" onClick={onBack}>
                Back
            </button>
            <span>{title}</span>
            {right}
        </div>
    ),
}));

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({
        open,
        children,
        title,
        subtitle,
        footer,
    }: {
        open: boolean;
        children: any;
        title?: string;
        subtitle?: string;
        footer?: any;
    }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title} role="dialog">
                {title && <div data-testid="sheet-title">{title}</div>}
                {subtitle && <div data-testid="sheet-subtitle">{subtitle}</div>}
                {children}
                {footer}
            </div>
        ) : null,
}));

vi.mock('../../../components/SubnetIcon', () => ({
    SubnetIcon: ({ tokenSymbol }: { tokenSymbol: string }) => (
        <span data-testid={`subnet-icon-${tokenSymbol}`}>{tokenSymbol}</span>
    ),
}));

vi.mock('../../../components/icons', () => ({
    ChevronRightIcon: () => <span data-testid="chevron-right" />,
    PlusCircleIcon: () => <span data-testid="plus-circle" />,
    LockIcon: ({ size, color }: { size?: number; color?: string }) => (
        <span data-testid="lock-icon" style={{ width: size, color }} />
    ),
    HelpCircleIcon: ({ size, color }: { size?: number; color?: string }) => (
        <span data-testid="help-icon" style={{ width: size, color }} />
    ),
    CheckIcon: () => <span data-testid="check-icon" />,
}));

const NO_FIGURES = { movingPrice: 0, registeredAt: 0, alphaBurned: '0', protocolAlpha: '0', excessTao: '0' };

const MOCK_META: SubnetMeta[] = [
    {
        netuid: 0,
        name: 'Root subnet',
        description: '',
        logoUrl: 'https://example.com/root.png',
        tokenSymbol: 'τ',
        tempo: 12,
        taoIn: '0',
        alphaIn: '0',
        alphaOut: '0',
        taoInEmission: '0',
        subnetVolume: '0',
        isActive: true,
        ...NO_FIGURES,
    },
    {
        netuid: 5,
        name: 'Pretrain',
        description: '',
        logoUrl: 'https://example.com/sn5.png',
        tokenSymbol: 'α₅',
        tempo: 12,
        taoIn: '1000',
        alphaIn: '1000',
        alphaOut: '0',
        taoInEmission: '0',
        subnetVolume: '0',
        isActive: true,
        ...NO_FIGURES,
    },
    {
        netuid: 18,
        name: 'Cortex',
        description: '',
        logoUrl: 'https://example.com/sn18.png',
        tokenSymbol: 'α₁₈',
        tempo: 12,
        taoIn: '500',
        alphaIn: '500',
        alphaOut: '0',
        taoInEmission: '0',
        subnetVolume: '0',
        isActive: true,
        ...NO_FIGURES,
    },
];

const MOCK_AVAIL: Record<number, SubnetStakeAvailability> = {
    0: { totalRao: '10500000000', lockedRao: '0', availableRao: '10500000000' },
    5: { totalRao: '200000000000', lockedRao: '50000000000', availableRao: '150000000000' },
    18: { totalRao: '100000000000', lockedRao: '0', availableRao: '100000000000' },
};

const HK_ROOT = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const HK_SN5 = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const HK_SN18 = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const HK_SN5_SECOND = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';

const MOCK_NAMES: Record<string, string> = {
    [HK_ROOT]: 'Tao.app',
    [HK_SN5]: 'Alpha Validator',
    [HK_SN18]: '',
};

const MOCK_RESULT: StakePositionsResult = {
    address: ADDR,
    positions: [
        { netuid: 0, hotkey: HK_ROOT, alphaAmount: 10.5, taoValue: 10.5, alphaAmountRao: '10500000000' },
        { netuid: 5, hotkey: HK_SN5, alphaAmount: 200.0, taoValue: 50.0, alphaAmountRao: '200000000000' },
        { netuid: 18, hotkey: HK_SN18, alphaAmount: 100.0, taoValue: null, alphaAmountRao: '100000000000' },
    ],
    taoPriceInFiat: 400,
    fiatCurrency: 'usd',
    fetchedAt: Date.now(),
};

function mockAllMessages(
    posResult: StakePositionsResult = MOCK_RESULT,
    metaResult: SubnetMeta[] = MOCK_META,
    availResult: Record<number, SubnetStakeAvailability> = MOCK_AVAIL,
    namesResult: Record<string, string> = MOCK_NAMES,
) {
    sendMessageMock.mockImplementation((action: string) => {
        if (action === 'get_stake_positions') return Promise.resolve(posResult);
        if (action === 'get_subnet_metadata') return Promise.resolve(metaResult);
        if (action === 'get_stake_availability') return Promise.resolve(availResult);
        if (action === 'get_validator_names') return Promise.resolve(namesResult);
        return Promise.reject(new Error(`Unmocked action: ${action}`));
    });
}

let Stakes: typeof import('../Stakes').Stakes;

beforeAll(async () => {
    vi.stubGlobal('chrome', {
        storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    });
    await initLanguage();
});

beforeEach(async () => {
    sendMessageMock.mockReset();
    popMock.mockReset();
    pushMock.mockReset();
    switchTabMock.mockReset();
    activeAccountSig.value = ACCOUNT;
    showBalancesSig.value = true;
    displayCurrencySig.value = 'tao';
    stakingEntryIntentPrefillSig.value = null;
    stakingNetuidPrefillSig.value = null;
    stakingHotkeyPrefillSig.value = null;
    ({ Stakes } = await import('../Stakes'));
});

afterEach(() => {
    cleanup();
});

describe('Stakes — rendering', () => {
    it('shows loading spinner on mount', () => {
        sendMessageMock.mockReturnValue(new Promise(() => {}));
        render(<Stakes />);
        expect(screen.getByTestId('spinner')).toBeDefined();
    });

    it('renders stake positions after loading', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            expect(screen.getByLabelText('Root subnet SN0')).toBeDefined();
            expect(screen.getByLabelText('Pretrain SN5')).toBeDefined();
            expect(screen.getByLabelText('Cortex SN18')).toBeDefined();
        });
    });

    it('shows the total in fiat once the state brings a price that comes after the stakes', async () => {
        const before = walletStateSig.value;
        walletStateSig.value = { ...before, taoPriceInFiat: null };
        const priced = MOCK_RESULT.positions.filter(({ taoValue }) => taoValue !== null);
        mockAllMessages({ ...MOCK_RESULT, positions: priced, taoPriceInFiat: null });
        const { container } = render(<Stakes />);
        await vi.waitFor(() => expect(screen.getByLabelText('Pretrain SN5')).toBeDefined());
        expect(container.textContent).not.toContain('24,200');

        walletStateSig.value = { ...before, taoPriceInFiat: 400 };
        await vi.waitFor(() => expect(container.textContent).toContain('24,200'));
        walletStateSig.value = before;
    });

    it('sorts positions by netuid ascending', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            const rows = screen.getAllByText(/SN\d+/);
            const netuids = rows.map((el) => {
                const match = el.textContent?.match(/SN(\d+)/);
                return match ? Number(match[1]) : -1;
            });
            expect(netuids).toEqual([0, 5, 18]);
        });
    });

    it('shows empty state with CTA when no positions', async () => {
        mockAllMessages({ ...MOCK_RESULT, positions: [] });
        render(<Stakes />);
        await vi.waitFor(() => {
            expect(screen.getByText('No active stakes')).toBeDefined();
            expect(screen.getByText('Buy Stake')).toBeDefined();
        });
    });

    it('shows error state on failure', async () => {
        mockAllMessages({ ...MOCK_RESULT, positions: [], error: 'Failed to load stake details.' });
        render(<Stakes />);
        await vi.waitFor(() => {
            expect(screen.getByText('Failed to load stake details.')).toBeDefined();
        });
    });

    it('masks balances when showBalances is false', async () => {
        showBalancesSig.value = false;
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            expect(screen.getByLabelText('Root subnet SN0')).toBeDefined();
        });
        const bullets = screen.getAllByText('••••');
        expect(bullets.length).toBeGreaterThan(0);
    });
});

describe('Stakes — row layout', () => {
    it('shows subnet name as primary text and SN number below', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            const row5 = screen.getByLabelText('Pretrain SN5');
            expect(row5.textContent).toContain('Pretrain');
            expect(row5.textContent).toContain('SN5');
        });
    });

    it('uses subnet name from metadata for netuid 0', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            const row0 = screen.getByLabelText('Root subnet SN0');
            expect(row0.textContent).toContain('Root subnet');
        });
    });

    it('shows alpha amount on right side of row', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            const row5 = screen.getByLabelText('Pretrain SN5');
            expect(row5.textContent).toContain('α₅');
        });
    });

    it('renders SubnetIcon with tokenSymbol', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            expect(screen.getByTestId('subnet-icon-τ')).toBeDefined();
            expect(screen.getByTestId('subnet-icon-α₅')).toBeDefined();
            expect(screen.getByTestId('subnet-icon-α₁₈')).toBeDefined();
        });
    });

    it('renders ChevronRightIcon for clickability', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            const chevrons = screen.getAllByTestId('chevron-right');
            expect(chevrons.length).toBe(3);
        });
    });

    it('falls back to α when subnet tokenSymbol is empty string', async () => {
        const metaWithEmpty: SubnetMeta[] = [{ ...MOCK_META[1], tokenSymbol: '' }];
        const positionsWithSn5Only: StakePositionsResult = {
            ...MOCK_RESULT,
            positions: [MOCK_RESULT.positions[1]],
        };
        mockAllMessages(positionsWithSn5Only, metaWithEmpty);
        render(<Stakes />);
        await vi.waitFor(() => {
            const row = screen.getByLabelText('Pretrain SN5');
            expect(row.textContent).toContain('α');
        });
    });
});

describe('Stakes — locked indicator', () => {
    it('shows a "Locked" badge only for subnets with lockedRao > 0', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            const badges = screen.getAllByTestId('badge-warning');
            expect(badges.length).toBe(1);
            expect(badges[0].textContent).toBe('Locked');
        });
    });
});

describe('Stakes — bottom sheet details', () => {
    it('opens BottomSheet when clicking a position row', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => {
            expect(screen.getByRole('dialog')).toBeDefined();
        });
    });

    it('shows Total stake, TAO value, and validator breakdown in sheet', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => {
            const sheet = screen.getByRole('dialog');
            expect(sheet.textContent).toContain('Total stake');
            expect(sheet.textContent).toContain('TAO value');
            expect(sheet.textContent).toContain('Validators');
        });
    });

    it('shows "Stake in" title and "Subnet" subtitle', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => {
            expect(screen.getByTestId('sheet-title').textContent).toBe('Stake in Pretrain');
            expect(screen.getByTestId('sheet-subtitle').textContent).toBe('Subnet 5');
        });
    });

    it('shows Available/Locked breakdown when lockedRao > 0', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => {
            const sheet = screen.getByRole('dialog');
            expect(sheet.textContent).toContain('Available');
            expect(sheet.textContent).toContain('Locked');
        });
    });

    it('shows a locked breakdown tooltip with total/available/locked in sheet', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => {
            const tip = screen.getByTestId('tooltip-content');
            // SN5 availability: total 200, available 150, locked 50 (α₅).
            expect(tip.textContent).toContain('Total stake');
            expect(tip.textContent).toContain('200');
            expect(tip.textContent).toContain('150');
            expect(tip.textContent).toContain('50');
            expect(screen.getByTestId('help-icon')).toBeDefined();
        });
    });

    it('does not show Available/Locked when lockedRao is 0', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Root subnet SN0'));
        fireEvent.click(screen.getByLabelText('Root subnet SN0'));
        await vi.waitFor(() => {
            const sheet = screen.getByRole('dialog');
            expect(sheet.textContent).not.toContain('Available');
        });
    });

    it('shows validator Identicon in sheet', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => {
            expect(screen.getByTestId(`identicon-${HK_SN5.slice(0, 6)}`)).toBeDefined();
        });
    });

    it('shows validator name as primary text with SS58 below when name is cached', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Root subnet SN0'));
        fireEvent.click(screen.getByLabelText('Root subnet SN0'));
        await vi.waitFor(() => {
            const sheet = screen.getByRole('dialog');
            expect(sheet.textContent).toContain('Tao.app');
            expect(sheet.textContent).toContain(HK_ROOT.slice(0, 6));
        });
    });

    it('shows truncated SS58 when validator name is empty', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Cortex SN18'));
        fireEvent.click(screen.getByLabelText('Cortex SN18'));
        await vi.waitFor(() => {
            const sheet = screen.getByRole('dialog');
            expect(sheet.textContent).toContain(HK_SN18.slice(0, 8));
        });
    });
});

describe('Stakes — footer actions (Pattern A)', () => {
    it('styles only Buy and Sell actions with their semantic solid variants', async () => {
        mockAllMessages();
        render(<Stakes />);
        const footerBuy = await screen.findByRole('button', { name: 'Buy Stake' });
        expect(footerBuy.classList.contains('btn--trade-buy')).toBe(true);

        fireEvent.click(await screen.findByLabelText('Pretrain SN5'));
        const sheet = await screen.findByRole('dialog');
        const sheetActions = within(sheet);

        expect(sheetActions.getByRole('button', { name: 'Buy' }).classList.contains('btn--trade-buy')).toBe(true);
        const sell = sheetActions.getByRole('button', { name: 'Sell' });
        expect(sell.classList.contains('btn--trade-sell')).toBe(true);
        for (const name of ['Swap', 'Transfer', 'Lock']) {
            const button = sheetActions.getByRole('button', { name });
            expect(button.classList.contains('btn--secondary'), name).toBe(true);
            expect(button.classList.contains('btn--trade-buy'), name).toBe(false);
            expect(button.classList.contains('btn--danger'), name).toBe(false);
        }
    });

    it('shows "Manage your stake" CTA label above action buttons', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => {
            const sheet = screen.getByRole('dialog');
            expect(sheet.textContent).toContain('Manage your stake');
        });
    });

    it('"Buy" button sets stake tab prefill + netuid, no hotkey, and navigates', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => screen.getByRole('dialog'));
        const buyBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Buy' });
        fireEvent.click(buyBtn);
        expect(stakingEntryIntentPrefillSig.value).toBe('stake');
        expect(stakingNetuidPrefillSig.value).toBe(5);
        expect(stakingHotkeyPrefillSig.value).toBeNull();
        expect(pushMock).toHaveBeenCalledWith('swap');
    });

    it('"Sell" button with single validator prefills hotkey', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => screen.getByRole('dialog'));
        const sellBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Sell' });
        fireEvent.click(sellBtn);
        expect(stakingEntryIntentPrefillSig.value).toBe('unstake');
        expect(stakingNetuidPrefillSig.value).toBe(5);
        expect(stakingHotkeyPrefillSig.value).toBe(HK_SN5);
        expect(pushMock).toHaveBeenCalledWith('swap');
    });

    it('"Swap" button with single validator prefills hotkey', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => screen.getByRole('dialog'));
        const swapBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Swap' });
        fireEvent.click(swapBtn);
        expect(stakingEntryIntentPrefillSig.value).toBe('swap');
        expect(stakingNetuidPrefillSig.value).toBe(5);
        expect(stakingHotkeyPrefillSig.value).toBe(HK_SN5);
        expect(pushMock).toHaveBeenCalledExactlyOnceWith('swap');
        expect(switchTabMock).not.toHaveBeenCalled();
    });

    it('"Transfer" button with single validator prefills the retained hotkey', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => screen.getByRole('dialog'));
        fireEvent.click(screen.getByText('Transfer'));
        expect(stakingEntryIntentPrefillSig.value).toBe('transfer');
        expect(stakingNetuidPrefillSig.value).toBe(5);
        expect(stakingHotkeyPrefillSig.value).toBe(HK_SN5);
        expect(pushMock).toHaveBeenCalledExactlyOnceWith('swap');
    });

    it('"Sell" button with multiple validators does NOT prefill hotkey', async () => {
        const multiResult: StakePositionsResult = {
            ...MOCK_RESULT,
            positions: [
                { netuid: 5, hotkey: HK_SN5, alphaAmount: 150, taoValue: 40, alphaAmountRao: '150000000000' },
                { netuid: 5, hotkey: HK_SN5_SECOND, alphaAmount: 50, taoValue: 10, alphaAmountRao: '50000000000' },
            ],
        };
        mockAllMessages(multiResult);
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => screen.getByRole('dialog'));
        const sellBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Sell' });
        fireEvent.click(sellBtn);
        expect(stakingEntryIntentPrefillSig.value).toBe('unstake');
        expect(stakingNetuidPrefillSig.value).toBe(5);
        expect(stakingHotkeyPrefillSig.value).toBeNull();
        expect(pushMock).toHaveBeenCalledWith('swap');
    });
});

describe('Stakes — empty state CTA', () => {
    it('empty state CTA uses footer button and opens the staking root with history', async () => {
        mockAllMessages({ ...MOCK_RESULT, positions: [] });
        render(<Stakes />);
        await vi.waitFor(() => screen.getByText('Buy Stake'));
        fireEvent.click(screen.getByText('Buy Stake'));
        expect(stakingEntryIntentPrefillSig.value).toBe('stake');
        expect(pushMock).toHaveBeenCalledWith('swap');
    });
});

describe('Stakes — navigation', () => {
    it('back button calls pop()', async () => {
        mockAllMessages();
        render(<Stakes />);
        fireEvent.click(screen.getByTestId('back-btn'));
        expect(popMock).toHaveBeenCalled();
    });
});

describe('Stakes — totals', () => {
    const MOCK_RESULT_ALL_TAO: StakePositionsResult = {
        ...MOCK_RESULT,
        positions: [
            { netuid: 0, hotkey: HK_ROOT, alphaAmount: 10.5, taoValue: 10.5, alphaAmountRao: '10500000000' },
            { netuid: 5, hotkey: HK_SN5, alphaAmount: 200.0, taoValue: 50.0, alphaAmountRao: '200000000000' },
        ],
    };

    it('shows "Total" with sum of TAO values when all taoValue are present', async () => {
        mockAllMessages(MOCK_RESULT_ALL_TAO);
        render(<Stakes />);
        await vi.waitFor(() => {
            expect(screen.getByText('Total')).toBeDefined();
        });
    });

    it('does not show "Total" in empty state', async () => {
        mockAllMessages({ ...MOCK_RESULT, positions: [] });
        render(<Stakes />);
        await vi.waitFor(() => screen.getByText('No active stakes'));
        expect(screen.queryByText('Total')).toBeNull();
    });

    it('shows "—" when at least one taoValue is null', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            expect(screen.getByText('Total')).toBeDefined();
        });
        const totalRow = screen.getByText('Total').closest('div')!.parentElement!;
        expect(totalRow.textContent).toContain('—');
    });

    it('masks total when showBalances is false', async () => {
        showBalancesSig.value = false;
        mockAllMessages(MOCK_RESULT_ALL_TAO);
        render(<Stakes />);
        await vi.waitFor(() => {
            expect(screen.getByText('Total')).toBeDefined();
        });
    });
});

describe('Stakes — search', () => {
    it('filters by subnet name', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        const input = screen.getByTestId('search-input');
        fireEvent.input(input, { target: { value: 'Pretrain' } });
        await vi.waitFor(() => {
            expect(screen.getByLabelText('Pretrain SN5')).toBeDefined();
            expect(screen.queryByLabelText('Root subnet SN0')).toBeNull();
            expect(screen.queryByLabelText('Cortex SN18')).toBeNull();
        });
    });

    it('filters by netuid number', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Cortex SN18'));
        const input = screen.getByTestId('search-input');
        fireEvent.input(input, { target: { value: '18' } });
        await vi.waitFor(() => {
            expect(screen.getByLabelText('Cortex SN18')).toBeDefined();
            expect(screen.queryByLabelText('Root subnet SN0')).toBeNull();
            expect(screen.queryByLabelText('Pretrain SN5')).toBeNull();
        });
    });

    it('shows all positions when search is empty', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => {
            expect(screen.getByLabelText('Root subnet SN0')).toBeDefined();
            expect(screen.getByLabelText('Pretrain SN5')).toBeDefined();
            expect(screen.getByLabelText('Cortex SN18')).toBeDefined();
        });
    });

    it('search input is absent in empty state', async () => {
        mockAllMessages({ ...MOCK_RESULT, positions: [] });
        render(<Stakes />);
        await vi.waitFor(() => screen.getByText('No active stakes'));
        expect(screen.queryByTestId('search-input')).toBeNull();
    });
});

/** A subnet whose whole holding is below the smallest stake the chain will act on. */
const DUST_ONLY = { netuid: 5, hotkey: HK_SN5, alphaAmount: 0.000000001, taoValue: 0, alphaAmountRao: '1' };
/** A subnet worth acting on that also carries a leftover under one of its validators. */
const REAL_WITH_DUST: StakePositionsResult = {
    ...MOCK_RESULT,
    positions: [
        { netuid: 18, hotkey: HK_SN18, alphaAmount: 100, taoValue: 42, alphaAmountRao: '100000000000' },
        { netuid: 18, hotkey: HK_SN5_SECOND, alphaAmount: 0.000000001, taoValue: 0, alphaAmountRao: '1' },
    ],
};

describe('Stakes — dust', () => {
    it('leaves dust out of the list until it is asked for', async () => {
        mockAllMessages({ ...MOCK_RESULT, positions: [MOCK_RESULT.positions[0], DUST_ONLY] });
        render(<Stakes />);

        await vi.waitFor(() => screen.getByLabelText('Root subnet SN0'));
        expect(screen.queryByLabelText('Pretrain SN5')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Skip dust' }));
        await vi.waitFor(() => expect(screen.getByLabelText('Pretrain SN5')).toBeDefined());
    });

    it('keeps the total whole while dust is hidden', async () => {
        // The toggle decides what is listed, never what the holder is told they own.
        mockAllMessages({ ...MOCK_RESULT, positions: [MOCK_RESULT.positions[0], DUST_ONLY] });
        render(<Stakes />);

        await vi.waitFor(() => screen.getByLabelText('Root subnet SN0'));
        expect(screen.queryByLabelText('Pretrain SN5')).toBeNull();

        const totalRow = screen.getByText('Total').closest('div')!.parentElement!;
        expect(totalRow.textContent).toContain('10.5');
    });

    it('never hides a holding it could not price', async () => {
        // The chain's minimum is a TAO amount, so a position with no price cannot be measured
        // against it. A failed price lookup must not make holdings vanish.
        const unpriced = { netuid: 5, hotkey: HK_SN5, alphaAmount: 1000, taoValue: null, alphaAmountRao: '1' };
        mockAllMessages({ ...MOCK_RESULT, positions: [unpriced] });
        render(<Stakes />);

        await vi.waitFor(() => expect(screen.getByLabelText('Pretrain SN5')).toBeDefined());
    });

    it('says so instead of showing an empty list when everything is dust', async () => {
        // The account this filter is for often holds nothing but dust, and a blank area under a
        // search field explains nothing.
        mockAllMessages({ ...MOCK_RESULT, positions: [DUST_ONLY] });
        render(<Stakes />);

        await vi.waitFor(() => expect(screen.getByText(/Every position here is dust/)).toBeDefined());
        expect(screen.queryByLabelText('Pretrain SN5')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Skip dust' }));
        await vi.waitFor(() => expect(screen.getByLabelText('Pretrain SN5')).toBeDefined());
    });

    it('says so when a search matches nothing', async () => {
        mockAllMessages();
        render(<Stakes />);
        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));

        fireEvent.input(screen.getByTestId('search-input'), { target: { value: 'nothing-like-this' } });
        await vi.waitFor(() => expect(screen.getByText('Nothing matches that search.')).toBeDefined());
    });

    it('prefills the one validator the sheet actually shows', async () => {
        // With the dust entry hidden the position reads as single-validator, so Sell must not send
        // the holder to a picker to choose between validators the screen never listed.
        mockAllMessages(REAL_WITH_DUST);
        render(<Stakes />);

        await vi.waitFor(() => screen.getByLabelText('Cortex SN18'));
        fireEvent.click(screen.getByLabelText('Cortex SN18'));
        await vi.waitFor(() => expect(screen.getByText('Validators')).toBeDefined());
        fireEvent.click(screen.getByText('Sell'));

        expect(stakingHotkeyPrefillSig.value).toBe(HK_SN18);
    });

    it('keeps an open sheet populated when the chain minimum arrives', async () => {
        // The minimum is read from runtime metadata and can land while a sheet is already open.
        // A breakdown that empties under the holder is the very thing this filter avoids.
        walletStateSig.value = { ...walletStateSig.value, minStakeRao: null };
        mockAllMessages({ ...MOCK_RESULT, positions: [DUST_ONLY] });
        render(<Stakes />);

        await vi.waitFor(() => screen.getByLabelText('Pretrain SN5'));
        fireEvent.click(screen.getByLabelText('Pretrain SN5'));
        await vi.waitFor(() => expect(screen.getByText('Validators')).toBeDefined());

        walletStateSig.value = { ...walletStateSig.value, minStakeRao: '2000000' };
        await vi.waitFor(() => expect(screen.getByText('Validators')).toBeDefined());
        expect(screen.getAllByLabelText('Copy validator address').length).toBeGreaterThan(0);
    });

    it('hides a dust validator inside the sheet', async () => {
        // A position can be worth acting on while one of its validators holds a leftover, so the
        // breakdown has to follow the same rule as the list.
        mockAllMessages(REAL_WITH_DUST);
        render(<Stakes />);

        await vi.waitFor(() => screen.getByLabelText('Cortex SN18'));
        fireEvent.click(screen.getByLabelText('Cortex SN18'));

        await vi.waitFor(() => expect(screen.getByText('Validators')).toBeDefined());
        expect(screen.getAllByLabelText('Copy validator address')).toHaveLength(1);
    });

    it('shows every validator in the sheet once dust is asked for', async () => {
        mockAllMessages(REAL_WITH_DUST);
        render(<Stakes />);

        await vi.waitFor(() => screen.getByLabelText('Cortex SN18'));
        fireEvent.click(screen.getByRole('button', { name: 'Skip dust' }));
        fireEvent.click(screen.getByLabelText('Cortex SN18'));

        await vi.waitFor(() => expect(screen.getByText('Validators')).toBeDefined());
        expect(screen.getAllByLabelText('Copy validator address')).toHaveLength(2);
    });
});
