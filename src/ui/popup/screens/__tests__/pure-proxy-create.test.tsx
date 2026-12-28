/**
 * Unit tests for PureProxyCreate — multisig delegate inline flow.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { signal } from '@preact/signals';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { PureProxyCreate } from '../PureProxyCreate';
import {
    walletState,
    pureProxySetupMultisigAddress,
    pureProxySetupPrefill,
    selectedAddress,
    selectedProxyDetailId,
} from '../../../lib/store';
import { KIND, type PopupState, type VaultAccountPublicInfo } from '../../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../../shared/constants';
import { initLanguage } from '../../../../i18n';

const { sendMessageMock, popMock, swapMock, pushMock, switchTabMock, readyMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    readyMock: vi.fn((..._args: unknown[]) => false),
    popMock: vi.fn(),
    swapMock: vi.fn(),
    pushMock: vi.fn(),
    switchTabMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    pop: (...args: unknown[]) => popMock(...args),
    swap: (...args: unknown[]) => swapMock(...args),
    push: (...args: unknown[]) => pushMock(...args),
    switchTab: (...args: unknown[]) => switchTabMock(...args),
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
    Tooltip: ({ children }: any) => <span>{children}</span>,
    AccountListItem: ({ account, onClick }: { account: VaultAccountPublicInfo; onClick?: () => void }) => (
        <button type="button" data-testid={`account-item-${account.address}`} onClick={onClick}>
            {account.label}
        </button>
    ),
    Badge: ({ children }: any) => <span data-testid="badge">{children}</span>,
}));

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, title }: { open: boolean; children: any; title: string }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title}>
                {children}
            </div>
        ) : null,
}));

vi.mock('../../../components/BalanceSpinner', () => ({
    BalanceSpinner: () => <span data-testid="balance-spinner">…</span>,
}));

vi.mock('../../../components/FeeBreakdown', () => ({
    FeeBreakdown: ({ items }: any) => (
        <div data-testid="fee-breakdown">
            {items?.map((item: any) => (
                <div>
                    {item.label} {item.amountRao}
                </div>
            ))}
        </div>
    ),
    DepositLabel: () => <span />,
}));

vi.mock('../../../components/AuthConfirm', () => ({
    AuthConfirm: ({ onAuth }: any) => (
        <button data-testid="auth-confirm" onClick={() => onAuth({ password: 'password' })}>
            Confirm
        </button>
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

const DONE = { phase: 'done', txHash: '0xdead' };
/** The order `late` ends once this is set. */
const isOver = signal(false);
vi.mock('../../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: ({ operationId }: { operationId?: string }) => ({
        status: operationId === 'done' || (operationId === 'late' && isOver.value) ? DONE : null,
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
    LedgerIcon: () => <span />,
    VaultIcon: () => <span />,
    HelpCircleIcon: () => <span />,
    AccountsIcon: () => <span />,
}));

vi.mock('../../../lib/transaction-signing-ready', () => ({
    isSoftwareSigningReady: (...args: unknown[]) => readyMock(...args),
}));

vi.mock('../../../components/SegmentedControl', () => ({
    SegmentedControl: ({ options, value, onChange }: any) => (
        <div data-testid="segmented-control">
            {options.map((o: any) => (
                <button
                    key={o.value}
                    data-testid={`segment-${o.value}`}
                    onClick={() => onChange(o.value)}
                    data-active={o.value === value}
                >
                    {o.label}
                </button>
            ))}
        </div>
    ),
}));

vi.mock('../../../components/BalanceAlertSheet', () => ({
    BalanceAlertSheet: () => null,
}));

vi.mock('../../components/SignatoryPicker', () => ({
    SignatoryPicker: ({ selected, onSelect, multisigAccount }: any) => (
        <div data-testid="signatory-picker" data-multisig={multisigAccount?.address} data-selected={selected}>
            <button data-testid="select-signatory" onClick={() => onSelect(ADDR_REGULAR)}>
                Select Signatory
            </button>
        </div>
    ),
}));

vi.mock('../../../../shared/vault-settings', () => ({
    isVaultV7Enabled: vi.fn(async () => false),
    setVaultV7Enabled: vi.fn(async () => undefined),
}));

const ADDR_REGULAR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_MULTISIG = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_PURE = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';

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

const regularAccount = makeAccount(ADDR_REGULAR, 'Regular');
const multisigAccount = makeAccount(ADDR_MULTISIG, 'MyMultisig', {
    kind: KIND.multisig,
    threshold: 2,
    signatories: [ADDR_REGULAR, '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty'],
});
const pureProxyAccount = makeAccount(ADDR_PURE, 'Existing Pure', { kind: KIND.pure_proxy });

function makeStateWithAttachablePureProxy(): PopupState {
    return {
        ...makeState([regularAccount, multisigAccount, pureProxyAccount]),
        proxyRelationships: [
            {
                id: 'pure-controller',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_REGULAR,
                realAddress: ADDR_PURE,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2024-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ],
        pureProxyMetas: [
            {
                address: ADDR_PURE,
                spawner: ADDR_REGULAR,
                proxyType: 'Any',
                spawnerIndex: 0,
                creationHeight: 1,
                creationExtrinsicIndex: 0,
            },
        ],
    };
}

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    sendMessageMock.mockReset();
    readyMock.mockReturnValue(false);
    popMock.mockReset();
    swapMock.mockReset();
    pushMock.mockReset();
    switchTabMock.mockReset();
    pureProxySetupMultisigAddress.value = '';
    pureProxySetupPrefill.value = null;
    selectedAddress.value = null;
    sendMessageMock.mockImplementation(async (action: string) => {
        if (action === 'get_account_balances') return {};
        if (action === 'estimate_pure_proxy_setup_fee' || action === 'estimate_attach_pure_proxy_fee') {
            return { estimatedFeeRao: '1000000', depositRao: '0', transferDepositRao: '0' };
        }
        return {};
    });
});

afterEach(cleanup);

describe('PureProxyCreate — delegate picker', () => {
    it('multisig appears in delegate picker', () => {
        walletState.value = makeState([regularAccount, multisigAccount]);
        render(<PureProxyCreate />);

        fireEvent.click(screen.getByText('Select delegate account...'));

        expect(screen.getByTestId('bottom-sheet')).toBeDefined();
        expect(screen.getByTestId(`account-item-${ADDR_MULTISIG}`)).toBeDefined();
        expect(screen.getByTestId(`account-item-${ADDR_REGULAR}`)).toBeDefined();
    });
});

describe('PureProxyCreate — multisig inline form', () => {
    it('uses the immediate-close Pure Proxy choice as an action button', async () => {
        walletState.value = makeStateWithAttachablePureProxy();
        render(<PureProxyCreate />);

        fireEvent.click(screen.getByText('Select delegate account...'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_MULTISIG}`));
        await waitFor(() => expect(screen.getByTestId('signatory-picker')).toBeDefined());
        fireEvent.click(screen.getByTestId('select-signatory'));
        await waitFor(() => expect(screen.getByTestId('segmented-control')).toBeDefined());
        fireEvent.click(screen.getByTestId('segment-existing'));
        fireEvent.click(screen.getByText('Select Pure Proxy...'));

        const option = screen.getByText('Existing Pure').closest('button')!;
        expect(option.getAttribute('role')).toBe('button');
        expect(option.getAttribute('aria-pressed')).toBe('false');
        expect(screen.queryByRole('radiogroup')).toBeNull();

        fireEvent.click(option);
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
        expect(screen.getByText('Existing Pure')).toBeDefined();
    });

    it('shows signatory picker when multisig is delegate', async () => {
        walletState.value = makeState([regularAccount, multisigAccount]);
        render(<PureProxyCreate />);

        fireEvent.click(screen.getByText('Select delegate account...'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_MULTISIG}`));

        await waitFor(() => {
            expect(screen.getByTestId('signatory-picker')).toBeDefined();
        });
        expect(screen.queryByText('Sign & Create')).toBeNull();
        expect(screen.queryByText('Continue')).toBeNull();
    });

    it('hides non-multisig form elements when multisig is delegate', async () => {
        walletState.value = makeState([regularAccount, multisigAccount]);
        render(<PureProxyCreate />);

        fireEvent.click(screen.getByText('Select delegate account...'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_MULTISIG}`));

        await waitFor(() => {
            expect(screen.queryByTestId('checkbox')).toBeNull();
        });
    });

    it('shows multisig submit button after selecting signatory', async () => {
        walletState.value = makeState([regularAccount, multisigAccount]);
        render(<PureProxyCreate />);

        fireEvent.click(screen.getByText('Select delegate account...'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_MULTISIG}`));

        await waitFor(() => {
            expect(screen.getByTestId('signatory-picker')).toBeDefined();
        });

        const buttons = screen.getAllByTestId('ui-button');
        const msButton = buttons.find((b) => b.textContent?.includes('Create & Transfer Ownership'));
        expect(msButton).toBeDefined();
    });
});

describe('PureProxyCreate — a choice made again', () => {
    it.each([
        ['signatory', 'select-signatory'],
        ['mode', 'segment-create'],
    ])('keeps the fee when the %s is the one already chosen', async (_, choice) => {
        walletState.value = makeState([regularAccount, multisigAccount]);
        render(<PureProxyCreate />);
        fireEvent.click(screen.getByText('Select delegate account...'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_MULTISIG}`));
        fireEvent.click(await screen.findByTestId('select-signatory'));
        const isPriced = () => screen.queryByTestId('fee-breakdown') !== null;
        await waitFor(() => expect(isPriced()).toBe(true));
        await act(async () => void fireEvent.click(screen.getByTestId(choice)));
        expect(isPriced()).toBe(true);
    });
});

describe('PureProxyCreate — lockedDelegate via signal', () => {
    it('locks delegate when pureProxySetupMultisigAddress is set', async () => {
        walletState.value = makeState([regularAccount, multisigAccount]);
        pureProxySetupMultisigAddress.value = ADDR_MULTISIG;
        pureProxySetupPrefill.value = { mode: 'create' };

        render(<PureProxyCreate />);

        await waitFor(() => {
            expect(screen.getByTestId('signatory-picker')).toBeDefined();
        });

        expect(screen.getByText('Multisig')).toBeDefined();
        expect(pureProxySetupMultisigAddress.value).toBe(ADDR_MULTISIG);
        expect(pureProxySetupPrefill.value).toBeNull();
    });

    it('preserves multisig address signal and clears prefill on mount', () => {
        walletState.value = makeState([regularAccount, multisigAccount]);
        pureProxySetupMultisigAddress.value = ADDR_MULTISIG;
        pureProxySetupPrefill.value = { mode: 'existing', delay: '5' };

        render(<PureProxyCreate />);

        expect(pureProxySetupMultisigAddress.value).toBe(ADDR_MULTISIG);
        expect(pureProxySetupPrefill.value).toBeNull();
    });
});

describe('PureProxyCreate — auto-select signatory', () => {
    it('auto-selects active account as signatory when it is a signatory of the multisig', async () => {
        walletState.value = makeState([regularAccount, multisigAccount]);
        selectedAddress.value = ADDR_REGULAR;
        pureProxySetupMultisigAddress.value = ADDR_MULTISIG;
        pureProxySetupPrefill.value = { mode: 'create' };

        render(<PureProxyCreate />);

        await waitFor(() => {
            const picker = screen.getByTestId('signatory-picker');
            expect(picker.getAttribute('data-selected')).toBe(ADDR_REGULAR);
        });
    });
});

describe('PureProxyCreate — locked SegmentedControl', () => {
    it('hides mode SegmentedControl when lockedDelegate is true', async () => {
        walletState.value = makeState([regularAccount, multisigAccount]);
        selectedAddress.value = ADDR_REGULAR;
        pureProxySetupMultisigAddress.value = ADDR_MULTISIG;
        pureProxySetupPrefill.value = { mode: 'create' };

        render(<PureProxyCreate />);

        await waitFor(() => {
            expect(screen.getByTestId('signatory-picker')).toBeDefined();
        });

        expect(screen.queryByTestId('segmented-control')).toBeNull();
    });

    it('shows mode SegmentedControl when delegate is selected manually', async () => {
        walletState.value = makeState([regularAccount, multisigAccount]);
        render(<PureProxyCreate />);

        fireEvent.click(screen.getByText('Select delegate account...'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_MULTISIG}`));

        await waitFor(() => {
            expect(screen.getByTestId('signatory-picker')).toBeDefined();
        });

        fireEvent.click(screen.getByTestId('select-signatory'));

        await waitFor(() => {
            expect(screen.getByTestId('segmented-control')).toBeDefined();
        });
    });
});

describe('PureProxyCreate — result', () => {
    it.each([
        ['leads on', false],
        ['leads nowhere once its screen is left', true],
    ])('%s when it is done', async (_, isLeft) => {
        walletState.value = makeState([regularAccount]);
        readyMock.mockReturnValue(true);
        let endRead!: () => void;
        const read = new Promise<void>((resolve) => (endRead = resolve));
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'estimate_pure_proxy_fee') return { estimatedFeeRao: '100', depositRao: '200' };
            if (action === 'create_pure_proxy_onchain') return { operationId: 'done' };
            if (action === 'get_state') await read;
            return action === 'get_account_balances' ? {} : walletState.value;
        });
        render(<PureProxyCreate />);
        fireEvent.click(screen.getByText('Select delegate account...'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_REGULAR}`));
        await waitFor(() => expect(screen.getByTestId('fee-breakdown').textContent).toContain('200'));
        fireEvent.click(screen.getByTestId('auth-confirm'));
        fireEvent.click(await screen.findByText('Done'));
        if (isLeft) cleanup();
        endRead();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(popMock).toHaveBeenCalledTimes(isLeft ? 0 : 1);
    });

    it.each([
        ['an account', 'Regular', ADDR_REGULAR, ADDR_MULTISIG, 'Any Pure Proxy for Regular'],
        ['a multisig', 'MyMultisig', ADDR_MULTISIG, ADDR_REGULAR, 'Any Pure Proxy for multisig MyMultisig'],
    ])('keeps its screen, and ends on what was sent for %s though the form has changed', async (...given) => {
        const [, label, ordered, other, told] = given;
        isOver.value = false;
        walletState.value = makeStateWithAttachablePureProxy();
        readyMock.mockReturnValue(true);
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action.startsWith('estimate_')) return { estimatedFeeRao: '100', depositRao: '200' };
            if (/^(create_pure_proxy_onchain|add_pure_proxy_to_multisig)$/.test(action)) return { operationId: 'late' };
            return action === 'get_account_balances' ? { [ADDR_REGULAR]: '1000' } : walletState.value;
        });
        render(<PureProxyCreate />);
        expect(screen.getByTestId('back')).toBeDefined();
        fireEvent.click(screen.getByText('Select delegate account...'));
        fireEvent.click(screen.getByTestId(`account-item-${ordered}`));
        await waitFor(() => expect(screen.getByTestId('fee-breakdown').textContent).toContain('200'));
        fireEvent.click(screen.getByTestId('auth-confirm'));
        await waitFor(() => expect(screen.queryByTestId('back')).toBeNull());

        if (ordered === ADDR_MULTISIG) fireEvent.click(screen.getByTestId('segment-existing'));
        fireEvent.click(screen.getByText(label).closest('button')!);
        fireEvent.click(screen.getByTestId(`account-item-${other}`));
        await act(async () => void (isOver.value = true));
        expect(screen.getByText('Pure Proxy Created')).toBeDefined();
        expect(screen.getByText(told)).toBeDefined();
        fireEvent.click(screen.getByText('Done'));
        if (ordered === ADDR_MULTISIG) expect(selectedAddress.value).toBe(ADDR_MULTISIG);
        else await waitFor(() => expect(selectedProxyDetailId.value).toBe(ADDR_PURE));
    });
});

describe('protected pure confirmation', () => {
    it('separates permanent protection from refundable deposit and submits the reviewed quote', async () => {
        const quote = {
            protected: true,
            genesisHash: DEFAULT_NETWORK.genesisHash,
            controllerAddress: ADDR_REGULAR,
            callDataHex: '0x0102',
            feeRao: '100',
            depositRao: '200',
            permanentDepositRao: '300',
        };
        walletState.value = makeState([regularAccount]);
        readyMock.mockReturnValue(true);
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'estimate_pure_proxy_fee')
                return { estimatedFeeRao: '100', depositRao: '200', pureCreationQuote: quote };
            if (action === 'create_pure_proxy_onchain') return { operationId: 'created' };
            return {};
        });
        render(<PureProxyCreate />);
        fireEvent.click(screen.getByText('Select delegate account...'));
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_REGULAR}`));
        await waitFor(() =>
            expect(screen.getByTestId('fee-breakdown').textContent).toContain('Permanent protection deposit 300'),
        );
        expect(screen.getByTestId('fee-breakdown').textContent).toContain('200');
        fireEvent.click(screen.getByTestId('auth-confirm'));
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'create_pure_proxy_onchain',
                expect.objectContaining({ pureCreationQuote: quote }),
            ),
        );
    });
});
