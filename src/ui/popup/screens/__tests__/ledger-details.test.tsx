/**
 * Unit tests for LedgerDetails screen.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { initLanguage } from '../../../../i18n';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../../shared/constants';
import { KIND, type PopupState, type PortfolioSummary, type VaultAccountPublicInfo } from '../../../../shared/types';
import { formatBalanceMetricFromRao, formatStakedMetricFromPortfolio } from '../../../lib/account-metric-display';

const DERIVATION_PATH = "m/44'/354'/0'/0'/0'";
const LEDGER_ADDR = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';

const LEDGER_ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_ledger',
    label: 'My Ledger',
    address: LEDGER_ADDR,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: {
        kind: KIND.ledger,
        publicKeyHex: `0x${'aa'.repeat(32)}`,
        derivationPath: DERIVATION_PATH,
        ledgerAccountIndex: 0,
        ledgerAddressOffset: 0,
        ledgerDeviceName: 'Ledger Nano X',
        ledgerKeyHint: 'abcd1234',
    },
};

const walletStateSig = signal<PopupState>({
    hasVault: true,
    isLocked: false,
    accounts: [LEDGER_ACCOUNT],
    network: { ...DEFAULT_NETWORK },
    autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
    blockTimeSeconds: 12,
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

const activeAccountSig = signal<VaultAccountPublicInfo | null>(LEDGER_ACCOUNT);
const portfolioSig = signal<PortfolioSummary | null>(null);
const createProxyPrefilledRealSig = signal('');
const createProxyPrefilledDelegateSig = signal('');

const DELEGATE_ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const { sendMessageMock, popMock, pushMock, requestPortfolioRefreshMock, openTaoswapPortfolioMock } = vi.hoisted(
    () => ({
        sendMessageMock: vi.fn(),
        popMock: vi.fn(),
        pushMock: vi.fn(),
        requestPortfolioRefreshMock: vi.fn(),
        openTaoswapPortfolioMock: vi.fn(),
    }),
);

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    pop: (...args: unknown[]) => popMock(...args),
    push: (...args: unknown[]) => pushMock(...args),
}));

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
    activeAccount: activeAccountSig,
    portfolio: portfolioSig,
    requestPortfolioRefresh: (...args: unknown[]) => requestPortfolioRefreshMock(...args),
    createProxyPrefilledReal: createProxyPrefilledRealSig,
    createProxyPrefilledDelegate: createProxyPrefilledDelegateSig,
}));

vi.mock('../../../lib/external-links', () => ({
    openTaoswapPortfolio: (...args: unknown[]) => openTaoswapPortfolioMock(...args),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, onBack, right }: { title: string; onBack?: () => void; right?: any }) => (
        <div data-testid="header">
            {onBack && (
                <button data-testid="back" type="button" onClick={onBack}>
                    Back
                </button>
            )}
            <span>{title}</span>
            {right && <div data-testid="header-right">{right}</div>}
        </div>
    ),
}));

vi.mock('../../../components/ContextMenu', () => ({
    ContextMenu: ({
        items,
        isOpen,
        onToggle,
    }: {
        items: Array<{ label: string; onClick: () => void; hidden?: boolean }>;
        isOpen: boolean;
        onToggle: () => void;
    }) => (
        <div data-testid="context-menu">
            <button data-testid="context-menu-toggle" type="button" onClick={onToggle}>
                ⋯
            </button>
            {isOpen &&
                items
                    .filter((item) => !item.hidden)
                    .map((item, idx) => (
                        <button key={idx} data-testid={`context-item-${idx}`} type="button" onClick={item.onClick}>
                            {item.label}
                        </button>
                    ))}
        </div>
    ),
}));

vi.mock('../../../components/AlertSheet', () => ({
    AlertSheet: ({ open }: { open: boolean }) => (open ? <div data-testid="alert-sheet" /> : null),
}));

vi.mock('../../../components/ErrorSheet', () => ({
    ErrorSheet: ({ error }: { error: string }) => (error ? <div data-testid="error-sheet">{error}</div> : null),
}));

vi.mock('../../../components/BalanceSpinner', () => ({
    BalanceSpinner: () => <span data-testid="balance-spinner">…</span>,
}));

vi.mock('../../../components/AccountMetricLink', () => ({
    AccountMetricLink: ({ children }: { children: any }) => <span data-testid="metric-link">{children}</span>,
}));

vi.mock('../../../components/RenameInput', () => ({
    RenameInput: () => <input data-testid="rename-input" class="rename-input" />,
}));

vi.mock('../../../components/ui', () => ({
    Identicon: () => <span data-testid="identicon" />,
    Badge: ({ children }: { children: any }) => <span data-testid="badge">{children}</span>,
    CopyButton: ({ text, ariaLabel }: { text: string; ariaLabel?: string }) => (
        <button data-testid="copy-button" data-copy-text={text} aria-label={ariaLabel} type="button">
            Copy
        </button>
    ),
}));

let LedgerDetails: typeof import('../LedgerDetails').LedgerDetails;

function setupPortfolio(staked = 2.5) {
    portfolioSig.value = {
        address: LEDGER_ADDR,
        available: 1,
        staked,
        reserved: 0,
        rewards: 0,
        lending: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        source: 'test',
        fetchedAt: Date.now(),
    };
}

beforeAll(async () => {
    await initLanguage();
});

beforeEach(async () => {
    sendMessageMock.mockReset();
    popMock.mockReset();
    pushMock.mockReset();
    requestPortfolioRefreshMock.mockReset();
    openTaoswapPortfolioMock.mockReset();

    activeAccountSig.value = LEDGER_ACCOUNT;
    walletStateSig.value = {
        ...walletStateSig.value,
        accounts: [LEDGER_ACCOUNT],
        network: { ...DEFAULT_NETWORK },
    };
    portfolioSig.value = null;
    createProxyPrefilledRealSig.value = '';
    createProxyPrefilledDelegateSig.value = '';

    sendMessageMock.mockImplementation(async (action: string) => {
        if (action === 'get_account_balances') {
            return { [LEDGER_ADDR]: '1000000000' };
        }
        return walletStateSig.value;
    });

    ({ LedgerDetails } = await import('../LedgerDetails'));
});

afterEach(() => {
    cleanup();
});

describe('LedgerDetails — account card', () => {
    it('renders context menu in the header', () => {
        render(<LedgerDetails />);
        expect(within(screen.getByTestId('header-right')).getByTestId('context-menu')).toBeDefined();
    });

    it('shows Balance and Staked rows using existing i18n keys', () => {
        setupPortfolio();
        render(<LedgerDetails />);
        expect(screen.getByText('Balance')).toBeDefined();
        expect(screen.getByText('Staked')).toBeDefined();
    });

    it('renders balance and staked values when data is available', async () => {
        setupPortfolio(2.5);
        render(<LedgerDetails />);

        await waitFor(() => {
            expect(screen.getByText(formatBalanceMetricFromRao('1000000000')!)).toBeDefined();
        });
        expect(screen.getByText(formatStakedMetricFromPortfolio(portfolioSig.value, LEDGER_ADDR)!)).toBeDefined();
    });

    it('requests portfolio refresh on mount', () => {
        render(<LedgerDetails />);
        expect(requestPortfolioRefreshMock).toHaveBeenCalledWith(LEDGER_ADDR, { burst: true, force: true });
    });

    it('does not render a standalone View on explorer button', () => {
        render(<LedgerDetails />);
        expect(screen.queryByRole('button', { name: 'View on explorer' })).toBeNull();
    });

    it('shows View on explorer only in the context menu on Finney', () => {
        render(<LedgerDetails />);
        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        expect(screen.getByText('View on explorer')).toBeDefined();
    });

    it('calls openTaoswapPortfolio when View on explorer is clicked', () => {
        render(<LedgerDetails />);
        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('View on explorer'));
        expect(openTaoswapPortfolioMock).toHaveBeenCalledWith(LEDGER_ADDR);
    });
});

describe('LedgerDetails — add proxy type menu', () => {
    it('does not show Add proxy type when the account is not a proxy real', () => {
        render(<LedgerDetails />);
        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        expect(screen.queryByText('Add proxy type')).toBeNull();
    });

    it('shows Add proxy type and opens proxy-create when the account is a proxy real', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            proxyRelationships: [
                {
                    id: 'rel_1',
                    kind: KIND.proxy,
                    realAddress: LEDGER_ADDR,
                    delegateAddress: DELEGATE_ADDR,
                    proxyType: 'Staking',
                    delay: 0,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    realPaysFee: false,
                },
            ],
        };
        render(<LedgerDetails />);
        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Add proxy type'));
        expect(createProxyPrefilledRealSig.value).toBe(LEDGER_ADDR);
        expect(createProxyPrefilledDelegateSig.value).toBe(DELEGATE_ADDR);
        expect(pushMock).toHaveBeenCalledWith('proxy-create');
    });
});

describe('LedgerDetails — derivation path copy', () => {
    it('renders a copy button for the derivation path', () => {
        render(<LedgerDetails />);
        const copyButtons = screen.getAllByTestId('copy-button');
        const derivationCopy = copyButtons.find((btn) => btn.getAttribute('data-copy-text') === DERIVATION_PATH);
        expect(derivationCopy).toBeDefined();
        expect(derivationCopy?.getAttribute('aria-label')).toContain('Derivation path');
    });
});

describe('LedgerDetails — empty state', () => {
    it('shows no-selection message when active account is not a ledger account', () => {
        activeAccountSig.value = {
            id: 'acct_sw',
            label: 'Software',
            address: LEDGER_ADDR,
            createdAt: '2024-01-01T00:00:00.000Z',
            signer: { kind: KIND.software },
        };
        render(<LedgerDetails />);
        expect(screen.getByText('No Ledger account selected.')).toBeDefined();
        expect(screen.queryByTestId('context-menu')).toBeNull();
    });
});
