/**
 * Unit tests for Portfolio screen — zero balance filter.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';
import { signal } from '@preact/signals';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { KIND, type PopupState, type VaultAccountPublicInfo, type PortfolioAggregate } from '../../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_BLOCK_TIME_SECONDS, FINNEY_GENESIS_HASH } from '../../../../shared/constants';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { CONTRADICTORY_NODE_ERROR } from '../../../../shared/tx-messages';

const ALICE_ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB_ADDR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const CHARLIE_ADDR = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';

function makeAccount(label: string, address: string): VaultAccountPublicInfo {
    return {
        id: `acct_${label.toLowerCase()}`,
        label,
        address,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    };
}

function makeMultisig(label: string, address: string): VaultAccountPublicInfo {
    return {
        id: `acct_${label.toLowerCase()}`,
        label,
        address,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.multisig, signatories: [ALICE_ADDR, BOB_ADDR], threshold: 2 },
    };
}

const ALICE = makeAccount('Alice', ALICE_ADDR);
const BOB = makeAccount('Bob', BOB_ADDR);
const CHARLIE = makeAccount('Charlie', CHARLIE_ADDR);

const MSIG_ADDR = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const MSIG = makeMultisig('Treasury', MSIG_ADDR);

const walletStateSig = signal<PopupState>({
    hasVault: true,
    isLocked: false,
    accounts: [ALICE, BOB, CHARLIE],
    network: { ...DEFAULT_NETWORK, genesisHash: FINNEY_GENESIS_HASH },
    autoLockMinutes: 15,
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
    taoPriceInFiat: 400,
    fiatCurrency: 'usd',
    stakingPreferences: DEFAULT_STAKING_PREFERENCES,
    minStakeRao: null,
});

const showBalancesSig = signal<boolean>(true);
const activeAccountSig = signal<VaultAccountPublicInfo | null>(null);

const {
    sendMessageMock,
    switchTabMock,
    pushMock,
    selectAccountMock,
    toggleShowBalancesMock,
    openTaoswapPortfolioMock,
} = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    switchTabMock: vi.fn(),
    pushMock: vi.fn(),
    selectAccountMock: vi.fn(),
    toggleShowBalancesMock: vi.fn(),
    openTaoswapPortfolioMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    switchTab: (...args: unknown[]) => switchTabMock(...args),
    push: (...args: unknown[]) => pushMock(...args),
}));

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
    showBalances: showBalancesSig,
    activeAccount: activeAccountSig,
    toggleShowBalances: (...args: unknown[]) => toggleShowBalancesMock(...args),
    selectAccount: (...args: unknown[]) => selectAccountMock(...args),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, right }: { title: string; right?: any }) => (
        <div data-testid="header">
            <span>{title}</span>
            {right}
        </div>
    ),
}));

vi.mock('../../../components/ui', () => ({
    OrbitSpinner: () => <div data-testid="spinner" />,
    Identicon: ({ address }: { address: string }) => <span data-testid={`id-${address.slice(0, 6)}`} />,
    Tooltip: ({ children }: { children: any }) => <>{children}</>,
    Badge: ({ children }: { children: any }) => <span data-testid="badge">{children}</span>,
    SelectCheckbox: ({ checked }: { checked: boolean }) => (
        <span data-testid="select-checkbox" data-checked={checked ? 'true' : 'false'} />
    ),
}));

vi.mock('../../../components/icons', () => ({
    CheckIcon: () => <svg data-testid="check-icon" />,
    MoreVerticalIcon: () => <svg data-testid="more-icon" />,
    PieChartIcon: () => null,
    EyeIcon: () => null,
    EyeOffIcon: () => null,
}));

vi.mock('../../../../shared/links', () => ({
    taoswapPortfolioUrl: (addr: string) => `https://taoswap.org/portfolio/${addr}`,
    urlMatchPatternsWithQuery: (url: string) => [url, `${url}?*`],
}));

vi.mock('../../../lib/external-links', () => ({
    openTaoswapPortfolio: (...args: unknown[]) => openTaoswapPortfolioMock(...args),
}));

const MOCK_AGGREGATE: PortfolioAggregate = {
    accounts: [
        { address: ALICE_ADDR, available: 10, staked: 5, reserved: 0, rewards: 0, lending: [] },
        { address: BOB_ADDR, available: 0, staked: 0, reserved: 0, rewards: 0, lending: [] },
        { address: CHARLIE_ADDR, available: 0.5, staked: 0, reserved: 0, rewards: 0, lending: [] },
    ],
    taoPriceInFiat: 400,
    fiatCurrency: 'usd',
    fetchedAt: Date.now(),
};

let Portfolio: typeof import('../Portfolio').Portfolio;

beforeAll(async () => {
    await initLanguage();
});

beforeEach(async () => {
    sendMessageMock.mockReset();
    switchTabMock.mockReset();
    pushMock.mockReset();
    selectAccountMock.mockReset();
    openTaoswapPortfolioMock.mockReset();
    showBalancesSig.value = true;
    activeAccountSig.value = null;
    walletStateSig.value = {
        ...walletStateSig.value,
        accounts: [ALICE, BOB, CHARLIE],
    };
    sendMessageMock.mockResolvedValue(MOCK_AGGREGATE);
    ({ Portfolio } = await import('../Portfolio'));
});

afterEach(() => cleanup());

describe('Portfolio — zero balance filter', () => {
    function openMenu() {
        fireEvent.click(screen.getByLabelText('More actions'));
    }

    it('hides zero-balance accounts by default', async () => {
        render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));
        expect(screen.getByText('Charlie')).toBeDefined();
        expect(screen.queryByText('Bob')).toBeNull();
        expect(screen.queryByTestId('checkbox')).toBeNull();
    });

    it('shows zero-balance accounts when the menu item is toggled', async () => {
        render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));
        openMenu();
        fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /Show zero balances/i }));
        await vi.waitFor(() => {
            expect(screen.getByText('Bob')).toBeDefined();
        });
    });

    it('shows a trailing badge with the count of zero-balance accounts', async () => {
        render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));
        openMenu();
        const badges = screen.getAllByTestId('badge');
        const zeroBadge = badges.find((b) => b.textContent === '1');
        expect(zeroBadge).toBeDefined();
    });
});

describe('Portfolio — a price that comes after the balances', () => {
    it('shows the total in fiat once the state brings the price', async () => {
        const before = walletStateSig.value;
        walletStateSig.value = { ...before, taoPriceInFiat: null };
        sendMessageMock.mockResolvedValue({ ...MOCK_AGGREGATE, taoPriceInFiat: null });
        const { container } = render(<Portfolio />);
        await waitFor(() => screen.getByText('Alice'));
        expect(container.textContent).not.toContain('6,200');

        walletStateSig.value = { ...walletStateSig.value, taoPriceInFiat: 400 };
        await waitFor(() => expect(container.textContent).toContain('6,200'));
        walletStateSig.value = before;
    });
});

describe('Portfolio — lending positions', () => {
    const short = { side: 'short' as const, netuid: 66, taoValue: 60, rootBacked: false };
    const answer = (bob: PortfolioAggregate['accounts'][number]['lending']) =>
        sendMessageMock.mockResolvedValue({
            ...MOCK_AGGREGATE,
            accounts: MOCK_AGGREGATE.accounts.map((entry) =>
                entry.address === BOB_ADDR ? { ...entry, lending: bob } : entry,
            ),
        });

    it('says nothing of lending when no account has a position', async () => {
        const { container } = render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));
        expect(container.textContent).not.toMatch(/lending/i);
    });

    it('shows an account that holds nothing else, and counts its positions', async () => {
        answer([short]);
        const { container } = render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Bob'));
        expect(screen.getByText('Bob').closest('[data-list-row="true"]')?.textContent).toContain(
            'Lending: τ60.000000000',
        );
        expect(container.textContent).toContain('Total Lendingτ60.000000000Totalτ75.500000000');
    });

    it('does not pass positions it could not read for none', async () => {
        answer(null);
        const { container } = render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Bob'));
        expect(screen.getByText('Bob').closest('[data-list-row="true"]')?.textContent).toContain('Lending: τ—');
        expect(container.textContent).toMatch(/Total Lendingτ—Totalτ—$/);
    });
});

describe('Portfolio — all an account holds', () => {
    const NOTHING = { available: null, reserved: null, staked: null, rewards: null, lending: null };
    const answer = (bob: Partial<PortfolioAggregate['accounts'][number]>, more: Partial<PortfolioAggregate> = {}) => ({
        ...MOCK_AGGREGATE,
        accounts: MOCK_AGGREGATE.accounts.map((entry) => (entry.address === BOB_ADDR ? { ...entry, ...bob } : entry)),
        ...more,
    });
    const allUnread = () => ({
        ...MOCK_AGGREGATE,
        accounts: MOCK_AGGREGATE.accounts.map(({ address }) => ({ address, ...NOTHING })),
        fetchedAt: MOCK_AGGREGATE.fetchedAt + 30_000,
        error: 'RPC endpoint unavailable.',
    });
    const rowOf = (name: string) => screen.getByText(name).closest('[data-list-row="true"]')?.textContent;

    it('counts deposits and root dividends, each on its line', async () => {
        sendMessageMock.mockResolvedValue(answer({ reserved: 0.126, rewards: 0.25 }));
        const { container } = render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Bob'));
        expect(rowOf('Bob')).toContain('Deposits: τ0.126000000Dividends: τ0.250000000');
        expect(rowOf('Alice')).not.toMatch(/Deposits|Dividends/);
        expect(container.textContent).toContain('Reserved depositsτ0.126000000Root dividendsτ0.250000000');
        expect(container.textContent).toContain('Totalτ15.876000000');
    });

    it('does not pass a stake it could not read for none', async () => {
        sendMessageMock.mockResolvedValue(answer({ staked: null }));
        const { container } = render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Bob'));
        expect(rowOf('Bob')).toContain('Stake: τ—');
        expect(container.textContent).toMatch(/Total Stakeτ—Totalτ—$/);
    });

    it('says why it read nothing', async () => {
        sendMessageMock.mockResolvedValue(allUnread());
        const { unmount } = render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('RPC endpoint unavailable.'));
        unmount();
        sendMessageMock.mockResolvedValue({ ...allUnread(), error: CONTRADICTORY_NODE_ERROR });
        render(<Portfolio />);
        await vi.waitFor(() => screen.getByText(/^This node’s answers contradict each other/));
    });

    it('reads again every half minute, and keeps its figures when that fails', async () => {
        vi.useFakeTimers();
        try {
            const { container } = render(<Portfolio />);
            await vi.waitFor(() => screen.getByText('Alice'));
            sendMessageMock.mockResolvedValue(answer({ available: 7 }));
            await vi.advanceTimersByTimeAsync(30_000);
            await vi.waitFor(() => expect(container.textContent).toContain('Totalτ22.500000000'));

            sendMessageMock.mockResolvedValue(allUnread());
            await vi.advanceTimersByTimeAsync(30_000);
            expect(sendMessageMock).toHaveBeenCalledTimes(3);
            expect(container.textContent).toContain('Totalτ22.500000000');
            expect(screen.queryByText('RPC endpoint unavailable.')).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });

    it("does not keep a network's figures under the next one's name", async () => {
        const before = walletStateSig.value;
        const { container } = render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));
        sendMessageMock.mockReturnValue(new Promise(() => {}));
        walletStateSig.value = { ...before, network: { ...before.network, rpcEndpoint: 'wss://other' } };
        await vi.waitFor(() => expect(container.textContent).not.toContain('Total'));
        expect(sendMessageMock).toHaveBeenCalledTimes(2);
        walletStateSig.value = before;
    });
});

describe('Portfolio — include multisig default', () => {
    function openMenu() {
        fireEvent.click(screen.getByLabelText('More actions'));
    }

    function getIncludeMultisigMenuItem(): HTMLElement {
        openMenu();
        return screen.getByRole('menuitemcheckbox', { name: /Include multisig/i });
    }

    it('enables the multisig filter by default when arriving with a multisig active', async () => {
        walletStateSig.value = { ...walletStateSig.value, accounts: [ALICE, BOB, CHARLIE, MSIG] };
        activeAccountSig.value = MSIG;

        render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));

        expect(getIncludeMultisigMenuItem().getAttribute('aria-checked')).toBe('true');
    });

    it('keeps the multisig filter off by default for a regular active account', async () => {
        walletStateSig.value = { ...walletStateSig.value, accounts: [ALICE, BOB, CHARLIE, MSIG] };
        activeAccountSig.value = ALICE;

        render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));

        expect(getIncludeMultisigMenuItem().getAttribute('aria-checked')).toBe('false');
    });

    it('uses title-case menu labels instead of uppercase checkbox labels', async () => {
        walletStateSig.value = { ...walletStateSig.value, accounts: [ALICE, BOB, CHARLIE, MSIG] };

        render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));
        openMenu();

        expect(screen.getByText('Include multisig')).toBeDefined();
        expect(screen.getByText('Show zero balances')).toBeDefined();
        expect(screen.queryByText('INCLUDE MULTISIG')).toBeNull();
        expect(screen.queryByText('SHOW ZERO BALANCES')).toBeNull();
    });
});

describe('Portfolio — view portfolio link', () => {
    async function renderAndGetAliceLink(): Promise<HTMLAnchorElement> {
        render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));
        const link = screen.getAllByRole('link').find((el) => el.getAttribute('href')?.includes(ALICE_ADDR)) as
            HTMLAnchorElement | undefined;
        expect(link).toBeDefined();
        return link!;
    }

    it('dedupes a plain left-click via openTaoswapPortfolio and prevents native navigation', async () => {
        const link = await renderAndGetAliceLink();
        const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        link.dispatchEvent(ev);

        expect(ev.defaultPrevented).toBe(true);
        expect(openTaoswapPortfolioMock).toHaveBeenCalledTimes(1);
        expect(openTaoswapPortfolioMock).toHaveBeenCalledWith(ALICE_ADDR);
    });

    it('preserves native link behavior for a modified (cmd/ctrl) click', async () => {
        const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
        const link = await renderAndGetAliceLink();
        const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, metaKey: true });
        link.dispatchEvent(ev);

        expect(ev.defaultPrevented).toBe(false);
        expect(openTaoswapPortfolioMock).not.toHaveBeenCalled();
        openSpy.mockRestore();
    });
});

describe('Portfolio — account row actions', () => {
    it('keeps one Home-selection action while balance stays visible and out of the tab order', async () => {
        render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));

        const aliceLabel = screen.getByText('Alice');
        const row = aliceLabel.closest('[data-list-row="true"]') as HTMLElement;
        const select = screen.getByRole('button', { name: 'Select Alice' });
        const balanceLabel = Array.from(row.querySelectorAll<HTMLElement>('*')).find((element) =>
            element.textContent?.startsWith('Balance:'),
        );
        const focusable = Array.from(row.querySelectorAll<HTMLElement>('button, a[href]'));

        expect(balanceLabel).toBeDefined();
        expect(balanceLabel?.closest('button, a[href]')).toBeNull();
        expect(focusable.filter((element) => element.textContent?.includes('Balance:'))).toHaveLength(0);
        expect(focusable.filter((element) => element.getAttribute('aria-label') === 'Select Alice')).toEqual([select]);

        fireEvent.click(select);
        expect(selectAccountMock).toHaveBeenCalledExactlyOnceWith(ALICE_ADDR);
        expect(switchTabMock).toHaveBeenCalledExactlyOnceWith('home');
    });

    it('keeps stake navigation behavior distinct from selecting the account', async () => {
        render(<Portfolio />);
        await vi.waitFor(() => screen.getByText('Alice'));

        const row = screen.getByText('Alice').closest('[data-list-row="true"]') as HTMLElement;
        const stake = Array.from(row.querySelectorAll<HTMLButtonElement>('button')).find((button) =>
            button.textContent?.startsWith('Stake:'),
        );
        expect(stake).toBeDefined();

        fireEvent.click(stake!);
        expect(selectAccountMock).toHaveBeenCalledExactlyOnceWith(ALICE_ADDR);
        expect(pushMock).toHaveBeenCalledExactlyOnceWith('stakes');
        expect(switchTabMock).not.toHaveBeenCalled();
    });
});
