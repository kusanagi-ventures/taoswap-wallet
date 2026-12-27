// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';
import { i18n, initLanguage } from '../../../../i18n';
import frenchAccounts from '../../../../i18n/locales/fr/accounts.json';
import { fromBufferToBase58 } from '@polkadot-api/substrate-bindings';
import { DEFAULT_NETWORK } from '../../../../shared/constants';
import { KIND, type PopupState, type VaultAccountPublicInfo } from '../../../../shared/types';
import { formatProxyBadge } from '../../../../domain/proxy';
import {
    activeAccount,
    addProxyViaMultisig,
    killPureProxyTarget,
    newOperationCallData,
    newOperationPrefilledType,
    newOperationPureProxy,
    newOperationRegularProxy,
    revokeProxyViaMultisig,
    selectedAddress,
    walletState,
    withdrawPureProxyTarget,
} from '../../../lib/store';
import { currentScreen, pop, push, screenStack, switchTab } from '../../../lib/navigate';
import { isMultisigStakeTransferSelfDestination, MultisigInitiate } from '../MultisigInitiate';

const { sendMessageMock, feeBreakdownPropsMock, balanceAlertPropsMock, warningPropsMock, authPropsMock } = vi.hoisted(
    () => ({
        sendMessageMock: vi.fn(),
        feeBreakdownPropsMock: vi.fn(),
        balanceAlertPropsMock: vi.fn(),
        warningPropsMock: vi.fn(),
        authPropsMock: vi.fn(),
    }),
);

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, showBack, onBack }: { title: string; showBack?: boolean; onBack?: () => void }) => (
        <div>
            {title}
            {showBack !== false && (
                <button data-testid="header-back" onClick={onBack}>
                    Back
                </button>
            )}
        </div>
    ),
}));

vi.mock('../../../components/ui', () => ({
    Badge: ({ children }: { children: ComponentChildren }) => <span>{children}</span>,
    Button: ({
        children,
        onClick,
        disabled,
    }: {
        children: ComponentChildren;
        onClick?: () => void;
        disabled?: boolean;
    }) => (
        <button type="button" onClick={onClick} disabled={disabled}>
            {children}
        </button>
    ),
    Checkbox: ({
        checked,
        onChange,
        label,
    }: {
        checked: boolean;
        onChange: (value: boolean) => void;
        label: string;
    }) => (
        <label>
            <input type="checkbox" checked={checked} onChange={() => onChange(!checked)} />
            {label}
        </label>
    ),
    CopyButton: () => null,
    Identicon: () => null,
    Input: ({ value, onInput, label }: { value: string; onInput: (event: Event) => void; label?: string }) => (
        <input data-testid="value-input" aria-label={label} value={value} onInput={onInput} />
    ),
    Tooltip: ({ children }: { children: ComponentChildren }) => <span>{children}</span>,
}));

vi.mock('../../../components/AddressField', () => ({
    AddressField: ({ value, onInput, label, children }: any) => (
        <label>
            {label}
            <input
                data-testid="address-input"
                aria-label={label}
                value={value}
                onInput={(event) => onInput(event.currentTarget.value)}
            />
            {children}
        </label>
    ),
}));

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children }: { open: boolean; children: ComponentChildren }) =>
        open ? <div data-testid="bottom-sheet">{children}</div> : null,
}));

vi.mock('../../../components/FeeBreakdown', () => ({
    DepositLabel: ({ text }: { text: string }) => <span>{text}</span>,
    FeeBreakdown: (props: any) => {
        feeBreakdownPropsMock(props);
        return (
            <div data-testid="fee-breakdown">
                {props.items.map((item: any, index: number) => (
                    <span
                        key={index}
                        data-testid={`fee-item-${index}`}
                        data-amount={item.amountRao}
                        data-excluded={String(Boolean(item.excludeFromTotal))}
                    />
                ))}
            </div>
        );
    },
    InfoLabel: ({ text }: { text: string }) => <span>{text}</span>,
}));

vi.mock('../../../components/AuthConfirm', () => ({
    AuthConfirm: (props: any) => {
        authPropsMock(props);
        return (
            <div data-testid="auth-confirm" data-disabled={String(Boolean(props.disabled))}>
                <button
                    data-testid="auth-password"
                    disabled={props.disabled}
                    onClick={() => props.onAuth({ password: 'pw' })}
                >
                    Password
                </button>
                <button
                    data-testid="auth-passkey"
                    disabled={props.disabled}
                    onClick={() => props.onAuth({ passkeyPrfOutput: 'prf' })}
                >
                    Passkey
                </button>
                <button data-testid="auth-force" onClick={() => props.onAuth({ password: 'pw' })}>
                    Force
                </button>
            </div>
        );
    },
}));

vi.mock('../../../components/BalanceAlertSheet', () => ({
    BalanceAlertSheet: (props: any) => {
        balanceAlertPropsMock(props);
        return props.open ? (
            <div data-testid="balance-alert" data-balance={props.balanceRao ?? 'unavailable'}>
                {props.accountLabel}
            </div>
        ) : null;
    },
}));

vi.mock('../../../components/WarningCallout', () => ({
    WarningCallout: (props: any) => {
        warningPropsMock(props);
        return <div data-testid="funding-warning">{props.messages?.join('|')}</div>;
    },
}));

vi.mock('../../components/SignatoryPicker', () => ({
    SignatoryPicker: ({ selected }: { selected: string | null }) => (
        <div data-testid="signatory-picker" data-selected={selected ?? ''} />
    ),
}));

const { operationState } = vi.hoisted(() => ({ operationState: { done: false } }));
const failure = signal<{ phase: 'error'; error: string } | null>(null);
vi.mock('../../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: ({ operationId }: { operationId?: string }) => ({
        status: operationState.done ? { phase: 'done', txHash: '0xtx' } : operationId ? failure.value : null,
        countdownSec: 0,
    }),
}));

vi.mock('../../../lib/useQrSigningFlow', () => ({
    useQrSigningFlow: () => ({
        showQrFlow: false,
        uosPayloadHex: null,
        dismissQrFlow: vi.fn(),
        regeneratePayload: vi.fn(),
    }),
}));

const { decodeState } = vi.hoisted(() => ({ decodeState: { data: null as unknown } }));
const sweptRests = vi.hoisted(() => ({ rests: [] as object[] }));
const held = vi.hoisted(() => ({ stakes: {} as Record<string, object[]> }));
const REST = 'What stays (0.3 Alpha) is worth under 0.02 TAO, so the network unstakes it too.';

vi.mock('../../../lib/useDecodeCallData', () => ({
    useDecodeCallData: () => ({ data: decodeState.data, loading: false, error: null }),
}));

/** A sale of 1.23456789 alpha moves the price twice as far as one of 1. */
const QUOTED_LIMITS: Record<string, string> = { '1': '4960000', '.8': '4960000', '1.23456789': '4920000' };
vi.mock('../stake/useStakingQuote', () => ({
    useStakingQuote: ({ amountStr, slippagePercent }: { amountStr: string; slippagePercent: number }) => ({
        limitPriceRao: slippagePercent > 10 ? '5e+34' : (QUOTED_LIMITS[amountStr] ?? null),
    }),
}));

vi.mock('../stake/StakingSlippageControl', () => ({
    StakingSlippageControl: ({ onSlippageChange }: { onSlippageChange: (setting: object) => void }) =>
        [0.05, 2, 1e30].map((percent) => (
            <button key={percent} onClick={() => onSlippageChange({ mode: 'percent', percent })}>
                {`tolerance ${percent}`}
            </button>
        )),
}));
vi.mock('../../../components/TxProgressInline', () => ({ TxProgressInline: () => null }));
vi.mock('../../../components/DeviceErrorSheet', () => ({
    DeviceErrorSheet: ({ error, onDismiss }: { error: string; onDismiss: () => void }) =>
        error ? <button onClick={onDismiss}>{error}</button> : null,
}));
vi.mock('../../../components/QrSigningFlow', () => ({ QrSigningFlow: () => null }));
vi.mock('../../../components/ErrorSheet', () => ({ ErrorSheet: () => null }));
vi.mock('../../../components/InnerCallsSheet', () => ({
    InnerCallsSheet: () => <div data-testid="inner-calls-sheet" />,
}));
vi.mock('../../../components/CallSummary', () => ({
    CallSummary: ({ presentation }: { presentation?: string }) => (
        <div data-testid="call-summary" data-presentation={presentation ?? 'default'} />
    ),
}));
vi.mock('../../../components/OperationResultScreen', () => ({
    OperationResultScreen: ({ primaryAction }: { primaryAction: { label: string; onClick: () => void } }) => (
        <button data-testid="result-action" onClick={primaryAction.onClick}>
            {primaryAction.label}
        </button>
    ),
}));
vi.mock('../../../components/BalanceSpinner', () => ({ BalanceSpinner: () => <span>...</span> }));
vi.mock('../../../components/icons', () => ({
    HelpCircleIcon: () => null,
    ChevronDownIcon: () => null,
    WarningTriangleIcon: () => null,
    LedgerIcon: () => null,
    VaultIcon: () => null,
}));

const SIGNATORY = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const OTHER_SIGNATORY = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const MULTISIG = fromBufferToBase58(42)(new Uint8Array(32).fill(9));
const RECIPIENT = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const PROXY = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';

interface FeePreview {
    estimatedFeeRao: string;
    operationalFreeBalanceRao?: string;
    multisigFreeBalanceRao?: string;
    signatoryFreeBalanceRao?: string;
    operationalAddress?: string;
    multisigDepositRao?: string;
    announcementDepositRao?: string;
    depositRao?: string;
    depositRefundRao?: string;
}

function signerAccount(kind: 'software' | 'ledger' | 'qr_signer'): VaultAccountPublicInfo {
    return {
        id: 'signatory',
        label: 'Signer',
        address: SIGNATORY,
        createdAt: '2026-01-01T00:00:00.000Z',
        signer: { kind } as never,
    };
}

function makeState(threshold: number, kind: 'software' | 'ledger' | 'qr_signer', delayedProxy = false): PopupState {
    const accounts: VaultAccountPublicInfo[] = [
        signerAccount(kind),
        {
            id: 'multisig',
            label: 'Treasury',
            address: MULTISIG,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.multisig, threshold, signatories: [SIGNATORY, OTHER_SIGNATORY] },
        },
    ];
    if (delayedProxy) {
        accounts.push({
            id: 'proxy',
            label: 'Delayed Proxy',
            address: PROXY,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.pure_proxy },
        });
    }
    return {
        hasVault: true,
        isLocked: false,
        accounts,
        network: { ...DEFAULT_NETWORK },
        autoLockMinutes: 15,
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
        proxyRelationships: delayedProxy
            ? [
                  {
                      id: 'rel-1',
                      kind: KIND.pure_proxy,
                      delegateAddress: MULTISIG,
                      realAddress: PROXY,
                      proxyType: 'Any',
                      delay: 5,
                      createdAt: '2026-01-01T00:00:00.000Z',
                      realPaysFee: false,
                  },
              ]
            : [],
        pendingAnnouncements: [],
        pureProxyMetas: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: { slippagePercent: 0.5, allowPartial: false } as never,
        minStakeRao: null,
    };
}

function setPreview(preview: FeePreview): void {
    sendMessageMock.mockImplementation(async (action: string, payload: { address: string }) => {
        if (action === 'get_stake_positions') return { positions: held.stakes[payload.address] ?? [] };
        if (action === 'get_account_balances') {
            return preview.multisigFreeBalanceRao === undefined ? {} : { [MULTISIG]: preview.multisigFreeBalanceRao };
        }
        if (action === 'get_alpha_prices') return { prices: { '1': 0.005 } };
        if (action === 'estimate_multisig_fee') return preview;
        if (action === 'start_multisig_operation') return { operationId: 'operation-1' };
        if (action === 'get_swept_rests') return sweptRests.rests;
        return {};
    });
}

interface FormOptions {
    threshold?: number;
    kind?: 'software' | 'ledger' | 'qr_signer';
    preview: FeePreview;
    operation?: 'transfer' | 'stake' | 'unstake' | 'swapStake';
    /** Of a swap: the subnet it leaves and the one it enters. */
    subnets?: readonly [string, string];
    delayedProxy?: boolean;
    unstakeAll?: boolean;
    amount?: string;
}

async function fillForm({
    threshold = 2,
    kind = 'software',
    preview,
    operation = 'transfer',
    subnets = ['1', '0'],
    delayedProxy = false,
    unstakeAll = false,
    amount = '1',
}: FormOptions) {
    walletState.value = makeState(threshold, kind, delayedProxy);
    selectedAddress.value = MULTISIG;
    setPreview(threshold > 1 ? { multisigDepositRao: '20', ...preview } : preview);
    if (delayedProxy) newOperationPureProxy.value = PROXY;

    render(<MultisigInitiate />);
    await waitFor(() => expect(activeAccount.value?.address).toBe(MULTISIG));
    await waitFor(() => expect(screen.getByTestId('signatory-picker').dataset.selected).toBe(SIGNATORY));

    if (operation !== 'transfer') {
        fireEvent.click(screen.getByText('Transfer'));
        fireEvent.click(screen.getByText({ stake: 'Stake', unstake: 'Unstake', swapStake: 'Swap Stake' }[operation]));
    }

    if (operation === 'transfer') {
        fireEvent.input(screen.getByTestId('address-input'), { target: { value: RECIPIENT } });
        fireEvent.input(screen.getByTestId('value-input'), { target: { value: amount } });
    } else if (operation === 'swapStake') {
        for (const field of screen.getAllByTestId('address-input')) {
            fireEvent.input(field, { target: { value: RECIPIENT } });
        }
        [...subnets, amount].forEach((value, index) => {
            fireEvent.input(screen.getAllByTestId('value-input')[index], { target: { value } });
        });
    } else {
        fireEvent.input(screen.getByTestId('address-input'), { target: { value: RECIPIENT } });
        const inputs = screen.getAllByTestId('value-input');
        fireEvent.input(inputs[0], { target: { value: '1' } });
        fireEvent.input(inputs[1], { target: { value: amount } });
        if (unstakeAll) fireEvent.click(screen.getByLabelText('Unstake all'));
    }

    return screen.getByText('Continue').closest('button')!;
}

async function renderConfirm(options: FormOptions) {
    const continueButton = await fillForm(options);
    await waitFor(() => expect(continueButton.disabled).toBe(false));
    fireEvent.click(continueButton);
    await waitFor(() => expect(screen.getByText('Confirm Multisig Operation')).toBeDefined());
}

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    vi.clearAllMocks();
    decodeState.data = null;
    sweptRests.rests = [];
    held.stakes = {};
    operationState.done = false;
    switchTab('home');
    selectedAddress.value = null;
    killPureProxyTarget.value = null;
    failure.value = null;
    withdrawPureProxyTarget.value = null;
    newOperationPureProxy.value = null;
    newOperationRegularProxy.value = null;
    addProxyViaMultisig.value = null;
    revokeProxyViaMultisig.value = null;
    newOperationPrefilledType.value = null;
});

afterEach(cleanup);

describe('MultisigInitiate preliminary funding', () => {
    it('uses immediate-close operation choices as actions outside a radio group', async () => {
        walletState.value = makeState(2, 'software', false);
        selectedAddress.value = MULTISIG;
        setPreview({
            estimatedFeeRao: '10',
            operationalFreeBalanceRao: '100',
            multisigFreeBalanceRao: '100',
            signatoryFreeBalanceRao: '100',
        });

        render(<MultisigInitiate />);
        await waitFor(() => expect(activeAccount.value?.address).toBe(MULTISIG));
        fireEvent.click(screen.getByText('Send TAO to another address').closest('button')!);

        const sheet = screen.getByTestId('bottom-sheet');
        const transfer = within(sheet).getByText('Send TAO to another address').closest('button')!;
        const stake = within(sheet).getByText('Delegate TAO to a hotkey on a subnet').closest('button')!;
        expect(transfer.getAttribute('role')).toBe('button');
        expect(transfer.getAttribute('aria-pressed')).toBe('true');
        expect(stake.getAttribute('role')).toBe('button');
        expect(screen.queryByRole('radiogroup')).toBeNull();

        fireEvent.click(stake);
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
        expect(screen.getByText('Delegate TAO to a hotkey on a subnet').closest('button')?.getAttribute('role')).toBe(
            null,
        );
    });

    it('uses both immediate-close proxy choice kinds as actions outside a radio group', async () => {
        const state = makeState(2, 'software', true);
        state.accounts.push({
            id: 'regular-proxy',
            label: 'Regular Proxy',
            address: RECIPIENT,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.watch_only },
        });
        state.proxyRelationships.push({
            id: 'rel-2',
            kind: KIND.proxy,
            delegateAddress: MULTISIG,
            realAddress: RECIPIENT,
            proxyType: 'NonTransfer',
            delay: 0,
            createdAt: '2026-01-01T00:00:00.000Z',
            realPaysFee: false,
        });
        walletState.value = state;
        selectedAddress.value = MULTISIG;
        setPreview({
            estimatedFeeRao: '10',
            operationalFreeBalanceRao: '100',
            multisigFreeBalanceRao: '100',
            signatoryFreeBalanceRao: '100',
        });

        render(<MultisigInitiate />);
        await waitFor(() => expect(activeAccount.value?.address).toBe(MULTISIG));
        fireEvent.click(screen.getByLabelText('Execute via Proxy'));
        fireEvent.click(screen.getByText('Select Proxy...').closest('button')!);

        let sheet = screen.getByTestId('bottom-sheet');
        const pureProxy = within(sheet).getByText('Delayed Proxy').closest('button')!;
        const regularProxy = within(sheet).getByText('Regular Proxy').closest('button')!;
        expect(pureProxy.getAttribute('role')).toBe('button');
        expect(regularProxy.getAttribute('role')).toBe('button');
        expect(within(sheet).queryByRole('radiogroup')).toBeNull();

        fireEvent.click(pureProxy);
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
        fireEvent.click(screen.getByText('Delayed Proxy').closest('button')!);

        sheet = screen.getByTestId('bottom-sheet');
        fireEvent.click(within(sheet).getByText('Regular Proxy').closest('button')!);
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
        expect(screen.getByText('Regular Proxy')).toBeDefined();
    });

    it('shows every proxy the multisig may act through for the account picked', async () => {
        const state = makeState(2, 'software', true);
        state.proxyRelationships.push({
            ...state.proxyRelationships[0],
            id: 'rel-staking',
            proxyType: 'Staking',
            delay: 0,
        });
        walletState.value = state;
        selectedAddress.value = MULTISIG;
        setPreview({ estimatedFeeRao: '10' } as FeePreview);

        render(<MultisigInitiate />);
        await waitFor(() => expect(activeAccount.value?.address).toBe(MULTISIG));
        fireEvent.click(screen.getByLabelText('Execute via Proxy'));

        const picked = screen.getByText('Delayed Proxy').closest('button')!;
        expect(picked.textContent).toContain(formatProxyBadge('Any', 5));
        expect(picked.textContent).toContain(formatProxyBadge('Staking', 0));
    });

    it('names its operations in the language of the wallet', async () => {
        walletState.value = makeState(2, 'software');
        selectedAddress.value = MULTISIG;
        i18n.addResourceBundle('fr', 'accounts', frenchAccounts);
        await i18n.changeLanguage('fr');
        try {
            render(<MultisigInitiate />);
            await waitFor(() => expect(activeAccount.value?.address).toBe(MULTISIG));
            fireEvent.click(screen.getByText('Envoyer des TAO à une autre adresse').closest('button')!);
            const sheet = screen.getByTestId('bottom-sheet').textContent!;
            expect(sheet).toContain('Échanger du stake');
            for (const english of ['Transfer Stake', 'Swap Stake', 'Send ', 'Delegate ', 'Execute a '])
                expect(sheet).not.toContain(english);
        } finally {
            await i18n.changeLanguage('en');
        }
    });

    it('opens on the call that another screen proposes, once', async () => {
        walletState.value = makeState(2, 'software');
        selectedAddress.value = MULTISIG;
        newOperationPrefilledType.value = 'raw';
        newOperationCallData.value = '0x0794ab';

        const { unmount } = render(<MultisigInitiate />);
        await waitFor(() => expect(screen.getByDisplayValue('0x0794ab')).toBeDefined());
        unmount();
        render(<MultisigInitiate />);
        await waitFor(() => expect(activeAccount.value?.address).toBe(MULTISIG));
        expect(screen.queryByDisplayValue('0x0794ab')).toBeNull();
    });

    it('requires an exact amount and rejects a canonical self destination for stake transfer', async () => {
        walletState.value = makeState(2, 'software', false);
        selectedAddress.value = MULTISIG;
        newOperationPrefilledType.value = 'transferStake';
        setPreview({
            estimatedFeeRao: '10',
            operationalFreeBalanceRao: '100',
            multisigFreeBalanceRao: '100',
            signatoryFreeBalanceRao: '100',
        });

        render(<MultisigInitiate />);
        await waitFor(() => expect(activeAccount.value?.address).toBe(MULTISIG));
        await waitFor(() => expect(screen.getByText('Destination Coldkey')).toBeDefined());

        expect(screen.queryByText('Transfer all stake')).toBeNull();
        const canonicalKey = new Uint8Array(32).fill(7);
        expect(
            isMultisigStakeTransferSelfDestination(
                fromBufferToBase58(43)(canonicalKey),
                fromBufferToBase58(42)(canonicalKey),
            ),
        ).toBe(true);
    });

    it.each(['auth-password', 'auth-passkey'])(
        'warns but permits threshold-greater-than-one transfer through %s',
        async (authTestId) => {
            await renderConfirm({
                preview: {
                    estimatedFeeRao: '10',
                    operationalFreeBalanceRao: '0',
                    multisigFreeBalanceRao: '0',
                    signatoryFreeBalanceRao: '30',
                },
            });

            expect(screen.getByTestId('funding-warning')).toBeDefined();
            expect(screen.queryByTestId('balance-alert')).toBeNull();
            expect(screen.getByTestId('auth-confirm').dataset.disabled).toBe('false');
            fireEvent.click(screen.getByTestId(authTestId));
            await waitFor(() =>
                expect(sendMessageMock).toHaveBeenCalledWith('start_multisig_operation', expect.anything()),
            );
        },
    );

    it.each([
        ['ledger', 'Confirm & Sign with Ledger'],
        ['qr_signer', 'Confirm & Sign with Vault'],
    ] as const)('warns but permits threshold-greater-than-one transfer through %s', async (kind, label) => {
        await renderConfirm({
            kind,
            preview: {
                estimatedFeeRao: '10',
                operationalFreeBalanceRao: '0',
                multisigFreeBalanceRao: '0',
                signatoryFreeBalanceRao: '30',
            },
        });

        expect(screen.getByTestId('funding-warning')).toBeDefined();
        const submit = screen.getByText(label).closest('button')!;
        expect(submit.disabled).toBe(false);
        fireEvent.click(submit);
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('start_multisig_operation', expect.anything()),
        );
    });

    it.each(['software', 'ledger', 'qr_signer'] as const)(
        'blocks unavailable required future balance for %s',
        async (kind) => {
            await renderConfirm({
                kind,
                preview: {
                    estimatedFeeRao: '10',
                    multisigFreeBalanceRao: '0',
                    signatoryFreeBalanceRao: '30',
                },
            });

            expect(screen.getByTestId('balance-alert').dataset.balance).toBe('unavailable');
            if (kind === 'software') {
                expect(screen.getByTestId('auth-confirm').dataset.disabled).toBe('true');
                expect((screen.getByTestId('auth-password') as HTMLButtonElement).disabled).toBe(true);
                expect((screen.getByTestId('auth-passkey') as HTMLButtonElement).disabled).toBe(true);
                fireEvent.click(screen.getByTestId('auth-force'));
            } else {
                const label = kind === 'ledger' ? 'Confirm & Sign with Ledger' : 'Confirm & Sign with Vault';
                expect(screen.getByText(label).closest('button')!.disabled).toBe(true);
            }
            expect(sendMessageMock).not.toHaveBeenCalledWith('start_multisig_operation', expect.anything());
        },
    );

    it.each(['software', 'ledger', 'qr_signer'] as const)(
        'blocks current signatory insufficiency for %s and guards handler bypass',
        async (kind) => {
            await renderConfirm({
                kind,
                preview: {
                    estimatedFeeRao: '10',
                    operationalFreeBalanceRao: '1000000000',
                    multisigFreeBalanceRao: '0',
                    signatoryFreeBalanceRao: '29',
                },
            });

            expect(screen.getByTestId('balance-alert')).toBeDefined();
            if (kind === 'software') {
                expect(screen.getByTestId('auth-confirm').dataset.disabled).toBe('true');
                expect((screen.getByTestId('auth-password') as HTMLButtonElement).disabled).toBe(true);
                expect((screen.getByTestId('auth-passkey') as HTMLButtonElement).disabled).toBe(true);
                fireEvent.click(screen.getByTestId('auth-force'));
            } else {
                const label = kind === 'ledger' ? 'Confirm & Sign with Ledger' : 'Confirm & Sign with Vault';
                expect(screen.getByText(label).closest('button')!.disabled).toBe(true);
            }
            expect(sendMessageMock).not.toHaveBeenCalledWith('start_multisig_operation', expect.anything());
        },
    );

    it.each([
        ['transfer', '.8', '0.8 TAO'],
        ['transfer', '8.', '8 TAO'],
        ['stake', '.8', '0.8 TAO'],
        ['unstake', '.8', '0.8 Alpha'],
    ] as const)('reviews the amount it signs, not the text typed: %s of %s', async (operation, amount, reviewed) => {
        await renderConfirm({
            threshold: 2,
            operation,
            amount,
            preview: {
                estimatedFeeRao: '10',
                operationalFreeBalanceRao: '90000000000',
                multisigFreeBalanceRao: '90000000000',
                signatoryFreeBalanceRao: '90000000000',
            },
        });
        expect(screen.getByText(reviewed)).toBeDefined();
    });

    it('does not compare unstake with free TAO for threshold greater than one', async () => {
        await renderConfirm({
            operation: 'unstake',
            preview: {
                estimatedFeeRao: '10',
                operationalFreeBalanceRao: '0',
                multisigFreeBalanceRao: '0',
                signatoryFreeBalanceRao: '30',
            },
        });

        expect(screen.queryByTestId('funding-warning')).toBeNull();
        expect(screen.queryByTestId('balance-alert')).toBeNull();
        expect(screen.getByTestId('auth-confirm').dataset.disabled).toBe('false');
    });

    it.each([1, 2])(
        'reads a sale of alpha in alpha, never against the free TAO, at threshold %i',
        async (threshold) => {
            await renderConfirm({
                threshold,
                operation: 'unstake',
                preview: {
                    estimatedFeeRao: '10',
                    operationalFreeBalanceRao: '0',
                    multisigFreeBalanceRao: '0',
                    signatoryFreeBalanceRao: '30',
                },
            });

            expect(screen.queryByTestId('funding-warning')).toBeNull();
            expect(screen.queryByTestId('balance-alert')).toBeNull();
            expect(screen.getByTestId('auth-confirm').dataset.disabled).toBe('false');
            expect(screen.getByText('1 Alpha')).toBeDefined();
            expect(screen.getByText('0.00496 TAO/Alpha')).toBeDefined();
        },
    );

    it.each([
        ['multisig', false, MULTISIG],
        ['account it acts for', true, PROXY],
    ])('says what the network unstakes with a partial sale, out of the stake of the %s', async (_, proxy, address) => {
        sweptRests.rests = [{ netuid: 1, amountRao: '300000000', minimumRao: '20000000' }];
        await renderConfirm({
            operation: 'unstake',
            delayedProxy: proxy,
            preview: { estimatedFeeRao: '10', signatoryFreeBalanceRao: '30', operationalAddress: address },
        });

        await waitFor(() => expect(screen.getByText(REST)).toBeDefined());
        expect(sendMessageMock).toHaveBeenCalledWith('get_swept_rests', {
            address,
            hotkey: RECIPIENT,
            netuid: 1,
            amountRao: '1000000000',
            limitPriceRao: '4960000',
        });
    });

    it.each([
        ['multisig', false, MULTISIG],
        ['account it acts for', true, PROXY],
    ])('holds the sale of a whole stake of the %s to the price it leaves', async (_, proxy, address) => {
        held.stakes = {
            [address]: [
                { netuid: 2, hotkey: RECIPIENT, alphaAmountRao: '1000000000' },
                { netuid: 1, hotkey: SIGNATORY, alphaAmountRao: '1000000000' },
                { netuid: 1, hotkey: RECIPIENT, alphaAmountRao: '1234567890' },
            ],
        };
        await renderConfirm({
            operation: 'unstake',
            unstakeAll: true,
            delayedProxy: proxy,
            preview: { estimatedFeeRao: '10', signatoryFreeBalanceRao: '30', operationalAddress: address },
        });

        await waitFor(() => expect(screen.getByText('0.00492 TAO/Alpha')).toBeDefined());
        fireEvent.click(screen.getByTestId('auth-password'));
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_multisig_operation',
                expect.objectContaining({
                    params: expect.objectContaining({ unstakeAll: true, limitPrice: '4920000' }),
                }),
            ),
        );
    });

    it('holds the sale of a whole stake it cannot read to the price of now', async () => {
        await renderConfirm({
            operation: 'unstake',
            unstakeAll: true,
            preview: { estimatedFeeRao: '10', signatoryFreeBalanceRao: '30' },
        });
        expect(screen.getByText('0.004995 TAO/Alpha')).toBeDefined();
    });

    it('reads a stake in TAO', async () => {
        await renderConfirm({
            operation: 'stake',
            preview: {
                estimatedFeeRao: '10',
                operationalFreeBalanceRao: '1000000000',
                multisigFreeBalanceRao: '0',
                signatoryFreeBalanceRao: '30',
            },
        });

        expect(screen.getByText('1 TAO')).toBeDefined();
        expect(screen.getByText('0.00496 TAO/Alpha')).toBeDefined();
    });

    // The call holds the inverse of the price of a swap out of root, the form its quote.
    it.each([
        [['0', '9'], '1 TAO', '0.00496 TAO/Alpha'],
        [['9', '0'], '1 Alpha', '0.00496 TAO/Alpha'],
        [['7', '9'], '1 Alpha', '0.00496 Alpha/Alpha'],
    ] as const)('names the limit of a swap from SN%s in the unit it is quoted in', async (subnets, sold, limit) => {
        await renderConfirm({
            operation: 'swapStake',
            subnets,
            preview: { estimatedFeeRao: '10', operationalFreeBalanceRao: '0', signatoryFreeBalanceRao: '30' },
        });

        expect(screen.getByText(sold)).toBeDefined();
        expect(screen.getByText(limit)).toBeDefined();
    });

    it('goes no further with a tolerance out of its range, and says the range', async () => {
        const continueButton = await fillForm({ operation: 'stake', preview: { estimatedFeeRao: '10' } });
        await waitFor(() => expect(continueButton.disabled).toBe(false));
        fireEvent.click(screen.getByText('0.1% slippage · partial off'));
        fireEvent.click(screen.getByText('tolerance 0.05'));
        expect(continueButton.disabled).toBe(true);
        expect(screen.getByText('From 0.1 to 10%. · partial off')).toBeDefined();
        fireEvent.click(screen.getByText('tolerance 2'));
        expect(continueButton.disabled).toBe(false);
        expect(screen.getByText('2% slippage · partial off')).toBeDefined();
    });

    it.each(['stake', 'unstake'] as const)('stays up with a tolerance past any price: %s', async (operation) => {
        const preview = { estimatedFeeRao: '10', signatoryFreeBalanceRao: '30' };
        const continueButton = await fillForm({ operation, unstakeAll: operation === 'unstake', preview });
        await waitFor(() => expect(continueButton.disabled).toBe(false));
        fireEvent.click(screen.getByText(/^0\.1% slippage/));
        fireEvent.click(screen.getByText('tolerance 1e+30'));
        expect(screen.getByText(/^From 0\.1 to 10%\./)).toBeDefined();
        expect(screen.getByText<HTMLButtonElement>('Continue').disabled).toBe(true);
    });

    it('keeps threshold-one transfer insufficiency blocking', async () => {
        await renderConfirm({
            threshold: 1,
            preview: {
                estimatedFeeRao: '10',
                operationalFreeBalanceRao: '0',
                multisigFreeBalanceRao: '0',
                signatoryFreeBalanceRao: '10',
            },
        });

        expect(screen.queryByTestId('funding-warning')).toBeNull();
        expect(screen.getByTestId('balance-alert')).toBeDefined();
        expect(screen.getByTestId('auth-confirm').dataset.disabled).toBe('true');
    });

    it('shows an underfunded future announcement as a warning and excludes it from current total', async () => {
        await renderConfirm({
            delayedProxy: true,
            preview: {
                estimatedFeeRao: '10',
                operationalFreeBalanceRao: '1000000000',
                operationalAddress: PROXY,
                multisigFreeBalanceRao: '0',
                signatoryFreeBalanceRao: '30',
                announcementDepositRao: '50',
            },
        });

        expect(screen.getByTestId('funding-warning')).toBeDefined();
        expect(screen.queryByTestId('balance-alert')).toBeNull();
        const announcementItem = feeBreakdownPropsMock.mock.calls.at(-1)![0].items.at(-1);
        expect(announcementItem.amountRao).toBe('50');
        expect(announcementItem.excludeFromTotal).toBe(true);
        expect(screen.getByTestId('auth-confirm').dataset.disabled).toBe('false');
    });
});

describe('MultisigInitiate route', () => {
    const [PREFILLED, PICKED] = ['Delayed Proxy', 'Other Proxy'];
    const preview = { estimatedFeeRao: '10', operationalFreeBalanceRao: '100', signatoryFreeBalanceRao: '100' };
    /** What the worker sends at each change: every object is a new one. */
    const renews = (edit: (state: PopupState) => void = () => undefined) =>
        act(async () => {
            const state = structuredClone(walletState.value);
            edit(state);
            walletState.value = state;
        });
    const starts = async () => {
        await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>('auth-password').disabled).toBe(false));
        fireEvent.click(screen.getByTestId('auth-password'));
        await waitFor(() =>
            expect(sendMessageMock.mock.calls.some(([a]) => a === 'start_multisig_operation')).toBe(true),
        );
        return sendMessageMock.mock.calls.find(([action]) => action === 'start_multisig_operation')![1].viaPureProxy;
    };
    /** A stake proposed from the first proxy, for which the second one is picked, or none. */
    const open = async (pick: 'other' | 'none') => {
        const submit = await fillForm({ operation: 'stake', delayedProxy: true, preview });
        await renews((state) => {
            state.accounts.push({ ...state.accounts.at(-1)!, id: 'other', label: PICKED, address: OTHER_SIGNATORY });
            const [first] = state.proxyRelationships;
            state.proxyRelationships.push({ ...first, id: 'rel-2', realAddress: OTHER_SIGNATORY, delay: 0 });
        });
        if (pick === 'none') fireEvent.click(screen.getByLabelText('Execute via Proxy'));
        else {
            fireEvent.click(screen.getByText(PREFILLED).closest('button')!);
            fireEvent.click(within(screen.getByTestId('bottom-sheet')).getByText(PICKED).closest('button')!);
        }
        fireEvent.click(submit);
        await waitFor(() => expect(screen.getByText('Confirm Multisig Operation')).toBeDefined());
    };

    it.each([
        ['other', OTHER_SIGNATORY],
        ['none', undefined],
    ] as const)('stays the one that was picked, whatever the wallet sends: %s', async (pick, address) => {
        await open(pick);
        await renews();
        expect(screen.queryByText(PREFILLED)).toBeNull();
        expect(screen.getByTestId('header-back')).toBeDefined();
        expect(await starts()).toBe(address);
        expect(screen.queryByTestId('header-back')).toBeNull();
    });

    it.each([0, 1])('asks for another once it is gone, %i left, and none is taken in its place', async (left) => {
        await open('other');
        await renews((state) => {
            state.proxyRelationships.length = left;
        });
        await waitFor(() => expect(screen.queryByText('Confirm Multisig Operation')).toBeNull());
        // A key that answers as the review goes.
        await act(async () => authPropsMock.mock.lastCall![0].onAuth({ passkeyPrfOutput: 'prf' }));
        expect(sendMessageMock.mock.calls.some(([action]) => action === 'start_multisig_operation')).toBe(false);
        expect(screen.getByText('Select Proxy...')).toBeDefined();
        expect(screen.getByText('Continue').closest('button')!.disabled).toBe(true);
        fireEvent.click(screen.getByLabelText('Execute via Proxy'));
        await waitFor(() => expect(screen.getByText('Continue').closest('button')!.disabled).toBe(false));
    });

    it('holds its review while it is under way, though it is gone, and until its error is read', async () => {
        await open('other');
        await starts();
        await renews((state) => {
            state.proxyRelationships.length = 0;
        });
        expect(screen.getByText('Confirm Multisig Operation')).toBeDefined();
        await act(async () => void (failure.value = { phase: 'error', error: 'Refused' }));
        expect(screen.getByText('Confirm Multisig Operation')).toBeDefined();
        fireEvent.click(screen.getByText('Refused'));
        expect(await screen.findByText('Select Proxy...')).toBeDefined();
    });

    it('sends nothing of a review that changed under the warning it waited for', async () => {
        const pureProxyMetas = [
            {
                address: PROXY,
                spawner: MULTISIG,
                proxyType: 'Any',
                spawnerIndex: 0,
                creationHeight: 1,
                creationExtrinsicIndex: 0,
            },
        ];
        walletState.value = { ...makeState(2, 'software', true), pureProxyMetas };
        selectedAddress.value = MULTISIG;
        killPureProxyTarget.value = walletState.value.accounts.at(-1)!;
        setPreview({ multisigDepositRao: '20', ...preview });
        const answer = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload: object) =>
            action === 'get_destroyed_holdings'
                ? [{ address: PROXY, taoRao: '1000000000', stakes: [], lendingPositions: 0 }]
                : answer(action, payload),
        );
        render(<MultisigInitiate />);
        await waitFor(() => expect(screen.getByTestId('signatory-picker').dataset.selected).toBe(SIGNATORY));
        fireEvent.click(screen.getByText('Continue').closest('button')!);
        await screen.findByText('Confirm Multisig Operation');
        await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>('auth-password').disabled).toBe(false));
        fireEvent.click(screen.getByTestId('auth-password'));
        const proceed = await screen.findByText('Destroy anyway');
        await renews((state) => {
            state.network.rpcEndpoint = 'wss://other.example';
        });
        fireEvent.click(proceed);
        const again = await screen.findByText('Continue');
        expect(again.closest('button')!.disabled).toBe(false);
        expect(sendMessageMock.mock.calls.some(([action]) => action === 'start_multisig_operation')).toBe(false);
    });
});

describe('MultisigInitiate proxy deposits', () => {
    const preview = {
        estimatedFeeRao: '10',
        operationalFreeBalanceRao: '1000000000',
        multisigFreeBalanceRao: '1000000000',
        signatoryFreeBalanceRao: '1000000000',
    };
    const lines = () => feeBreakdownPropsMock.mock.calls.at(-1)![0].items as Array<Record<string, unknown>>;

    it('shows what a change of proxies reserves on the multisig, outside what the signatory pays now', async () => {
        await renderConfirm({ preview: { ...preview, depositRao: '93000000' } });
        expect(lines().at(-1)).toMatchObject({ amountRao: '93000000', type: 'deposit', excludeFromTotal: true });
    });

    it('shows what it gives back', async () => {
        await renderConfirm({ preview: { ...preview, depositRefundRao: '33000000' } });
        expect(lines().at(-1)).toMatchObject({ amountRao: '33000000', type: 'refund' });
    });
});

describe('MultisigInitiate estimated fee explanation', () => {
    const preview = {
        estimatedFeeRao: '10',
        operationalFreeBalanceRao: '1000000000',
        multisigFreeBalanceRao: '1000000000',
        signatoryFreeBalanceRao: '1000000000',
    };

    it('explains that the executor pays for the operation when threshold is greater than one', async () => {
        await renderConfirm({ threshold: 2, preview });

        const feeLabel = feeBreakdownPropsMock.mock.calls.at(-1)![0].items[0].label;
        expect(feeLabel.props).toEqual({
            text: i18n.t('accounts:multisig.initiate.labelEstimatedFee'),
            tooltip: i18n.t('accounts:multisig.initiate.estimatedFeeTooltip'),
        });
    });

    it('keeps a plain fee label for a threshold-one multisig that executes immediately', async () => {
        await renderConfirm({ threshold: 1, preview });

        const feeLabel = feeBreakdownPropsMock.mock.calls.at(-1)![0].items[0].label;
        expect(feeLabel).toBe(i18n.t('accounts:multisig.initiate.labelEstimatedFee'));
    });
});

describe('MultisigInitiate raw call confirmation layout', () => {
    const RAW_CALL_HEX = '0x0500';
    const preview = {
        estimatedFeeRao: '10',
        operationalFreeBalanceRao: '1000000000',
        multisigFreeBalanceRao: '1000000000',
        signatoryFreeBalanceRao: '1000000000',
    };

    async function renderRawConfirm(decoded: unknown) {
        decodeState.data = decoded;
        walletState.value = makeState(2, 'software');
        selectedAddress.value = MULTISIG;
        setPreview(preview);

        const view = render(<MultisigInitiate />);
        await waitFor(() => expect(activeAccount.value?.address).toBe(MULTISIG));
        await waitFor(() => expect(screen.getByTestId('signatory-picker').dataset.selected).toBe(SIGNATORY));
        fireEvent.click(screen.getByText('Transfer'));
        fireEvent.click(screen.getByText('Raw'));
        fireEvent.input(screen.getByLabelText(i18n.t('accounts:multisig.initiate.labelCallDataHex')), {
            target: { value: RAW_CALL_HEX },
        });

        const continueButton = screen.getByText('Continue').closest('button')!;
        await waitFor(() => expect(continueButton.disabled).toBe(false));
        fireEvent.click(continueButton);
        await waitFor(() => expect(screen.getByText('Confirm Multisig Operation')).toBeDefined());
        return view;
    }

    it('shows the call data and a single decoded call as rows of one summary card', async () => {
        const view = await renderRawConfirm({ section: 'balances', method: 'transferKeepAlive', args: [] });

        const callSummary = screen.getByTestId('call-summary');
        expect(callSummary.dataset.presentation).toBe('data-summary');
        const card = callSummary.closest('.data-summary') as HTMLElement | null;
        expect(card).not.toBeNull();
        expect(card!.closest('.multisig-confirm')).not.toBeNull();
        expect(within(card!).getByText(RAW_CALL_HEX)).toBeDefined();
        expect(view.container.querySelector('[style*="margin-top"]')).toBeNull();
    });

    it('says what the network unstakes with a partial sale in the call', async () => {
        sweptRests.rests = [{ netuid: 1, amountRao: '300000000', minimumRao: '20000000' }];
        await renderRawConfirm({ section: 'subtensorModule', method: 'removeStake', args: [] });

        await waitFor(() => expect(screen.getByText(REST)).toBeDefined());
        expect(sendMessageMock).toHaveBeenCalledWith('get_swept_rests', {
            address: MULTISIG,
            callDataHex: RAW_CALL_HEX,
        });
    });

    it('shows nested decoded calls as a standalone sheet below the summary card', async () => {
        await renderRawConfirm({
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [{ section: 'balances', method: 'transferKeepAlive', args: [] }],
        });

        expect(screen.queryByTestId('call-summary')).toBeNull();
        expect(screen.getByTestId('inner-calls-sheet').closest('.data-summary')).toBeNull();
        expect(screen.getByText(RAW_CALL_HEX).closest('.data-summary')).not.toBeNull();
    });
});

it('retains the full rotating recipient and backend prepared quote through separate multisig confirmation', async () => {
    const recipient = `tao_${'c'.repeat(220)}`;
    const transferQuote = { recipient, callDataHex: '0xprepared', feeRao: '10' };
    walletState.value = makeState(2, 'software', false);
    selectedAddress.value = MULTISIG;
    setPreview({
        estimatedFeeRao: '10',
        multisigDepositRao: '20',
        operationalFreeBalanceRao: '2000000000',
        multisigFreeBalanceRao: '2000000000',
        signatoryFreeBalanceRao: '1000',
    });
    const base = sendMessageMock.getMockImplementation()!;
    sendMessageMock.mockImplementation(async (action: string, payload?: unknown) => {
        const result = await base(action, payload);
        return action === 'estimate_multisig_fee' ? { ...result, transferQuote } : result;
    });
    render(<MultisigInitiate />);
    await waitFor(() => expect(screen.getByTestId('signatory-picker').dataset.selected).toBe(SIGNATORY));
    fireEvent.input(screen.getByTestId('address-input'), { target: { value: recipient } });
    fireEvent.input(screen.getByTestId('value-input'), { target: { value: '1' } });
    fireEvent.click(screen.getByText('Continue').closest('button')!);
    await waitFor(() => expect(screen.getByText('Confirm Multisig Operation')).toBeDefined());
    fireEvent.click(screen.getByTestId('auth-password'));
    await waitFor(() =>
        expect(sendMessageMock).toHaveBeenCalledWith(
            'start_multisig_operation',
            expect.objectContaining({
                transferQuote,
                params: expect.objectContaining({ toAddress: recipient }),
            }),
        ),
    );
});

describe('MultisigInitiate completed navigation', () => {
    const preview = {
        estimatedFeeRao: '10',
        operationalFreeBalanceRao: '10000000000',
        multisigFreeBalanceRao: '10000000000',
        signatoryFreeBalanceRao: '10000000000',
    };

    it.each([false, true])('returns Home after completed details Back (pure proxy: %s)', async (delayedProxy) => {
        push('multisig-details');
        push('multisig-initiate');
        operationState.done = true;
        await renderConfirm({ preview, delayedProxy });
        fireEvent.click(screen.getByTestId('auth-password'));
        await waitFor(() => expect(screen.getByTestId('result-action')).toBeDefined());
        const submissions = () =>
            sendMessageMock.mock.calls.filter(([action]) => action === 'start_multisig_operation');
        expect(submissions()).toHaveLength(1);
        fireEvent.click(screen.getByTestId('result-action'));
        expect(currentScreen.value).toBe('multisig-details');
        expect(selectedAddress.value).toBe(MULTISIG);
        expect(screenStack.value).toEqual(['home', 'multisig-details']);
        pop();
        expect(currentScreen.value).toBe('home');
        expect(selectedAddress.value).toBe(MULTISIG);
        expect(submissions()).toHaveLength(1);
    });

    it('keeps confirm Back on the unfinished form and form Back on details', async () => {
        push('multisig-details');
        push('multisig-initiate');
        await renderConfirm({ preview });
        fireEvent.click(screen.getByTestId('header-back'));
        await waitFor(() => expect(screen.getByText('Continue')).toBeDefined());
        expect(screenStack.value).toEqual(['home', 'multisig-details', 'multisig-initiate']);
        fireEvent.click(screen.getByTestId('header-back'));
        expect(screenStack.value).toEqual(['home', 'multisig-details']);
        expect(sendMessageMock.mock.calls.filter(([action]) => action === 'start_multisig_operation')).toHaveLength(0);
    });
});
