/**
 * Unit tests for ProxyCreate — multisig-related flows.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { signal } from '@preact/signals';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { ProxyCreate } from '../ProxyCreate';
import {
    walletState,
    addProxyViaMultisig,
    createProxyLockedReal,
    createProxyPrefilledReal,
    selectedProxyDetailId,
} from '../../../lib/store';
import { KIND, type PopupState, type VaultAccountPublicInfo } from '../../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../../shared/constants';
import { initLanguage } from '../../../../i18n';

const { sendMessageMock, popMock, swapMock, readyMock } = vi.hoisted(() => ({
    readyMock: vi.fn(() => false),
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
    swapMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../../platform/browser', () => ({
    webext: {
        runtime: {
            sendMessage: vi.fn(),
            lastError: null,
        },
        storage: {
            local: {
                get: vi.fn(async () => ({})),
                set: vi.fn(async () => undefined),
            },
        },
    },
}));

vi.mock('../../../lib/navigate', () => ({
    pop: (...args: unknown[]) => popMock(...args),
    swap: (...args: unknown[]) => swapMock(...args),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, showBack, onBack }: { title: string; showBack?: boolean; onBack?: () => void }) => (
        <div data-testid="header">
            {onBack && showBack !== false && (
                <button data-testid="back" type="button" onClick={onBack}>
                    Back
                </button>
            )}
            <span>{title}</span>
        </div>
    ),
}));

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, title }: { open: boolean; children: any; title: string }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title}>
                {children}
            </div>
        ) : null,
}));

vi.mock('../../../components/ui', () => ({
    Button: ({ children, onClick, disabled }: { children: any; onClick?: () => void; disabled?: boolean }) => (
        <button type="button" data-testid="ui-button" onClick={onClick} disabled={disabled}>
            {children}
        </button>
    ),
    Identicon: () => <span data-testid="identicon" />,
    Input: ({ value, onInput, label }: any) => (
        <input data-testid={label ? `input-${String(label).slice(0, 12)}` : 'input'} value={value} onInput={onInput} />
    ),
    Checkbox: ({ checked, onChange, label }: any) => (
        <label>
            <input data-testid="checkbox" type="checkbox" checked={checked} onChange={() => onChange(!checked)} />
            {label}
        </label>
    ),
    AccountListItem: ({ account, onClick }: { account: VaultAccountPublicInfo; onClick?: () => void }) => (
        <button type="button" data-testid={`account-item-${account.address}`} onClick={onClick}>
            {account.label}
        </button>
    ),
    Tooltip: ({ children }: any) => <span>{children}</span>,
}));

vi.mock('../../../components/BalanceSpinner', () => ({
    BalanceSpinner: () => <span data-testid="balance-spinner">…</span>,
}));

vi.mock('../../../components/FeeBreakdown', () => ({
    FeeBreakdown: () => <div data-testid="fee-breakdown" />,
    DepositLabel: () => <span />,
}));

vi.mock('../../../components/AuthConfirm', () => ({
    AuthConfirm: () => <div data-testid="auth-confirm" />,
}));

vi.mock('../../../components/AddressField', () => ({
    AddressField: ({ value, onInput, error }: any) => (
        <div data-testid="address-field">
            <input data-testid="delegate-input" value={value} onInput={(e: any) => onInput(e.target.value)} />
            {error && <span data-testid="delegate-error">{error}</span>}
        </div>
    ),
}));

vi.mock('../../../components/DelayInput', () => ({
    DelayInput: ({ value, onChange }: any) => (
        <input data-testid="delay-input" value={value} onInput={(e: any) => onChange(e.target.value)} />
    ),
}));

vi.mock('../../../components/TxProgressInline', () => ({
    TxProgressInline: () => <div data-testid="tx-progress" />,
}));

const txStatus = signal<{ phase: string; txHash?: string } | null>(null);
vi.mock('../../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: ({ operationId }: { operationId?: string }) => ({
        status: operationId ? txStatus.value : null,
        countdownSec: 0,
    }),
}));

vi.mock('../../../lib/useDeviceError', () => ({
    useDeviceError: () => ({
        error: '',
        errorCode: null,
        setDeviceError: vi.fn(),
        clearDeviceError: vi.fn(),
        clearDeviceCode: vi.fn(),
    }),
}));

vi.mock('../../../components/DeviceErrorSheet', () => ({
    DeviceErrorSheet: () => null,
}));

vi.mock('../../../components/OperationResultScreen', () => ({
    OperationResultScreen: ({ model, primaryAction }: any) => (
        <div data-testid="op-result">
            <span>{model.title}</span>
            {model.hashes?.map((h: { hash: string }) => (
                <div key={h.hash} data-testid="tx-hash-row">
                    {h.hash}
                </div>
            ))}
            {model.details?.map(({ value }: { value: string }) => (
                <span key={value}>{value}</span>
            ))}
            {model.error && <span>{model.error}</span>}
            {primaryAction && <button onClick={primaryAction.onClick}>{primaryAction.label}</button>}
        </div>
    ),
}));

vi.mock('../../../components/icons', () => ({
    AccountsIcon: () => <span />,
    ChevronDownIcon: () => <span />,
    LedgerIcon: () => <span />,
    VaultIcon: () => <span />,
    WarningTriangleIcon: () => <span />,
    HelpCircleIcon: () => <span />,
}));

vi.mock('../../../lib/transaction-signing-ready', () => ({
    isSoftwareSigningReady: () => readyMock(),
}));

vi.mock('../../../../shared/vault-settings', () => ({
    isVaultV7Enabled: vi.fn(async () => false),
    setVaultV7Enabled: vi.fn(async () => undefined),
}));

const ADDR_REGULAR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_MULTISIG = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_DELEGATE = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_EXTERNAL = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';

function makeAccount(addr: string, label: string, signer?: VaultAccountPublicInfo['signer']): VaultAccountPublicInfo {
    return {
        id: `id_${addr.slice(-6)}`,
        label,
        address: addr,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: signer ?? { kind: KIND.software },
    };
}

function makeState(accounts: VaultAccountPublicInfo[]): PopupState {
    return {
        hasVault: true,
        isLocked: false,
        accounts,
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
    };
}

function makeStateWithRels(
    accounts: VaultAccountPublicInfo[],
    proxyRelationships: PopupState['proxyRelationships'],
): PopupState {
    return { ...makeState(accounts), proxyRelationships };
}

const multisigAccount = makeAccount(ADDR_MULTISIG, 'MyMultisig', {
    kind: KIND.multisig,
    threshold: 2,
    signatories: [ADDR_REGULAR, ADDR_DELEGATE],
});

beforeAll(async () => {
    Element.prototype.scrollIntoView = vi.fn();
    await initLanguage();
});

beforeEach(() => {
    sendMessageMock.mockReset();
    readyMock.mockReturnValue(false);
    txStatus.value = null;
    popMock.mockReset();
    swapMock.mockReset();
    addProxyViaMultisig.value = null;
    createProxyLockedReal.value = false;
    sendMessageMock.mockImplementation(async (action: string) => {
        if (action === 'get_proxy_types') return [{ name: 'Any', deprecated: false }];
        if (action === 'get_account_balances') return {};
        if (action === 'query_chain_proxies') return { proxies: [] };
        return {};
    });
});

afterEach(cleanup);

describe('ProxyCreate — multisig as real account', () => {
    it('fails closed when proxy types cannot be loaded from the network', async () => {
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_proxy_types') throw new Error('Proxy types failed');
            if (action === 'get_account_balances') return {};
            if (action === 'query_chain_proxies') return { proxies: [] };
            return {};
        });
        walletState.value = makeState([makeAccount(ADDR_REGULAR, 'Regular')]);

        render(<ProxyCreate />);

        await waitFor(() => {
            expect(screen.queryByText('Loading proxy types…')).toBeNull();
            expect(screen.getByText('Proxy types unavailable')).toBeDefined();
            expect(screen.getByText('Proxy types could not be loaded from the network.')).toBeDefined();
            expect(screen.queryByText(/Using built-in defaults/)).toBeNull();
        });

        fireEvent.click(screen.getByText('Proxy types unavailable'));
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
    });

    it('shows multisig account in real account picker', async () => {
        const regular = makeAccount(ADDR_REGULAR, 'Regular');
        walletState.value = makeState([regular, multisigAccount]);
        render(<ProxyCreate />);

        fireEvent.click(screen.getByText('Select from accounts...'));

        await waitFor(() => {
            expect(screen.getByTestId('bottom-sheet')).toBeDefined();
        });
        expect(screen.getByTestId(`account-item-${ADDR_MULTISIG}`)).toBeDefined();
        expect(screen.getByTestId(`account-item-${ADDR_REGULAR}`)).toBeDefined();
    });

    it('shows "Continue" button when multisig is selected as real', async () => {
        const regular = makeAccount(ADDR_REGULAR, 'Regular');
        walletState.value = makeState([regular, multisigAccount]);
        render(<ProxyCreate />);

        fireEvent.click(screen.getByText('Select from accounts...'));
        await waitFor(() => screen.getByTestId('bottom-sheet'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_MULTISIG}`));

        fireEvent.input(screen.getByTestId('delegate-input'), { target: { value: ADDR_DELEGATE } });

        await waitFor(() => {
            const buttons = screen.getAllByTestId('ui-button');
            const footer = buttons.find((b) => b.textContent === 'Continue');
            expect(footer).toBeDefined();
        });
        expect(screen.queryByText('Sign & Create')).toBeNull();
    });

    it('Continue button sets signal and calls swap', async () => {
        const regular = makeAccount(ADDR_REGULAR, 'Regular');
        walletState.value = makeState([regular, multisigAccount]);
        render(<ProxyCreate />);

        fireEvent.click(screen.getByText('Select from accounts...'));
        await waitFor(() => screen.getByTestId('bottom-sheet'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_MULTISIG}`));

        fireEvent.input(screen.getByTestId('delegate-input'), { target: { value: ADDR_DELEGATE } });

        await waitFor(() => {
            const continueBtn = screen.getAllByTestId('ui-button').find((b) => b.textContent === 'Continue') as
                HTMLButtonElement | undefined;
            expect(continueBtn).toBeDefined();
            expect(continueBtn!.disabled).toBe(false);
        });

        const continueBtn = screen.getAllByTestId('ui-button').find((b) => b.textContent === 'Continue')!;
        fireEvent.click(continueBtn);

        expect(addProxyViaMultisig.value).toEqual({
            delegateAddress: ADDR_DELEGATE,
            proxyType: expect.any(String),
            delay: 0,
        });
        expect(swapMock).toHaveBeenCalledWith('multisig-initiate');
    });

    it('allows multisig account as delegate (no error)', async () => {
        const regular = makeAccount(ADDR_REGULAR, 'Regular');
        walletState.value = makeState([regular, multisigAccount]);
        render(<ProxyCreate />);

        fireEvent.click(screen.getByText('Select from accounts...'));
        await waitFor(() => screen.getByTestId('bottom-sheet'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_REGULAR}`));

        fireEvent.input(screen.getByTestId('delegate-input'), { target: { value: ADDR_MULTISIG } });

        await waitFor(() => {
            expect(screen.queryByTestId('delegate-error')).toBeNull();
        });
        expect(screen.queryByText('Multisig accounts cannot be used as delegate')).toBeNull();
    });
});

describe('ProxyCreate — an order under way', () => {
    it('keeps its screen, and ends on what was sent though the form has changed', async () => {
        const [owner, delegate, other] = [ADDR_REGULAR, ADDR_DELEGATE, ADDR_EXTERNAL];
        walletState.value = makeState([
            makeAccount(owner, 'Owner'),
            makeAccount(delegate, 'Delegate'),
            makeAccount(other, 'Other'),
        ]);
        readyMock.mockReturnValue(true);
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_proxy_types') return ['Any', 'Staking'].map((name) => ({ name, deprecated: false }));
            if (action === 'query_chain_proxies') return { proxies: [] };
            if (action === 'estimate_proxy_fee') return { estimatedFeeRao: '100', depositRao: '200' };
            if (action === 'create_proxy_onchain') return { operationId: 'op' };
            return action === 'get_account_balances' ? {} : walletState.value;
        });
        const picks = (from: string, address: string) => {
            fireEvent.click(screen.getByText(from).closest('button')!);
            fireEvent.click(screen.getByTestId(`account-item-${address}`));
        };
        render(<ProxyCreate />);
        expect(screen.getByTestId('back')).toBeDefined();
        picks('Select from accounts...', owner);
        fireEvent.input(screen.getByTestId('delegate-input'), { target: { value: delegate } });
        const send = () => screen.getByText<HTMLButtonElement>('Sign & Create');
        await waitFor(() => expect(send().disabled).toBe(false));
        fireEvent.click(send());
        await waitFor(() => expect(screen.queryByTestId('back')).toBeNull());

        picks('Owner', other);
        fireEvent.input(screen.getByTestId('delegate-input'), { target: { value: owner } });
        fireEvent.click(screen.getByText('Any').closest('button')!);
        fireEvent.click(screen.getByText('Staking').closest('button')!);
        await act(async () => void (txStatus.value = { phase: 'done', txHash: '0xdead' }));
        expect(screen.getByText('Any proxy for Delegate')).toBeDefined();
        fireEvent.click(screen.getByText('Done'));
        expect(selectedProxyDetailId.value).toBe(owner);
    });
});

describe('ProxyCreate — locked real account picker', () => {
    it('locks real account picker when createProxyLockedReal is set', () => {
        const regular = makeAccount(ADDR_REGULAR, 'Regular');
        walletState.value = makeState([regular, multisigAccount]);
        createProxyPrefilledReal.value = ADDR_MULTISIG;
        createProxyLockedReal.value = true;

        render(<ProxyCreate />);

        expect(createProxyLockedReal.value).toBe(false);
        expect(createProxyPrefilledReal.value).toBe('');

        expect(screen.queryByTestId('bottom-sheet')).toBeNull();

        const picker = screen.getByText('MyMultisig').closest('[data-surface="control"]') as HTMLElement;
        expect(picker).toBeDefined();
        expect(picker.tagName).toBe('DIV');
        fireEvent.click(picker);
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
    });
});

describe('ProxyCreate — duplicate proxy detection', () => {
    const regularAccount = makeAccount(ADDR_REGULAR, 'Regular');
    const delegateAccount = makeAccount(ADDR_DELEGATE, 'Delegate');

    function setupDuplicateMock() {
        sendMessageMock.mockImplementation(async (action: string, payload?: any) => {
            if (action === 'get_account_balances') return {};
            if (action === 'query_chain_proxies') {
                if (payload?.delegateAddress === ADDR_DELEGATE && payload?.realAddress === ADDR_REGULAR) {
                    return { proxies: [{ delegate: ADDR_DELEGATE, proxyType: 'Any', delay: 0 }] };
                }
                if (payload?.delegateAddress === ADDR_EXTERNAL && payload?.realAddress === ADDR_REGULAR) {
                    return { proxies: [{ delegate: ADDR_EXTERNAL, proxyType: 'Any', delay: 0 }] };
                }
                return { proxies: [] };
            }
            if (action === 'add_proxy_relationship') {
                return makeStateWithRels(
                    [regularAccount, delegateAccount],
                    [
                        {
                            id: 'rel_1',
                            kind: KIND.proxy,
                            delegateAddress: ADDR_DELEGATE,
                            realAddress: ADDR_REGULAR,
                            proxyType: 'Any',
                            delay: 0,
                            createdAt: '',
                            verified: false,
                            realPaysFee: false,
                        },
                    ],
                );
            }
            if (action === 'verify_proxy_relationships') return walletState.value;
            return {};
        });
    }

    async function selectRealAndDelegate(delegateAddr: string) {
        fireEvent.click(screen.getByText('Select from accounts...'));
        await waitFor(() => screen.getByTestId('bottom-sheet'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_REGULAR}`));
        fireEvent.input(screen.getByTestId('delegate-input'), { target: { value: delegateAddr } });
    }

    it('scenario A: shows "already tracked" when pair exists in chain and wallet', async () => {
        walletState.value = makeStateWithRels(
            [regularAccount, delegateAccount],
            [
                {
                    id: 'rel_1',
                    kind: KIND.proxy,
                    delegateAddress: ADDR_DELEGATE,
                    realAddress: ADDR_REGULAR,
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '',
                    verified: false,
                    realPaysFee: false,
                },
            ],
        );
        setupDuplicateMock();
        render(<ProxyCreate />);

        await selectRealAndDelegate(ADDR_DELEGATE);

        await waitFor(() => {
            expect(screen.getByText(/already tracked in your wallet/)).toBeDefined();
        });
        expect(screen.queryByText('Import to Wallet')).toBeNull();
    });

    it('scenario B: shows import button when pair exists on-chain but not in wallet', async () => {
        walletState.value = makeState([regularAccount, delegateAccount]);
        setupDuplicateMock();
        render(<ProxyCreate />);

        await selectRealAndDelegate(ADDR_DELEGATE);

        await waitFor(() => {
            expect(screen.getByText(/not tracked in your wallet/)).toBeDefined();
        });
        expect(screen.getByText('Import to Wallet')).toBeDefined();

        fireEvent.click(screen.getByText('Import to Wallet'));

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('add_proxy_relationship', {
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REGULAR,
                proxyType: 'Any',
                delay: 0,
            });
            expect(swapMock).toHaveBeenCalledWith('proxy-details');
        });
    });

    it('scenario B: an import leads nowhere once its screen is left', async () => {
        walletState.value = makeState([regularAccount, delegateAccount]);
        setupDuplicateMock();
        const answer = sendMessageMock.getMockImplementation()!;
        let endCheck!: () => void;
        const check = new Promise<void>((resolve) => (endCheck = resolve));
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) => {
            if (action === 'verify_proxy_relationships') await check;
            return answer(action, payload);
        });
        const { unmount } = render(<ProxyCreate />);
        await selectRealAndDelegate(ADDR_DELEGATE);
        fireEvent.click(await screen.findByText('Import to Wallet'));
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('verify_proxy_relationships'));

        unmount();
        endCheck();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(swapMock).not.toHaveBeenCalled();
    });

    it('scenario C: shows on-chain warning when delegate is not in wallet', async () => {
        walletState.value = makeState([regularAccount]);
        setupDuplicateMock();
        render(<ProxyCreate />);

        await selectRealAndDelegate(ADDR_EXTERNAL);

        await waitFor(() => {
            expect(screen.getByText(/already exists on-chain for this pair/)).toBeDefined();
        });
        expect(screen.getByText(/Change the proxy type or delay/)).toBeDefined();
        expect(screen.queryByText('Import to Wallet')).toBeNull();
    });
});
