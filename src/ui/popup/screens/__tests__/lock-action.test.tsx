// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage, i18n } from '../../../../i18n';
import { signal } from '@preact/signals';

beforeAll(async () => {
    await initLanguage();
});
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { KIND, type VaultAccountPublicInfo } from '../../../../shared/types';
import { DEFAULT_NETWORK, RECOMMENDED_VALIDATOR } from '../../../../shared/constants';

const ADDR = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const HOTKEY = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_main',
    label: 'Main',
    address: ADDR,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const DEV_ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_dev',
    label: 'Dev',
    address: ADDR,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.dev, name: 'alice' },
};

const activeAccountSig = signal<VaultAccountPublicInfo | null>(ACCOUNT);
const walletStateSig = signal<any>({ accounts: [ACCOUNT], network: { ...DEFAULT_NETWORK } });
const lockActionModeSig = signal<'lock' | 'move' | 'toggle-perpetual' | null>('move');
const lockNetuidPrefillSig = signal<number | null>(1);
const lockHotkeyPrefillSig = signal<string | null>(HOTKEY);
const lockPerpetualPrefillSig = signal<boolean | null>(null);

// Transaction status + device error are driven through signals so tests can
// step the operation through its real lifecycle (submit -> progress -> done/error).
const txStatusSig = signal<any>(null);
const deviceErrorSig = signal<any>(null);
const setDeviceErrorMock = vi.fn((err: unknown) => {
    deviceErrorSig.value = err;
});
const clearDeviceErrorMock = vi.fn(() => {
    deviceErrorSig.value = null;
});
const requestPortfolioRefreshMock = vi.fn();

const { sendMessageMock, popMock, validatorPickerProps, subnetPickerProps, authConfirmProps } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
    validatorPickerProps: [] as any[],
    subnetPickerProps: [] as any[],
    authConfirmProps: [] as any[],
}));

vi.mock('../../../lib/api', () => ({ sendMessage: (...a: unknown[]) => sendMessageMock(...a) }));
vi.mock('../../../lib/navigate', () => ({
    pop: (...a: unknown[]) => popMock(...a),
    canGoBack: { value: false },
}));

vi.mock('../../../lib/store', () => ({
    activeAccount: activeAccountSig,
    walletState: walletStateSig,
    requestPortfolioRefresh: requestPortfolioRefreshMock,
    lockActionMode: lockActionModeSig,
    lockNetuidPrefill: lockNetuidPrefillSig,
    lockHotkeyPrefill: lockHotkeyPrefillSig,
    lockPerpetualPrefill: lockPerpetualPrefillSig,
}));

vi.mock('../../../lib/useTxOperationStatus', () => ({ useTxOperationStatus: () => ({ status: txStatusSig.value }) }));
vi.mock('../../../lib/useDeviceError', () => ({
    useDeviceError: () => ({
        error: deviceErrorSig.value,
        errorCode: null,
        setDeviceError: setDeviceErrorMock,
        clearDeviceError: clearDeviceErrorMock,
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

vi.mock('../../../components/TxProgressInline', () => ({
    TxProgressInline: ({ txOperation }: any) => {
        if (txOperation?.message == null) return null;
        return <div data-testid="tx-progress">{i18n.t(txOperation.message)}</div>;
    },
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, showBack }: any) => (
        <div data-testid="header" data-leads-back={showBack !== false}>
            {title}
        </div>
    ),
}));
vi.mock('../../../components/WizardSteps', () => ({ WizardSteps: () => <div data-testid="wizard-steps" /> }));
vi.mock('../../../components/SubnetIcon', () => ({ SubnetIcon: () => <span data-testid="subnet-icon" /> }));
vi.mock('../../../components/ui', () => ({
    Button: ({ children, ...p }: any) => <button {...p}>{children}</button>,
    Badge: ({ children }: any) => <span>{children}</span>,
    Checkbox: ({ checked, onChange, label }: any) => (
        <button data-testid="checkbox" onClick={() => onChange(!checked)}>
            {label}
        </button>
    ),
    Identicon: () => <span data-testid="identicon" />,
    CopyButton: () => <span data-testid="copy-btn" />,
    Tooltip: ({ children }: any) => <span>{children}</span>,
    AccountListItem: () => <div data-testid="account-list-item" />,
}));

vi.mock('../../../components/AuthConfirm', () => ({
    AuthConfirm: (props: any) => {
        authConfirmProps.push(props);
        return (
            <button data-testid="auth-confirm" onClick={() => props.onAuth({ passkeyPrfOutput: 'prf' })}>
                auth
            </button>
        );
    },
}));

vi.mock('../stake/SubnetPicker', () => ({
    SubnetPicker: (props: any) => {
        subnetPickerProps.push(props);
        return <div data-testid="subnet-picker" />;
    },
}));

vi.mock('../stake/ValidatorPicker', () => ({
    ValidatorPicker: (props: any) => {
        validatorPickerProps.push(props);
        return <div data-testid="validator-picker" data-label={props.label} data-source={props.source} />;
    },
}));
vi.mock('../../../components/OperationDetailsSheet', () => ({
    OperationDetailsSheet: () => null,
}));

let LockAction: typeof import('../LockAction').LockAction;

beforeEach(async () => {
    validatorPickerProps.length = 0;
    subnetPickerProps.length = 0;
    authConfirmProps.length = 0;
    popMock.mockReset();
    txStatusSig.value = null;
    deviceErrorSig.value = null;
    setDeviceErrorMock.mockClear();
    clearDeviceErrorMock.mockClear();
    requestPortfolioRefreshMock.mockClear();
    sendMessageMock.mockReset();
    sendMessageMock.mockImplementation((action: string) => {
        switch (action) {
            case 'get_stake_positions':
                return Promise.resolve({ positions: [] });
            case 'get_subnet_metadata':
                return Promise.resolve([]);
            case 'get_account_balances':
                return Promise.resolve({ [ADDR]: '1000000000' });
            case 'get_validator_names':
                return Promise.resolve({ [HOTKEY]: 'ResolvedName' });
            case 'get_hotkey_owners':
                return Promise.resolve({});
            default:
                return Promise.resolve({});
        }
    });
    activeAccountSig.value = ACCOUNT;
    walletStateSig.value = { accounts: [ACCOUNT], network: { ...DEFAULT_NETWORK } };
    lockActionModeSig.value = 'move';
    lockNetuidPrefillSig.value = 1;
    lockHotkeyPrefillSig.value = HOTKEY;
    lockPerpetualPrefillSig.value = null;
    ({ LockAction } = await import('../LockAction'));
});

afterEach(cleanup);

describe('LockAction — move mode wiring', () => {
    it('binds FROM to positions (no override) and excludes it from DESTINATION', () => {
        render(<LockAction />);

        const from = validatorPickerProps.find((p) => p.label === 'From hotkey');
        const dest = validatorPickerProps.find((p) => p.label === 'Destination hotkey');

        expect(from).toBeTruthy();
        expect(from.source).toBe('positions');
        expect(from.locked).toBe(true);
        expect(from.value).toBe(HOTKEY);
        expect(HOTKEY in from.names).toBe(true);

        expect(dest).toBeTruthy();
        expect(dest.source).toBe('rpc');
        expect(dest.allowManualInput).toBe(true);
        expect(dest.featuredHotkey).toBe(RECOMMENDED_VALIDATOR);
        expect(dest.excludeHotkey).toBe(HOTKEY);
        expect(dest.value).toBe('');
    });

    it('does not feature Kusanagi in the destination picker outside Finney', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            network: { ...DEFAULT_NETWORK, genesisHash: '0xnon-finney' },
        };

        render(<LockAction />);

        const dest = validatorPickerProps.find((props) => props.label === 'Destination hotkey');
        expect(dest.featuredHotkey).toBeUndefined();
    });

    it('resolves the locked validator name and feeds it into the FROM picker', async () => {
        render(<LockAction />);

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('get_validator_names', { hotkeys: [HOTKEY] }));
        await waitFor(() => {
            const last = [...validatorPickerProps].reverse().find((p) => p.label === 'From hotkey');
            expect(last.names[HOTKEY]).toBe('ResolvedName');
        });
    });

    it('gates Continue on a valid destination and submits a trimmed address', async () => {
        const VALID_DEST = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
        const { getByText } = render(<LockAction />);
        const dest = () => [...validatorPickerProps].reverse().find((p) => p.label === 'Destination hotkey');
        await waitFor(() => expect(dest()).toBeTruthy());

        // Invalid manual input must not enable Continue.
        await act(async () => {
            dest()!.onChange('not-a-valid-ss58-address', '');
        });
        expect((getByText('Continue') as HTMLButtonElement).disabled).toBe(true);

        // A padded but valid SS58 enables Continue and is trimmed before estimation.
        await act(async () => {
            dest()!.onChange(`  ${VALID_DEST}  `, '');
        });
        const continueBtn = getByText('Continue') as HTMLButtonElement;
        expect(continueBtn.disabled).toBe(false);

        await act(async () => {
            fireEvent.click(continueBtn);
        });
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_move_lock_fee',
                expect.objectContaining({ destinationHotkey: VALID_DEST }),
            ),
        );
    });
});

const NETUID = 1;

function makeLock(netuid: number, hotkey: string, perpetual: boolean) {
    return {
        netuid,
        lock: { lockedMassRao: '1000000000', conviction: '0', lastUpdate: 0, perpetual, hotkey },
    };
}

function mockLockMode(opts: {
    availableRao?: string;
    locks?: ReturnType<typeof makeLock>[];
    owners?: Record<string, string>;
    estimateFeeRao?: string;
}) {
    sendMessageMock.mockImplementation((action: string) => {
        switch (action) {
            case 'get_stake_positions':
                return Promise.resolve({ positions: [] });
            case 'get_subnet_metadata':
                return Promise.resolve([]);
            case 'get_account_balances':
                return Promise.resolve({ [ADDR]: '9000000000' });
            case 'get_validator_names':
                return Promise.resolve({ [HOTKEY]: 'ResolvedName' });
            case 'get_hotkey_owners':
                return Promise.resolve(opts.owners ?? {});
            case 'get_stake_availability':
                return Promise.resolve(
                    opts.availableRao
                        ? { [NETUID]: { totalRao: '9000000000', lockedRao: '0', availableRao: opts.availableRao } }
                        : {},
                );
            case 'get_locks_with_hotkeys':
                return Promise.resolve(opts.locks ?? []);
            case 'estimate_lock_stake_fee':
                return Promise.resolve({ estimatedFeeRao: opts.estimateFeeRao ?? '1000000' });
            case 'start_lock_stake':
                return Promise.resolve({ operationId: 'op-lock' });
            default:
                return Promise.resolve({});
        }
    });
}

describe('LockAction — whose lock it is', () => {
    const WATCHED: VaultAccountPublicInfo = {
        ...ACCOUNT,
        id: 'acct_watched',
        label: 'Watched',
        address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
        signer: { kind: KIND.watch_only },
    };

    beforeEach(() => {
        activeAccountSig.value = WATCHED;
        walletStateSig.value = { accounts: [WATCHED, ACCOUNT], network: { ...DEFAULT_NETWORK } };
    });

    it.each(['move', 'toggle-perpetual', 'lock'] as const)(
        "never offers another account to %s a watched account's lock",
        async (mode) => {
            mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
            lockActionModeSig.value = mode;
            lockPerpetualPrefillSig.value = false;
            const { container } = render(<LockAction />);
            await act(async () => {});
            expect(container.textContent).toBe('');
            expect(popMock).toHaveBeenCalledTimes(1);
            expect(sendMessageMock).not.toHaveBeenCalled();
        },
    );

    it('offers an account that signs for a first lock', async () => {
        mockLockMode({ availableRao: '2500000000' });
        lockActionModeSig.value = 'lock';
        lockNetuidPrefillSig.value = null;
        lockHotkeyPrefillSig.value = null;
        render(<LockAction />);
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('get_locks_with_hotkeys', { address: ACCOUNT.address }),
        );
        expect(popMock).not.toHaveBeenCalled();
    });
});

describe('LockAction — lock mode balance and validation', () => {
    beforeEach(() => {
        lockActionModeSig.value = 'lock';
        lockNetuidPrefillSig.value = NETUID;
        lockHotkeyPrefillSig.value = HOTKEY;
        lockPerpetualPrefillSig.value = false;
    });

    it('shows the lockable balance from get_stake_availability with 2 decimals and a Max button', async () => {
        mockLockMode({ availableRao: '2500000123', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { getByText, container } = render(<LockAction />);

        await waitFor(() => expect(container.textContent).toContain('2.50 SN1'));
        expect(getByText('Max')).toBeTruthy();
    });

    it('shows the subnet token symbol as the amount input unit suffix once a subnet is selected', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { container } = render(<LockAction />);

        await waitFor(() => expect(container.querySelector('.send-amount-card__value > span')).toBeTruthy());
        expect(container.querySelector('.send-amount-card__value > span')?.textContent).toBe('SN1');
    });

    it('fills 25% / 50% of the lockable balance from the quick actions', async () => {
        mockLockMode({ availableRao: '4000000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { getByText, container } = render(<LockAction />);

        await waitFor(() => expect(getByText('25%')).toBeTruthy());
        const input = container.querySelector('input[name="amount"]') as HTMLInputElement;

        fireEvent.click(getByText('25%'));
        expect(input.value).toBe('1');

        fireEvent.click(getByText('50%'));
        expect(input.value).toBe('2');
    });

    it('fills the input with the full-precision lockable amount on Max', async () => {
        mockLockMode({ availableRao: '2500000123', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { getByText, container } = render(<LockAction />);

        await waitFor(() => expect(getByText('Max')).toBeTruthy());
        fireEvent.click(getByText('Max'));

        const input = container.querySelector('input[name="amount"]') as HTMLInputElement;
        expect(input.value).toBe('2.500000123');
    });

    it('flags insufficient amount and disables Continue when above the lockable balance', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { getByText, container } = render(<LockAction />);

        await waitFor(() => expect(container.textContent).toContain('2.50 SN1'));
        const input = container.querySelector('input[name="amount"]') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '3' } });
        await waitFor(() => expect(container.querySelector('.send-amount-card--danger')).toBeTruthy());
        expect((getByText('Continue') as HTMLButtonElement).disabled).toBe(true);

        fireEvent.input(input, { target: { value: '2' } });
        await waitFor(() => expect(container.querySelector('.send-amount-card--danger')).toBeNull());
        expect((getByText('Continue') as HTMLButtonElement).disabled).toBe(false);
    });
});

describe('LockAction — lock mode picker rules', () => {
    beforeEach(() => {
        lockActionModeSig.value = 'lock';
        lockNetuidPrefillSig.value = NETUID;
        lockHotkeyPrefillSig.value = HOTKEY;
        lockPerpetualPrefillSig.value = false;
    });

    it('keeps the hotkey field and mode editable when a lock already exists (Lock More)', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, true)] });
        const { getByText } = render(<LockAction />);

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('get_locks_with_hotkeys', { address: ADDR }));
        const hotkeyField = validatorPickerProps.at(-1);
        expect(hotkeyField?.locked).toBeFalsy();
        expect(hotkeyField?.allowManualInput).toBe(true);
        expect(hotkeyField?.featuredHotkey).toBe(RECOMMENDED_VALIDATOR);
        expect((getByText('Decaying') as HTMLButtonElement).disabled).toBe(false);
        expect((getByText('Perpetual') as HTMLButtonElement).disabled).toBe(false);
    });

    it('keeps the hotkey field and mode editable on a subnet without an existing lock', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(2, HOTKEY, false)] });
        const { getByText } = render(<LockAction />);

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('get_locks_with_hotkeys', { address: ADDR }));
        await waitFor(() => expect(validatorPickerProps.at(-1)?.allowManualInput).toBe(true));
        expect((getByText('Decaying') as HTMLButtonElement).disabled).toBe(false);
        expect((getByText('Perpetual') as HTMLButtonElement).disabled).toBe(false);
    });
});

describe('LockAction — Lock More orchestration and warnings', () => {
    const NEW_HOTKEY = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

    beforeEach(() => {
        lockActionModeSig.value = 'lock';
        lockNetuidPrefillSig.value = NETUID;
        lockHotkeyPrefillSig.value = HOTKEY;
        lockPerpetualPrefillSig.value = false;
    });

    it('warns about conviction reset and estimates a move when switching to a different-owner hotkey', async () => {
        mockLockMode({
            availableRao: '2500000000',
            locks: [makeLock(NETUID, HOTKEY, false)],
            owners: { [HOTKEY]: '5ColdA', [NEW_HOTKEY]: '5ColdB' },
        });
        const { container, getByText } = render(<LockAction />);

        await waitFor(() => expect(validatorPickerProps.at(-1)?.value).toBe(HOTKEY));
        const hotkeyField = validatorPickerProps.at(-1);

        await act(async () => {
            hotkeyField.onChange(NEW_HOTKEY, '');
        });

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('get_hotkey_owners', {
                hotkeys: [HOTKEY, NEW_HOTKEY],
            }),
        );
        await waitFor(() => expect(container.textContent).toContain('resets its accumulated conviction'));

        const amount = container.querySelector('input[name="amount"]') as HTMLInputElement;
        await act(async () => {
            fireEvent.input(amount, { target: { value: '1' } });
        });
        await act(async () => {
            fireEvent.click(getByText('Continue'));
        });

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_lock_stake_fee',
                expect.objectContaining({ hotkey: NEW_HOTKEY, moveExistingLock: true }),
            ),
        );
    });

    it('estimates a mode change (setPerpetual) without a move when only the mode changes', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { container, getByText } = render(<LockAction />);

        await waitFor(() => expect(container.querySelector('input[name="amount"]')).toBeTruthy());

        await act(async () => {
            fireEvent.click(getByText('Perpetual'));
        });
        const amount = container.querySelector('input[name="amount"]') as HTMLInputElement;
        await act(async () => {
            fireEvent.input(amount, { target: { value: '1' } });
        });
        await act(async () => {
            fireEvent.click(getByText('Continue'));
        });

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_lock_stake_fee',
                expect.objectContaining({ hotkey: HOTKEY, moveExistingLock: false, setPerpetual: true }),
            ),
        );
    });

    it.each([
        ['Decaying', false],
        ['Perpetual', true],
    ])(
        'says the mode of a first lock, %s, whatever policy the chain kept from a former one',
        async (label, perpetual) => {
            mockLockMode({ availableRao: '2500000000', locks: [] });
            const { container, getByText } = render(<LockAction />);
            await waitFor(() => expect(container.querySelector('input[name="amount"]')).toBeTruthy());
            await act(async () => {
                fireEvent.click(getByText(label));
            });
            await act(async () => {
                fireEvent.input(container.querySelector('input[name="amount"]')!, { target: { value: '1' } });
            });
            await act(async () => {
                fireEvent.click(getByText('Continue'));
            });
            await waitFor(() =>
                expect(sendMessageMock).toHaveBeenCalledWith(
                    'estimate_lock_stake_fee',
                    expect.objectContaining({ hotkey: HOTKEY, moveExistingLock: false, setPerpetual: perpetual }),
                ),
            );
        },
    );

    it('waits for the locks before it takes one for the first, and reads them again after a failure', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, true)] });
        const answers = sendMessageMock.getMockImplementation()!;
        let failure!: (reason: Error) => void;
        sendMessageMock.mockImplementation((action: string, ...rest: unknown[]) =>
            action === 'get_locks_with_hotkeys'
                ? new Promise((_, reject) => {
                      failure = reject;
                  })
                : answers(action, ...rest),
        );
        const { container, getByText, findByText } = render(<LockAction />);
        await waitFor(() => expect(container.querySelector('input[name="amount"]')).toBeTruthy());
        await act(async () => {
            fireEvent.input(container.querySelector('input[name="amount"]')!, { target: { value: '1' } });
        });
        const isWaiting = () => (getByText('Continue') as HTMLButtonElement).disabled;
        expect(isWaiting()).toBe(true);

        await act(async () => failure(new Error('rpc down')));
        await findByText('Failed to load locks');
        expect(isWaiting()).toBe(true);

        sendMessageMock.mockImplementation(answers);
        await act(async () => {
            fireEvent.click(getByText('Try again'));
        });
        await findByText('Lock remains at full strength indefinitely.');
        expect(isWaiting()).toBe(false);
        await act(async () => {
            fireEvent.click(getByText('Continue'));
        });
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_lock_stake_fee',
                expect.objectContaining({ hotkey: HOTKEY, moveExistingLock: false, setPerpetual: undefined }),
            ),
        );
    });

    it('estimates a plain top-up (no move, no mode call) when nothing else changes', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { container, getByText } = render(<LockAction />);

        await waitFor(() => expect(container.querySelector('input[name="amount"]')).toBeTruthy());
        const amount = container.querySelector('input[name="amount"]') as HTMLInputElement;
        await act(async () => {
            fireEvent.input(amount, { target: { value: '1' } });
        });
        await act(async () => {
            fireEvent.click(getByText('Continue'));
        });

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_lock_stake_fee',
                expect.objectContaining({ hotkey: HOTKEY, moveExistingLock: false, setPerpetual: undefined }),
            ),
        );
    });

    it('passes the existing lock hotkey to the picker so it can be pinned and flagged', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        render(<LockAction />);

        await waitFor(() => expect(validatorPickerProps.at(-1)?.value).toBe(HOTKEY));
        expect(validatorPickerProps.at(-1)?.lockedHotkey).toBe(HOTKEY);
    });
});

describe('LockAction — lock mode header and subnet picker', () => {
    beforeEach(() => {
        lockActionModeSig.value = 'lock';
        lockNetuidPrefillSig.value = NETUID;
        lockPerpetualPrefillSig.value = false;
    });

    it('shows the "Lock More" title when opened with a pre-selected hotkey', async () => {
        lockHotkeyPrefillSig.value = HOTKEY;
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { getByTestId } = render(<LockAction />);

        await waitFor(() => expect(getByTestId('header').textContent).toBe('Lock More'));
    });

    it('shows the "Lock Stake" title for a first lock without a pre-selected hotkey', async () => {
        lockHotkeyPrefillSig.value = null;
        mockLockMode({ availableRao: '2500000000', locks: [] });
        const { getByTestId } = render(<LockAction />);

        await waitFor(() => expect(getByTestId('header').textContent).toBe('Lock Stake'));
    });

    it('excludes the root subnet from the lock subnet picker', async () => {
        lockHotkeyPrefillSig.value = null;
        mockLockMode({ availableRao: '2500000000', locks: [] });
        render(<LockAction />);

        await waitFor(() => expect(subnetPickerProps.length).toBeGreaterThan(0));
        expect(subnetPickerProps.at(-1)?.excludeNetuids).toContain(0);
    });

    it('keeps the pre-filled hotkey when the same subnet is reselected', async () => {
        lockHotkeyPrefillSig.value = HOTKEY;
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        render(<LockAction />);

        await waitFor(() => expect(validatorPickerProps.at(-1)?.value).toBe(HOTKEY));

        // Reselecting the currently selected subnet must not wipe the hotkey.
        await act(async () => {
            subnetPickerProps.at(-1)?.onChange(NETUID);
        });

        expect(validatorPickerProps.at(-1)?.value).toBe(HOTKEY);
    });
});

describe('LockAction — Change Lock Mode (toggle) confirm layout', () => {
    beforeEach(() => {
        lockActionModeSig.value = 'toggle-perpetual';
        lockNetuidPrefillSig.value = NETUID;
        lockHotkeyPrefillSig.value = HOTKEY;
        lockPerpetualPrefillSig.value = false;
    });

    it('moves Locked stake/Conviction into the subnet card and shows a Lock Mode card', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { getByText, queryByText } = render(<LockAction />);

        // Locked stake + Conviction are surfaced as the subnet card context grid.
        await waitFor(() => expect(getByText('Locked stake')).toBeTruthy());
        expect(getByText('Conviction')).toBeTruthy();
        expect(getByText('1 SN1')).toBeTruthy();
        expect(getByText('0.0000 SN1')).toBeTruthy();

        // The mode transition card is labelled "Lock Mode" (not "Mode Change").
        expect(getByText('Lock Mode')).toBeTruthy();
        expect(queryByText('Mode Change')).toBeNull();
    });
});

describe('LockAction — transaction status pattern (inline progress, terminal-only result)', () => {
    beforeEach(() => {
        // Dev signer skips auth so the action button can be submitted directly.
        activeAccountSig.value = DEV_ACCOUNT;
        walletStateSig.value = { accounts: [DEV_ACCOUNT], network: { ...DEFAULT_NETWORK } };
        lockActionModeSig.value = 'toggle-perpetual';
        lockNetuidPrefillSig.value = NETUID;
        lockHotkeyPrefillSig.value = HOTKEY;
        lockPerpetualPrefillSig.value = false;
        sendMessageMock.mockImplementation((action: string) => {
            switch (action) {
                case 'get_stake_positions':
                    return Promise.resolve({ positions: [] });
                case 'get_locks_with_hotkeys':
                    return Promise.resolve([makeLock(NETUID, HOTKEY, false)]);
                case 'get_subnet_metadata':
                    return Promise.resolve([]);
                case 'get_account_balances':
                    return Promise.resolve({ [ADDR]: '9000000000' });
                case 'get_validator_names':
                    return Promise.resolve({ [HOTKEY]: 'ResolvedName' });
                case 'get_hotkey_owners':
                    return Promise.resolve({});
                case 'estimate_lock_stake_fee':
                    return Promise.resolve({ estimatedFeeRao: '1000000' });
                case 'start_set_perpetual_lock':
                    return Promise.resolve({ operationId: 'op-1' });
                default:
                    return Promise.resolve({});
            }
        });
    });

    it('keeps progress inline above the button and only shows the result screen on done', async () => {
        const { getByText, queryByText } = render(<LockAction />);

        const submitButton = await waitFor(() => getByText('Confirm Change'));
        await act(async () => {
            fireEvent.click(submitButton);
        });
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('start_set_perpetual_lock', expect.anything()),
        );

        // While submitting: status is shown inline, NOT on a result screen.
        await act(async () => {
            txStatusSig.value = {
                phase: 'submitting',
                message: 'tx:status.submitting',
            };
        });
        expect(getByText('Submitting to network.')).toBeTruthy();
        expect(queryByText('Lock operation confirmed.')).toBeNull();

        // On terminal done: navigate to the success result screen with hashes.
        await act(async () => {
            txStatusSig.value = { phase: 'done', txHash: '0xtx', blockHash: '0xblock' };
        });
        await waitFor(() => expect(getByText('Lock operation confirmed.')).toBeTruthy());
        expect(requestPortfolioRefreshMock).toHaveBeenCalled();
    });

    it('surfaces a terminal error inline (device error sheet), not on a result screen', async () => {
        const { getByText, getByTestId, queryByText } = render(<LockAction />);
        const leadsBack = () => getByTestId('header').dataset.leadsBack;

        const submitButton = await waitFor(() => getByText('Confirm Change'));
        expect(leadsBack()).toBe('true');
        await act(async () => {
            fireEvent.click(submitButton);
        });
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('start_set_perpetual_lock', expect.anything()),
        );
        expect(leadsBack()).toBe('false');

        await act(async () => {
            txStatusSig.value = { phase: 'error', error: 'Chain rejected the extrinsic.' };
        });
        expect(leadsBack()).toBe('true');

        expect(setDeviceErrorMock).toHaveBeenCalledWith('Chain rejected the extrinsic.', false);
        expect(queryByText('Lock operation confirmed.')).toBeNull();
    });
});

describe('LockAction — confirm checkbox gates the auth/submit path', () => {
    beforeEach(() => {
        lockActionModeSig.value = 'lock';
        lockNetuidPrefillSig.value = NETUID;
        lockHotkeyPrefillSig.value = HOTKEY;
        lockPerpetualPrefillSig.value = false;
    });

    it.each([
        ['.8', '0.8 SN1'],
        ['2.', '2 SN1'],
    ])('reviews the amount it signs, not the text typed: %s', async (typed, reviewed) => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { container, getByText } = render(<LockAction />);
        const amount = (await waitFor(() => container.querySelector('input[name="amount"]'))) as HTMLInputElement;
        await act(async () => void fireEvent.input(amount, { target: { value: typed } }));
        await act(async () => void fireEvent.click(getByText('Continue')));
        await waitFor(() => expect(container.querySelector('.u-role-amount')?.textContent).toBe(reviewed));
    });

    it('blocks passkey/password auth until the understand-checkbox is ticked', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { container, getByText, getByTestId } = render(<LockAction />);

        const amount = (await waitFor(() => container.querySelector('input[name="amount"]'))) as HTMLInputElement;
        await act(async () => {
            fireEvent.input(amount, { target: { value: '1' } });
        });
        await act(async () => {
            fireEvent.click(getByText('Continue'));
        });

        // Confirm stage: AuthConfirm is disabled while the checkbox is unticked.
        await waitFor(() => expect(getByTestId('auth-confirm')).toBeTruthy());
        expect(authConfirmProps.at(-1)?.disabled).toBe(true);

        // Attempting to authenticate before confirming is ignored (handleSubmit guard).
        await act(async () => {
            fireEvent.click(getByTestId('auth-confirm'));
        });
        expect(sendMessageMock).not.toHaveBeenCalledWith('start_lock_stake', expect.anything());

        // Ticking the checkbox enables auth, and submission proceeds.
        await act(async () => {
            fireEvent.click(getByTestId('checkbox'));
        });
        expect(authConfirmProps.at(-1)?.disabled).toBe(false);

        await act(async () => {
            fireEvent.click(getByTestId('auth-confirm'));
        });
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('start_lock_stake', expect.anything()));
    });
});

describe('LockAction — resilience when get_subnet_metadata fails', () => {
    beforeEach(() => {
        lockActionModeSig.value = 'lock';
        lockNetuidPrefillSig.value = 1;
        lockHotkeyPrefillSig.value = HOTKEY;
        lockPerpetualPrefillSig.value = false;
    });

    it('still sets positions when get_subnet_metadata rejects', async () => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_stake_positions') return Promise.resolve({ positions: [] });
            if (action === 'get_subnet_metadata') return Promise.reject(new Error('metadata unavailable'));
            if (action === 'get_locks_with_hotkeys') return Promise.resolve([]);
            if (action === 'get_validator_names') return Promise.resolve({ [HOTKEY]: 'Validator' });
            if (action === 'get_account_balances') return Promise.resolve({ [ADDR]: '1000000000' });
            return Promise.resolve({});
        });

        const { getByTestId } = render(<LockAction />);

        // Component should mount and show header without throwing
        await waitFor(() => expect(getByTestId('header')).toBeTruthy());
        // stake positions were requested despite metadata failure
        expect(sendMessageMock).toHaveBeenCalledWith('get_stake_positions', expect.anything());
    });
});

describe('LockAction — password required i18n', () => {
    beforeEach(() => {
        lockActionModeSig.value = 'lock';
        lockNetuidPrefillSig.value = NETUID;
        lockHotkeyPrefillSig.value = HOTKEY;
        lockPerpetualPrefillSig.value = false;
    });

    it('shows i18n password error when submitted without password or passkey', async () => {
        mockLockMode({ availableRao: '2500000000', locks: [makeLock(NETUID, HOTKEY, false)] });
        const { container, getByText, getByTestId } = render(<LockAction />);

        // Fill in amount and advance to confirm stage
        const amount = (await waitFor(() => container.querySelector('input[name="amount"]'))) as HTMLInputElement;
        await act(async () => {
            fireEvent.input(amount, { target: { value: '1' } });
        });
        await act(async () => {
            fireEvent.click(getByText('Continue'));
        });

        // Confirm stage: tick the checkbox so the confirmed guard passes
        await waitFor(() => expect(getByTestId('auth-confirm')).toBeTruthy());
        await act(async () => {
            fireEvent.click(getByTestId('checkbox'));
        });

        // Call onAuth with no passkeyPrfOutput and no password set
        await act(async () => {
            authConfirmProps.at(-1)?.onAuth({});
        });

        // Must use i18n key — not hardcoded string
        expect(setDeviceErrorMock).toHaveBeenCalledWith(i18n.t('lock:passwordRequired'), false);
    });
});
