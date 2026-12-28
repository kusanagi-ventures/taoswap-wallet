/**
 * Unit tests for StakeAction account routing logic.
 * TDD: these tests define expected behavior BEFORE implementation.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { signal } from '@preact/signals';
import { useLayoutEffect } from 'preact/hooks';
import { act, cleanup, render, screen, fireEvent, within } from '@testing-library/preact';
import {
    KIND,
    type ProxyRelationship,
    type VaultAccountPublicInfo,
    type MultisigOperationType,
} from '../../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES, SUBTENSOR_MODULE_PALLET } from '../../../../shared/constants';
import type { CachedProxyFilterData } from '../../../../shared/proxy-filter';
import type { PopupState, TxOperationStatus } from '../../../../shared/types';
import { buildStakingExecutionModel } from '../../../../domain/staking-proxy-routes';
import { ADDR_DELEGATE, delegateAccount } from '../stake/__tests__/staking-action-proxy-fixtures';
import { orderKey, type StakingConfirmQuote } from '../stake/stakeReducer';

/**
 * Waits for a state that is one render away, looked for every 5 ms, not 50. A test that something stays keeps vi.waitFor:
 * its slower look lets the effects run, which could have changed it.
 */
const reaches = (look: () => void) => vi.waitFor(look, { interval: 5 });

const ADDR_SOFTWARE = '5Fxune7f71ZbpP2FoY3mhYcmM596Erhv1gRue4nsPwkxMR4n';
const ADDR_MULTISIG = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';
const ADDR_PURE_PROXY = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_WATCH_ONLY = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_LEDGER = '5CiPPseXPECbkjWCa6MnjNokrgYjMqmKndv2rSnekmSK2DjL';

const SOFTWARE_ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_sw',
    label: 'Software',
    address: ADDR_SOFTWARE,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const MULTISIG_ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_msig',
    label: 'MyMultisig',
    address: ADDR_MULTISIG,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.multisig, signatories: [ADDR_SOFTWARE, ADDR_WATCH_ONLY], threshold: 2 },
};

const PURE_PROXY_ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_pure',
    label: 'PureProxy',
    address: ADDR_PURE_PROXY,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.pure_proxy },
};

const WATCH_ONLY_ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_wo',
    label: 'WatchOnly',
    address: ADDR_WATCH_ONLY,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.watch_only },
};

const LEDGER_ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_ledger',
    label: 'Ledger 0',
    address: ADDR_LEDGER,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const txOperationSig = signal<TxOperationStatus | null>(null);
const activeAccountSig = signal<VaultAccountPublicInfo | null>(SOFTWARE_ACCOUNT);
const newOperationPrefilledTypeSig = signal<MultisigOperationType | null>(null);
const newOperationPureProxySig = signal<string | null>(null);
const newOperationRegularProxySig = signal<string | null>(null);
const stakingEntryIntentPrefillSig = signal<'stake' | 'unstake' | 'swap' | 'transfer' | null>(null);
const stakingNetuidPrefillSig = signal<number | null>(null);
const stakingHotkeyPrefillSig = signal<string | null>(null);

const walletStateSig = signal<PopupState>({
    hasVault: true,
    isLocked: false,
    accounts: [SOFTWARE_ACCOUNT],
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
    pureProxyChainStatuses: {},
    taoPriceInFiat: null,
    fiatCurrency: 'usd',
    stakingPreferences: DEFAULT_STAKING_PREFERENCES,
    minStakeRao: null,
});

const { sendMessageMock, popMock, pushMock, swapMock, selectAccountMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
    pushMock: vi.fn(),
    swapMock: vi.fn(),
    selectAccountMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    pop: (...args: unknown[]) => popMock(...args),
    goBackOrHome: (...args: unknown[]) => popMock(...args),
    push: (...args: unknown[]) => pushMock(...args),
    swap: (...args: unknown[]) => swapMock(...args),
}));

vi.mock('../../../lib/store', () => ({
    activeAccount: activeAccountSig,
    walletState: walletStateSig,
    updateState: vi.fn(),
    requestPortfolioRefresh: vi.fn(),
    newOperationPrefilledType: newOperationPrefilledTypeSig,
    newOperationPureProxy: newOperationPureProxySig,
    newOperationRegularProxy: newOperationRegularProxySig,
    stakingEntryIntentPrefill: stakingEntryIntentPrefillSig,
    stakingNetuidPrefill: stakingNetuidPrefillSig,
    stakingHotkeyPrefill: stakingHotkeyPrefillSig,
    selectAccount: (...args: unknown[]) => selectAccountMock(...args),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, onBack }: { title: string; onBack: () => void }) => (
        <div data-testid="header">
            <button data-testid="back-btn" onClick={onBack}>
                Back
            </button>
            <span>{title}</span>
        </div>
    ),
}));

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, title }: { open: boolean; children: any; title?: string }) =>
        open ? (
            <div data-testid="bottom-sheet">
                {title && <span>{title}</span>}
                {children}
            </div>
        ) : null,
}));

vi.mock('../../../components/AlertSheet', () => ({
    AlertSheet: ({
        open,
        title,
        description,
        actions,
    }: {
        open: boolean;
        title: string;
        description: string;
        actions: any[];
    }) =>
        open ? (
            <div data-testid="alert-sheet">
                <span>{title}</span>
                <span>{description}</span>
                {actions.map((a: any, i: number) => (
                    <button key={i} data-variant={a.variant} onClick={a.onClick}>
                        {a.label}
                    </button>
                ))}
            </div>
        ) : null,
}));

vi.mock('../../../components/ui', () => ({
    AccountListItem: ({
        account,
        onClick,
        trailing,
        disabled,
    }: {
        account: VaultAccountPublicInfo;
        onClick: () => void;
        trailing?: any;
        disabled?: boolean;
    }) => (
        <button data-testid={`account-${account.id}`} onClick={onClick} disabled={disabled}>
            {account.label}
            {trailing}
        </button>
    ),
    Badge: ({ children }: { children: any }) => <span>{children}</span>,
    Button: ({ children, onClick, disabled }: any) => (
        <button onClick={onClick} disabled={disabled}>
            {children}
        </button>
    ),
    CopyButton: ({ text }: { text: string }) => <button data-testid="copy-btn" data-text={text} />,
    Input: (props: any) => <input {...props} />,
    Identicon: () => <span data-testid="identicon" />,
    OrbitSpinner: () => <span>...</span>,
    Spinner: () => <span>...</span>,
    Tooltip: ({ children, text }: { children: any; text?: string }) => <span data-tooltip={text}>{children}</span>,
}));

vi.mock('../../../components/AuthConfirm', () => ({ AuthConfirm: () => null }));
vi.mock('../../../components/DeviceErrorSheet', () => ({ DeviceErrorSheet: () => null }));
vi.mock('../../../components/BalanceSpinner', () => ({ BalanceSpinner: () => <span>...</span> }));
vi.mock('../../../components/FeeBreakdown', () => ({ FeeBreakdown: () => null }));
vi.mock('../../../components/SegmentedControl', () => ({
    SegmentedControl: ({ value, onChange, options }: any) => (
        <div data-testid="tabs">
            <span data-testid="active-tab">{value}</span>
            {options.map((o: any) => (
                <button key={o.value} data-testid={`tab-${o.value}`} onClick={() => onChange(o.value)}>
                    {o.label}
                </button>
            ))}
        </div>
    ),
}));
vi.mock('../../../components/TxProgressInline', () => ({ TxProgressInline: () => null }));
vi.mock('../../../components/QrSigningFlow', () => ({ QrSigningFlow: () => null }));
vi.mock('../../../components/OperationResultScreen', () => ({
    OperationResultScreen: ({ model, primaryAction }: any) => (
        <div data-testid="op-result">
            <span>{model.title}</span>
            {model.hashes?.map((h: { hash: string }) => (
                <div key={h.hash} data-testid="tx-hash-row">
                    {h.hash}
                </div>
            ))}
            {model.sections?.map((s: { title: string; hashes?: { hash: string }[] }, i: number) => (
                <div key={i}>
                    <span>{s.title}</span>
                    {s.hashes?.map((h) => (
                        <div key={h.hash} data-testid="tx-hash-row">
                            {h.hash}
                        </div>
                    ))}
                </div>
            ))}
            {model.error && <span>{model.error}</span>}
            {primaryAction && <button onClick={primaryAction.onClick}>{primaryAction.label}</button>}
        </div>
    ),
}));
vi.mock('../../../components/icons', () => ({
    SwapCycleIcon: () => <span data-testid="swap-cycle" />,
    ChevronDownIcon: () => <span data-testid="chevron" />,
    HelpCircleIcon: () => <span data-testid="help-circle" />,
    InfoCircleIcon: () => null,
    WarningTriangleIcon: () => null,
    SettingsGearIcon: () => null,
}));
vi.mock('../../../components/WizardSteps', () => ({
    WizardSteps: () => <div data-testid="wizard-steps" />,
}));
vi.mock('../stake/SubnetPicker', () => ({
    SubnetPicker: ({
        availableTaoLabel,
        onSelectAvailableTao,
    }: {
        availableTaoLabel?: string;
        onSelectAvailableTao?: () => void;
    }) => (
        <div
            data-testid="subnet-picker"
            data-available-tao={String(Boolean(availableTaoLabel && onSelectAvailableTao))}
        />
    ),
}));
vi.mock('../stake/ValidatorPicker', () => ({ ValidatorPicker: () => <div data-testid="validator-picker" /> }));
vi.mock('../stake/AmountInput', () => ({
    AmountInput: ({
        tokenName,
        tokenPlaceholder,
        footer,
    }: {
        tokenName?: string;
        tokenPlaceholder?: string;
        footer?: any;
    }) => (
        <div data-testid="amount-input">
            {tokenName || tokenPlaceholder || ''}
            {footer}
        </div>
    ),
}));
vi.mock('../stake/PositionPicker', () => ({
    PositionPicker: ({
        availableTaoLabel,
        onSelectAvailableTao,
    }: {
        availableTaoLabel?: string;
        onSelectAvailableTao?: () => void;
    }) => (
        <div
            data-testid="position-picker"
            data-available-tao={String(Boolean(availableTaoLabel && onSelectAvailableTao))}
        />
    ),
}));
vi.mock('../../../components/SubnetIcon', () => ({
    SubnetIcon: () => <span data-testid="subnet-icon" />,
}));
vi.mock('../stake/AdvancedStakeOptions', () => ({
    AdvancedStakeOptions: () => <div data-testid="advanced-options" />,
}));
vi.mock('../stake/RelayAccountPicker', () => ({
    RelayAccountPicker: () => null,
}));
vi.mock('../../../components/OperationDetailsSheet', () => ({
    OperationDetailsSheet: () => null,
}));
vi.mock('../../../approval/screens/sign-wizard/AccountInfoCard', () => ({
    AccountInfoCard: ({
        address,
        accounts,
        proxyBadge,
    }: {
        address: string;
        accounts: { address: string; label?: string }[];
        proxyBadge?: { proxyType: string; delay: number };
    }) => {
        const acct = accounts?.find((a: { address: string }) => a.address === address);
        const label = acct?.label || address;
        const badge = proxyBadge ? `${proxyBadge.proxyType} · ${proxyBadge.delay} blk` : '';
        return (
            <span data-testid={`account-info-${address}`}>
                <span>{label}</span>
                {badge && <span>{badge}</span>}
            </span>
        );
    },
}));
vi.mock('../../../components/SubnetListItem', () => ({
    SubnetListItem: () => <div data-testid="subnet-list-item" />,
}));
vi.mock('../../../lib/signer-ui', () => ({ signerButtonVariant: () => 'primary', signerButtonIcon: () => null }));
vi.mock('../../../lib/useDeviceError', () => ({
    useDeviceError: () => ({ error: null, errorCode: null, setDeviceError: vi.fn(), clearDeviceError: vi.fn() }),
}));
const { followed } = vi.hoisted(() => ({ followed: vi.fn() }));
vi.mock('../../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: (params: object) => {
        followed(params);
        return { status: txOperationSig.value, countdownSec: 0 };
    },
}));
vi.mock('../../../lib/useQrSigningFlow', () => ({
    useQrSigningFlow: () => ({
        showQrFlow: false,
        uosPayloadHex: null,
        dismissQrFlow: vi.fn(),
        regeneratePayload: vi.fn(),
        resetForRetry: vi.fn(),
    }),
}));

let StakeAction: typeof import('../StakeAction').StakeAction;

beforeAll(async () => {
    await initLanguage();
});

function pureProxyRelationship(overrides: Partial<ProxyRelationship> = {}): ProxyRelationship {
    return {
        id: 'proxy_pure_1',
        kind: KIND.pure_proxy,
        delegateAddress: ADDR_SOFTWARE,
        realAddress: ADDR_PURE_PROXY,
        proxyType: 'Staking',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        verified: true,
        realPaysFee: false,
        ...overrides,
    };
}

function proxyRelationship(overrides: Partial<ProxyRelationship> = {}): ProxyRelationship {
    return {
        id: 'proxy_real_1',
        kind: KIND.proxy,
        delegateAddress: ADDR_DELEGATE,
        realAddress: ADDR_SOFTWARE,
        proxyType: 'Any',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        verified: true,
        realPaysFee: false,
        ...overrides,
    };
}

const STAKING_PROXY_FILTER: CachedProxyFilterData = {
    specVersion: 1,
    types: [
        { name: 'Any', index: 0, deprecated: false },
        { name: 'Staking', index: 8, deprecated: false },
        { name: 'Registration', index: 9, deprecated: false },
    ],
    filters: [
        { proxyType: 'Any', mode: 'AllowAll', calls: [] },
        {
            proxyType: 'Staking',
            mode: 'Allow',
            calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: '*' }],
        },
        {
            proxyType: 'Registration',
            mode: 'Allow',
            calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'register' }],
        },
    ],
};
let proxyFilter = STAKING_PROXY_FILTER;

function setupAccounts(
    accounts: VaultAccountPublicInfo[],
    activeAddr: string,
    proxyRelationships: ProxyRelationship[] = [],
    positions: Array<{
        netuid: number;
        hotkey: string;
        alphaAmount: number;
        taoValue: number | null;
        alphaAmountRao: string;
    }> = [],
) {
    proxyFilter = STAKING_PROXY_FILTER;
    const active = accounts.find((a) => a.address === activeAddr) ?? null;
    activeAccountSig.value = active;
    walletStateSig.value = {
        ...walletStateSig.value,
        accounts,
        proxyRelationships,
        pureProxyChainStatuses: {},
    };
    sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
        if (action === 'get_staking_execution_model')
            return Promise.resolve(
                buildStakingExecutionModel({
                    input: payload as any,
                    accounts: walletStateSig.value.accounts,
                    proxyRelationships: walletStateSig.value.proxyRelationships,
                    pureProxyChainStatuses: walletStateSig.value.pureProxyChainStatuses,
                    proxyFilter,
                }),
            );
        if (action === 'get_account_balances') return Promise.resolve({ [activeAddr]: '1000000000' });
        if (action === 'get_stake_positions') return Promise.resolve({ positions });
        if (action === 'get_alpha_prices') return Promise.resolve({ prices: {} });
        if (action === 'get_subnet_metadata') return Promise.resolve([]);
        return Promise.resolve({});
    });
}

function accountPickerCard(label: string): HTMLElement {
    const labelEl = Array.from(document.querySelectorAll('.account-label')).find((el) => el.textContent === label);
    if (!labelEl) throw new Error(`Account picker card not found for label: ${label}`);
    const card = labelEl.closest('button.stake-form-account-picker');
    if (!card) throw new Error(`Account picker button not found for label: ${label}`);
    return card as HTMLElement;
}

function expectAccountPickerShows(label: string) {
    const labels = Array.from(document.querySelectorAll('.account-label')).map((el) => el.textContent);
    expect(labels).toContain(label);
}

/** The card names the account at once, and opens the picker only when its routes are known. */
async function waitForSelectedAccount(label = 'Software') {
    await vi.waitFor(() => accountPickerCard(label));
}

beforeEach(async () => {
    txOperationSig.value = null;
    sendMessageMock.mockReset();
    popMock.mockReset();
    pushMock.mockReset();
    swapMock.mockReset();
    selectAccountMock.mockReset();
    newOperationPrefilledTypeSig.value = null;
    newOperationPureProxySig.value = null;
    newOperationRegularProxySig.value = null;
    stakingEntryIntentPrefillSig.value = null;
    ({ StakeAction } = await import('../StakeAction'));
});

afterEach(() => {
    cleanup();
    walletStateSig.value = { ...walletStateSig.value, minStakeRao: null };
});

describe('StakeAction — form layout', () => {
    it('keeps scrollable form content above the CTA footer without tab chrome', async () => {
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
        const { container } = render(<StakeAction />);

        await vi.waitFor(() => {
            expect(container.querySelector('.screen-content')).toBeTruthy();
        });

        const screenContent = container.querySelector('.screen-content');
        const screenFooter = container.querySelector('.screen-footer');
        const flip = screen.getByLabelText(/flip source and destination/i);

        expect(container.querySelector('.stake-form-tabs')).toBeNull();
        expect(screen.queryByTestId('tabs')).toBeNull();
        expect(flip).toBeTruthy();
        expect(screenContent).toBeTruthy();
        expect(screenFooter).toBeTruthy();
        expect(screenContent?.nextElementSibling).toBe(screenFooter);
    });

    it('shows execution-model failures in an AlertSheet and goes back from its Back action', async () => {
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
        const baseImplementation = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) =>
            action === 'get_staking_execution_model'
                ? Promise.reject(new Error('execution model unavailable'))
                : baseImplementation(action, payload),
        );

        render(<StakeAction />);

        await vi.waitFor(() => {
            expect(screen.getByText('Execution options unavailable')).toBeTruthy();
            expect(screen.getByTestId('alert-sheet').textContent).toContain('Failed to load execution options.');
        });

        fireEvent.click(within(screen.getByTestId('alert-sheet')).getByRole('button', { name: 'Back' }));
        expect(popMock).toHaveBeenCalledTimes(1);
    });

    it('retries the current execution-model request from the AlertSheet', async () => {
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
        const baseImplementation = sendMessageMock.getMockImplementation()!;
        let executionAttempts = 0;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action !== 'get_staking_execution_model') return baseImplementation(action, payload);
            executionAttempts += 1;
            return executionAttempts === 1
                ? Promise.reject(new Error('execution model unavailable'))
                : baseImplementation(action, payload);
        });

        render(<StakeAction />);

        await vi.waitFor(() => expect(screen.getByText('Execution options unavailable')).toBeTruthy());
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

        await vi.waitFor(() => {
            expect(executionAttempts).toBe(2);
            expect(screen.queryByText('Execution options unavailable')).toBeNull();
            expectAccountPickerShows('Software');
        });
        expect(popMock).not.toHaveBeenCalled();
    });
});

describe('StakeAction — account routing on mount', () => {
    it('does not auto-select active watch-only account', async () => {
        setupAccounts([WATCH_ONLY_ACCOUNT], ADDR_WATCH_ONLY);
        render(<StakeAction />);
        await vi.waitFor(() => {
            expect(screen.getByText('Select account')).toBeTruthy();
        });
        expect(popMock).not.toHaveBeenCalled();
    });

    it('opens a multisig staking redirect sheet when active account is multisig', async () => {
        setupAccounts([MULTISIG_ACCOUNT, SOFTWARE_ACCOUNT], ADDR_MULTISIG);
        render(<StakeAction />);
        await vi.waitFor(() => {
            expect(screen.getByText('Multisig account')).toBeTruthy();
            expect(screen.getByText('To stake from a multisig, create a multisig staking operation.')).toBeTruthy();
        });
        expect(swapMock).not.toHaveBeenCalled();
        expect(pushMock).not.toHaveBeenCalled();
    });

    it('selects the first software account when cancelling active multisig redirect with no selected account', async () => {
        setupAccounts([MULTISIG_ACCOUNT, SOFTWARE_ACCOUNT], ADDR_MULTISIG);
        render(<StakeAction />);
        await vi.waitFor(() => expect(screen.getByText('Multisig account')).toBeTruthy());

        fireEvent.click(screen.getByText('Cancel'));

        await vi.waitFor(() => {
            expect(screen.queryByTestId('alert-sheet')).toBeNull();
            expectAccountPickerShows('Software');
        });
    });

    it('selects the first software account when cancelling active multisig proxy choice with no selected account', async () => {
        setupAccounts([MULTISIG_ACCOUNT, SOFTWARE_ACCOUNT], ADDR_MULTISIG, [
            proxyRelationship({ realAddress: ADDR_MULTISIG, delegateAddress: ADDR_SOFTWARE }),
        ]);
        render(<StakeAction />);
        await vi.waitFor(() => expect(screen.getByText('Multisig account')).toBeTruthy());

        fireEvent.click(screen.getByText('Cancel'));

        await vi.waitFor(() => {
            expect(screen.queryByTestId('alert-sheet')).toBeNull();
            expectAccountPickerShows('Software');
        });
    });

    it('navigates to multisig-initiate from the active multisig redirect sheet', async () => {
        setupAccounts([MULTISIG_ACCOUNT, SOFTWARE_ACCOUNT], ADDR_MULTISIG);
        render(<StakeAction />);
        await vi.waitFor(() => expect(screen.getByText('Create operation')).toBeTruthy());

        fireEvent.click(screen.getByText('Create operation'));

        expect(swapMock).toHaveBeenCalledWith('multisig-details');
        expect(pushMock).toHaveBeenCalledWith('multisig-initiate');
        expect(selectAccountMock).toHaveBeenCalledWith(ADDR_MULTISIG);
        expect(newOperationPrefilledTypeSig.value).toBe('stake');
    });

    it('uses pure_proxy when it has a non-multisig controller relationship', async () => {
        setupAccounts([PURE_PROXY_ACCOUNT, SOFTWARE_ACCOUNT], ADDR_PURE_PROXY, [pureProxyRelationship()]);
        render(<StakeAction />);
        await vi.waitFor(() => {
            expect(screen.getAllByText('PureProxy').length).toBeGreaterThanOrEqual(1);
            expectAccountPickerShows('PureProxy');
            expect(screen.getAllByText('Software').length).toBeGreaterThanOrEqual(1);
            expect(screen.getByText('Staking · 0 blk')).toBeTruthy();
        });
        expect(pushMock).not.toHaveBeenCalled();
    });

    it('does not auto-select pure_proxy without a controller', async () => {
        setupAccounts([PURE_PROXY_ACCOUNT], ADDR_PURE_PROXY);
        render(<StakeAction />);
        await vi.waitFor(() => {
            expect(screen.queryByText('No signing controller found for this pure proxy.')).toBeNull();
        });
        expect(screen.queryByText('Not Yet Supported')).toBeNull();
    });

    it('keeps stale pure_proxy reason out of body text on mount', async () => {
        setupAccounts([PURE_PROXY_ACCOUNT], ADDR_PURE_PROXY);
        walletStateSig.value = {
            ...walletStateSig.value,
            pureProxyChainStatuses: {
                [ADDR_PURE_PROXY]: {
                    status: 'not_found',
                    genesisHash: walletStateSig.value.network.genesisHash,
                    checkedAt: 1,
                },
            },
        };
        render(<StakeAction />);
        await vi.waitFor(() => {
            expect(screen.queryByText('Pure proxy relationship was not found on this network.')).toBeNull();
        });
    });

    it('sets sender account normally for software account', async () => {
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
        render(<StakeAction />);
        expect(popMock).not.toHaveBeenCalled();
        expect(pushMock).not.toHaveBeenCalled();
        await waitForSelectedAccount();
    });
});

describe('StakeAction — account picker behavior', () => {
    it('picker is always clickable even with single account', async () => {
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
        render(<StakeAction />);
        await waitForSelectedAccount();
        const card = accountPickerCard('Software');
        expect(card).not.toBeNull();
    });

    it('chevron is always visible', () => {
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
        render(<StakeAction />);
        expect(screen.getAllByTestId('chevron').length).toBeGreaterThanOrEqual(1);
    });

    it('selecting multisig in picker opens redirect sheet before navigation', async () => {
        setupAccounts([SOFTWARE_ACCOUNT, MULTISIG_ACCOUNT], ADDR_SOFTWARE);
        render(<StakeAction />);
        await waitForSelectedAccount();
        const card = accountPickerCard('Software');
        fireEvent.click(card!);
        await vi.waitFor(() => {
            expect(screen.getByText('MyMultisig')).toBeTruthy();
        });
        fireEvent.click(screen.getByTestId(`account-${MULTISIG_ACCOUNT.id}`));
        expect(screen.getByText('Multisig account')).toBeTruthy();
        expect(swapMock).not.toHaveBeenCalled();
        expect(pushMock).not.toHaveBeenCalled();

        fireEvent.click(screen.getByText('Create operation'));

        expect(swapMock).toHaveBeenCalledWith('multisig-details');
        expect(pushMock).toHaveBeenCalledWith('multisig-initiate');
        expect(selectAccountMock).toHaveBeenCalledWith(ADDR_MULTISIG);
    });

    it('selecting pure_proxy with controller uses proxy execution', async () => {
        setupAccounts([SOFTWARE_ACCOUNT, PURE_PROXY_ACCOUNT], ADDR_SOFTWARE, [pureProxyRelationship()]);
        render(<StakeAction />);
        await waitForSelectedAccount();
        const card = accountPickerCard('Software');
        fireEvent.click(card!);
        await vi.waitFor(() => {
            expect(screen.getByText('PureProxy')).toBeTruthy();
        });
        fireEvent.click(screen.getByTestId(`account-${PURE_PROXY_ACCOUNT.id}`));
        await vi.waitFor(() => {
            expectAccountPickerShows('PureProxy');
            expect(screen.getAllByText('Software').length).toBeGreaterThanOrEqual(1);
            expect(screen.getByText('Staking · 0 blk')).toBeTruthy();
        });
        expect(pushMock).not.toHaveBeenCalled();
    });

    it('reopens the delegate picker from Signing as after selecting the only forced-proxy route', async () => {
        setupAccounts([SOFTWARE_ACCOUNT, PURE_PROXY_ACCOUNT], ADDR_SOFTWARE, [pureProxyRelationship()]);
        render(<StakeAction />);
        await waitForSelectedAccount();

        fireEvent.click(accountPickerCard('Software'));
        await vi.waitFor(() => expect(screen.getByText('PureProxy')).toBeTruthy());
        fireEvent.click(screen.getByTestId(`account-${PURE_PROXY_ACCOUNT.id}`));

        await vi.waitFor(() => {
            expectAccountPickerShows('PureProxy');
            expect(screen.queryByRole('button', { name: 'Proxy' })).toBeNull();
            expect(screen.getByText('Signing as')).toBeTruthy();
        });

        const signingAsCard = screen
            .getByText('Signing as')
            .parentElement?.querySelector('button.stake-form-account-picker');
        expect(signingAsCard).not.toBeNull();
        fireEvent.click(signingAsCard!);

        await vi.waitFor(() => {
            const delegateSheet = screen.getByTestId('bottom-sheet');
            expect(screen.getByText('Select delegate')).toBeTruthy();
            expect(delegateSheet.textContent).toContain('Staking · 0 blk');
        });
    });

    it('selecting pure_proxy controlled by multisig opens the multisig redirect sheet', async () => {
        setupAccounts([SOFTWARE_ACCOUNT, PURE_PROXY_ACCOUNT, MULTISIG_ACCOUNT], ADDR_SOFTWARE, [
            pureProxyRelationship({ delegateAddress: ADDR_MULTISIG }),
        ]);
        render(<StakeAction />);
        await waitForSelectedAccount();
        fireEvent.click(accountPickerCard('Software'));
        await vi.waitFor(() => expect(screen.getByText('PureProxy')).toBeTruthy());

        fireEvent.click(screen.getByTestId(`account-${PURE_PROXY_ACCOUNT.id}`));

        expect(screen.getByText('Multisig-controlled account')).toBeTruthy();
        expect(screen.getByText('Create operation').getAttribute('data-variant')).toBe('primary');
        expect(
            screen.getByText(
                'This Pure Proxy is controlled by multisig "MyMultisig". To stake, create a multisig staking operation.',
            ),
        ).toBeTruthy();
        expect(pushMock).not.toHaveBeenCalled();

        fireEvent.click(screen.getByText('Create operation'));

        expect(newOperationPureProxySig.value).toBe(ADDR_PURE_PROXY);
        expect(newOperationRegularProxySig.value).toBeNull();
        expect(selectAccountMock).toHaveBeenCalledWith(ADDR_MULTISIG);
    });

    it('prefills regular proxy execution when proxy account is controlled by multisig', async () => {
        setupAccounts([SOFTWARE_ACCOUNT, WATCH_ONLY_ACCOUNT, MULTISIG_ACCOUNT], ADDR_SOFTWARE, [
            proxyRelationship({ realAddress: ADDR_WATCH_ONLY, delegateAddress: ADDR_MULTISIG }),
        ]);
        render(<StakeAction />);
        await waitForSelectedAccount();
        fireEvent.click(accountPickerCard('Software'));
        await vi.waitFor(() => expect(screen.getByText('WatchOnly')).toBeTruthy());

        fireEvent.click(screen.getByTestId(`account-${WATCH_ONLY_ACCOUNT.id}`));
        expect(screen.getByText('Multisig-controlled account')).toBeTruthy();
        expect(screen.getByText('Create operation').getAttribute('data-variant')).toBe('primary');

        fireEvent.click(screen.getByText('Create operation'));

        expect(newOperationRegularProxySig.value).toBe(ADDR_WATCH_ONLY);
        expect(newOperationPureProxySig.value).toBeNull();
        expect(selectAccountMock).toHaveBeenCalledWith(ADDR_MULTISIG);
    });

    it('account picker shows pure_proxy and watch_only accounts instead of hiding unsupported accounts', async () => {
        setupAccounts([SOFTWARE_ACCOUNT, MULTISIG_ACCOUNT, PURE_PROXY_ACCOUNT, WATCH_ONLY_ACCOUNT], ADDR_SOFTWARE, [
            pureProxyRelationship(),
        ]);
        render(<StakeAction />);
        await waitForSelectedAccount();
        const card = accountPickerCard('Software');
        fireEvent.click(card!);
        await vi.waitFor(() => {
            expect(screen.getByText('MyMultisig')).toBeTruthy();
            expect(screen.getByText('PureProxy')).toBeTruthy();
            expect(screen.getByText('WatchOnly')).toBeTruthy();
        });
    });

    it('shows stale pure_proxy disabled in picker with tooltip-only reason', async () => {
        setupAccounts([SOFTWARE_ACCOUNT, PURE_PROXY_ACCOUNT], ADDR_SOFTWARE);
        walletStateSig.value = {
            ...walletStateSig.value,
            pureProxyChainStatuses: {
                [ADDR_PURE_PROXY]: {
                    status: 'not_found',
                    genesisHash: walletStateSig.value.network.genesisHash,
                    checkedAt: 1,
                },
            },
        };
        render(<StakeAction />);
        await waitForSelectedAccount();
        fireEvent.click(accountPickerCard('Software'));
        await vi.waitFor(() => expect(screen.getByTestId(`account-${PURE_PROXY_ACCOUNT.id}`)).toBeTruthy());

        expect(screen.getByTestId(`account-${PURE_PROXY_ACCOUNT.id}`)).toHaveProperty('disabled', true);
        expect(screen.queryByText('Pure proxy relationship was not found on this network.')).toBeNull();
    });

    it('hides proxy execution mode control when backend model returns no matching routes', async () => {
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
        render(<StakeAction />);
        await waitForSelectedAccount();

        expect(screen.queryByRole('button', { name: 'Proxy' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'On behalf' })).toBeNull();
    });

    it('uses a compact BottomSheet proxy route picker with the shared proxy badge', async () => {
        setupAccounts([SOFTWARE_ACCOUNT, delegateAccount()], ADDR_SOFTWARE, [
            proxyRelationship({ id: 'proxy_real_any', proxyType: 'Any' }),
            proxyRelationship({ id: 'proxy_real_staking', proxyType: 'Staking', delay: 5 }),
            proxyRelationship({ id: 'proxy_real_registration', proxyType: 'Registration', delay: 0 }),
        ]);
        render(<StakeAction />);
        await waitForSelectedAccount();

        fireEvent.click(screen.getByRole('button', { name: 'Proxy' }));

        await vi.waitFor(() => {
            expect(screen.getByText('Select delegate')).toBeTruthy();
        });

        await vi.waitFor(() => {
            expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
            expect(
                screen.getByText('Use a proxy delegate to sign this staking transaction for the selected account.'),
            ).toBeTruthy();
            expect(screen.getAllByText('Delegate').length).toBeGreaterThanOrEqual(1);
            expect(screen.getByText('Staking · 5 blk')).toBeTruthy();
            expect(screen.getByText('Any · 0 blk')).toBeTruthy();
            expect(screen.getByText('Registration · 0 blk')).toBeTruthy();
        });
        expect(screen.queryByText('5 blocks')).toBeNull();
        expect(screen.queryByText('Do not use proxy')).toBeNull();
        expect(screen.queryByText('Proxy type "Registration" cannot execute addStakeLimit.')).toBeNull();
    });

    it('opens the same compact proxy picker for stake, unstake, and swap entry intents', async () => {
        const proxies = [
            proxyRelationship({ id: 'proxy_real_staking', proxyType: 'Staking', delay: 0 }),
            proxyRelationship({ id: 'proxy_real_registration', proxyType: 'Registration', delay: 0 }),
        ];

        for (const intent of ['stake', 'unstake', 'swap'] as const) {
            cleanup();
            stakingEntryIntentPrefillSig.value = intent;
            setupAccounts([SOFTWARE_ACCOUNT, delegateAccount()], ADDR_SOFTWARE, proxies);
            render(<StakeAction />);
            await waitForSelectedAccount();

            // Execution modes are intentionally hidden until the model for the current
            // account and route is ready; never interact with a stale model.
            await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Proxy' })).toBeTruthy());
            fireEvent.click(screen.getByRole('button', { name: 'Proxy' }));
            await vi.waitFor(() => {
                expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
                expect(screen.getByText('Staking · 0 blk')).toBeTruthy();
                expect(screen.getByText('Registration · 0 blk')).toBeTruthy();
            });
            fireEvent.click(screen.getByText('Registration · 0 blk').closest('button')!);
            expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
            fireEvent.click(screen.getByText('Staking · 0 blk').closest('button')!);
            await vi.waitFor(() => {
                expect(screen.queryByTestId('bottom-sheet')).toBeNull();
            });
            await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Proxy' })).toBeTruthy());
            fireEvent.click(screen.getByRole('button', { name: 'Proxy' }));
            await vi.waitFor(() => expect(screen.getByTestId('bottom-sheet')).toBeTruthy());
        }
    });

    it('does not mix execute-via-proxy delegates with act-on-behalf real accounts', async () => {
        setupAccounts([SOFTWARE_ACCOUNT, delegateAccount(), LEDGER_ACCOUNT], ADDR_DELEGATE, [
            proxyRelationship({
                id: 'testnet_to_ledger',
                realAddress: ADDR_DELEGATE,
                delegateAddress: ADDR_LEDGER,
                proxyType: 'Any',
                delay: 5,
            }),
            proxyRelationship({
                id: 'roman_to_testnet_any',
                realAddress: ADDR_SOFTWARE,
                delegateAddress: ADDR_DELEGATE,
                proxyType: 'Any',
                delay: 0,
            }),
            proxyRelationship({
                id: 'roman_to_testnet_registration',
                realAddress: ADDR_SOFTWARE,
                delegateAddress: ADDR_DELEGATE,
                proxyType: 'Registration',
                delay: 0,
            }),
        ]);
        render(<StakeAction />);
        await waitForSelectedAccount('Delegate');

        await vi.waitFor(() => expect(screen.getByRole('button', { name: 'On behalf' })).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Proxy' }));

        await vi.waitFor(() => expect(screen.getByText('Select delegate')).toBeTruthy());

        const proxySheetText = screen.getByTestId('bottom-sheet').textContent ?? '';
        expect(proxySheetText).toContain('Ledger 0');
        expect(proxySheetText).toContain('Any · 5 blk');
        expect(proxySheetText).not.toContain('Software');
        expect(proxySheetText).not.toContain('Registration · 0 blk');
    });
});

describe('StakeAction — staking tab prefill', () => {
    it('uses and clears staking tab prefill for swap sides', async () => {
        stakingEntryIntentPrefillSig.value = 'swap';
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
        render(<StakeAction />);
        await vi.waitFor(() => {
            expect(stakingEntryIntentPrefillSig.value).toBeNull();
        });
        expect(screen.getByLabelText(/flip source and destination/i)).toBeTruthy();
        expect(screen.getAllByTestId('amount-input').length).toBe(2);
    });

    it('keeps transfer on stake positions without exposing incompatible fields or Available TAO', async () => {
        stakingEntryIntentPrefillSig.value = 'transfer';
        stakingNetuidPrefillSig.value = 5;
        stakingHotkeyPrefillSig.value = ADDR_SOFTWARE;
        setupAccounts(
            [SOFTWARE_ACCOUNT],
            ADDR_SOFTWARE,
            [],
            [
                {
                    netuid: 5,
                    hotkey: ADDR_SOFTWARE,
                    alphaAmount: 10,
                    taoValue: 10,
                    alphaAmountRao: '10000000000',
                },
            ],
        );
        render(<StakeAction />);
        await waitForSelectedAccount();

        expect(screen.getByText('Destination account')).toBeTruthy();
        expect(screen.queryByText('Destination validator')).toBeNull();
        expect(screen.queryByLabelText(/flip source and destination/i)).toBeNull();
        expect(screen.getByTestId('position-picker').getAttribute('data-available-tao')).toBe('false');
        expect(
            screen
                .getAllByTestId('subnet-picker')
                .every((picker) => picker.getAttribute('data-available-tao') === 'false'),
        ).toBe(true);
    });

    it('renders an unselected transfer sentinel without presenting liquid TAO as the source', async () => {
        stakingEntryIntentPrefillSig.value = 'transfer';
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE, [], []);

        render(<StakeAction />);
        await waitForSelectedAccount();

        expect(screen.getByText('Destination account')).toBeTruthy();
        expect(screen.queryByLabelText(/flip source and destination/i)).toBeNull();
        expect(screen.getByTestId('position-picker').getAttribute('data-available-tao')).toBe('false');
        expect(
            screen
                .getAllByTestId('subnet-picker')
                .every((picker) => picker.getAttribute('data-available-tao') === 'false'),
        ).toBe(true);
        const amountInputs = screen.getAllByTestId('amount-input');
        expect(amountInputs[0]?.textContent).toBe('Select position');
        expect(amountInputs[1]?.textContent).toBe('Select subnet');
        expect(amountInputs.some((input) => input.textContent === 'Available TAO')).toBe(false);
    });

    it('keeps transferable dust positions selectable without the swap warning', async () => {
        stakingEntryIntentPrefillSig.value = 'transfer';
        stakingNetuidPrefillSig.value = 5;
        stakingHotkeyPrefillSig.value = ADDR_SOFTWARE;
        setupAccounts(
            [SOFTWARE_ACCOUNT],
            ADDR_SOFTWARE,
            [],
            [
                {
                    netuid: 5,
                    hotkey: ADDR_SOFTWARE,
                    alphaAmount: 0.001,
                    taoValue: 0.001,
                    alphaAmountRao: '1000000',
                },
                {
                    netuid: 5,
                    hotkey: ADDR_DELEGATE,
                    alphaAmount: 0.001,
                    taoValue: 0.001,
                    alphaAmountRao: '1000000',
                },
            ],
        );
        walletStateSig.value = { ...walletStateSig.value, minStakeRao: '2000000' };

        render(<StakeAction />);
        await waitForSelectedAccount();

        expect(screen.queryByText(/cannot be swapped/i)).toBeNull();
        await vi.waitFor(() => expect(screen.getByTestId('validator-picker')).toBeTruthy());
    });

    it.each(['stake', 'unstake', 'swap'] as const)(
        'falls back to Available TAO → Root when %s entry has zero positions',
        async (intent) => {
            stakingEntryIntentPrefillSig.value = intent;
            stakingNetuidPrefillSig.value = null;
            stakingHotkeyPrefillSig.value = null;
            setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
            render(<StakeAction />);
            await waitForSelectedAccount();
            await vi.waitFor(() => {
                expect(screen.getAllByText('Available TAO').length).toBeGreaterThan(0);
            });
            expect(screen.getByTestId('position-picker').getAttribute('data-available-tao')).toBe('true');
            expect(
                screen
                    .getAllByTestId('subnet-picker')
                    .some((picker) => picker.getAttribute('data-available-tao') === 'true'),
            ).toBe(true);
        },
    );
});

describe('StakeAction — multisig operation type mapping', () => {
    it('maps swap entry intent to swapStake operation type', async () => {
        stakingEntryIntentPrefillSig.value = 'swap';
        setupAccounts(
            [SOFTWARE_ACCOUNT, MULTISIG_ACCOUNT],
            ADDR_SOFTWARE,
            [],
            [
                {
                    netuid: 5,
                    hotkey: ADDR_SOFTWARE,
                    alphaAmount: 10,
                    taoValue: 10,
                    alphaAmountRao: '10000000000',
                },
            ],
        );
        render(<StakeAction />);
        await waitForSelectedAccount();

        const card = accountPickerCard('Software');
        fireEvent.click(card!);
        await vi.waitFor(() => {
            expect(screen.getByText('MyMultisig')).toBeTruthy();
        });
        fireEvent.click(screen.getByTestId(`account-${MULTISIG_ACCOUNT.id}`));
        expect(screen.getByText('Multisig account')).toBeTruthy();
        fireEvent.click(screen.getByText('Create operation'));
        expect(swapMock).toHaveBeenCalledWith('multisig-details');
        expect(pushMock).toHaveBeenCalledWith('multisig-initiate');
        expect(newOperationPrefilledTypeSig.value).toBe('swapStake');
    });

    it('maps transfer entry intent to the existing transferStake multisig operation type', async () => {
        stakingEntryIntentPrefillSig.value = 'transfer';
        stakingNetuidPrefillSig.value = 5;
        stakingHotkeyPrefillSig.value = ADDR_SOFTWARE;
        setupAccounts(
            [SOFTWARE_ACCOUNT, MULTISIG_ACCOUNT],
            ADDR_SOFTWARE,
            [],
            [
                {
                    netuid: 5,
                    hotkey: ADDR_SOFTWARE,
                    alphaAmount: 10,
                    taoValue: 10,
                    alphaAmountRao: '10000000000',
                },
            ],
        );
        render(<StakeAction />);
        await waitForSelectedAccount();

        fireEvent.click(accountPickerCard('Software')!);
        await vi.waitFor(() => expect(screen.getByText('MyMultisig')).toBeTruthy());
        fireEvent.click(screen.getByTestId(`account-${MULTISIG_ACCOUNT.id}`));
        fireEvent.click(screen.getByText('Create operation'));

        expect(newOperationPrefilledTypeSig.value).toBe('transferStake');
    });
});

describe('Transfer Stake quote recovery', () => {
    it('asks for the missing route after receive input without showing a quote error or Retry', async () => {
        const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
        const { StakeFormStep } = await import('../stake/StakeFormStep');
        const { CTA_COPY } = await import('../stake/getCtaState');
        let ctx!: ReturnType<typeof useStakeWizard>;
        function Probe() {
            ctx = useStakeWizard();
            return <StakeFormStep />;
        }
        stakingEntryIntentPrefillSig.value = 'transfer';
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
        render(
            <StakeWizardProvider
                account={SOFTWARE_ACCOUNT}
                walletState={walletStateSig.value}
                accounts={[SOFTWARE_ACCOUNT]}
            >
                <Probe />
            </StakeWizardProvider>,
        );
        await waitForSelectedAccount();
        await vi.waitFor(() => expect(ctx.executionModelStatus).toBe('ready'));
        act(() => ctx.dispatch({ type: 'SET_OUTPUT_AMOUNT', amount: '2' }));
        await vi.waitFor(() => {
            expect(ctx.state.outputAmountStr).toBe('2');
            expect(ctx.quote.error).toBeUndefined();
            const button = screen.getByRole('button', { name: CTA_COPY.selectPosition }) as HTMLButtonElement;
            expect(button.disabled).toBe(true);
        });
        expect(screen.queryByText('Unable to estimate stake transfer.')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
        expect(
            sendMessageMock.mock.calls.some(
                ([type]) => type === 'simulate_swap' || type === 'estimate_transfer_stake_fee',
            ),
        ).toBe(false);
    });

    it('shows a failed quote with retry and blocks Review', async () => {
        const quoteModule = await import('../stake/useStakingQuote');
        const retry = vi.fn();
        const quoteSpy = vi.spyOn(quoteModule, 'useStakingQuote').mockReturnValue({
            estimatedInputRao: null,
            estimatedOutputRao: null,
            priceImpact: null,
            destPriceImpact: null,
            limitPriceRao: null,
            saleTaoRao: null,
            feeRate: 0,
            loading: false,
            isCurrent: false,
            error: 'simulation',
            retry,
        });
        try {
            stakingEntryIntentPrefillSig.value = 'transfer';
            stakingNetuidPrefillSig.value = 5;
            stakingHotkeyPrefillSig.value = ADDR_SOFTWARE;
            setupAccounts(
                [SOFTWARE_ACCOUNT],
                ADDR_SOFTWARE,
                [],
                [
                    {
                        netuid: 5,
                        hotkey: ADDR_SOFTWARE,
                        alphaAmount: 10,
                        taoValue: 10,
                        alphaAmountRao: '10000000000',
                    },
                ],
            );
            render(<StakeAction />);
            await waitForSelectedAccount();
            const alert = screen.getByRole('alert');
            expect(alert.textContent).toContain('Unable to estimate stake transfer.');
            expect(
                (screen.getByRole('button', { name: 'Unable to estimate stake transfer.' }) as HTMLButtonElement)
                    .disabled,
            ).toBe(true);
            fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
            expect(retry).toHaveBeenCalledTimes(1);
            expect(sendMessageMock.mock.calls.some(([type]) => type === 'estimate_transfer_stake_fee')).toBe(false);
        } finally {
            cleanup();
            quoteSpy.mockRestore();
        }
    });
});

describe('the least an order may be', () => {
    const position = { netuid: 1, hotkey: ADDR_SOFTWARE, alphaAmount: 20, taoValue: 20, alphaAmountRao: '20000000000' };
    const free = { kind: 'freeTao' as const };
    const subnet = (netuid: number) => ({ kind: 'netuid' as const, netuid });
    /** What the form holds before an amount is typed: a sale opens on the whole position, once it is read. */
    const opensOn = ({ kind }: { kind: 'freeTao' | 'netuid' }) => (kind === 'netuid' ? '20.000000000' : '');

    it.each([
        ['a purchase, its fee on top', free, subnet(1), '0.002001006', '0.002001007', '0.002001007'],
        ['a stake on root', free, subnet(0), '0.001999999', '0.002', '0.002'],
        ['a sale', subnet(1), free, '0.001999999', '0.002', '0.002'],
        ['a swap', subnet(1), subnet(2), '0.002', '0.002000001', '0.002000001'],
    ])('%s: the form stops at the runtime minimum', async (_, source, dest, refused, accepted, least) => {
        const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
        let ctx!: ReturnType<typeof useStakeWizard>;
        function Probe() {
            ctx = useStakeWizard();
            return null;
        }
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE, [], [position]);
        walletStateSig.value = { ...walletStateSig.value, minStakeRao: '2000000' };
        const answers = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action, payload) =>
            action === 'simulate_swap'
                ? Promise.resolve({
                      taoAmountRao: payload.amountRao,
                      alphaAmountRao: payload.amountRao,
                      price: 1,
                      priceAfter: 1,
                      feeRate: payload.feePaid ? 0 : 33,
                      taoReserveRao: '1000',
                      alphaReserveRao: '1000',
                  })
                : answers(action, payload),
        );
        render(
            <StakeWizardProvider
                account={SOFTWARE_ACCOUNT}
                walletState={walletStateSig.value}
                accounts={walletStateSig.value.accounts}
            >
                <Probe />
            </StakeWizardProvider>,
        );
        act(() => {
            ctx.dispatch({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT });
            ctx.dispatch({
                type: 'APPLY_FORM_PATCH',
                patch: { source, dest, hotkey: ADDR_SOFTWARE, sidesTouched: true },
            });
        });
        await vi.waitFor(() => expect(ctx.state.amountStr).toBe(opensOn(source)));
        for (const [amount, below] of [
            [refused, true],
            [accepted, false],
        ] as const) {
            act(() => ctx.dispatch({ type: 'SET_INPUT_AMOUNT', amount }));
            await reaches(() => expect(ctx.quote.isCurrent).toBe(true));
            expect(ctx.derived.belowMinStake).toBe(below);
        }
        act(() => ctx.dispatch({ type: 'SET_INPUT_AMOUNT', amount: refused }));
        await vi.waitFor(() => expect(ctx.derived.belowMinStake).toBe(true));
        expect(ctx.derived.ctaState.label).toContain(`(${least} TAO)`);
    });

    it.each([
        ['a sale that returns nothing', subnet(1), free, '0', '0.000000001', true],
        ['a sale without a quote, small at the spot price', subnet(1), free, null, '0.003999999', true],
        ['a sale without a quote, large enough at the spot price', subnet(1), free, null, '0.004', false],
        ['a purchase without a quote, its fee unknown', free, subnet(1), null, '0.002001006', true],
    ])('%s: the minimum holds', async (_, source, dest, taoAmountRao, amount, below) => {
        const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
        let ctx!: ReturnType<typeof useStakeWizard>;
        function Probe() {
            ctx = useStakeWizard();
            return null;
        }
        setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE, [], [position]);
        walletStateSig.value = { ...walletStateSig.value, minStakeRao: '2000000' };
        const answers = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action, payload) => {
            if (action === 'get_alpha_prices') return Promise.resolve({ prices: { '1': 0.5 } });
            if (action !== 'simulate_swap') return answers(action, payload);
            if (taoAmountRao === null) return Promise.reject(new Error('offline'));
            return Promise.resolve({
                taoAmountRao,
                alphaAmountRao: payload.amountRao,
                price: 0.5,
                priceAfter: null,
                feeRate: 33,
                taoReserveRao: '1000',
                alphaReserveRao: '1000',
            });
        });
        render(
            <StakeWizardProvider
                account={SOFTWARE_ACCOUNT}
                walletState={walletStateSig.value}
                accounts={walletStateSig.value.accounts}
            >
                <Probe />
            </StakeWizardProvider>,
        );
        act(() => {
            ctx.dispatch({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT });
            ctx.dispatch({
                type: 'APPLY_FORM_PATCH',
                patch: { source, dest, hotkey: ADDR_SOFTWARE, sidesTouched: true },
            });
        });
        await vi.waitFor(() => {
            expect(ctx.data.alphaPrices).toEqual({ '1': 0.5 });
            expect(ctx.state.amountStr).toBe(opensOn(source));
        });
        act(() => ctx.dispatch({ type: 'SET_INPUT_AMOUNT', amount }));
        await reaches(() => expect(ctx.quote.isCurrent).toBe(true));
        expect(ctx.derived.belowMinStake).toBe(below);
    });
});

it.each([
    ['is sold whole', 0.05, '1000000', { disabled: false, label: 'Review order' }],
    [
        'stays when its fee is worth less than a rao',
        0.000045866,
        '1091',
        { disabled: true, danger: true, label: 'Below min. stake (0.000001986 TAO)' },
    ],
])('a position worth less than the minimum %s', async (_, alphaAmount, taoAmountRao, ctaState) => {
    const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
    let ctx!: ReturnType<typeof useStakeWizard>;
    function Probe() {
        ctx = useStakeWizard();
        return null;
    }
    const alphaAmountRao = String(Math.round(alphaAmount * 1e9));
    const small = { netuid: 9, hotkey: ADDR_SOFTWARE, alphaAmount, alphaAmountRao, taoValue: alphaAmount / 50 };
    setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE, [], [small]);
    walletStateSig.value = { ...walletStateSig.value, minStakeRao: '2000000' };
    stakingEntryIntentPrefillSig.value = 'unstake';
    stakingNetuidPrefillSig.value = 9;
    stakingHotkeyPrefillSig.value = ADDR_SOFTWARE;
    const answers = sendMessageMock.getMockImplementation()!;
    sendMessageMock.mockImplementation((action, payload) =>
        action === 'simulate_swap'
            ? Promise.resolve({
                  taoAmountRao,
                  alphaAmountRao: payload.amountRao,
                  price: 0.02,
                  priceAfter: 0.02,
                  feeRate: 33,
                  taoReserveRao: '1000',
                  alphaReserveRao: '1000',
              })
            : answers(action, payload),
    );
    render(
        <StakeWizardProvider
            account={SOFTWARE_ACCOUNT}
            walletState={walletStateSig.value}
            accounts={walletStateSig.value.accounts}
        >
            <Probe />
        </StakeWizardProvider>,
    );
    act(() => ctx.dispatch({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT }));
    await vi.waitFor(() => {
        expect(ctx.state).toMatchObject({ hotkey: ADDR_SOFTWARE, unstakeAll: true });
        expect(ctx.quote).toMatchObject({ isCurrent: true, saleTaoRao: taoAmountRao });
        expect(ctx.derived.ctaState).toEqual(ctaState);
    });
});

describe('a sale when the account that sells changes', () => {
    type Context = ReturnType<typeof import('../stake/StakeWizardContext').useStakeWizard>;

    /** Every account holds one position on SN9, at the same validator: `first` for the seller, 1000 for the others. */
    async function mountSale(
        opened: VaultAccountPublicInfo,
        seller: string,
        first: number,
        intent: 'stake' | 'unstake' | 'transfer' = 'unstake',
    ) {
        const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
        let ctx!: Context;
        function Probe() {
            ctx = useStakeWizard();
            return null;
        }
        const held = (alpha: number) => ({
            netuid: 9,
            hotkey: ADDR_LEDGER,
            alphaAmount: alpha,
            taoValue: alpha,
            alphaAmountRao: String(alpha * 1e9),
        });
        setupAccounts([SOFTWARE_ACCOUNT, delegateAccount(), WATCH_ONLY_ACCOUNT], opened.address, [
            proxyRelationship({ id: 'proxy_real_any', proxyType: 'Any', delay: 0 }),
            proxyRelationship({ id: 'proxy_real_staking', proxyType: 'Staking', delay: 0 }),
        ]);
        walletStateSig.value = { ...walletStateSig.value, minStakeRao: '2000000' };
        const answers = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action, payload) =>
            action === 'get_stake_positions'
                ? Promise.resolve({ positions: [held(payload.address === seller ? first : 1000)] })
                : answers(action, payload),
        );
        stakingEntryIntentPrefillSig.value = intent;
        stakingNetuidPrefillSig.value = 9;
        stakingHotkeyPrefillSig.value = ADDR_LEDGER;
        render(
            <StakeWizardProvider
                account={opened}
                walletState={walletStateSig.value}
                accounts={walletStateSig.value.accounts}
            >
                <Probe />
            </StakeWizardProvider>,
        );
        const change = (action: Parameters<Context['dispatch']>[0]) => act(() => ctx.dispatch(action));
        const holds = (alpha: number) => vi.waitFor(() => expect(ctx.data.positions[0]?.alphaAmount).toBe(alpha));
        let routeIds: string[] = [];
        if (opened.address === ADDR_DELEGATE) {
            change({ type: 'SET_SENDER', account: opened });
            await vi.waitFor(() => expect(ctx.derived.availableActOnBehalfRoutes).toHaveLength(2));
            routeIds = ctx.derived.availableActOnBehalfRoutes.map(({ id }) => id);
        }
        const actFor = (grant: number) =>
            change({ type: 'SET_EXECUTION_KIND', kind: 'act_on_behalf', routeId: routeIds[grant]! });
        return { current: () => ctx, change, holds, actFor };
    }

    it.each(
        (['picked', 'picked first', 'acted for', 'acted for no more'] as const).flatMap((way) => [
            { way, first: 5, max: false },
            { way, first: 5, max: true },
            { way, first: 0.001, max: false },
        ]),
    )('sells 1000 for the account $way after $first of the former one, at Max: $max', async ({ way, first, max }) => {
        const opened = way === 'picked first' ? WATCH_ONLY_ACCOUNT : delegateAccount();
        const seller = way === 'acted for no more' ? ADDR_SOFTWARE : opened.address;
        const { current, change, holds, actFor } = await mountSale(opened, seller, first);
        if (way === 'acted for no more') actFor(0);
        await holds(first);
        await vi.waitFor(() => expect(Number(current().state.amountStr)).toBe(first));
        if (max) change({ type: 'SET_UNSTAKE_ALL', enabled: true });

        if (way === 'acted for') actFor(0);
        else if (way === 'acted for no more') change({ type: 'SET_EXECUTION_KIND', kind: 'direct' });
        else change({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT });
        await holds(1000);
        await act(async () => {});
        expect(current().derived.stakingAccountAddress).not.toBe(seller);
        expect(current().state).toMatchObject({ amountStr: '1000.000000000', unstakeAll: false });
    });

    const typings = [
        ['to sell', { type: 'SET_INPUT_AMOUNT', amount: '7' }, { amountStr: '7', lastEditedField: 'input' }],
        ['to receive', { type: 'SET_OUTPUT_AMOUNT', amount: '7' }, { outputAmountStr: '7', lastEditedField: 'output' }],
    ] as const;

    it.each(
        typings.flatMap(([side, typed]) => (['picked', 'acted for'] as const).map((way) => ({ way, side, typed }))),
    )('forgets for the account $way an amount $side typed for the former one', async ({ way, typed }) => {
        const { current, change, holds, actFor } = await mountSale(delegateAccount(), ADDR_DELEGATE, 5);
        await vi.waitFor(() => expect(Number(current().state.amountStr)).toBe(5));
        change(typed);
        if (way === 'picked') change({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT });
        else actFor(0);
        await holds(1000);
        await act(async () => {});
        expect(current().state).toMatchObject({
            amountStr: '1000.000000000',
            outputAmountStr: '',
            lastEditedField: 'input',
        });
    });

    it.each(typings)('keeps an amount %s typed since, also through another grant', async (_, typed, kept) => {
        const { current, change, holds, actFor } = await mountSale(delegateAccount(), ADDR_DELEGATE, 5);
        await vi.waitFor(() => expect(Number(current().state.amountStr)).toBe(5));
        change({ type: 'SET_UNSTAKE_ALL', enabled: true });
        actFor(0);
        change(typed);
        await holds(1000);
        await act(async () => {});
        expect(current().state).toMatchObject({ ...kept, unstakeAll: false });

        const former = current().state.selectedExecutionRouteId;
        actFor(1);
        expect(current().state.selectedExecutionRouteId).not.toBe(former);
        await vi.waitFor(() => expect(current().executionModelStatus).toBe('ready'));
        await holds(1000);
        await act(async () => {});
        expect(current().derived.stakingAccountAddress).toBe(ADDR_SOFTWARE);
        expect(current().state).toMatchObject({ ...kept, unstakeAll: false });
    });

    it.each(typings)('keeps an amount %s typed again for an account picked since', async (_, typed, kept) => {
        const { current, change, holds } = await mountSale(delegateAccount(), ADDR_DELEGATE, 5);
        await vi.waitFor(() => expect(Number(current().state.amountStr)).toBe(5));
        change(typed);
        change({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT });
        change(typed);
        await holds(1000);
        await act(async () => {});
        expect(current().state).toMatchObject({ ...kept, unstakeAll: false });
    });

    it('forgets a whole sale whose account changes in the very step that made it whole', async () => {
        const { current, change, holds, actFor } = await mountSale(delegateAccount(), ADDR_SOFTWARE, 5);
        actFor(0);
        await holds(5);
        change({ type: 'SET_INPUT_AMOUNT', amount: '3' });

        // The worker no longer knows the grant, and the popup is not told yet.
        walletStateSig.value = { ...walletStateSig.value, proxyRelationships: [] };
        act(() => {
            current().dispatch({ type: 'SET_INPUT_AMOUNT', amount: '5' });
            current().dispatch({ type: 'SET_UNSTAKE_ALL', enabled: true });
        });
        await holds(1000);
        await act(async () => {});
        expect(current().derived.stakingAccountAddress).toBe(ADDR_DELEGATE);
        expect(current().state).toMatchObject({ amountStr: '1000.000000000', unstakeAll: false });
    });

    it.each(['stake', 'transfer'] as const)(
        'leaves the amount typed for a %s to the account acted for',
        async (intent) => {
            const { current, change, holds, actFor } = await mountSale(delegateAccount(), ADDR_DELEGATE, 5, intent);
            await holds(5);
            change({ type: 'SET_INPUT_AMOUNT', amount: '3' });
            actFor(0);
            await holds(1000);
            await act(async () => {});
            expect(current().derived).toMatchObject({ operation: intent, stakingAccountAddress: ADDR_SOFTWARE });
            expect(current().state.amountStr).toBe('3');
        },
    );
});

describe('two positions of a subnet, through a proxy', () => {
    const held = (hotkey: string, alpha: number) => ({
        netuid: 9,
        hotkey,
        alphaAmount: alpha,
        taoValue: alpha,
        alphaAmountRao: String(alpha * 1e9),
    });
    const positions = [held(ADDR_LEDGER, 5), held(ADDR_WATCH_ONLY, 7)];

    it.each([
        ['a sale at once', 'unstake', 0, 0, true],
        ['an announced sale', 'unstake', 5, 0, false],
        ['an announced swap', 'swap', 5, 4, false],
        ['an announced change of validator', 'swap', 5, 9, true],
    ] as const)('%s leaves with both of them, or with the one picked', async (_, intent, delay, netuid, isWhole) => {
        const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
        let ctx!: ReturnType<typeof useStakeWizard>;
        const shown: string[] = [];
        function Probe() {
            ctx = useStakeWizard();
            const { proxyDelay, allPositionsMode } = ctx.derived;
            shown.push(`${allPositionsMode ? 'both' : 'one'} after ${proxyDelay} blocks`);
            return null;
        }
        const proxies = [proxyRelationship({ proxyType: 'Staking', delay })];
        setupAccounts([SOFTWARE_ACCOUNT, delegateAccount()], ADDR_SOFTWARE, proxies, positions);
        stakingEntryIntentPrefillSig.value = intent;
        stakingNetuidPrefillSig.value = 9;
        const { accounts } = walletStateSig.value;
        render(
            <StakeWizardProvider account={SOFTWARE_ACCOUNT} walletState={walletStateSig.value} accounts={accounts}>
                <Probe />
            </StakeWizardProvider>,
        );
        const change = (action: Parameters<typeof ctx.dispatch>[0]) => act(() => ctx.dispatch(action));
        change({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT });
        if (intent === 'swap') change({ type: 'APPLY_FORM_PATCH', patch: { dest: { kind: 'netuid', netuid } } });
        await vi.waitFor(() => expect(ctx.derived).toMatchObject({ allPositionsMode: true, operation: intent }));
        const [route] = ctx.derived.availableProxyRoutes;
        change({ type: 'SET_EXECUTION_KIND', kind: 'proxy', routeId: route.id });
        await vi.waitFor(() => expect(ctx.derived.proxyDelay).toBe(delay));
        await vi.waitFor(() => expect(ctx.data.positionsLoaded).toBe(true));
        await act(async () => {});
        expect(ctx.derived).toMatchObject({ allPositionsMode: isWhole, showUseAllPositionsToggle: isWhole });
        expect(shown.includes(`both after ${delay} blocks`)).toBe(isWhole);
        expect(Number(ctx.state.amountStr)).toBe(isWhole ? 12 : 0);
        if (isWhole) return;
        expect(ctx.derived.showSourcePositionPicker).toBe(true);
        change({ type: 'SET_HOTKEY', hotkey: ADDR_WATCH_ONLY });
        await vi.waitFor(() => expect(Number(ctx.state.amountStr)).toBe(7));
    });

    it.each([
        ['an amount typed for', '3', '3'],
        ['nothing typed for', '', '7.000000000'],
    ])('%s an announced sale while they are read is what the one picked sells', async (_, typed, sold) => {
        const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
        let ctx!: ReturnType<typeof useStakeWizard>;
        function Probe() {
            ctx = useStakeWizard();
            return null;
        }
        const proxies = [proxyRelationship({ proxyType: 'Staking', delay: 5 })];
        setupAccounts([SOFTWARE_ACCOUNT, delegateAccount()], ADDR_SOFTWARE, proxies, positions);
        const answers = sendMessageMock.getMockImplementation()!;
        let read = () => {};
        const isRead = new Promise<void>((resolve) => (read = resolve));
        sendMessageMock.mockImplementation((action, payload) =>
            action === 'get_stake_positions' ? isRead.then(() => answers(action, payload)) : answers(action, payload),
        );
        stakingEntryIntentPrefillSig.value = 'unstake';
        stakingNetuidPrefillSig.value = 9;
        const { accounts } = walletStateSig.value;
        render(
            <StakeWizardProvider account={SOFTWARE_ACCOUNT} walletState={walletStateSig.value} accounts={accounts}>
                <Probe />
            </StakeWizardProvider>,
        );
        const change = (action: Parameters<typeof ctx.dispatch>[0]) => act(() => ctx.dispatch(action));
        change({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT });
        await vi.waitFor(() => expect(ctx.derived.availableProxyRoutes).toHaveLength(1));
        change({ type: 'SET_EXECUTION_KIND', kind: 'proxy', routeId: ctx.derived.availableProxyRoutes[0].id });
        await vi.waitFor(() => expect(ctx.derived.proxyDelay).toBe(5));
        if (typed) change({ type: 'SET_INPUT_AMOUNT', amount: typed });
        read();
        await vi.waitFor(() => expect(ctx.data.positionsLoaded).toBe(true));
        await act(async () => {});
        expect(ctx.state).toMatchObject({ amountStr: typed, unstakeAll: false, allPositions: false, hotkey: '' });
        change({ type: 'SET_HOTKEY', hotkey: ADDR_WATCH_ONLY });
        await act(async () => {});
        expect(ctx.state).toMatchObject({ amountStr: sold, hotkey: ADDR_WATCH_ONLY });
    });
});

it('keeps a purchase at the maximum of the subnet picked after it, until another amount is typed', async () => {
    const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
    let ctx!: ReturnType<typeof useStakeWizard>;
    let onFees = (_fees: string | null) => {};
    function Probe() {
        ctx = useStakeWizard();
        useLayoutEffect(() => {
            const fees = ctx.data.innerFeeEstimateRao;
            // As a key pressed once these fees are drawn, before the effects that wait for the paint.
            setTimeout(() => onFees(fees));
        }, [ctx.data.innerFeeEstimateRao]);
        return null;
    }
    setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
    stakingEntryIntentPrefillSig.value = 'stake';
    const answers = sendMessageMock.getMockImplementation()!;
    sendMessageMock.mockImplementation((action, payload) =>
        action === 'estimate_stake_fee'
            ? Promise.resolve({ estimatedFeeRao: payload.netuid === 0 ? '100000' : '900000' })
            : answers(action, payload),
    );
    render(
        <StakeWizardProvider
            account={SOFTWARE_ACCOUNT}
            walletState={walletStateSig.value}
            accounts={walletStateSig.value.accounts}
        >
            <Probe />
        </StakeWizardProvider>,
    );
    act(() => ctx.dispatch({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT }));
    await vi.waitFor(() => expect(ctx.state.buyMaxAutofilled).toBe(true));
    const maximum = ctx.state.amountStr;

    const dest = { kind: 'netuid' as const, netuid: 9 };
    act(() => ctx.dispatch({ type: 'APPLY_FORM_PATCH', patch: { dest, sidesTouched: true } }));
    await vi.waitFor(() => {
        expect(ctx.data.innerFeeEstimateRao).toBe('900000');
        expect(Number(maximum) - Number(ctx.state.amountStr)).toBeGreaterThanOrEqual(0.0008);
        expect(ctx.derived.ctaState.label).not.toBe('Insufficient balance');
    });

    act(() => ctx.dispatch({ type: 'SET_INPUT_AMOUNT', amount: '0.5' }));
    act(() => ctx.dispatch({ type: 'APPLY_FORM_PATCH', patch: { dest: { kind: 'netuid', netuid: 0 } } }));
    await vi.waitFor(() => expect(ctx.data.innerFeeEstimateRao).toBe('100000'));
    expect(ctx.state.amountStr).toBe('0.5');

    act(() => ctx.dispatch({ type: 'SET_INPUT_AMOUNT', amount: maximum }));
    const pressed = new Promise<void>((done) => {
        onFees = (fees) => {
            if (fees !== '900000') return;
            ctx.dispatch({ type: 'SET_INPUT_AMOUNT', amount: '0.3' });
            done();
        };
    });
    act(() => ctx.dispatch({ type: 'APPLY_FORM_PATCH', patch: { dest } }));
    await pressed;
    await act(async () => {});
    expect(ctx.state.amountStr).toBe('0.3');
});

it('keeps an amount typed while a purchase opens, and leaves its box empty once emptied', async () => {
    const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
    let ctx!: ReturnType<typeof useStakeWizard>;
    function Probe() {
        ctx = useStakeWizard();
        return null;
    }
    setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE);
    const answers = sendMessageMock.getMockImplementation()!;
    sendMessageMock.mockImplementation((action: string, payload: unknown) =>
        action === 'estimate_stake_fee' ? Promise.resolve({ estimatedFeeRao: '1000' }) : answers(action, payload),
    );
    stakingEntryIntentPrefillSig.value = 'stake';
    render(
        <StakeWizardProvider
            account={SOFTWARE_ACCOUNT}
            walletState={walletStateSig.value}
            accounts={walletStateSig.value.accounts}
        >
            <Probe />
        </StakeWizardProvider>,
    );
    act(() => ctx.dispatch({ type: 'SET_INPUT_AMOUNT', amount: '0.5' }));
    act(() => ctx.dispatch({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT }));
    await vi.waitFor(() => {
        expect(ctx.data.senderBalanceRao).not.toBeNull();
        expect(ctx.data.innerFeeEstimateRao).not.toBeNull();
    });
    expect(ctx.state.amountStr).toBe('0.5');

    act(() => ctx.dispatch({ type: 'SET_INPUT_AMOUNT', amount: '' }));
    expect(ctx.state.amountStr).toBe('');
});

it.each([
    ['a larger one', [0.05, 20]],
    ['another as small', [0.05, 0.04]],
])('a position worth less than the minimum can be picked beside %s, and sold', async (_, held) => {
    const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
    let ctx!: ReturnType<typeof useStakeWizard>;
    function Probe() {
        ctx = useStakeWizard();
        return null;
    }
    const positions = held.map((alphaAmount, i) => ({
        netuid: 9,
        hotkey: [ADDR_DELEGATE, ADDR_LEDGER][i],
        alphaAmount,
        alphaAmountRao: String(alphaAmount * 1e9),
        taoValue: alphaAmount / 50,
    }));
    setupAccounts([SOFTWARE_ACCOUNT], ADDR_SOFTWARE, [], positions);
    walletStateSig.value = { ...walletStateSig.value, minStakeRao: '2000000' };
    stakingEntryIntentPrefillSig.value = 'unstake';
    stakingNetuidPrefillSig.value = 9;
    render(
        <StakeWizardProvider
            account={SOFTWARE_ACCOUNT}
            walletState={walletStateSig.value}
            accounts={walletStateSig.value.accounts}
        >
            <Probe />
        </StakeWizardProvider>,
    );
    act(() => ctx.dispatch({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT }));
    await vi.waitFor(() => expect(ctx.derived.showSourcePositionPicker).toBe(true));
    act(() => ctx.dispatch({ type: 'SET_HOTKEY', hotkey: ADDR_DELEGATE, displayName: '' }));
    await vi.waitFor(() =>
        expect(ctx.state).toMatchObject({ hotkey: ADDR_DELEGATE, amountStr: '0.050000000', unstakeAll: true }),
    );
});

it.each([
    ['with nothing typed', {}],
    ['over an amount to receive', { outputAmountStr: '1', lastEditedField: 'output' as const }],
])('quotes a swap of every position whole, then what its calls sell before the last one, %s', async (_, typed) => {
    const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
    let ctx!: ReturnType<typeof useStakeWizard>;
    function Probe() {
        ctx = useStakeWizard();
        return null;
    }
    const held = (hotkey: string, alpha: number, netuid = 1) => ({
        netuid,
        hotkey,
        alphaAmount: alpha,
        taoValue: alpha,
        alphaAmountRao: String(alpha * 1e9),
    });
    const dust = { ...held(ADDR_SOFTWARE, 0.001) };
    setupAccounts(
        [SOFTWARE_ACCOUNT],
        ADDR_SOFTWARE,
        [],
        [held(ADDR_LEDGER, 20), held(ADDR_DELEGATE, 5), dust, held(ADDR_LEDGER, 7, 2)],
    );
    walletStateSig.value = { ...walletStateSig.value, minStakeRao: '2000000' };
    const answers = sendMessageMock.getMockImplementation()!;
    const sold: string[] = [];
    sendMessageMock.mockImplementation((action, payload) => {
        if (action !== 'simulate_swap') return answers(action, payload);
        if (payload.direction === 'alpha_to_tao') sold.push(payload.amountRao);
        return Promise.resolve({
            taoAmountRao: payload.amountRao,
            alphaAmountRao: payload.amountRao,
            price: 1,
            priceAfter: 1,
            feeRate: 33,
            taoReserveRao: '1000000000000',
            alphaReserveRao: '1000000000000',
        });
    });
    render(
        <StakeWizardProvider
            account={SOFTWARE_ACCOUNT}
            walletState={walletStateSig.value}
            accounts={walletStateSig.value.accounts}
        >
            <Probe />
        </StakeWizardProvider>,
    );
    act(() => {
        ctx.dispatch({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT });
        ctx.dispatch({
            type: 'APPLY_FORM_PATCH',
            patch: {
                source: { kind: 'netuid', netuid: 1 },
                dest: { kind: 'netuid', netuid: 2 },
                hotkey: '',
                allPositions: true,
                sidesTouched: true,
                ...typed,
            },
        });
    });
    await vi.waitFor(() => expect(ctx.derived.allPositionsMode).toBe(true));
    await vi.waitFor(() => expect(sold.slice(-2)).toEqual(['25000000000', '20000000000']));
    await vi.waitFor(() => expect(ctx.derived.effectiveOutputValue).toBe('25'));
    expect(ctx.derived.effectiveInputValue).toBe('25.000000000');
    expect(ctx.derived.effectiveInputRao).toBe(25_000_000_000n);
});

describe('Transfer Stake relay execution transitions', () => {
    async function mountRelayProvider(delegate = delegateAccount(), relay = LEDGER_ACCOUNT) {
        const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
        let ctx!: ReturnType<typeof useStakeWizard>;
        function Probe() {
            ctx = useStakeWizard();
            return null;
        }
        function Harness() {
            const ws = walletStateSig.value;
            return (
                <StakeWizardProvider account={SOFTWARE_ACCOUNT} walletState={ws} accounts={ws.accounts}>
                    <Probe />
                </StakeWizardProvider>
            );
        }
        stakingEntryIntentPrefillSig.value = 'transfer';
        stakingNetuidPrefillSig.value = 1;
        stakingHotkeyPrefillSig.value = ADDR_SOFTWARE;
        setupAccounts(
            [SOFTWARE_ACCOUNT, delegate, relay, WATCH_ONLY_ACCOUNT],
            ADDR_SOFTWARE,
            [proxyRelationship()],
            [{ netuid: 1, hotkey: ADDR_SOFTWARE, alphaAmount: 20, taoValue: 20, alphaAmountRao: '20000000000' }],
        );
        walletStateSig.value = { ...walletStateSig.value, stakingPreferences: DEFAULT_STAKING_PREFERENCES };
        render(<Harness />);
        act(() => ctx.dispatch({ type: 'SET_SENDER', account: SOFTWARE_ACCOUNT }));
        await reaches(() => expect(ctx.executionModelStatus).toBe('ready'));
        act(() => {
            ctx.dispatch({
                type: 'APPLY_FORM_PATCH',
                patch: {
                    source: { kind: 'netuid', netuid: 1 },
                    dest: { kind: 'netuid', netuid: 2 },
                    sidesTouched: true,
                },
            });
            ctx.dispatch({ type: 'SET_RELAY_MODE', mode: 'personal' });
            ctx.dispatch({ type: 'SET_RELAY_ENABLED', enabled: true });
            ctx.dispatch({ type: 'SET_RELAY_ADDRESS', address: relay.address });
        });
        await reaches(() => expect(ctx.executionModelStatus).toBe('ready'));
        return {
            current: () => ctx,
            change: (action: Parameters<typeof ctx.dispatch>[0]) => act(() => ctx.dispatch(action)),
        };
    }

    it('blocks retained same-signer relay in both directions and permits repair without losing compensation', async () => {
        const { current, change } = await mountRelayProvider();
        change({ type: 'SET_RELAY_ADDRESS', address: ADDR_DELEGATE });
        expect(current().derived.relayReady).toBe(true);
        const routeId = current().derived.availableProxyRoutes[0]!.id;
        change({ type: 'SET_EXECUTION_KIND', kind: 'proxy', routeId });
        await vi.waitFor(() => expect(current().derived.executionSignerAccount?.address).toBe(ADDR_DELEGATE));
        expect(current().derived.relayReady).toBe(false);
        expect(current().state.personalRelayAddress).toBe(ADDR_DELEGATE);
        change({ type: 'SET_RELAY_ADDRESS', address: ADDR_SOFTWARE });
        expect(current().derived.relayReady).toBe(true);
        expect(current().derived.effectiveRelayActive).toBe(true);
        expect(current().derived.relayBalanceThresholdRao).toBe('100000');
        change({ type: 'SET_EXECUTION_KIND', kind: 'direct' });
        await vi.waitFor(() => {
            expect(current().executionModelStatus).toBe('ready');
            expect(current().derived.executionSignerAccount?.address).toBe(ADDR_SOFTWARE);
        });
        expect(current().derived.relayReady).toBe(false);
        change({ type: 'SET_RELAY_ADDRESS', address: ADDR_LEDGER });
        expect(current().derived.relayReady).toBe(true);
        expect(current().state.compensateRelayFee).toBe(true);
    });

    it('blocks missing, excluded, removed and external relays only while the transfer service applies', async () => {
        const { current, change } = await mountRelayProvider();
        change({ type: 'SET_EXECUTION_KIND', kind: 'proxy', routeId: current().derived.availableProxyRoutes[0]!.id });
        await vi.waitFor(() => expect(current().derived.viaProxy).toBe(true));
        for (const address of [undefined, ADDR_WATCH_ONLY, '5Missing']) {
            change({ type: 'SET_RELAY_ADDRESS', address });
            expect(current().derived.relayReady).toBe(false);
        }
        change({ type: 'SET_RELAY_ADDRESS', address: ADDR_LEDGER });
        expect(current().derived.relayReady).toBe(true);
        act(() => {
            walletStateSig.value = {
                ...walletStateSig.value,
                accounts: walletStateSig.value.accounts.filter((a) => a.address !== ADDR_LEDGER),
            };
        });
        expect(current().derived.relayReady).toBe(false);
        change({ type: 'SET_RELAY_MODE', mode: 'external' });
        expect(current().derived.relayReady).toBe(false);
        expect(current().derived.effectiveRelayActive).toBe(false);
        change({ type: 'SET_MEV_SHIELD', enabled: false });
        expect(current().derived.relayReady).toBe(true);
        change({ type: 'SET_MEV_SHIELD', enabled: true });
        change({ type: 'APPLY_FORM_PATCH', patch: { dest: { kind: 'netuid', netuid: 1 } } });
        await vi.waitFor(() => expect(current().executionModelStatus).toBe('ready'));
        expect(current().derived.effectiveMevShield).toBe(false);
        expect(current().derived.relayReady).toBe(true);
    });

    it.each([
        ['software', 'software'],
        ['software', 'ledger'],
        ['software', 'qr_signer'],
        ['ledger', 'software'],
        ['ledger', 'ledger'],
        ['ledger', 'qr_signer'],
        ['qr_signer', 'software'],
        ['qr_signer', 'ledger'],
        ['qr_signer', 'qr_signer'],
    ] as const)('keeps signer and wrapper roles for %s delegate and %s relay', async (innerKind, relayKind) => {
        const delegate = { ...delegateAccount(), signer: { kind: innerKind } } as VaultAccountPublicInfo;
        const relay = { ...LEDGER_ACCOUNT, signer: { kind: relayKind } } as VaultAccountPublicInfo;
        const { current, change } = await mountRelayProvider(delegate, relay);
        change({ type: 'SET_EXECUTION_KIND', kind: 'proxy', routeId: current().derived.availableProxyRoutes[0]!.id });
        await vi.waitFor(() => expect(current().derived.viaProxy).toBe(true));
        const derived = current().derived;
        const relayDevice = relayKind !== 'software';
        expect(derived.relayReady).toBe(true);
        expect(derived.effectiveRelayActive).toBe(true);
        expect(derived.executionSignerAccount?.address).toBe(ADDR_DELEGATE);
        expect(derived.skipAuth).toBe(innerKind !== 'software');
        expect(derived.usingDeviceRelay).toBe(relayDevice);
        expect(derived.needsWrapperSign).toBe(relayDevice);
        expect(derived.isWrapperRelay).toBe(relayDevice);
        expect(derived.effectiveIsQr).toBe(innerKind === 'qr_signer' || relayKind === 'qr_signer');
        if (relayDevice) {
            expect(derived.wrapperAccount?.address).toBe(relay.address);
            expect(derived.isWrapperLedger).toBe(relayKind === 'ledger');
            expect(derived.isWrapperQr).toBe(relayKind === 'qr_signer');
        }
    });
});

describe('Transfer Stake review route reconciliation', () => {
    type Context = ReturnType<typeof import('../stake/StakeWizardContext').useStakeWizard>;
    const snapshot = {
        estimatedOutputRao: '1000000000',
        priceImpact: null,
        destPriceImpact: null,
        limitPriceRao: '0',
        genesisHash: '0x16',
    };

    async function mountReview(
        kind: 'direct' | 'proxy' | 'act_on_behalf' | 'forced_proxy' = 'act_on_behalf',
        options: {
            intent?: 'stake' | 'unstake' | 'swap' | 'transfer';
            delay?: number;
            proxyType?: 'Any' | 'Staking';
            destinationNetuid?: number;
            observe?: (ctx: Context) => void;
            signer?: VaultAccountPublicInfo['signer'];
            confirmQuote?: StakingConfirmQuote;
        } = {},
    ) {
        const { StakeWizardProvider, useStakeWizard } = await import('../stake/StakeWizardContext');
        let ctx!: Context;
        const frames: Array<Pick<Context['state'], 'stage' | 'selectedExecutionRouteId' | 'confirmQuote'>> = [];
        function Probe() {
            ctx = useStakeWizard();
            useLayoutEffect(() => {
                frames.push({
                    stage: ctx.state.stage,
                    selectedExecutionRouteId: ctx.state.selectedExecutionRouteId,
                    confirmQuote: ctx.state.confirmQuote,
                });
                options.observe?.(ctx);
            });
            return null;
        }
        const baseSelected =
            kind === 'act_on_behalf'
                ? delegateAccount()
                : kind === 'forced_proxy'
                  ? PURE_PROXY_ACCOUNT
                  : SOFTWARE_ACCOUNT;
        const selected = options.signer ? { ...baseSelected, signer: options.signer } : baseSelected;
        const relationship =
            kind === 'forced_proxy'
                ? pureProxyRelationship({ proxyType: options.proxyType ?? 'Any', delay: options.delay ?? 0 })
                : proxyRelationship({ proxyType: options.proxyType ?? 'Any', delay: options.delay ?? 0 });
        function Harness() {
            const ws = walletStateSig.value;
            return (
                <StakeWizardProvider account={selected} walletState={ws} accounts={ws.accounts}>
                    <Probe />
                </StakeWizardProvider>
            );
        }
        stakingEntryIntentPrefillSig.value = options.intent ?? 'transfer';
        stakingNetuidPrefillSig.value = 1;
        stakingHotkeyPrefillSig.value = ADDR_LEDGER;
        setupAccounts(
            [SOFTWARE_ACCOUNT, delegateAccount(), PURE_PROXY_ACCOUNT, LEDGER_ACCOUNT, WATCH_ONLY_ACCOUNT].map(
                (account) => (account.address === selected.address ? selected : account),
            ),
            selected.address,
            [relationship],
            [{ netuid: 1, hotkey: ADDR_LEDGER, alphaAmount: 20, taoValue: 20, alphaAmountRao: '20000000000' }],
        );
        walletStateSig.value = { ...walletStateSig.value, stakingPreferences: DEFAULT_STAKING_PREFERENCES };
        render(<Harness />);
        act(() => ctx.dispatch({ type: 'SET_SENDER', account: selected }));
        await reaches(() => expect(ctx.executionModelStatus).toBe('ready'));
        if (kind === 'proxy' || kind === 'act_on_behalf') {
            const routes = kind === 'proxy' ? ctx.derived.availableProxyRoutes : ctx.derived.availableActOnBehalfRoutes;
            act(() => ctx.dispatch({ type: 'SET_EXECUTION_KIND', kind, routeId: routes[0]!.id }));
        }
        act(() =>
            ctx.dispatch({
                type: 'APPLY_FORM_PATCH',
                patch: {
                    source: options.intent === 'stake' ? { kind: 'freeTao' } : { kind: 'netuid', netuid: 1 },
                    dest:
                        options.intent === 'unstake'
                            ? { kind: 'freeTao' }
                            : {
                                  kind: 'netuid',
                                  netuid: options.destinationNetuid ?? (options.intent === 'swap' ? 2 : 1),
                              },
                    sidesTouched: true,
                },
            }),
        );
        await reaches(() => {
            expect(ctx.executionModelStatus).toBe('ready');
            if (kind !== 'direct') expect(ctx.state.selectedExecutionRouteId).toBeTruthy();
        });
        act(() => {
            ctx.dispatch({ type: 'SET_INPUT_AMOUNT', amount: '1' });
            ctx.dispatch({ type: 'SET_DESTINATION_COLDKEY', address: ADDR_WATCH_ONLY });
            ctx.dispatch({ type: 'SET_PASSWORD', password: 'pw' });
        });
        act(() => {
            ctx.dispatch({
                type: 'ENTER_CONFIRM',
                order: orderKey(ctx.state),
                feeStr: '123',
                wrapperFeeStr: '456',
                confirmQuote: options.confirmQuote ?? snapshot,
                callJson: { reviewedRoute: ctx.state.selectedExecutionRouteId ?? 'direct' },
            });
        });
        expect(ctx.state.stage).toBe('confirm');
        frames.length = 0;
        return {
            current: () => ctx,
            frames,
            relationship,
            change: (action: Parameters<Context['dispatch']>[0]) => act(() => ctx.dispatch(action)),
            updateRelationships: (relationships: ProxyRelationship[]) =>
                act(() => {
                    walletStateSig.value = { ...walletStateSig.value, proxyRelationships: relationships };
                }),
        };
    }

    it.each(
        [KIND.software, KIND.qr_signer, KIND.ledger].flatMap((signerKind) =>
            [0, 1, 5].flatMap((delay) => [false, true].map((mevShield) => ({ signerKind, delay, mevShield }))),
        ),
    )(
        'keeps P12 announcement steps for $signerKind, delay=$delay, MEV=$mevShield',
        async ({ signerKind, delay, mevShield }) => {
            const { current, change } = await mountReview('act_on_behalf', {
                signer: { kind: signerKind } as VaultAccountPublicInfo['signer'],
                delay,
                destinationNetuid: 2,
            });
            change({ type: 'SET_MEV_SHIELD', enabled: mevShield });
            const needsWrapper = delay === 0 && mevShield && signerKind !== KIND.software;
            expect(current().derived.selectedExecutionRoute?.delay).toBe(delay);
            expect(current().derived.effectiveMevShield).toBe(mevShield);
            expect(current().state.mevShield).toBe(mevShield);
            expect(current().derived.needsWrapperSign).toBe(needsWrapper);
            expect(current().derived.wizardSteps).toHaveLength(needsWrapper ? 4 : 3);
            expect(current().derived.wizardIndex).toBe(1);
            change({ type: 'SET_OPERATION_ID', id: 'announcement-op' });
            act(() => {
                txOperationSig.value = {
                    operationId: 'announcement-op',
                    kind: 'stake',
                    signerKind,
                    phase: 'waiting_user',
                    signingTarget: 'relay',
                    createdAt: 1,
                    updatedAt: 2,
                };
            });
            await vi.waitFor(() => expect(current().state.stage).toBe(needsWrapper ? 'relay-sign' : 'confirm'));
            act(() => {
                txOperationSig.value = { ...txOperationSig.value!, phase: 'done', txHash: '0x1234' };
            });
            await vi.waitFor(() => expect(current().state.stage).toBe('result'));
            expect(current().derived.wizardIndex).toBe(needsWrapper ? 3 : 2);
            expect(current().state.mevShield).toBe(mevShield);
        },
    );

    it.each(
        [KIND.software, KIND.qr_signer, KIND.ledger].flatMap((signerKind) =>
            ['off', 'external', 'personal-software', 'personal-qr'].map((relay) => ({ signerKind, relay })),
        ),
    )('preserves P12 direct controls for $signerKind with $relay relay', async ({ signerKind, relay }) => {
        const { current, change } = await mountReview('direct', {
            signer: { kind: signerKind } as VaultAccountPublicInfo['signer'],
            destinationNetuid: 2,
        });
        if (relay === 'personal-qr') {
            act(() => {
                walletStateSig.value = {
                    ...walletStateSig.value,
                    accounts: walletStateSig.value.accounts.map((account) =>
                        account.address === ADDR_LEDGER
                            ? { ...account, signer: { kind: KIND.qr_signer, publicKeyHex: `0x${'11'.repeat(32)}` } }
                            : account,
                    ),
                };
            });
        }
        change({ type: 'SET_MEV_SHIELD', enabled: true });
        change({ type: 'SET_RELAY_MODE', mode: relay === 'external' ? 'external' : 'personal' });
        change({ type: 'SET_RELAY_ADDRESS', address: ADDR_LEDGER });
        change({ type: 'SET_RELAY_ENABLED', enabled: relay !== 'off' });
        expect(current().derived.effectiveMevShield).toBe(true);
        expect(current().derived.effectiveRelayActive).toBe(relay !== 'off');
        expect(current().derived.needsWrapperSign).toBe(
            relay === 'personal-qr' || (relay === 'off' && signerKind !== KIND.software),
        );
    });

    it.each([0, 5])('recomputes P12 steps across subnet and MEV changes with delay=%s', async (delay) => {
        const { current, change } = await mountReview('act_on_behalf', {
            delay,
            destinationNetuid: 2,
            signer: { kind: KIND.qr_signer, publicKeyHex: `0x${'11'.repeat(32)}` },
        });
        for (let cycle = 0; cycle < 4; cycle++) {
            for (const destinationNetuid of [1, 2]) {
                change({ type: 'APPLY_FORM_PATCH', patch: { dest: { kind: 'netuid', netuid: destinationNetuid } } });
                await vi.waitFor(() => expect(current().executionModelStatus).toBe('ready'));
                for (const enabled of [false, true]) {
                    change({ type: 'SET_MEV_SHIELD', enabled });
                    expect(current().state.mevShield).toBe(enabled);
                    expect(current().derived.effectiveMevShield).toBe(enabled && destinationNetuid === 2);
                    expect(current().derived.needsWrapperSign).toBe(enabled && destinationNetuid === 2 && delay === 0);
                }
            }
        }
    });

    it.each(['stake', 'unstake', 'swap'] as const)(
        'preserves delayed %s wrapper presentation outside P12',
        async (intent) => {
            const { current, change } = await mountReview('act_on_behalf', {
                intent,
                delay: 5,
                signer: { kind: KIND.qr_signer, publicKeyHex: `0x${'11'.repeat(32)}` },
            });
            change({ type: 'SET_MEV_SHIELD', enabled: true });
            expect(current().derived.operation).toBe(intent);
            expect(current().derived.selectedExecutionRoute?.delay).toBe(5);
            expect(current().derived.effectiveMevShield).toBe(true);
            expect(current().derived.needsWrapperSign).toBe(true);
            expect(current().derived.wizardSteps).toHaveLength(4);
        },
    );

    it.each(['done', 'error'] as const)(
        'preserves the %s transition after a locked transfer confirmation',
        async (phase) => {
            const { current, change } = await mountReview('direct');
            change({ type: 'SET_LOADING', loading: true });
            change({ type: 'SET_OPERATION_ID', id: 'transfer-op' });
            act(() => {
                txOperationSig.value = {
                    operationId: 'transfer-op',
                    kind: 'stake',
                    signerKind: 'software',
                    phase,
                    createdAt: 1,
                    updatedAt: 2,
                    txHash: '0x1234',
                    blockHash: '0x5678',
                    error: phase === 'error' ? 'Rejected' : undefined,
                };
            });
            await vi.waitFor(() => expect(current().state.loading).toBe(false));
            expect(current().state.stage).toBe(phase === 'done' ? 'result' : 'confirm');
            expect(current().state.activeOperationId).toBe('transfer-op');
            if (phase === 'done') expect(current().state.txHash).toBe('0x1234');
            else {
                change({ type: 'GO_BACK_TO_FORM' });
                expect(current().state.stage).toBe('form');
            }
        },
    );

    it('preserves transition to relay signing and its explicit QR cancellation', async () => {
        const { current, change } = await mountReview('direct', {
            signer: { kind: KIND.qr_signer, publicKeyHex: `0x${'11'.repeat(32)}` },
            destinationNetuid: 2,
        });
        change({ type: 'SET_MEV_SHIELD', enabled: true });
        expect(current().derived.needsWrapperSign).toBe(true);
        change({ type: 'SET_LOADING', loading: true });
        change({ type: 'SET_OPERATION_ID', id: 'wrapper-op' });
        expect(followed.mock.lastCall![0]).toMatchObject({ operationId: 'wrapper-op', stopOnTerminal: true });
        act(() => {
            txOperationSig.value = {
                operationId: 'wrapper-op',
                kind: 'stake',
                signerKind: 'qr_signer',
                phase: 'waiting_user',
                signingTarget: 'relay',
                createdAt: 1,
                updatedAt: 2,
            };
        });
        await vi.waitFor(() => expect(current().state.stage).toBe('relay-sign'));
        expect(current().state).toMatchObject({
            loading: false,
            activeOperationId: 'wrapper-op',
            confirmQuote: snapshot,
        });
        expect(followed.mock.lastCall![0]).toMatchObject({ stopOnTerminal: false });
        act(() => current().submit.handleRelaySignBack());
        expect(current().state).toMatchObject({
            stage: 'confirm',
            loading: false,
            activeOperationId: null,
            confirmQuote: snapshot,
        });
    });

    it.each(['act_on_behalf', 'proxy'] as const)(
        'invalidates %s review before falling back to direct',
        async (kind) => {
            const { current, frames, updateRelationships } = await mountReview(kind);
            updateRelationships([]);
            await vi.waitFor(() => {
                expect(current().state.stage).toBe('form');
                expect(current().state.executionKind).toBe('direct');
                expect(current().executionModelStatus).toBe('ready');
            });
            expect(current().state.confirmQuote).toBeNull();
            expect(current().state.feeStr).toBe('');
            expect(current().state.wrapperFeeStr).toBe('');
            expect(current().state.password).toBe('');
            expect(frames.some((frame) => frame.stage === 'confirm' && !frame.selectedExecutionRouteId)).toBe(false);
            await act(async () => current().submit.handleSubmit({ password: 'pw' }));
            expect(sendMessageMock.mock.calls.filter(([action]) => action.startsWith('start_'))).toEqual([]);
        },
    );

    it('shows and signs the positions reviewed, whatever the account holds since', async () => {
        const batchEntries = [
            { hotkey: ADDR_LEDGER, amountRao: '9000000000' },
            { hotkey: ADDR_SOFTWARE, amountRao: '4000000000' },
        ];
        const { current } = await mountReview('direct', {
            intent: 'unstake',
            confirmQuote: { ...snapshot, limitPriceRao: '500000000', batchEntries },
        });
        expect(current().derived.eligibleAllPositionsCount).toBe(1);
        expect(current().derived.allPositionsMode).toBe(true);
        await act(async () => current().submit.handleSubmit({ password: 'pw' }));
        expect(sendMessageMock).toHaveBeenCalledWith('start_unstake', expect.objectContaining({ batchEntries }));
    });

    it.each(['transfer', 'stake', 'unstake', 'swap'] as const)(
        'blocks a forced proxy replacement of a %s before effects and requires a new review',
        async (intent) => {
            let armed = false;
            let attemptedLoading = false;
            let attemptedReplacement = false;
            const attempts: Promise<void>[] = [];
            const { current, frames, updateRelationships } = await mountReview('forced_proxy', {
                intent,
                confirmQuote: { ...snapshot, limitPriceRao: '500000000' },
                observe: (ctx) => {
                    if (!armed || ctx.state.stage !== 'confirm') return;
                    const replacement =
                        ctx.executionModelStatus === 'ready' &&
                        ctx.derived.selectedExecutionRouteId !== ctx.state.selectedExecutionRouteId;
                    if (
                        (ctx.executionModelStatus === 'loading' && !attemptedLoading) ||
                        (replacement && !attemptedReplacement)
                    ) {
                        if (replacement) attemptedReplacement = true;
                        else attemptedLoading = true;
                        attempts.push(ctx.submit.handleSubmit());
                    }
                },
            });
            const oldRouteId = current().state.selectedExecutionRouteId;
            armed = true;
            updateRelationships([
                pureProxyRelationship({ id: 'replacement', proxyType: 'Any', delegateAddress: ADDR_LEDGER }),
            ]);
            await vi.waitFor(() => {
                expect(current().state.stage).toBe('form');
                expect(current().executionModelStatus).toBe('ready');
                expect(current().state.selectedExecutionRouteId).toBeTruthy();
                expect(current().state.selectedExecutionRouteId).not.toBe(oldRouteId);
            });
            await Promise.all(attempts);
            expect(attemptedLoading).toBe(true);
            expect(attemptedReplacement).toBe(true);
            expect(
                frames
                    .filter((frame) => frame.stage === 'confirm')
                    .every((frame) => frame.selectedExecutionRouteId === oldRouteId),
            ).toBe(true);
            expect(current().state.confirmQuote).toBeNull();
            expect(sendMessageMock.mock.calls.filter(([action]) => action.startsWith('start_'))).toEqual([]);
        },
    );

    it.each(['proxy', 'act_on_behalf'] as const)('invalidates a retained but non-executable %s route', async (kind) => {
        const { current } = await mountReview(kind, { proxyType: 'Staking' });
        act(() => {
            proxyFilter = {
                ...STAKING_PROXY_FILTER,
                filters: [{ proxyType: 'Staking', mode: 'Allow', calls: [] }],
            };
            current().retryStakingExecutionModel();
        });
        await vi.waitFor(() => expect(current().state.stage).toBe('form'));
        expect(current().state.confirmQuote).toBeNull();
        await act(async () => current().submit.handleSubmit({ password: 'pw' }));
        expect(sendMessageMock.mock.calls.filter(([action]) => action.startsWith('start_'))).toEqual([]);
    });

    it.each([
        ['confirm', true],
        ['relay-sign', false],
        ['result', false],
    ] as const)('preserves %s state when its relationship disappears', async (stage, loading) => {
        const { current, change, updateRelationships } = await mountReview();
        const routeId = current().state.selectedExecutionRouteId;
        change({ type: 'SET_STAGE', stage });
        change({ type: 'SET_LOADING', loading });
        change({ type: 'SET_OPERATION_ID', id: 'running-transfer' });
        updateRelationships([]);
        await vi.waitFor(() => expect(current().executionModelStatus).toBe('ready'));
        expect(current().state.stage).toBe(stage);
        expect(current().state.loading).toBe(loading);
        expect(current().state.activeOperationId).toBe('running-transfer');
        expect(current().state.selectedExecutionRouteId).toBe(routeId);
        expect(current().state.confirmQuote).toBe(snapshot);
        expect(sendMessageMock.mock.calls.filter(([action]) => action.startsWith('start_'))).toEqual([]);
    });

    it('keeps an in-flight submit bound to its reviewed route', async () => {
        const { current, updateRelationships } = await mountReview();
        const routeId = current().state.selectedExecutionRouteId;
        const original = sendMessageMock.getMockImplementation()!;
        let finish!: (result: { operationId: string }) => void;
        sendMessageMock.mockImplementation((action, payload) =>
            action === 'start_transfer_stake'
                ? new Promise((resolve) => {
                      finish = resolve;
                  })
                : original(action, payload),
        );
        let submission!: Promise<void>;
        act(() => {
            submission = current().submit.handleSubmit();
        });
        expect(current().state.loading).toBe(true);
        updateRelationships([]);
        await vi.waitFor(() => expect(current().executionModelStatus).toBe('ready'));
        expect(current().state.stage).toBe('confirm');
        expect(current().state.selectedExecutionRouteId).toBe(routeId);
        await act(async () => {
            finish({ operationId: 'submitted-transfer' });
            await submission;
        });
        expect(current().state.activeOperationId).toBe('submitted-transfer');
        const requests = sendMessageMock.mock.calls.filter(([action]) => action === 'start_transfer_stake');
        expect(requests).toHaveLength(1);
        expect(requests[0]![1]).toMatchObject({ fromAddress: ADDR_DELEGATE, selectedExecutionRouteId: routeId });
    });

    it.each(
        (['direct', 'proxy', 'act_on_behalf', 'forced_proxy'] as const).flatMap((kind) =>
            [1, 2].flatMap((destinationNetuid) => [0, 5].map((delay) => ({ kind, destinationNetuid, delay }))),
        ),
    )(
        'preserves $kind review and payload on SN$destinationNetuid with delay $delay after an unrelated update',
        async ({ kind, destinationNetuid, delay }) => {
            const { current, change, relationship, updateRelationships } = await mountReview(kind, {
                destinationNetuid,
                delay,
            });
            change({ type: 'SET_MEV_SHIELD', enabled: true });
            change({ type: 'SET_RELAY_MODE', mode: 'personal' });
            change({ type: 'SET_RELAY_ENABLED', enabled: true });
            change({ type: 'SET_RELAY_ADDRESS', address: ADDR_LEDGER });
            const routeId = current().state.selectedExecutionRouteId;
            const before = current().derived;
            updateRelationships([
                relationship,
                proxyRelationship({ id: 'unrelated', realAddress: ADDR_WATCH_ONLY, delegateAddress: ADDR_LEDGER }),
            ]);
            await vi.waitFor(() => expect(current().executionModelStatus).toBe('ready'));
            expect(current().state.stage).toBe('confirm');
            expect(current().state.confirmQuote).toBe(snapshot);
            expect(current().state.feeStr).toBe('123');
            expect(current().state.selectedExecutionRouteId).toBe(routeId);
            expect(current().derived.stakingUnavailableReason).toBeNull();
            expect(current().derived.relayReady).toBe(true);
            expect(current().derived.effectiveMevShield).toBe(before.effectiveMevShield);
            expect(current().derived.effectiveRelayActive).toBe(before.effectiveRelayActive);
            await act(async () => current().submit.handleSubmit());
            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_transfer_stake',
                expect.objectContaining({
                    fromAddress: before.executionSignerAccount!.address,
                    selectedExecutionRouteId: routeId,
                    destinationColdkey: ADDR_WATCH_ONLY,
                    hotkey: ADDR_LEDGER,
                    originNetuid: 1,
                    destinationNetuid,
                    amountRao: '1000000000',
                }),
            );
        },
    );

    it.each(['stake', 'unstake', 'swap'] as const)(
        'leaves the review of a %s once its route is gone: another account would spend',
        async (intent) => {
            const { current, updateRelationships } = await mountReview('act_on_behalf', { intent });
            expect(current().derived.operation).toBe(intent);
            updateRelationships([]);
            await vi.waitFor(() => {
                expect(current().executionModelStatus).toBe('ready');
                expect(current().state.executionKind).toBe('direct');
            });
            expect(current().state.stage).toBe('form');
            expect(current().state.confirmQuote).toBeNull();
            expect(current().state.feeStr).toBe('');
        },
    );

    it('re-estimates before the repaired direct route can submit', async () => {
        const { current, change, updateRelationships } = await mountReview();
        updateRelationships([]);
        await vi.waitFor(() => {
            expect(current().state.stage).toBe('form');
            expect(current().executionModelStatus).toBe('ready');
        });
        change({ type: 'SET_INPUT_AMOUNT', amount: '2' });
        await vi.waitFor(() => expect(current().quote.isCurrent).toBe(true));
        const original = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action, payload) =>
            action === 'estimate_transfer_stake_fee'
                ? Promise.resolve({ estimatedFeeRao: '789', callJson: { owner: ADDR_DELEGATE } })
                : original(action, payload),
        );
        await act(async () => current().submit.handleContinue());
        expect(current().state.stage).toBe('confirm');
        expect(current().state.feeStr).toBe('789');
        expect(current().state.wrapperFeeStr).toBe('');
        expect(current().state.confirmQuote).not.toBe(snapshot);
        expect(current().state.confirmQuote?.estimatedOutputRao).toBe('2000000000');
        expect(current().state.callJson).toEqual({ owner: ADDR_DELEGATE });
        change({ type: 'SET_PASSWORD', password: 'pw' });
        await act(async () => current().submit.handleSubmit());
        const routeFields = {
            fromAddress: ADDR_DELEGATE,
            selectedExecutionRouteId: undefined,
            amountRao: '2000000000',
        };
        expect(sendMessageMock).toHaveBeenCalledWith(
            'estimate_transfer_stake_fee',
            expect.objectContaining(routeFields),
        );
        expect(sendMessageMock).toHaveBeenCalledWith('start_transfer_stake', expect.objectContaining(routeFields));
    });

    it('invalidates review before restoring a forced default with no selected route', async () => {
        const { current, change, frames } = await mountReview('forced_proxy');
        const routeId = current().state.selectedExecutionRouteId;
        change({ type: 'SET_EXECUTION_KIND', kind: 'direct' });
        await vi.waitFor(() => {
            expect(current().state.stage).toBe('form');
            expect(current().state.selectedExecutionRouteId).toBe(routeId);
            expect(current().executionModelStatus).toBe('ready');
        });
        expect(current().state.confirmQuote).toBeNull();
        expect(
            frames.some(
                (frame) => frame.stage === 'form' && !frame.selectedExecutionRouteId && frame.confirmQuote === null,
            ),
        ).toBe(true);
    });

    it('stays blocked when a forced proxy loses its only controller', async () => {
        const { current, updateRelationships } = await mountReview('forced_proxy');
        updateRelationships([]);
        await vi.waitFor(() => {
            expect(current().state.stage).toBe('form');
            expect(current().executionModelStatus).toBe('ready');
        });
        expect(current().derived.stakingUnavailableReason).toBeTruthy();
        await act(async () => current().submit.handleSubmit({ password: 'pw' }));
        expect(sendMessageMock.mock.calls.filter(([action]) => action.startsWith('start_'))).toEqual([]);
    });

    it('invalidates every review across repeated removal and restoration', async () => {
        const { current, change, relationship, updateRelationships } = await mountReview();
        for (let index = 0; index < 16; index++) {
            updateRelationships([]);
            await vi.waitFor(() => {
                expect(current().state.stage).toBe('form');
                expect(current().state.executionKind).toBe('direct');
                expect(current().executionModelStatus).toBe('ready');
            });
            expect(current().state.confirmQuote).toBeNull();
            await act(async () => current().submit.handleSubmit({ password: 'pw' }));
            updateRelationships([relationship]);
            await vi.waitFor(() => expect(current().derived.availableActOnBehalfRoutes).toHaveLength(1));
            change({
                type: 'SET_EXECUTION_KIND',
                kind: 'act_on_behalf',
                routeId: current().derived.availableActOnBehalfRoutes[0]!.id,
            });
            await vi.waitFor(() => {
                expect(current().executionModelStatus).toBe('ready');
                expect(current().derived.stakingAccountAddress).toBe(ADDR_SOFTWARE);
            });
            change({
                type: 'ENTER_CONFIRM',
                order: orderKey(current().state),
                feeStr: '123',
                wrapperFeeStr: '456',
                confirmQuote: snapshot,
            });
        }
        expect(sendMessageMock.mock.calls.filter(([action]) => action.startsWith('start_'))).toEqual([]);
    });

    it('keeps review blocked during model failure and invalidates it after retry', async () => {
        const { current, updateRelationships } = await mountReview();
        const original = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action, payload) =>
            action === 'get_staking_execution_model'
                ? Promise.reject(new Error('model unavailable'))
                : original(action, payload),
        );
        updateRelationships([]);
        await vi.waitFor(() => expect(current().executionModelStatus).toBe('error'));
        expect(current().state.stage).toBe('confirm');
        expect(current().derived.stakingUnavailableReason).toBeTruthy();
        await act(async () => current().submit.handleSubmit());
        expect(sendMessageMock.mock.calls.filter(([action]) => action.startsWith('start_'))).toEqual([]);
        sendMessageMock.mockImplementation(original);
        act(() => current().retryStakingExecutionModel());
        await vi.waitFor(() => expect(current().state.stage).toBe('form'));
        expect(current().state.confirmQuote).toBeNull();
    });

    it('ignores an obsolete missing-route reply after the relationship is restored', async () => {
        const { current, relationship, updateRelationships } = await mountReview();
        const routeId = current().state.selectedExecutionRouteId;
        const original = sendMessageMock.getMockImplementation()!;
        let release!: () => void;
        sendMessageMock.mockImplementation((action, payload) => {
            if (action === 'get_staking_execution_model' && walletStateSig.value.proxyRelationships.length === 0) {
                const response = original(action, payload);
                return new Promise((resolve) => {
                    release = () => resolve(response);
                });
            }
            return original(action, payload);
        });
        updateRelationships([]);
        await vi.waitFor(() => expect(release).toBeDefined());
        updateRelationships([relationship]);
        await vi.waitFor(() => expect(current().executionModelStatus).toBe('ready'));
        await act(async () => release());
        expect(current().state.stage).toBe('confirm');
        expect(current().state.selectedExecutionRouteId).toBe(routeId);
        expect(current().state.confirmQuote).toBe(snapshot);
        expect(current().derived.stakingAccountAddress).toBe(ADDR_SOFTWARE);
        expect(current().derived.stakingUnavailableReason).toBeNull();
    });

    it('invalidates a late fee estimate when its selected relationship disappeared', async () => {
        const { current, change, updateRelationships } = await mountReview();
        const routeId = current().state.selectedExecutionRouteId;
        change({ type: 'GO_BACK_TO_FORM' });
        await vi.waitFor(() => expect(current().quote.isCurrent).toBe(true));
        const original = sendMessageMock.getMockImplementation()!;
        let finish!: () => void;
        sendMessageMock.mockImplementation((action, payload) =>
            action === 'estimate_transfer_stake_fee'
                ? new Promise((resolve) => {
                      finish = () => resolve({ estimatedFeeRao: '999', callJson: { oldRoute: routeId } });
                  })
                : original(action, payload),
        );
        let continuation!: Promise<void>;
        act(() => {
            continuation = current().submit.handleContinue();
        });
        await vi.waitFor(() => expect(finish).toBeDefined());
        expect(current().state.loading).toBe(true);
        updateRelationships([]);
        await vi.waitFor(() => expect(current().executionModelStatus).toBe('ready'));
        expect(current().state.selectedExecutionRouteId).toBe(routeId);
        await act(async () => {
            finish();
            await continuation;
        });
        await vi.waitFor(() => {
            expect(current().state.stage).toBe('form');
            expect(current().state.executionKind).toBe('direct');
            expect(current().executionModelStatus).toBe('ready');
        });
        expect(current().state.confirmQuote).toBeNull();
        expect(current().state.feeStr).toBe('');
        expect(sendMessageMock.mock.calls.filter(([action]) => action.startsWith('start_'))).toEqual([]);
    });
});
