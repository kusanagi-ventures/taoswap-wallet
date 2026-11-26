/**
 * Unit tests for StakeAction RPC-based fee reserve estimation.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { signal } from '@preact/signals';
import { cleanup, render, act, screen, fireEvent } from '@testing-library/preact';
import type { VaultAccountPublicInfo } from '../../../../shared/types';
import {
    DEFAULT_NETWORK,
    DEFAULT_AUTO_LOCK_MINUTES,
    FINNEY_GENESIS_HASH,
    SIMULATE_DEBOUNCE_MS,
} from '../../../../shared/constants';
import type { PopupState } from '../../../../shared/types';
import { buildStakingExecutionModel } from '../../../../domain/staking-proxy-routes';
import {
    ADDR_DELEGATE,
    ADDR_SOFTWARE,
    delegateAccount,
    proxyRelationship,
    softwareAccount,
    stakingProxyFilter,
} from '../stake/__tests__/staking-action-proxy-fixtures';

const ADDR = ADDR_SOFTWARE;

const SOFTWARE_ACCOUNT: VaultAccountPublicInfo = softwareAccount();

const activeAccountSig = signal<VaultAccountPublicInfo | null>(SOFTWARE_ACCOUNT);
const walletStateSig = signal<PopupState>({
    hasVault: true,
    isLocked: false,
    accounts: [SOFTWARE_ACCOUNT],
    network: { ...DEFAULT_NETWORK, genesisHash: FINNEY_GENESIS_HASH },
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
    stakingPreferences: { ...DEFAULT_STAKING_PREFERENCES, relayEnabled: true, compensateRelayFee: true },
    minStakeRao: null,
});

const { sendMessageMock, popMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    pop: (...args: unknown[]) => popMock(...args),
    goBackOrHome: (...args: unknown[]) => popMock(...args),
    push: vi.fn(),
    swap: vi.fn(),
}));

vi.mock('../../../lib/store', () => ({
    activeAccount: activeAccountSig,
    walletState: walletStateSig,
    updateState: vi.fn(),
    requestPortfolioRefresh: vi.fn(),
    newOperationPrefilledType: signal(null),
    stakingEntryIntentPrefill: signal(null),
    stakingNetuidPrefill: signal(null),
    stakingHotkeyPrefill: signal(null),
    selectAccount: vi.fn(),
}));

vi.mock('../../../components/Header', () => ({ Header: () => <div /> }));
vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, title }: any) =>
        open ? (
            <div data-testid="bottom-sheet">
                {title}
                {children}
            </div>
        ) : null,
}));
vi.mock('../../../components/AlertSheet', () => ({ AlertSheet: () => null }));
vi.mock('../../../components/ui', () => ({
    AccountListItem: () => null,
    Badge: ({ children }: any) => <span>{children}</span>,
    Button: ({ children, onClick, disabled }: any) => (
        <button onClick={onClick} disabled={disabled}>
            {children}
        </button>
    ),
    CopyButton: () => null,
    Identicon: () => null,
    OrbitSpinner: () => <span data-testid="orbit-spinner" />,
    Spinner: () => <span data-testid="spinner" />,
    Tooltip: ({ children }: any) => <span>{children}</span>,
}));
vi.mock('../../../components/AuthConfirm', () => ({ AuthConfirm: () => null }));
vi.mock('../../../components/DeviceErrorSheet', () => ({ DeviceErrorSheet: () => null }));
vi.mock('../../../components/BalanceSpinner', () => ({ BalanceSpinner: () => null }));
vi.mock('../../../components/FeeBreakdown', () => ({ FeeBreakdown: () => null }));
vi.mock('../../../components/SegmentedControl', () => ({
    SegmentedControl: ({ options, value, onChange }: any) => (
        <div data-testid={`tab-${value}`}>
            {(options ?? []).map((opt: { value: string; label: string }) => (
                <button key={opt.value} type="button" onClick={() => onChange?.(opt.value)}>
                    {opt.label}
                </button>
            ))}
        </div>
    ),
}));
vi.mock('../../../components/TxProgressInline', () => ({ TxProgressInline: () => null }));
vi.mock('../../../components/QrSigningFlow', () => ({ QrSigningFlow: () => null }));
vi.mock('../../../components/OperationResultScreen', () => ({ OperationResultScreen: () => null }));
vi.mock('../../../components/icons', () => ({
    SwapCycleIcon: () => null,
    ChevronDownIcon: () => null,
    HelpCircleIcon: () => null,
    InfoCircleIcon: () => null,
    SettingsGearIcon: () => null,
}));
vi.mock('../../../components/WizardSteps', () => ({ WizardSteps: () => null }));
vi.mock('../stake/SubnetPicker', () => ({ SubnetPicker: () => null }));
vi.mock('../stake/ValidatorPicker', () => ({ ValidatorPicker: () => null }));
vi.mock('../stake/AmountInput', () => ({ AmountInput: () => null }));
vi.mock('../stake/QuotePreview', () => ({ QuotePreview: () => null }));
vi.mock('../stake/PositionPicker', () => ({ PositionPicker: () => null }));
vi.mock('../../../components/SubnetIcon', () => ({ SubnetIcon: () => null }));
vi.mock('../stake/AdvancedStakeOptions', () => ({ AdvancedStakeOptions: () => null }));
vi.mock('../stake/RelayAccountPicker', () => ({ RelayAccountPicker: () => null }));
vi.mock('../../../components/OperationDetailsSheet', () => ({ OperationDetailsSheet: () => null }));
vi.mock('../../../approval/screens/sign-wizard/AccountInfoCard', () => ({
    AccountInfoCard: ({ address, accounts }: { address: string; accounts: { address: string; label?: string }[] }) => {
        const acct = accounts?.find((a: { address: string }) => a.address === address);
        const label = acct?.label || address;
        return (
            <span data-testid={`account-info-${address}`}>
                <div class="account-label">{label}</div>
            </span>
        );
    },
}));
vi.mock('../../../components/SubnetListItem', () => ({
    SubnetListItem: () => null,
}));
vi.mock('../../../lib/signer-ui', () => ({ signerButtonVariant: () => 'primary', signerButtonIcon: () => null }));
vi.mock('../../../lib/useDeviceError', () => ({
    useDeviceError: () => ({ error: null, errorCode: null, setDeviceError: vi.fn(), clearDeviceError: vi.fn() }),
}));
vi.mock('../../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: () => ({ status: null, countdownSec: 0 }),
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

function expectAccountPickerShows(label: string) {
    const labels = Array.from(document.querySelectorAll('.account-label')).map((el) => el.textContent);
    expect(labels).toContain(label);
}

async function waitForSelectedAccount(label = 'Software') {
    await vi.waitFor(() => {
        expectAccountPickerShows(label);
    });
}

function setupSendMessage() {
    sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
        if (action === 'get_staking_execution_model')
            return Promise.resolve(
                buildStakingExecutionModel({
                    input: payload as any,
                    accounts: walletStateSig.value.accounts,
                    proxyRelationships: walletStateSig.value.proxyRelationships,
                    pureProxyChainStatuses: walletStateSig.value.pureProxyChainStatuses,
                    proxyFilter: walletStateSig.value.proxyFilter,
                }),
            );
        if (action === 'get_account_balances')
            return Promise.resolve({ [ADDR]: '1000000000', [ADDR_DELEGATE]: '1000000000' });
        if (action === 'get_stake_positions') return Promise.resolve({ positions: [] });
        if (action === 'get_alpha_prices') return Promise.resolve({ prices: {} });
        if (action === 'get_subnet_metadata')
            return Promise.resolve([{ netuid: 1, name: 'A', tokenSymbol: 'α', logoUrl: '' }]);
        if (action === 'estimate_stake_fee') {
            return Promise.resolve({ estimatedFeeRao: '500000', estimatedWrapperFeeRao: '100000' });
        }
        return Promise.resolve({});
    });
}

beforeEach(async () => {
    vi.useFakeTimers();
    sendMessageMock.mockReset();
    popMock.mockReset();
    activeAccountSig.value = SOFTWARE_ACCOUNT;
    walletStateSig.value = {
        ...walletStateSig.value,
        accounts: [SOFTWARE_ACCOUNT],
        proxyRelationships: [],
        pureProxyChainStatuses: {},
        proxyFilter: stakingProxyFilter(),
        network: { ...DEFAULT_NETWORK, genesisHash: FINNEY_GENESIS_HASH },
        stakingPreferences: { ...DEFAULT_STAKING_PREFERENCES, relayEnabled: true, compensateRelayFee: true },
    };
    setupSendMessage();
    ({ StakeAction } = await import('../StakeAction'));
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('StakeAction fee reserve', () => {
    it('calls estimate_stake_fee on Buy tab after debounce', async () => {
        render(<StakeAction />);
        await vi.waitFor(() => {
            expect(sendMessageMock.mock.calls.some(([action]) => action === 'get_account_balances')).toBe(true);
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(SIMULATE_DEBOUNCE_MS);
        });
        const feeCalls = sendMessageMock.mock.calls.filter(([action]) => action === 'estimate_stake_fee');
        expect(feeCalls.length).toBeGreaterThanOrEqual(1);
        expect(feeCalls[0][1]).toMatchObject({
            fromAddress: ADDR,
            operation: 'stake',
            mevShield: false,
            useRelay: false,
        });
        expect((feeCalls[0][1] as Record<string, unknown>).relayAddress).toBeUndefined();
    });

    it('estimate_stake_fee uses execution signer and proxy route id when proxy enabled', async () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            accounts: [SOFTWARE_ACCOUNT, delegateAccount()],
            proxyRelationships: [proxyRelationship({ id: 'proxy_real_any', proxyType: 'Any' })],
            pureProxyChainStatuses: {},
            proxyFilter: stakingProxyFilter(),
        };
        setupSendMessage();

        render(<StakeAction />);
        await waitForSelectedAccount();

        fireEvent.click(screen.getByRole('button', { name: 'Proxy' }));
        await vi.waitFor(() => {
            expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Any · 0 blk').closest('button')!);

        await vi.waitFor(() => {
            const modelCalls = sendMessageMock.mock.calls.filter(
                ([action]) => action === 'get_staking_execution_model',
            );
            const withRoute = modelCalls.find(
                ([, payload]) =>
                    (payload as { selectedExecutionRouteId?: string })?.selectedExecutionRouteId === 'proxy_real_any',
            );
            expect(withRoute).toBeTruthy();
        });

        // A route change invalidates the previous execution model. Wait until the
        // current model has propagated to data loading before advancing the fee debounce.
        await vi.waitFor(() => {
            const delegateBalanceCall = sendMessageMock.mock.calls.find(
                ([action, payload]) =>
                    action === 'get_account_balances' &&
                    (payload as { addresses?: string[] })?.addresses?.includes(ADDR_DELEGATE),
            );
            expect(delegateBalanceCall).toBeTruthy();
        });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(SIMULATE_DEBOUNCE_MS);
        });

        await vi.waitFor(() => {
            const feeCalls = sendMessageMock.mock.calls.filter(([action]) => action === 'estimate_stake_fee');
            const proxyFee = feeCalls.find(
                ([, payload]) =>
                    (payload as { fromAddress?: string }).fromAddress === ADDR_DELEGATE &&
                    (payload as { selectedExecutionRouteId?: string }).selectedExecutionRouteId === 'proxy_real_any',
            );
            expect(proxyFee?.[1]).toMatchObject({
                fromAddress: ADDR_DELEGATE,
                selectedExecutionRouteId: 'proxy_real_any',
                operation: 'stake',
            });
        });
    });
});
