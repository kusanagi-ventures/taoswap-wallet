/**
 * Unit tests for homex (src/ui/popup/screens/__tests__/home.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { signal } from '@preact/signals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import {
    APPROVAL_KIND,
    KIND,
    type PopupState,
    type PortfolioSummary,
    type VaultAccountPublicInfo,
} from '../../../../shared/types';
import {
    DEFAULT_NETWORK,
    DEFAULT_AUTO_LOCK_MINUTES,
    DEFAULT_BLOCK_TIME_SECONDS,
    FINNEY_GENESIS_HASH,
    TAB_UI_PATH,
    TESTNET_GENESIS_HASH,
} from '../../../../shared/constants';
import { CONTRADICTORY_NODE_ERROR } from '../../../../shared/tx-messages';
import { TOUR_TARGETS } from '../../../tour/tourTargets';

const walletStateSig = signal<PopupState>({
    hasVault: true,
    isLocked: false,
    accounts: [],
    network: { ...DEFAULT_NETWORK },
    autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
    blockTimeSeconds: DEFAULT_BLOCK_TIME_SECONDS,
    permissions: [],
    pendingRequests: [],
    developerMode: false,
    devModeAutoDisableHours: 4,
    devModeEnabledAt: null,
    devModeExpiredNotice: false,
    verboseLogging: false,
    showTxCountdown: false,

    passkeyEnabled: false,
    pendingPureProxySetup: null,
    enabledDevAccounts: [],
    proxyRelationships: [],
    pendingAnnouncements: [],
    pureProxyMetas: [],
    taoPriceInFiat: null,
    fiatCurrency: 'usd',
    stakingPreferences: DEFAULT_STAKING_PREFERENCES,
    minStakeRao: null,
});

const activeAccountSig = signal<VaultAccountPublicInfo | null>(null);
const portfolioSig = signal<PortfolioSummary | null>(null);
const portfolioLoadingSig = signal(false);
const networkHealthSig = signal<string>('ok');
const showBalancesSig = signal<boolean>(true);
const selectedAddressSig = signal<string | null>(null);
const selectedProxyDetailIdSig = signal<string | null>(null);
const showThemeShortcutSig = signal<boolean>(false);
const showViewModeShortcutSig = signal<boolean>(false);
const stakingEntryIntentPrefillSig = signal<'stake' | 'unstake' | 'swap' | null>(null);
const stakingNetuidPrefillSig = signal<number | null>(null);
const stakingHotkeyPrefillSig = signal<string | null>(null);

const currentScreenSig = signal<string>('home');

const { pushMock, switchTabMock, requestPortfolioRefreshMock, selectAccountMock, openFullViewMock } = vi.hoisted(
    () => ({
        pushMock: vi.fn(),
        openFullViewMock: vi.fn(),
        switchTabMock: vi.fn(),
        requestPortfolioRefreshMock: vi.fn(),
        selectAccountMock: vi.fn(),
    }),
);

vi.mock('../../../lib/navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
    openFromHome: (open: () => void) => open(),
    currentScreen: currentScreenSig,
    switchTab: (...args: unknown[]) => switchTabMock(...args),
}));

vi.mock('../../../lib/ui-mode', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../lib/ui-mode')>()),
    openFullView: openFullViewMock,
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: vi.fn(async () => [{ netuid: 66, name: 'Sixty-six', logoUrl: '', tokenSymbol: 'x' }]),
}));

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
    activeAccount: activeAccountSig,
    selectedAddress: selectedAddressSig,
    selectedProxyDetailId: selectedProxyDetailIdSig,
    selectAccount: (...args: unknown[]) => selectAccountMock(...args),
    networkHealth: networkHealthSig,
    showBalances: showBalancesSig,
    toggleShowBalances: vi.fn(),
    requestPortfolioRefresh: (...args: unknown[]) => requestPortfolioRefreshMock(...args),
    portfolio: portfolioSig,
    portfolioLoading: portfolioLoadingSig,
    displayCurrency: signal('tao'),
    taoPriceInFiat: signal(null),
    showThemeShortcut: showThemeShortcutSig,
    showViewModeShortcut: showViewModeShortcutSig,
    stakingEntryIntentPrefill: stakingEntryIntentPrefillSig,
    stakingNetuidPrefill: stakingNetuidPrefillSig,
    stakingHotkeyPrefill: stakingHotkeyPrefillSig,
    lockActionMode: signal(null),
    lockNetuidPrefill: signal(null),
    lockHotkeyPrefill: signal(null),
}));

vi.mock('../../../components/BalanceCard', () => ({
    BalanceCard: () => <div data-testid="balance-card">Balance</div>,
}));

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, title, footer }: { open: boolean; children: any; title: string; footer?: any }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title} role="dialog">
                {children}
                {footer}
            </div>
        ) : null,
}));

vi.mock('../../../components/QuickControlsSheet', () => ({
    QuickControlsSheet: ({ open }: { open: boolean }) =>
        open ? (
            <div data-testid="quick-controls-sheet" role="dialog">
                QuickControls
            </div>
        ) : null,
}));

const ADDR = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const OTHER_ADDR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_main',
    label: 'Main',
    address: ADDR,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

function setupState() {
    walletStateSig.value = {
        hasVault: true,
        isLocked: false,
        accounts: [ACCOUNT],
        network: { ...DEFAULT_NETWORK },
        autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
        blockTimeSeconds: DEFAULT_BLOCK_TIME_SECONDS,
        permissions: [],
        pendingRequests: [],
        developerMode: false,
        devModeAutoDisableHours: 4,
        devModeEnabledAt: null,
        devModeExpiredNotice: false,
        verboseLogging: false,
        showTxCountdown: false,

        passkeyEnabled: false,
        pendingPureProxySetup: null,
        enabledDevAccounts: [],
        proxyRelationships: [],
        pendingAnnouncements: [],
        pureProxyMetas: [],
        pureProxyChainStatuses: {},
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };
    activeAccountSig.value = ACCOUNT;
    networkHealthSig.value = 'ok';
    showBalancesSig.value = true;
    showThemeShortcutSig.value = false;
    showViewModeShortcutSig.value = false;
    stakingEntryIntentPrefillSig.value = null;
}

let Home: typeof import('../Home').Home;

beforeAll(async () => {
    await initLanguage();
});

beforeEach(async () => {
    vi.useFakeTimers();
    pushMock.mockReset();
    switchTabMock.mockReset();
    requestPortfolioRefreshMock.mockReset();
    selectAccountMock.mockReset();
    openFullViewMock.mockReset();
    currentScreenSig.value = 'home';
    setupState();
    ({ Home } = await import('../Home'));
});

afterEach(() => {
    vi.useRealTimers();
    cleanup();
    delete document.documentElement.dataset.uiMode;
});

describe('Home — rendering', () => {
    it.each(['popup', 'sidepanel'] as const)('renders exactly the ordered Home actions in %s mode', (uiMode) => {
        document.documentElement.dataset.uiMode = uiMode;
        const { container } = render(<Home />);
        const actionGrid = container.querySelector('.home-action-grid')!;
        const controls = container.querySelector('.home-controls')!;
        const actions = [...actionGrid.querySelectorAll('button')];

        expect(controls.getAttribute('data-surface')).toBe('card');
        expect(actions.map((button) => button.textContent?.trim())).toEqual(['Swap', 'Send', 'Receive', 'Lock']);
        expect(actions.every((button) => button.tagName === 'BUTTON')).toBe(true);
        expect(actionGrid.textContent).not.toContain('Buy');
        expect(actionGrid.textContent).not.toContain('Sell');
    });

    it('attaches home tour targets to stable home groups', () => {
        const { container } = render(<Home />);

        expect(
            container.querySelector(`[data-tour-id="${TOUR_TARGETS.homeFirstAccount.accountControls}"]`),
        ).toBeTruthy();
        expect(
            container.querySelector(`[data-tour-id="${TOUR_TARGETS.homeFirstAccount.primaryActions}"]`),
        ).toBeTruthy();
        expect(
            container.querySelector(
                `.home-account-overview[data-tour-id="${TOUR_TARGETS.homeFirstAccount.accountOverview}"]`,
            ),
        ).toBeTruthy();
    });

    it('shows empty state with Add Account button when no active account', () => {
        activeAccountSig.value = null;
        render(<Home />);
        expect(screen.getByText('No accounts yet')).toBeDefined();
        expect(screen.getByText('Add Account')).toBeDefined();
    });

    it('includes block time in dot tooltip when blockTimeSeconds differs from default', () => {
        walletStateSig.value = { ...walletStateSig.value, blockTimeSeconds: 0.25 };
        render(<Home />);
        expect(screen.getByLabelText(/250 ms/)).toBeDefined();
    });

    it('shows the network tooltip from the full network button hit area', () => {
        walletStateSig.value = { ...walletStateSig.value, blockTimeSeconds: 0.25 };
        render(<Home />);
        const slot = screen.getByLabelText(/Network settings/).closest('.home-controls__network-slot');
        fireEvent.mouseEnter(slot!);
        act(() => {
            vi.advanceTimersByTime(401);
        });
        expect(screen.getByRole('tooltip').textContent).toContain('250 ms');
    });

    it('marks its network dot on any chain but Finney, whatever endpoint serves it', () => {
        const { network } = walletStateSig.value;
        const isMarked = (genesisHash: string) => {
            walletStateSig.value = { ...walletStateSig.value, network: { ...network, genesisHash } };
            const { container, unmount } = render(<Home />);
            const marked = container.querySelector('.home-network-dot--warning') !== null;
            unmount();
            return marked;
        };
        expect(isMarked(FINNEY_GENESIS_HASH)).toBe(false);
        expect(isMarked(TESTNET_GENESIS_HASH)).toBe(true);
    });

    it('does not include block time in dot tooltip for default block time', () => {
        render(<Home />);
        expect(screen.queryByLabelText(/\d+ ms/)).toBeNull();
    });

    it('disables Send button for watch-only accounts', () => {
        const watchAccount: VaultAccountPublicInfo = {
            id: 'acct_watch',
            label: 'Watch',
            address: ADDR,
            createdAt: '2024-01-01T00:00:00.000Z',
            signer: { kind: KIND.watch_only },
        };
        activeAccountSig.value = watchAccount;
        walletStateSig.value = { ...walletStateSig.value, accounts: [watchAccount] };
        render(<Home />);
        const sendBtn = screen.getByText('Send').closest('button')!;
        expect(sendBtn.disabled).toBe(true);
        const receiveBtn = screen.getByText('Receive').closest('button')!;
        expect(receiveBtn.disabled).toBeFalsy();
        const swapBtn = screen.getByText('Swap').closest('button')!;
        expect(swapBtn.disabled).toBe(true);
        const lockBtn = screen.getByText('Lock').closest('button')!;
        expect(lockBtn.disabled).toBe(true);
    });

    it('disables Lock button for multisig accounts', () => {
        const msigAccount: VaultAccountPublicInfo = {
            id: 'acct_msig',
            label: 'Multisig',
            address: ADDR,
            createdAt: '2024-01-01T00:00:00.000Z',
            signer: { kind: KIND.multisig, threshold: 2, signatories: [] } as any,
        };
        activeAccountSig.value = msigAccount;
        walletStateSig.value = { ...walletStateSig.value, accounts: [msigAccount] };
        render(<Home />);
        const lockBtn = screen.getByText('Lock').closest('button')!;
        expect(lockBtn.disabled).toBe(true);
    });

    it('disables Lock button for pure proxy accounts', () => {
        const proxyAccount: VaultAccountPublicInfo = {
            id: 'acct_proxy',
            label: 'Proxy',
            address: ADDR,
            createdAt: '2024-01-01T00:00:00.000Z',
            signer: { kind: KIND.pure_proxy } as any,
        };
        activeAccountSig.value = proxyAccount;
        walletStateSig.value = { ...walletStateSig.value, accounts: [proxyAccount] };
        render(<Home />);
        const lockBtn = screen.getByText('Lock').closest('button')!;
        expect(lockBtn.disabled).toBe(true);
    });

    it('enables Lock button for software accounts', () => {
        render(<Home />);
        const lockBtn = screen.getByText('Lock').closest('button')!;
        expect(lockBtn.disabled).toBe(false);
    });
});

describe('Home — lending positions', () => {
    const summary: PortfolioSummary = {
        address: ADDR,
        available: 1,
        staked: 100,
        reserved: 0,
        rewards: 0,
        lending: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        source: 'rpc',
        fetchedAt: 0,
    };
    // Home clears the portfolio as it mounts, then the answer comes in.
    const show = (lending: PortfolioSummary['lending']) => {
        render(<Home />);
        act(() => {
            portfolioSig.value = { ...summary, lending };
            portfolioLoadingSig.value = false;
        });
        return screen.queryByRole('button', { name: 'Lending positions' });
    };

    it('shows deposits and root dividends once there are some, and what it could not read as unknown', () => {
        show([]);
        expect(screen.queryByText('Reserved deposits')).toBeNull();
        act(() => {
            portfolioSig.value = { ...summary, staked: null, reserved: 0.126, rewards: null };
        });
        const rowOf = (label: string) => screen.getByText(label).closest<HTMLElement>('[data-list-row="true"]');
        const figure = (label: string) => rowOf(label)?.textContent;
        expect(rowOf('Reserved deposits')?.style.padding).toBe('var(--sp-2)');
        expect(figure('Reserved deposits')).toContain('0.1260 τ');
        expect(figure('Root dividends')).toContain('—');
        expect(figure('Staked positions')).toContain('—');
        expect(figure('Available TAO')).toContain('1.0000 τ');
    });

    it('opens the claims from the root dividends, and offers none to an account that is only watched', () => {
        const dividends = () => {
            show([]);
            act(() => {
                portfolioSig.value = { ...summary, rewards: 0.5 };
            });
            return screen.getByRole('button', { name: 'Root dividends' });
        };
        const row = dividends();
        expect(row.textContent).toBe('τRoot dividendsClaim0.5000 τ');
        fireEvent.click(row);
        expect(pushMock).toHaveBeenCalledExactlyOnceWith('claim-root');

        cleanup();
        activeAccountSig.value = { ...ACCOUNT, signer: { kind: KIND.watch_only } };
        expect(dividends().textContent).not.toContain('Claim');
    });

    it('has no row for an account without a position', () => {
        expect(show([])).toBeNull();
    });

    it('sums the positions and lists them', async () => {
        const row = show([
            { side: 'short', netuid: 66, taoValue: 60, rootBacked: false },
            { side: 'long', netuid: 7, taoValue: 15.5, rootBacked: false },
        ]);
        expect(row?.textContent).toContain('75.5000 τ');

        await act(async () => {
            fireEvent.click(row!);
        });
        // The subnets' names come in once the sheet is open.
        await act(async () => {});
        const rows = [...screen.getByRole('dialog').querySelectorAll('[data-list-row="true"]')];
        expect(rows.map((entry) => entry.textContent)).toEqual([
            expect.stringMatching(/Sixty-sixSN66 · Short60\.0+ τ/),
            expect.stringMatching(/SN7SN7 · Long15\.50+ τ/),
        ]);
        expect(screen.getByRole('dialog').textContent).not.toContain('root stake');
    });

    it('says where the root stake behind a short is counted', async () => {
        const row = show([{ side: 'short', netuid: 66, taoValue: -5, rootBacked: true }]);
        expect(row?.textContent).toContain('-5.0000 τ');
        await act(async () => {
            fireEvent.click(row!);
        });
        expect(screen.getByRole('dialog').textContent).toContain('Staked positions already count that stake');
    });

    it('does not show positions it could not read as nothing', async () => {
        const row = show(null);
        expect(row?.textContent).toContain('—');
        await act(async () => {
            fireEvent.click(row!);
        });
        expect(screen.getByRole('dialog').textContent).toContain('The positions could not be read.');
    });

    it('does not list them again by itself once they were gone', async () => {
        const short = { side: 'short' as const, netuid: 66, taoValue: 60, rootBacked: false };
        const row = show([short]);
        await act(async () => {
            fireEvent.click(row!);
        });
        expect(screen.queryByRole('dialog')).toBeTruthy();
        for (const lending of [[], [short]]) {
            await act(async () => {
                portfolioSig.value = { ...summary, lending };
            });
            expect(screen.queryByRole('dialog')).toBeNull();
        }
    });

    it('says so when a refresh fails while the sheet lists them', async () => {
        const row = show([{ side: 'short', netuid: 66, taoValue: 60, rootBacked: false }]);
        await act(async () => {
            fireEvent.click(row!);
        });
        act(() => {
            portfolioSig.value = { ...summary, lending: null };
        });
        expect(screen.getByRole('dialog').textContent).toContain('The positions could not be read.');
    });
});

describe('Home — navigation', () => {
    it('Send button navigates to send screen', () => {
        render(<Home />);
        fireEvent.click(screen.getByText('Send'));
        expect(pushMock).toHaveBeenCalledWith('send');
    });

    it('Receive button navigates to receive screen', () => {
        render(<Home />);
        fireEvent.click(screen.getByText('Receive'));
        expect(pushMock).toHaveBeenCalledWith('receive');
    });

    it.each([{ label: 'Swap', operation: 'swap' as const }])(
        '$label opens the shared staking root with $operation prefilled',
        ({ label, operation }) => {
            stakingNetuidPrefillSig.value = 42;
            stakingHotkeyPrefillSig.value = '5StaleHotkey';
            render(<Home />);

            fireEvent.click(screen.getByText(label));

            expect(stakingEntryIntentPrefillSig.value).toBe(operation);
            expect(stakingNetuidPrefillSig.value).toBeNull();
            expect(stakingHotkeyPrefillSig.value).toBeNull();
            expect(pushMock).toHaveBeenCalledExactlyOnceWith('swap');
            expect(switchTabMock).not.toHaveBeenCalled();
        },
    );

    it('Lock button navigates to locked-stake screen', () => {
        render(<Home />);
        fireEvent.click(screen.getByText('Lock'));
        expect(pushMock).toHaveBeenCalledWith('locked-stake');
    });
});

describe('Home — full view', () => {
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('opens the wallet in a tab, unless it is already there', () => {
        const { unmount } = render(<Home />);
        fireEvent.click(screen.getByLabelText('Open full screen'));
        expect(openFullViewMock).toHaveBeenCalledOnce();
        unmount();

        window.history.replaceState(null, '', `/${TAB_UI_PATH}`);
        render(<Home />);
        expect(screen.queryByLabelText('Open full screen')).toBeNull();
    });

    it('marks what it has opened beside itself, and nothing in a popup', () => {
        const marked = () => [...document.querySelectorAll('[data-selected="true"]')].map((row) => row.ariaLabel);
        currentScreenSig.value = 'portfolio';
        const { rerender } = render(<Home />);
        expect(marked()).toEqual([]);
        expect(document.querySelectorAll('.home-account-overview [aria-pressed]')).toHaveLength(0);
        rerender(<Home aside />);
        expect(marked()).toEqual(['TAO']);
        currentScreenSig.value = 'home';
        rerender(<Home aside />);
        expect(marked()).toEqual(['Staked positions']);
    });

    it('leads back to the positions it already has beside', () => {
        render(<Home aside />);
        fireEvent.click(screen.getByLabelText('Staked positions'));
        expect(switchTabMock).toHaveBeenCalledWith('home');
        expect(pushMock).not.toHaveBeenCalled();
    });

    it('leaves the screen beside with the account it was opened for', () => {
        const other = { ...ACCOUNT, id: 'acct_other', label: 'Other', address: OTHER_ADDR };
        walletStateSig.value = { ...walletStateSig.value, accounts: [ACCOUNT, other] };
        render(<Home aside />);
        fireEvent.click(screen.getByLabelText('Switch account'));
        fireEvent.click(screen.getByRole('button', { name: 'Select Other' }));
        expect(selectAccountMock).toHaveBeenCalledWith(OTHER_ADDR);
        expect(switchTabMock).toHaveBeenCalledWith('home');
    });
});

describe('Home — quick controls', () => {
    it('opens quick controls sheet when trigger clicked', () => {
        render(<Home />);
        fireEvent.click(screen.getByLabelText('Quick Controls'));
        expect(screen.getByTestId('quick-controls-sheet')).toBeDefined();
    });

    it('shows the shared Quick Controls tooltip on hover', () => {
        render(<Home />);
        const slot = screen.getByLabelText('Quick Controls').closest('.home-controls__quick-slot');
        fireEvent.mouseEnter(slot!);
        act(() => {
            vi.advanceTimersByTime(401);
        });
        expect(screen.getByRole('tooltip').textContent).toContain('Quick Controls');
    });
});

describe('Home — account switcher', () => {
    it('keeps the account primary action and clickable badge as independent sibling controls', () => {
        const ledgerAccount: VaultAccountPublicInfo = {
            ...ACCOUNT,
            signer: {
                kind: KIND.ledger,
                publicKeyHex: '0x00',
                derivationPath: "m/44'/354'/0'/0'/0'",
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
            },
        };
        activeAccountSig.value = ledgerAccount;
        walletStateSig.value = { ...walletStateSig.value, accounts: [ledgerAccount] };

        const { container } = render(<Home />);
        const boundary = container.querySelector<HTMLElement>('.account-pill')!;
        const primary = screen.getByRole('button', { name: 'Switch account' });
        const badge = screen.getByRole('button', { name: /LEDGER/ });

        expect(boundary.getAttribute('data-interactive')).toBe('false');
        expect(boundary.getAttribute('role')).toBeNull();
        expect(primary.tagName).toBe('BUTTON');
        expect(badge.tagName).toBe('BUTTON');
        expect(boundary.contains(primary)).toBe(true);
        expect(boundary.contains(badge)).toBe(true);
        expect(primary.contains(badge)).toBe(false);

        fireEvent.click(badge);
        expect(pushMock).toHaveBeenCalledExactlyOnceWith('ledger-details');
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();

        fireEvent.click(primary);
        expect(screen.getByTestId('bottom-sheet')).toBeDefined();
        expect(pushMock).toHaveBeenCalledExactlyOnceWith('ledger-details');
    });

    it('opens account sheet when account pill clicked', () => {
        render(<Home />);
        fireEvent.click(screen.getByLabelText('Switch account'));
        expect(screen.getByTestId('bottom-sheet')).toBeDefined();
    });

    it('shows "Manage Accounts" link in account sheet', () => {
        render(<Home />);
        fireEvent.click(screen.getByLabelText('Switch account'));
        expect(screen.getByRole('button', { name: 'Manage Accounts' })).toBeDefined();
    });

    it('uses the shared resting row surface for the Portfolio shortcut', () => {
        const secondAccount = {
            ...ACCOUNT,
            id: 'acct_second',
            label: 'Second',
            address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspgNXZz4u1S49Y5G',
        };
        walletStateSig.value = { ...walletStateSig.value, accounts: [ACCOUNT, secondAccount] };

        render(<Home />);
        fireEvent.click(screen.getByLabelText('Switch account'));

        const portfolioShortcut = screen.getByRole('button', { name: /Portfolio/ });
        expect(portfolioShortcut.getAttribute('data-surface')).toBe('row');
        expect(portfolioShortcut.getAttribute('data-interactive')).toBe('true');
    });

    it.each([
        ['popup', 'account-list-item--popup', '32px'],
        ['sidepanel', 'account-list-item--sidepanel', '40px'],
    ] as const)('uses %s account and badge geometry in the account sheet', (uiMode, rowClass, iconSize) => {
        document.documentElement.dataset.uiMode = uiMode;
        const secondAccount = {
            ...ACCOUNT,
            id: 'acct_second',
            label: 'Second',
            address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspgNXZz4u1S49Y5G',
        };
        walletStateSig.value = { ...walletStateSig.value, accounts: [ACCOUNT, secondAccount] };

        const { container } = render(<Home />);
        fireEvent.click(screen.getByLabelText('Switch account'));

        const accountRow = container.querySelector('.account-list-item[data-list-row="true"]') as HTMLElement;
        const identicon = accountRow.querySelector('.identicon') as HTMLElement;
        expect(accountRow.classList.contains(rowClass)).toBe(true);
        expect(identicon.style.width).toBe(iconSize);
        expect(identicon.style.height).toBe(iconSize);
    });

    it('"Manage Accounts" navigates to accounts screen', () => {
        render(<Home />);
        fireEvent.click(screen.getByLabelText('Switch account'));
        fireEvent.click(screen.getByRole('button', { name: 'Manage Accounts' }));
        expect(pushMock).toHaveBeenCalledWith('accounts');
    });
});

describe('Home — pending requests', () => {
    it('shows pending approval badge', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            pendingRequests: [
                {
                    id: 'req_1',
                    kind: APPROVAL_KIND.connect,
                    origin: 'https://dapp.example',
                    status: 'pending',
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                    expiresAt: Date.now() + 300_000,
                    data: {},
                },
            ] as any,
        };
        render(<Home />);
        expect(screen.getByText(/pending approvals/i)).toBeDefined();
    });

    it('hides pending badge when no requests', () => {
        render(<Home />);
        expect(screen.queryByText(/pending approvals/i)).toBeNull();
    });
});

describe('Home — portfolio refresh', () => {
    it('triggers portfolio refresh on mount', () => {
        render(<Home />);
        expect(requestPortfolioRefreshMock).toHaveBeenCalledWith(ADDR, { force: true });
    });
});

describe('Home — network dot', () => {
    it('renders network status dot with network tooltip', () => {
        render(<Home />);
        const dot = screen.getByLabelText(/Network settings/);
        expect(dot).toBeDefined();
    });

    it.each([
        ['RPC endpoint unavailable.', 'Offline'],
        [CONTRADICTORY_NODE_ERROR, 'This node’s answers contradict each other. Choose another one in Settings.'],
    ])('says why nothing was read: %s', (error, said) => {
        render(<Home />);
        act(() => {
            portfolioSig.value = { address: ADDR, error } as PortfolioSummary;
        });
        expect(screen.getByLabelText(`Network settings — ${said}`)).toBeTruthy();
    });

    it('navigates to network settings when dot is clicked', () => {
        render(<Home />);
        fireEvent.click(screen.getByLabelText(/Network settings/));
        expect(pushMock).toHaveBeenCalledWith('settings-network');
    });
});
