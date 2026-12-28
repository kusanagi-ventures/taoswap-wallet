/**
 * AnnouncementSection execute-sheet contract:
 *  - device (Vault/QR) signers must NOT be asked for a password
 *  - a failed fee estimate surfaces an AlertSheet (not a stuck "Estimating fee…" spinner)
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { PendingAnnouncement, PopupState, VaultAccountPublicInfo } from '../../../shared/types';
import {
    ANNOUNCEMENT_COUNTDOWN_MAX_RETRIES,
    DEFAULT_AUTO_LOCK_MINUTES,
    DEFAULT_BLOCK_TIME_SECONDS,
    DEFAULT_NETWORK,
} from '../../../shared/constants';
import { DEFAULT_STAKING_PREFERENCES } from '../../../shared/staking-preferences';
import { walletState } from '../../lib/store';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: () => ({ status: null, countdownSec: 0 }),
}));

vi.mock('../../lib/useQrSigningFlow', () => ({
    useQrSigningFlow: () => ({
        showQrFlow: false,
        uosPayloadHex: null,
        dismissQrFlow: vi.fn(),
        regeneratePayload: vi.fn(),
    }),
}));

vi.mock('../TxProgressInline', () => ({ TxProgressInline: () => null }));
vi.mock('../QrSigningFlow', () => ({ QrSigningFlow: () => null }));
vi.mock('../DeviceErrorSheet', () => ({
    DeviceErrorSheet: ({ error }: { error: string }) => (error ? <div data-testid="device-error">{error}</div> : null),
}));

vi.mock('../AuthConfirm', () => ({
    AuthConfirm: ({ disabled }: { disabled?: boolean }) => (
        <div data-testid="auth-confirm" data-disabled={String(!!disabled)} />
    ),
}));

vi.mock('../BottomSheet', () => ({
    BottomSheet: ({
        open,
        title,
        children,
        onClose,
    }: {
        open: boolean;
        title?: unknown;
        children?: unknown;
        onClose?: () => void;
    }) =>
        open ? (
            <div>
                <div>{title as never}</div>
                {children as never}
                <button onClick={onClose}>close sheet</button>
            </div>
        ) : null,
}));

vi.mock('../FeeBreakdown', () => ({
    FeeBreakdown: ({
        loading,
        headerRow,
        items,
    }: {
        loading?: boolean;
        headerRow?: { danger?: boolean; value?: string };
        items?: Array<{ amountRao?: string; displayValue?: string; label?: unknown }>;
    }) => (
        <div
            data-testid="fee-breakdown"
            data-loading={String(loading)}
            data-danger={String(!!headerRow?.danger)}
            data-balance={headerRow?.value ?? ''}
            data-fees={items?.map((item) => item.amountRao).join(',') ?? ''}
            data-info={items?.map((item) => item.displayValue).join(',') ?? ''}
        />
    ),
}));

vi.mock('../ui', () => ({
    Button: ({ children, onClick, disabled }: { children?: unknown; onClick?: () => void; disabled?: boolean }) => (
        <button disabled={disabled} onClick={onClick}>
            {children as never}
        </button>
    ),
    AccountListItem: ({ account, onClick }: { account: VaultAccountPublicInfo; onClick?: () => void }) => (
        <div data-testid="account-item" data-address={account.address} onClick={onClick} />
    ),
    CopyButton: () => null,
    Badge: ({ children }: { children?: unknown }) => <span>{children as never}</span>,
}));

vi.mock('../PendingAnnouncements', () => ({
    PendingAnnouncements: (props: {
        announcements: PendingAnnouncement[];
        onExecute?: (id: string) => void;
        onCancel?: (id: string) => void;
    }) => (
        <div>
            <button data-testid="do-execute" onClick={() => props.onExecute?.(props.announcements[0]?.id)}>
                execute
            </button>
            <button data-testid="do-cancel" onClick={() => props.onCancel?.(props.announcements[0]?.id)}>
                cancel
            </button>
        </div>
    ),
}));

const DELEGATE = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const REAL = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const SIGNATORY_A = '5C7LYpP2ZH3tpKbvVvwiVe54AapxErdPBbvkYhe6y9ZBkqWt';
const SIGNATORY_B = '5C8etthaGJi5SkQeEDSaK32ABBjkhwDeK9ksQCTLEGM3EH14';
const SIGNATORY_A_PREFIX_13116 = 'bt3EcTrDXdtqrtyrrAAKHbLynh8AThxcXkUmHYzvzDyP1z6bg';
const SIGNATORY_B_PREFIX_13116 = 'bt3FvovY5LvW3XQfZtSp9Qjvthj5GB3Cnt2bQQVkDV6AsTK79';
const ANN_ID = 'ann-1';

function makeAccount(kind: string, address = DELEGATE, label = 'Signer'): VaultAccountPublicInfo {
    return {
        id: 'a1',
        label,
        address,
        createdAt: '2025-01-01T00:00:00.000Z',
        signer: { kind },
    } as VaultAccountPublicInfo;
}

function makeAnnouncement(): PendingAnnouncement {
    return {
        id: ANN_ID,
        realAddress: REAL,
        delegateAddress: DELEGATE,
        proxyType: 'Any',
        delay: 10,
        announcedAtBlock: 1000,
        callHash: '0x' + 'a'.repeat(64),
        callDataHex: '0x0400',
        status: 'ready',
        description: 'proxy.announce',
        createdAt: '2025-01-01T00:00:00.000Z',
        decodedArgs: [],
    } as PendingAnnouncement;
}

// Executable at block 1011 (announcedAtBlock + delay + 1). At currentBlock >= 1011 the client
// countdown has reached zero while the backend still reports the announcement as 'pending'.
function makePendingAnnouncement(): PendingAnnouncement {
    return { ...makeAnnouncement(), status: 'pending' } as PendingAnnouncement;
}

function makeState(accounts: VaultAccountPublicInfo[], anns: PendingAnnouncement[]): PopupState {
    return {
        hasVault: true,
        isLocked: false,
        accounts,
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
        pendingAnnouncements: anns,
        pureProxyMetas: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };
}

function feeCalls(): number {
    return sendMessageMock.mock.calls.filter(([action]) => action === 'estimate_execute_announcement_fee').length;
}

function balanceCalls(): number {
    return sendMessageMock.mock.calls.filter(([action]) => action === 'get_account_balances').length;
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

let AnnouncementSection: typeof import('../AnnouncementSection').AnnouncementSection;

beforeEach(async () => {
    sendMessageMock.mockReset();
    sendMessageMock.mockImplementation(async (action: string) => {
        if (action === 'refresh_announcements') {
            return { announcements: walletState.value.pendingAnnouncements, currentBlock: 1011, removedIds: [] };
        }
        if (action === 'get_state') return walletState.value;
        if (action === 'get_account_balances') return { [DELEGATE]: '1000000000' };
        if (action === 'estimate_execute_announcement_fee') return { estimatedFeeRao: '1000' };
        if (action === 'get_destroyed_holdings') return [];
        if (action === 'get_swept_rests') return [];
        return undefined;
    });
    ({ AnnouncementSection } = await import('../AnnouncementSection'));
});

afterEach(() => {
    cleanup();
});

describe('AnnouncementSection — signer auth gating', () => {
    it('shows the recovered MAX estimate, retained balance and actual owner from the quote', async () => {
        walletState.value = makeState([makeAccount('qr_signer')], [makeAnnouncement()]);
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload: unknown) =>
            action === 'estimate_execute_announcement_fee'
                ? {
                      estimatedFeeRao: '1000',
                      transferQuote: {
                          feePayer: DELEGATE,
                          fundsOwner: REAL,
                          isMaxSend: true,
                          estimatedAmountRao: '4000000000',
                          retainedBalanceRao: '500000000',
                      },
                  }
                : base(action, payload),
        );
        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );
        fireEvent.click(await screen.findByTestId('do-execute'));
        await waitFor(() => expect(screen.getByTestId('fee-breakdown').getAttribute('data-info')).toContain('4 TAO'));
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-info')).toContain('0.5 TAO');
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-info')).toContain(REAL);
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-info')).toContain(DELEGATE);
    });
    it('does NOT ask a Vault (QR) signer for a password', async () => {
        walletState.value = makeState([makeAccount('qr_signer')], [makeAnnouncement()]);
        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-execute'));

        await waitFor(() => expect(screen.getByTestId('fee-breakdown')).toBeDefined());
        expect(screen.queryByTestId('auth-confirm')).toBeNull();
    });

    it('DOES ask a software signer for a password', async () => {
        walletState.value = makeState([makeAccount('software')], [makeAnnouncement()]);
        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-execute'));

        await waitFor(() => expect(screen.getByTestId('auth-confirm')).toBeDefined());
    });
});

describe('AnnouncementSection — partial sale', () => {
    it.each([
        ['do-execute', [['get_swept_rests', { address: REAL, callDataHex: '0x0400' }]]],
        ['do-cancel', []],
    ])('says what the network unstakes with it before it runs: %s', async (button, expected) => {
        walletState.value = makeState([makeAccount('software')], [makeAnnouncement()]);
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload: unknown) =>
            action === 'get_swept_rests'
                ? [{ netuid: 64, amountRao: '300000000', minimumRao: '20000000' }]
                : base(action, payload),
        );
        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );
        fireEvent.click(await screen.findByTestId(button));
        await waitFor(() => expect(screen.getByTestId('fee-breakdown')).toBeDefined());
        await act(async () => {});

        expect(sendMessageMock.mock.calls.filter(([action]) => action === 'get_swept_rests')).toEqual(expected);
        const rest = 'What stays (0.3 Alpha) is worth under 0.02 TAO, so the network unstakes it too.';
        expect(screen.queryAllByText(rest)).toHaveLength(expected.length);
    });
});

describe('AnnouncementSection — fee estimate failure', () => {
    it('keeps a ready execute action stable across equivalent wallet state refreshes', async () => {
        const account = makeAccount('qr_signer');
        walletState.value = makeState([account], [makeAnnouncement()]);

        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-execute'));

        const submit = await screen.findByText('Execute & Sign with Vault');
        await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
        expect(feeCalls()).toBe(1);
        expect(balanceCalls()).toBe(1);

        act(() => {
            walletState.value = makeState([{ ...account }], [{ ...makeAnnouncement() }]);
        });

        await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
        expect(feeCalls()).toBe(1);
        expect(balanceCalls()).toBe(1);

        fireEvent.click(submit);
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('execute_announcement', {
                accountAddress: DELEGATE,
                announcementId: ANN_ID,
                executorAddress: DELEGATE,
            }),
        );
    });

    it('waits for an explicit executor when multiple signers are available', async () => {
        const accounts = [
            makeAccount('software', SIGNATORY_A, 'Signatory A'),
            makeAccount('software', SIGNATORY_B, 'Signatory B'),
        ];
        walletState.value = makeState(accounts, [makeAnnouncement()]);

        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-execute'));
        await waitFor(() => expect(screen.getAllByTestId('account-item')).toHaveLength(2));
        expect(feeCalls()).toBe(0);

        fireEvent.click(
            screen.getAllByTestId('account-item').find((item) => item.getAttribute('data-address') === SIGNATORY_B)!,
        );

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('estimate_execute_announcement_fee', {
                accountAddress: DELEGATE,
                announcementId: ANN_ID,
                executorAddress: SIGNATORY_B,
                kind: 'execute',
            }),
        );
        expect(feeCalls()).toBe(1);
    });

    it('surfaces an error sheet (not a stuck spinner) and retries on demand', async () => {
        walletState.value = makeState([makeAccount('software')], [makeAnnouncement()]);
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'refresh_announcements') {
                return { announcements: walletState.value.pendingAnnouncements, currentBlock: 1011, removedIds: [] };
            }
            if (action === 'get_state') return walletState.value;
            if (action === 'get_account_balances') return { [DELEGATE]: '1000000000' };
            if (action === 'estimate_execute_announcement_fee') throw new Error('RPC timeout');
            if (action === 'get_swept_rests') return [];
            return undefined;
        });

        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-execute'));

        // Error sheet appears with a retry action…
        await screen.findByText('Try Again');
        // …and the fee row is no longer stuck in the loading state.
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-loading')).toBe('false');

        const before = feeCalls();
        fireEvent.click(screen.getByText('Try Again'));
        await waitFor(() => expect(feeCalls()).toBe(before + 1));
    });
});

describe('AnnouncementSection — insufficient signer balance', () => {
    it('takes no password for a signer whose balance is not known, as its button', async () => {
        walletState.value = makeState([makeAccount('software')], [makeAnnouncement()]);
        const answers = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload: unknown) =>
            action === 'get_account_balances' ? { [DELEGATE]: null } : answers(action, payload),
        );
        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );
        fireEvent.click(await screen.findByTestId('do-execute'));
        await waitFor(() => expect(screen.getByTestId('fee-breakdown').dataset.fees).toBe('1000'));
        expect(screen.getByTestId('auth-confirm').dataset.disabled).toBe('true');
    });

    it('marks the signer balance danger and disables Execute when balance < total (fee + wrapper)', async () => {
        walletState.value = makeState([makeAccount('qr_signer')], [makeAnnouncement()]);
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'refresh_announcements') {
                return { announcements: walletState.value.pendingAnnouncements, currentBlock: 1011, removedIds: [] };
            }
            if (action === 'get_state') return walletState.value;
            // 2500 < 1000 (action) + 2000 (wrapper) = 3000 -> insufficient, yet balance covers the action fee alone.
            if (action === 'get_account_balances') return { [DELEGATE]: '2500' };
            if (action === 'estimate_execute_announcement_fee') {
                return { estimatedFeeRao: '1000', estimatedWrapperFeeRao: '2000' };
            }
            if (action === 'get_swept_rests') return [];
            return undefined;
        });

        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-execute'));

        await waitFor(() => expect(screen.getByTestId('fee-breakdown').getAttribute('data-danger')).toBe('true'));
        const executeButton = screen.getByText('Execute & Sign with Vault').closest('button')!;
        expect(executeButton.disabled).toBe(true);
    });

    it('keeps the signer balance normal and Execute enabled when balance >= total', async () => {
        walletState.value = makeState([makeAccount('qr_signer')], [makeAnnouncement()]);
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'refresh_announcements') {
                return { announcements: walletState.value.pendingAnnouncements, currentBlock: 1011, removedIds: [] };
            }
            if (action === 'get_state') return walletState.value;
            if (action === 'get_account_balances') return { [DELEGATE]: '5000' };
            if (action === 'estimate_execute_announcement_fee') {
                return { estimatedFeeRao: '1000', estimatedWrapperFeeRao: '2000' };
            }
            if (action === 'get_swept_rests') return [];
            return undefined;
        });

        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-execute'));

        await waitFor(() => expect(screen.getByTestId('fee-breakdown')).toBeDefined());
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-danger')).toBe('false');
        const executeButton = screen.getByText('Execute & Sign with Vault').closest('button')!;
        expect(executeButton.disabled).toBe(false);
    });
});

describe('AnnouncementSection — confirming keeps polling', () => {
    it('keeps refreshing while the chain advances instead of stopping after MAX_RETRIES', async () => {
        vi.useFakeTimers();
        try {
            let block = 1011;
            walletState.value = makeState([makeAccount('software')], [makePendingAnnouncement()]);
            sendMessageMock.mockImplementation(async (action: string) => {
                if (action === 'refresh_announcements') {
                    // Chain makes progress on every poll, but the announcement stays 'pending'
                    // (backend lags the client's estimated block).
                    block += 5;
                    return {
                        announcements: walletState.value.pendingAnnouncements,
                        currentBlock: block,
                        removedIds: [],
                    };
                }
                if (action === 'get_state') return walletState.value;
                return undefined;
            });

            render(
                <AnnouncementSection
                    accountAddress={DELEGATE}
                    cancelMode="direct"
                    announcementIds={[ANN_ID]}
                    initialCurrentBlock={1011}
                    onResult={vi.fn()}
                />,
            );

            await vi.advanceTimersByTimeAsync(0);
            for (let i = 0; i < 6; i++) {
                await vi.advanceTimersByTimeAsync(DEFAULT_BLOCK_TIME_SECONDS * 1000);
            }

            const refreshCalls = sendMessageMock.mock.calls.filter(
                ([action]) => action === 'refresh_announcements',
            ).length;
            expect(refreshCalls).toBeGreaterThan(ANNOUNCEMENT_COUNTDOWN_MAX_RETRIES + 1);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('AnnouncementSection — direct Reject', () => {
    it('offers both direct cancellation roles, estimates as the real account, and dispatches Reject without a UI signer', async () => {
        walletState.value = makeState(
            [makeAccount('software', DELEGATE, 'Delegate'), makeAccount('qr_signer', REAL, 'Real owner')],
            [makeAnnouncement()],
        );
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_account_balances') return { [REAL]: '1000000000' };
            if (action === 'estimate_execute_announcement_fee') return { estimatedFeeRao: '1000' };
            if (action === 'reject_announcement') return { operationId: 'op-reject' };
            return undefined;
        });

        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-cancel'));
        expect(await screen.findByText('Withdraw as delegate')).toBeDefined();
        fireEvent.click(screen.getByText('Reject as account owner'));

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('estimate_execute_announcement_fee', {
                accountAddress: REAL,
                announcementId: ANN_ID,
                executorAddress: undefined,
                kind: 'reject',
            }),
        );
        expect(screen.getByText('Fee payer')).toBeDefined();
        const rejectButton = await screen.findByText('Reject announcement');
        await waitFor(() => expect(rejectButton.closest('button')?.disabled).toBe(false));
        fireEvent.click(rejectButton);

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('reject_announcement', {
                accountAddress: REAL,
                announcementId: ANN_ID,
            }),
        );
    });

    it('preserves an API Error i18nKey through the synchronous cancellation error path', async () => {
        walletState.value = makeState(
            [makeAccount('software', DELEGATE, 'Delegate'), makeAccount('qr_signer', REAL, 'Real owner')],
            [makeAnnouncement()],
        );
        const apiError = Object.assign(new Error('Technical cancellation verification detail'), {
            i18nKey: 'common:announcement.cancellationVerificationFailed',
        });
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_account_balances') return { [REAL]: '1000000000' };
            if (action === 'estimate_execute_announcement_fee') return { estimatedFeeRao: '1000' };
            if (action === 'reject_announcement') throw apiError;
            return undefined;
        });

        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-cancel'));
        fireEvent.click(await screen.findByText('Reject as account owner'));
        const rejectButton = await screen.findByText('Reject announcement');
        await waitFor(() => expect(rejectButton.closest('button')?.disabled).toBe(false));
        fireEvent.click(rejectButton);

        expect((await screen.findByTestId('device-error')).textContent).toBe(
            'Unable to verify the cancellation on chain.',
        );
        expect(screen.queryByText('Technical cancellation verification detail')).toBeNull();
    });
});

describe('AnnouncementSection — fee request generation', () => {
    const REJECT_BALANCE_RAO = '5000';
    const WITHDRAW_BALANCE_RAO = '9000000000';
    const REJECT_BALANCE_LABEL = '0.000005 TAO';

    function renderDirectCancellation() {
        walletState.value = makeState(
            [makeAccount('qr_signer', DELEGATE, 'Delegate'), makeAccount('qr_signer', REAL, 'Real owner')],
            [makeAnnouncement()],
        );
        return render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );
    }

    async function openWithdrawThenReject() {
        fireEvent.click(await screen.findByTestId('do-cancel'));
        fireEvent.click(await screen.findByText('Withdraw as delegate'));
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_execute_announcement_fee',
                expect.objectContaining({ kind: 'cancel' }),
            ),
        );
        fireEvent.click(screen.getByText('close sheet'));
        fireEvent.click(await screen.findByTestId('do-cancel'));
        fireEvent.click(await screen.findByText('Reject as account owner'));
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_execute_announcement_fee',
                expect.objectContaining({ kind: 'reject' }),
            ),
        );
    }

    it('waits for a multisig signatory before estimating the Withdraw fee', async () => {
        const multisig = {
            ...makeAccount('multisig', DELEGATE, 'Delegate multisig'),
            signer: { kind: 'multisig', threshold: 2, signatories: [SIGNATORY_A, SIGNATORY_B] },
        } as VaultAccountPublicInfo;
        const accounts = [
            multisig,
            makeAccount('qr_signer', REAL, 'Real account'),
            makeAccount('software', SIGNATORY_A, 'Signatory A'),
            makeAccount('software', SIGNATORY_B, 'Signatory B'),
        ];
        walletState.value = makeState(accounts, [makeAnnouncement()]);

        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="multisig"
                multisigAccount={multisig}
                allAccounts={accounts}
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-cancel'));
        fireEvent.click(await screen.findByText('Withdraw as delegate'));
        await screen.findByText('Select signatory');
        expect(feeCalls()).toBe(0);
        expect(screen.queryByText('Try Again')).toBeNull();

        const signatory = screen
            .getAllByTestId('account-item')
            .find((item) => item.getAttribute('data-address') === SIGNATORY_A);
        expect(signatory).toBeDefined();
        fireEvent.click(signatory!);

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('estimate_execute_announcement_fee', {
                accountAddress: DELEGATE,
                announcementId: ANN_ID,
                executorAddress: SIGNATORY_A,
                kind: 'cancel',
            }),
        );
        expect(feeCalls()).toBe(1);
    });

    it('uses local multisig signatories when their SS58 prefixes differ', async () => {
        const multisig = {
            ...makeAccount('multisig', DELEGATE, 'Delegate multisig'),
            signer: {
                kind: 'multisig',
                threshold: 2,
                signatories: [SIGNATORY_A_PREFIX_13116, SIGNATORY_B_PREFIX_13116],
            },
        } as VaultAccountPublicInfo;
        const accounts = [
            multisig,
            makeAccount('pure_proxy', REAL, 'Real account'),
            makeAccount('software', SIGNATORY_A, 'Signatory A'),
            makeAccount('software', SIGNATORY_B, 'Signatory B'),
        ];
        walletState.value = makeState(accounts, [makeAnnouncement()]);

        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="multisig"
                multisigAccount={multisig}
                allAccounts={accounts}
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-cancel'));
        await screen.findByText('Select signatory');

        const signatory = screen
            .getAllByTestId('account-item')
            .find((item) => item.getAttribute('data-address') === SIGNATORY_A);
        expect(signatory).toBeDefined();
        fireEvent.click(signatory!);

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('estimate_execute_announcement_fee', {
                accountAddress: DELEGATE,
                announcementId: ANN_ID,
                executorAddress: SIGNATORY_A,
                kind: 'cancel',
            }),
        );
    });

    it('estimates and submits Reject when Withdraw also uses a multisig route', async () => {
        const multisig = {
            ...makeAccount('multisig', DELEGATE, 'Delegate multisig'),
            signer: { kind: 'multisig', threshold: 2, signatories: [SIGNATORY_A, SIGNATORY_B] },
        } as VaultAccountPublicInfo;
        const accounts = [
            multisig,
            makeAccount('qr_signer', REAL, 'Real owner'),
            makeAccount('software', SIGNATORY_A, 'Signatory A'),
            makeAccount('software', SIGNATORY_B, 'Signatory B'),
        ];
        walletState.value = makeState(accounts, [makeAnnouncement()]);
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_account_balances') return { [REAL]: '1000000000' };
            if (action === 'estimate_execute_announcement_fee') return { estimatedFeeRao: '1000' };
            if (action === 'reject_announcement') return { operationId: 'op-reject' };
            return undefined;
        });

        render(
            <AnnouncementSection
                accountAddress={DELEGATE}
                cancelMode="multisig"
                multisigAccount={multisig}
                allAccounts={accounts}
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-cancel'));
        expect(await screen.findByText('Withdraw as delegate')).toBeDefined();
        fireEvent.click(screen.getByText('Reject as account owner'));

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('estimate_execute_announcement_fee', {
                accountAddress: REAL,
                announcementId: ANN_ID,
                executorAddress: undefined,
                kind: 'reject',
            }),
        );
        expect(feeCalls()).toBe(1);
        expect(screen.queryByText('Select signatory')).toBeNull();
        expect(screen.queryByText('Try Again')).toBeNull();
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-loading')).toBe('false');

        const rejectButton = await screen.findByText('Reject announcement');
        await waitFor(() => expect(rejectButton.closest('button')?.disabled).toBe(false));
        fireEvent.click(rejectButton);

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('reject_announcement', {
                accountAddress: REAL,
                announcementId: ANN_ID,
            }),
        );
    });

    it('ignores an older Withdraw fee success after a newer Reject request is ready', async () => {
        const oldFee = deferred<{ estimatedFeeRao: string; estimatedWrapperFeeRao?: string }>();
        const oldBalance = deferred<Record<string, string>>();
        sendMessageMock.mockImplementation(
            async (action: string, payload?: { addresses?: string[]; kind?: string }) => {
                if (action === 'get_account_balances') {
                    return payload?.addresses?.[0] === DELEGATE ? oldBalance.promise : { [REAL]: REJECT_BALANCE_RAO };
                }
                if (action === 'estimate_execute_announcement_fee') {
                    return payload?.kind === 'cancel'
                        ? oldFee.promise
                        : { estimatedFeeRao: '1000', estimatedWrapperFeeRao: '1000' };
                }
                return undefined;
            },
        );
        renderDirectCancellation();
        await openWithdrawThenReject();

        const rejectButton = await screen.findByText('Reject announcement');
        await waitFor(() => expect(rejectButton.closest('button')?.disabled).toBe(false));
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-fees')).toBe('1000,1000');
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-balance')).toBe(REJECT_BALANCE_LABEL);
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-danger')).toBe('false');

        await act(async () => {
            oldBalance.resolve({ [DELEGATE]: WITHDRAW_BALANCE_RAO });
            oldFee.resolve({ estimatedFeeRao: '9000', estimatedWrapperFeeRao: '9000' });
            await Promise.resolve();
        });

        expect(screen.getByTestId('fee-breakdown').getAttribute('data-fees')).toBe('1000,1000');
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-balance')).toBe(REJECT_BALANCE_LABEL);
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-danger')).toBe('false');
        expect(rejectButton.closest('button')?.disabled).toBe(false);
        expect(screen.queryByText('Try Again')).toBeNull();
    });

    it('ignores an older Withdraw fee failure after a newer Reject request is ready', async () => {
        const oldFee = deferred<{ estimatedFeeRao: string }>();
        const oldBalance = deferred<Record<string, string>>();
        sendMessageMock.mockImplementation(
            async (action: string, payload?: { addresses?: string[]; kind?: string }) => {
                if (action === 'get_account_balances') {
                    return payload?.addresses?.[0] === DELEGATE ? oldBalance.promise : { [REAL]: REJECT_BALANCE_RAO };
                }
                if (action === 'estimate_execute_announcement_fee') {
                    return payload?.kind === 'cancel' ? oldFee.promise : { estimatedFeeRao: '1000' };
                }
                return undefined;
            },
        );
        renderDirectCancellation();
        await openWithdrawThenReject();

        const rejectButton = await screen.findByText('Reject announcement');
        await waitFor(() => expect(rejectButton.closest('button')?.disabled).toBe(false));
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-balance')).toBe(REJECT_BALANCE_LABEL);

        await act(async () => {
            oldBalance.resolve({ [DELEGATE]: WITHDRAW_BALANCE_RAO });
            oldFee.reject(new Error('old Withdraw fee failed'));
            await oldFee.promise.catch(() => undefined);
        });

        expect(screen.getByTestId('fee-breakdown').getAttribute('data-fees')).toBe('1000');
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-balance')).toBe(REJECT_BALANCE_LABEL);
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-danger')).toBe('false');
        expect(rejectButton.closest('button')?.disabled).toBe(false);
        expect(screen.queryByText('Try Again')).toBeNull();
    });
});

describe('AnnouncementSection — route-driven direct Withdraw', () => {
    it('ignores a real-multisig caller context and submits direct Withdraw as the stored delegate', async () => {
        const realMultisig = {
            ...makeAccount('multisig', REAL, 'Real multisig'),
            signer: { kind: 'multisig', threshold: 2, signatories: [DELEGATE, '5Other'] },
        } as VaultAccountPublicInfo;
        const delegate = makeAccount('qr_signer', DELEGATE, 'Direct delegate');
        walletState.value = makeState([delegate, realMultisig], [makeAnnouncement()]);
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_account_balances') return { [DELEGATE]: '1000000000' };
            if (action === 'estimate_execute_announcement_fee') return { estimatedFeeRao: '1000' };
            if (action === 'cancel_announcement') return { operationId: 'op-withdraw' };
            return undefined;
        });

        render(
            <AnnouncementSection
                accountAddress={REAL}
                cancelMode="multisig"
                multisigAccount={realMultisig}
                allAccounts={[delegate, realMultisig]}
                signatoryAddress={DELEGATE}
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByTestId('do-cancel'));

        expect(screen.queryByText('Select signatory')).toBeNull();
        expect(screen.getByTestId('account-item').getAttribute('data-address')).toBe(DELEGATE);
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('estimate_execute_announcement_fee', {
                accountAddress: DELEGATE,
                announcementId: ANN_ID,
                executorAddress: undefined,
                kind: 'cancel',
            }),
        );

        const withdrawButton = await screen.findByText('Withdraw announcement');
        await waitFor(() => expect(withdrawButton.closest('button')?.disabled).toBe(false));
        fireEvent.click(withdrawButton);

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('cancel_announcement', {
                accountAddress: DELEGATE,
                announcementId: ANN_ID,
            }),
        );
        expect(sendMessageMock.mock.calls.some(([action]) => action === 'cancel_announcement_multisig')).toBe(false);
    });
});
