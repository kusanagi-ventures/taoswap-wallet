// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';
import { initLanguage, i18n } from '../../../i18n';
import { KIND, type PendingMultisigOp, type VaultAccountPublicInfo } from '../../../shared/types';
import { makePopupState } from '../../../test-helpers/popup-state';
import { walletState } from '../../lib/store';
import { TX_WEIGHT_ERROR_MESSAGES } from '../../../shared/tx-messages';

interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const { sendMessageMock, authPropsMock, balanceAlertPropsMock, feeBreakdownPropsMock, balanceRequests, feeRequests } =
    vi.hoisted(() => ({
        sendMessageMock: vi.fn(),
        authPropsMock: vi.fn(),
        balanceAlertPropsMock: vi.fn(),
        feeBreakdownPropsMock: vi.fn(),
        balanceRequests: new Map<string, Array<Promise<Record<string, string | null>>>>(),
        feeRequests: new Map<string, Array<Promise<{ estimatedFeeRao: string }>>>(),
    }));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../shared/constants')>()),
    READ_AGAIN_MS: 20,
}));

vi.mock('../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: () => ({ status: null, countdownSec: 0, refreshError: '' }),
}));

vi.mock('../../lib/useQrSigningFlow', () => ({
    useQrSigningFlow: () => ({
        showQrFlow: false,
        uosPayloadHex: null,
        dismissQrFlow: vi.fn(),
        regeneratePayload: vi.fn(),
    }),
}));

vi.mock('../../lib/useDeviceError', () => ({
    useDeviceError: () => ({ error: '', errorCode: null, setDeviceError: vi.fn(), clearDeviceError: vi.fn() }),
}));

vi.mock('../../lib/useDecodeCallData', () => ({
    useDecodeCallData: () => ({ data: null, loading: false, error: null }),
}));

vi.mock('../BottomSheet', () => ({
    BottomSheet: ({ open, children }: { open: boolean; children?: ComponentChildren }) =>
        open ? <div data-testid="bottom-sheet">{children}</div> : null,
}));

vi.mock('../AuthConfirm', () => ({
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

vi.mock('../../popup/components/SignatoryPicker', () => ({
    SignatoryPicker: ({ onSelect }: { onSelect: (address: string) => void }) => (
        <div>
            <button data-testid="pick-software" onClick={() => onSelect('SIGNER_SOFTWARE')} />
            <button data-testid="pick-second" onClick={() => onSelect('SIGNER_SECOND')} />
            <button data-testid="pick-ledger" onClick={() => onSelect('SIGNER_LEDGER')} />
            <button data-testid="pick-vault" onClick={() => onSelect('SIGNER_VAULT')} />
        </div>
    ),
}));

vi.mock('../PendingCard', () => ({
    PendingCard: ({ children }: { children?: ComponentChildren }) => <div data-testid="pending-card">{children}</div>,
}));

vi.mock('../FeeBreakdown', () => ({
    FeeBreakdown: (props: any) => {
        feeBreakdownPropsMock(props);
        return <div data-testid="fee-breakdown" data-loading={String(Boolean(props.loading))} />;
    },
    InfoLabel: ({ text }: { text: string }) => <span>{text}</span>,
}));

vi.mock('../BalanceAlertSheet', () => ({
    BalanceAlertSheet: (props: any) => {
        balanceAlertPropsMock(props);
        return props.open ? (
            <div
                data-testid="balance-alert"
                data-balance={props.balanceRao ?? 'unavailable'}
                data-required={String(props.requiredRao)}
            />
        ) : null;
    },
}));

vi.mock('../AlertSheet', () => ({
    AlertSheet: ({
        open,
        title,
        description,
        actions,
    }: {
        open: boolean;
        title: string;
        description?: string;
        actions: Array<{ label: string; onClick: () => void }>;
    }) =>
        open ? (
            <div data-testid="alert-sheet">
                <span>{title}</span>
                <span>{description}</span>
                {actions.map((action) => (
                    <button key={action.label} onClick={action.onClick}>
                        {action.label}
                    </button>
                ))}
            </div>
        ) : null,
}));

vi.mock('../TxProgressInline', () => ({ TxProgressInline: () => null }));
vi.mock('../QrSigningFlow', () => ({ QrSigningFlow: () => null }));
vi.mock('../DeviceErrorSheet', () => ({ DeviceErrorSheet: () => null }));
vi.mock('../OperationDetailsSheet', () => ({ OperationDetailsSheet: () => null }));

import { MultisigOperationSection } from '../MultisigOperationSection';

const MULTISIG = 'MULTISIG';
const SOFTWARE = 'SIGNER_SOFTWARE';
const SECOND = 'SIGNER_SECOND';
const LEDGER = 'SIGNER_LEDGER';
const VAULT = 'SIGNER_VAULT';
const APPROVED = 'ALREADY_APPROVED';

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    balanceRequests.clear();
    feeRequests.clear();
    setupState();
    sendMessageMock.mockImplementation((type: string, payload: any) => {
        if (type === 'get_account_balances') {
            const address = payload.addresses[0] as string;
            return balanceRequests.get(address)?.shift() ?? Promise.resolve({ [address]: '1000000' });
        }
        if (type === 'estimate_multisig_action_fee') {
            const address = payload.signatoryAddress as string;
            return feeRequests.get(address)?.shift() ?? Promise.resolve({ estimatedFeeRao: '1000' });
        }
        if (type === 'approve_multisig_operation') return Promise.resolve({ operationId: 'operation-1' });
        if (type === 'cancel_multisig_operation') return Promise.resolve({ operationId: 'operation-2' });
        if (type === 'get_destroyed_holdings') return Promise.resolve([]);
        if (type === 'get_swept_rests') return Promise.resolve([]);
        return Promise.resolve({});
    });
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

function signer(address: string, kind: 'software' | 'ledger' | 'qr_signer'): VaultAccountPublicInfo {
    return {
        id: address,
        label: address,
        address,
        createdAt: '2026-08-14T00:00:00.000Z',
        signer: { kind } as never,
    };
}

function setupState(): void {
    const base = makePopupState();
    walletState.value = {
        ...base,
        accounts: [
            signer(SOFTWARE, 'software'),
            signer(SECOND, 'software'),
            signer(LEDGER, 'ledger'),
            signer(VAULT, 'qr_signer'),
            {
                id: 'multisig',
                label: 'Treasury',
                address: MULTISIG,
                createdAt: '2026-08-14T00:00:00.000Z',
                signer: {
                    kind: KIND.multisig,
                    threshold: 3,
                    signatories: [SOFTWARE, SECOND, LEDGER, VAULT, APPROVED],
                },
            },
        ],
    };
}

function makeOp(overrides: Partial<PendingMultisigOp> = {}): PendingMultisigOp {
    return {
        callHash: '0xapprove',
        when: { height: 100, index: 2 },
        depositRao: '1000000000',
        depositor: SOFTWARE,
        approvals: [APPROVED],
        callDataHex: '0x0400',
        decodedCall: { palletName: 'balances', callName: 'transferKeepAlive' },
        ...overrides,
    };
}

function queueBalance(address: string): Deferred<Record<string, string | null>> {
    const request = deferred<Record<string, string | null>>();
    balanceRequests.set(address, [...(balanceRequests.get(address) ?? []), request.promise]);
    return request;
}

function queueFee(address: string): Deferred<{ estimatedFeeRao: string }> {
    const request = deferred<{ estimatedFeeRao: string }>();
    feeRequests.set(address, [...(feeRequests.get(address) ?? []), request.promise]);
    return request;
}

/** A refusal of the worker, as `sendMessage` throws it. */
function refusedFor(i18nKey: string): Error {
    return Object.assign(new Error(i18n.t(i18nKey)), { i18nKey });
}

function renderSection(operation = makeOp()) {
    return render(
        <MultisigOperationSection multisigAddress={MULTISIG} operations={[operation]} onExecuteResult={vi.fn()} />,
    );
}

function openApprove(): void {
    fireEvent.click(screen.getByText(i18n.t('common:multisigOp.approveAction')));
}

function footerButton(): HTMLButtonElement {
    return within(screen.getByTestId('bottom-sheet')).getByText(i18n.t('common:multisigOp.buttonApprove'));
}

function approveCalls(): unknown[][] {
    return sendMessageMock.mock.calls.filter(([type]) => type === 'approve_multisig_operation');
}

function feeCalls(): unknown[][] {
    return sendMessageMock.mock.calls.filter(([type]) => type === 'estimate_multisig_action_fee');
}

function executableOp(overrides: Partial<PendingMultisigOp> = {}): PendingMultisigOp {
    return makeOp({ approvals: [APPROVED, VAULT], ...overrides });
}

function openExecute(): void {
    fireEvent.click(screen.getByText(i18n.t('common:multisigOp.executeAction')));
}

function executeFooterButton(): HTMLButtonElement {
    return within(screen.getByTestId('bottom-sheet')).getByText(i18n.t('common:multisigOp.buttonExecuteSign'));
}

describe('MultisigOperationSection non-final Approve funding gate', () => {
    it('blocks password, passkey, handler bypass, and the balance alert with the actual fee when free is below fee', async () => {
        const balance = queueBalance(SOFTWARE);
        const fee = queueFee(SOFTWARE);
        renderSection();
        openApprove();
        fireEvent.click(screen.getByTestId('pick-software'));
        balance.resolve({ [SOFTWARE]: '99' });
        fee.resolve({ estimatedFeeRao: '100' });

        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('true'));
        expect((screen.getByTestId('auth-password') as HTMLButtonElement).disabled).toBe(true);
        expect((screen.getByTestId('auth-passkey') as HTMLButtonElement).disabled).toBe(true);
        expect(footerButton().disabled).toBe(true);
        expect(screen.getByTestId('balance-alert').getAttribute('data-required')).toBe('100');

        fireEvent.click(screen.getByTestId('auth-force'));
        expect(approveCalls()).toHaveLength(0);
    });

    it('allows the advisory gate at free equal to fee', async () => {
        const balance = queueBalance(SOFTWARE);
        const fee = queueFee(SOFTWARE);
        renderSection();
        openApprove();
        fireEvent.click(screen.getByTestId('pick-software'));
        balance.resolve({ [SOFTWARE]: '100' });
        fee.resolve({ estimatedFeeRao: '100' });

        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));
        fireEvent.click(screen.getByTestId('auth-passkey'));
        await waitFor(() => expect(approveCalls()).toHaveLength(1));
    });

    it('blocks loading and unavailable balance through AuthConfirm and the early handler guard', async () => {
        const loadingBalance = queueBalance(SOFTWARE);
        const fee = queueFee(SOFTWARE);
        renderSection();
        openApprove();
        fireEvent.click(screen.getByTestId('pick-software'));
        fee.resolve({ estimatedFeeRao: '100' });

        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('true'));
        fireEvent.click(screen.getByTestId('auth-force'));
        expect(approveCalls()).toHaveLength(0);

        loadingBalance.resolve({ [SOFTWARE]: null });
        await screen.findByTestId('balance-alert');
        fireEvent.click(screen.getByTestId('auth-force'));
        expect(approveCalls()).toHaveLength(0);
    });

    it('takes the approval once the balance that was unavailable is read', async () => {
        queueBalance(SOFTWARE).resolve({ [SOFTWARE]: null });
        const late = queueBalance(SOFTWARE);
        renderSection();
        openApprove();
        fireEvent.click(screen.getByTestId('pick-software'));
        expect((await screen.findByTestId('balance-alert')).dataset.balance).toBe('unavailable');

        late.resolve({ [SOFTWARE]: '5000' });
        await waitFor(() => expect(screen.getByTestId('auth-confirm').dataset.disabled).toBe('false'));
        expect(screen.queryByTestId('balance-alert')).toBeNull();
    });

    it.each([
        ['Ledger', LEDGER, 'pick-ledger', 'buttonApproveLedger'],
        ['Vault', VAULT, 'pick-vault', 'buttonApproveVault'],
    ])('blocks the %s device footer when free is below fee', async (_name, address, pickerId, labelKey) => {
        const balance = queueBalance(address);
        const fee = queueFee(address);
        renderSection();
        openApprove();
        fireEvent.click(screen.getByTestId(pickerId));
        balance.resolve({ [address]: '9' });
        fee.resolve({ estimatedFeeRao: '10' });

        const button = await within(screen.getByTestId('bottom-sheet')).findByText(
            i18n.t(`common:multisigOp.${labelKey}`),
        );
        await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
        fireEvent.click(button);
        expect(approveCalls()).toHaveLength(0);
    });

    it('stops loading on fee error, offers Retry and Back, and Retry issues a new request', async () => {
        const balance = queueBalance(SOFTWARE);
        const firstFee = queueFee(SOFTWARE);
        const retryFee = queueFee(SOFTWARE);
        renderSection();
        openApprove();
        fireEvent.click(screen.getByTestId('pick-software'));
        balance.resolve({ [SOFTWARE]: '100' });
        firstFee.reject(new Error('offline'));

        const alert = await screen.findByTestId('alert-sheet');
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-loading')).toBe('false');
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('true');
        expect(within(alert).getByText(i18n.t('common:tryAgain'))).toBeTruthy();
        expect(within(alert).getByText(i18n.t('common:back'))).toBeTruthy();

        fireEvent.click(within(alert).getByText(i18n.t('common:tryAgain')));
        await waitFor(() => {
            expect(sendMessageMock.mock.calls.filter(([type]) => type === 'estimate_multisig_action_fee')).toHaveLength(
                2,
            );
        });
        retryFee.resolve({ estimatedFeeRao: '100' });
        await waitFor(() => expect(screen.queryByTestId('alert-sheet')).toBeNull());
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false');
    });

    it('invalidates both ready results immediately when the signer changes', async () => {
        const firstBalance = queueBalance(SOFTWARE);
        const firstFee = queueFee(SOFTWARE);
        queueBalance(SECOND);
        queueFee(SECOND);
        renderSection();
        openApprove();
        fireEvent.click(screen.getByTestId('pick-software'));
        firstBalance.resolve({ [SOFTWARE]: '100' });
        firstFee.resolve({ estimatedFeeRao: '100' });
        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));

        fireEvent.click(screen.getByTestId('pick-second'));
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('true');
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-loading')).toBe('true');
        const latestBreakdown = feeBreakdownPropsMock.mock.calls.at(-1)?.[0];
        expect(latestBreakdown.headerRow.value).toBeUndefined();
        expect(latestBreakdown.items).toEqual([]);
    });

    it('keeps ready funding and avoids duplicate requests when the same signatory is selected again', async () => {
        const balance = queueBalance(SOFTWARE);
        const fee = queueFee(SOFTWARE);
        renderSection();
        openApprove();
        fireEvent.click(screen.getByTestId('pick-software'));
        balance.resolve({ [SOFTWARE]: '100' });
        fee.resolve({ estimatedFeeRao: '100' });

        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-loading')).toBe('false');
        const balanceRequestCount = sendMessageMock.mock.calls.filter(
            ([type]) => type === 'get_account_balances',
        ).length;
        const feeRequestCount = sendMessageMock.mock.calls.filter(
            ([type]) => type === 'estimate_multisig_action_fee',
        ).length;

        fireEvent.click(screen.getByTestId('pick-software'));

        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-loading')).toBe('false');
        expect(sendMessageMock.mock.calls.filter(([type]) => type === 'get_account_balances')).toHaveLength(
            balanceRequestCount,
        );
        expect(sendMessageMock.mock.calls.filter(([type]) => type === 'estimate_multisig_action_fee')).toHaveLength(
            feeRequestCount,
        );
    });

    it('ignores late responses from the prior signer', async () => {
        const firstBalance = queueBalance(SOFTWARE);
        const firstFee = queueFee(SOFTWARE);
        const secondBalance = queueBalance(SECOND);
        const secondFee = queueFee(SECOND);
        renderSection();
        openApprove();
        fireEvent.click(screen.getByTestId('pick-software'));
        fireEvent.click(screen.getByTestId('pick-second'));

        firstBalance.resolve({ [SOFTWARE]: '1000' });
        firstFee.resolve({ estimatedFeeRao: '1' });
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('get_account_balances', { addresses: [SECOND] }),
        );
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('true');

        secondBalance.resolve({ [SECOND]: '100' });
        secondFee.resolve({ estimatedFeeRao: '100' });
        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));
        const latestBreakdown = feeBreakdownPropsMock.mock.calls.at(-1)?.[0];
        expect(latestBreakdown.headerRow.value).toContain('0.0000001');
        expect(latestBreakdown.items[0].amountRao).toBe('100');
    });

    it('invalidates prior-network responses when the active network changes', async () => {
        const firstBalance = queueBalance(SOFTWARE);
        const firstFee = queueFee(SOFTWARE);
        const secondBalance = queueBalance(SOFTWARE);
        const secondFee = queueFee(SOFTWARE);
        renderSection();
        openApprove();
        fireEvent.click(screen.getByTestId('pick-software'));

        walletState.value = {
            ...walletState.value,
            network: {
                ...walletState.value.network,
                genesisHash: '0xnew-network',
                rpcEndpoint: 'wss://new-network.example',
            },
        };

        await waitFor(() => {
            expect(sendMessageMock.mock.calls.filter(([type]) => type === 'get_account_balances')).toHaveLength(2);
            expect(sendMessageMock.mock.calls.filter(([type]) => type === 'estimate_multisig_action_fee')).toHaveLength(
                2,
            );
        });

        firstBalance.resolve({ [SOFTWARE]: '1000' });
        firstFee.resolve({ estimatedFeeRao: '1' });
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('true');

        secondBalance.resolve({ [SOFTWARE]: '100' });
        secondFee.resolve({ estimatedFeeRao: '100' });
        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));
    });

    it('takes no cancellation from a signer whose balance is not known, by any way', async () => {
        queueBalance(SOFTWARE).resolve({ [SOFTWARE]: null });
        const late = queueBalance(SOFTWARE);
        renderSection(makeOp({ callHash: '0xcancel', depositor: SOFTWARE }));
        fireEvent.click(screen.getByText(i18n.t('common:multisigOp.cancelAction')));
        fireEvent.click(screen.getByText(i18n.t('common:multisigOp.cancelAlertConfirm')));
        expect((await screen.findByTestId('auth-confirm')).dataset.disabled).toBe('true');
        late.resolve({ [SOFTWARE]: '5000' });
        await waitFor(() => expect(screen.getByTestId('auth-confirm').dataset.disabled).toBe('false'));
    });

    it('does not apply the funding gate to Cancel', async () => {
        renderSection(makeOp({ callHash: '0xcancel', depositor: SOFTWARE }));
        fireEvent.click(screen.getByText(i18n.t('common:multisigOp.cancelAction')));
        fireEvent.click(screen.getByText(i18n.t('common:multisigOp.cancelAlertConfirm')));
        fireEvent.click(await screen.findByTestId('auth-force'));
        await waitFor(() => {
            expect(sendMessageMock.mock.calls.some(([type]) => type === 'cancel_multisig_operation')).toBe(true);
        });
    });
});

describe('MultisigOperationSection final Execute funding gate', () => {
    it('blocks execution and shows the actual fee in the balance alert when free is below the fee', async () => {
        const balance = queueBalance(SOFTWARE);
        const fee = queueFee(SOFTWARE);
        renderSection(executableOp());
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        balance.resolve({ [SOFTWARE]: '99' });
        fee.resolve({ estimatedFeeRao: '100' });

        const alert = await screen.findByTestId('balance-alert');
        expect(alert.getAttribute('data-required')).toBe('100');
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('true');
        expect(executeFooterButton().disabled).toBe(true);
        fireEvent.click(screen.getByTestId('auth-force'));
        expect(approveCalls()).toHaveLength(0);
    });

    it('estimates with the call data and sends the final approval when free covers the fee', async () => {
        const balance = queueBalance(SOFTWARE);
        const fee = queueFee(SOFTWARE);
        renderSection(executableOp());
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        fireEvent.click(screen.getByTestId('auth-force'));
        expect(approveCalls()).toHaveLength(0);

        balance.resolve({ [SOFTWARE]: '100' });
        fee.resolve({ estimatedFeeRao: '100' });
        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));
        expect(feeCalls()[0][1]).toEqual(expect.objectContaining({ kind: 'execute', innerCallHex: '0x0400' }));

        fireEvent.click(screen.getByTestId('auth-password'));
        await waitFor(() => expect(approveCalls()).toHaveLength(1));
        expect(approveCalls()[0][1]).toEqual(
            expect.objectContaining({ isFinalApproval: true, innerCallHex: '0x0400' }),
        );
    });

    it('re-estimates when the entered call data changes and ignores the stale estimate', async () => {
        const firstFee = queueFee(SOFTWARE);
        const secondFee = queueFee(SOFTWARE);
        renderSection(executableOp({ callDataHex: null }));
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        const input = within(screen.getByTestId('bottom-sheet')).getByPlaceholderText('0x...');

        fireEvent.input(input, { target: { value: '0x0400' } });
        await waitFor(() => expect(feeCalls()).toHaveLength(1));
        fireEvent.input(input, { target: { value: '0x0500' } });
        await waitFor(() => expect(feeCalls()).toHaveLength(2));
        expect(feeCalls()[1][1]).toEqual(expect.objectContaining({ innerCallHex: '0x0500' }));

        firstFee.resolve({ estimatedFeeRao: '1' });
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('true');

        secondFee.resolve({ estimatedFeeRao: '100' });
        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));
        expect(feeBreakdownPropsMock.mock.calls.at(-1)?.[0].items[0].amountRao).toBe('100');
    });

    it('shows execution copy when the estimate fails and retries on request', async () => {
        const balance = queueBalance(SOFTWARE);
        const firstFee = queueFee(SOFTWARE);
        const retryFee = queueFee(SOFTWARE);
        renderSection(executableOp());
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        balance.resolve({ [SOFTWARE]: '100' });
        firstFee.reject(new Error('offline'));

        const alert = await screen.findByTestId('alert-sheet');
        expect(within(alert).getByText(i18n.t('common:multisigOp.executeFeeEstimateFailedTitle'))).toBeTruthy();
        expect(within(alert).getByText(i18n.t('common:multisigOp.executeFeeEstimateFailedDesc'))).toBeTruthy();
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('true');

        fireEvent.click(within(alert).getByText(i18n.t('common:tryAgain')));
        await waitFor(() => expect(feeCalls()).toHaveLength(2));
        retryFee.resolve({ estimatedFeeRao: '100' });
        await waitFor(() => expect(screen.queryByTestId('alert-sheet')).toBeNull());
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false');
    });

    it('shows the translated permanent weight limit with only Back and blocks every execution path', async () => {
        const fee = queueFee(SOFTWARE);
        renderSection(executableOp());
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        fee.reject(refusedFor(TX_WEIGHT_ERROR_MESSAGES.exceedsLimit));

        const alert = await screen.findByTestId('alert-sheet');
        expect(within(alert).getByText(i18n.t(TX_WEIGHT_ERROR_MESSAGES.exceedsLimit))).toBeTruthy();
        expect(within(alert).queryByText(i18n.t('common:tryAgain'))).toBeNull();
        expect(within(alert).getAllByRole('button')).toHaveLength(1);
        expect(executeFooterButton().disabled).toBe(true);
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('true');
        fireEvent.click(screen.getByTestId('auth-force'));
        expect(approveCalls()).toHaveLength(0);

        fireEvent.click(within(alert).getByText(i18n.t('common:back')));
        await waitFor(() => expect(screen.queryByTestId('alert-sheet')).toBeNull());
        expect(screen.queryByTestId('auth-confirm')).toBeNull();
        expect(feeCalls()).toHaveLength(1);
    });

    it.each([TX_WEIGHT_ERROR_MESSAGES.unavailable, TX_WEIGHT_ERROR_MESSAGES.changed])(
        'shows translated recoverable weight error %s and recovers after retry',
        async (message) => {
            const fee = queueFee(SOFTWARE);
            const retry = queueFee(SOFTWARE);
            renderSection(executableOp());
            openExecute();
            fireEvent.click(screen.getByTestId('pick-software'));
            fee.reject(refusedFor(message));

            const alert = await screen.findByTestId('alert-sheet');
            expect(within(alert).getByText(i18n.t(message))).toBeTruthy();
            expect(executeFooterButton().disabled).toBe(true);
            fireEvent.click(within(alert).getByText(i18n.t('common:tryAgain')));
            await waitFor(() => expect(feeCalls()).toHaveLength(2));
            retry.resolve({ estimatedFeeRao: '100' });
            await waitFor(() => expect(screen.queryByTestId('alert-sheet')).toBeNull());
            expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false');
        },
    );

    it('ignores a stale weight error after selecting another signatory', async () => {
        const stale = queueFee(SOFTWARE);
        const current = queueFee(SECOND);
        renderSection(executableOp());
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        await waitFor(() => expect(feeCalls()).toHaveLength(1));
        fireEvent.click(screen.getByTestId('pick-second'));
        await waitFor(() => expect(feeCalls()).toHaveLength(2));
        current.resolve({ estimatedFeeRao: '100' });
        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));
        await act(async () => {
            stale.reject(new Error(TX_WEIGHT_ERROR_MESSAGES.exceedsLimit));
        });
        await waitFor(() => expect(screen.queryByTestId('alert-sheet')).toBeNull());
        expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false');
        expect(feeBreakdownPropsMock.mock.calls.at(-1)?.[0].items[0].amountRao).toBe('100');
    });

    it('keeps unrecognized weight and RPC errors generic', async () => {
        const fee = queueFee(SOFTWARE);
        renderSection(executableOp());
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        const rawMessage = 'tx:weight.privateRpcDetails';
        fee.reject(new Error(rawMessage));
        const alert = await screen.findByTestId('alert-sheet');
        expect(within(alert).getByText(i18n.t('common:multisigOp.executeFeeEstimateFailedDesc'))).toBeTruthy();
        expect(screen.queryByText(rawMessage)).toBeNull();
        expect(within(alert).getByText(i18n.t('common:tryAgain'))).toBeTruthy();
    });

    it('labels the execution fee with a refund tooltip', async () => {
        renderSection(executableOp());
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));

        await waitFor(() => expect(feeBreakdownPropsMock.mock.calls.at(-1)?.[0].items.length).toBeGreaterThan(0));
        const label = feeBreakdownPropsMock.mock.calls.at(-1)?.[0].items[0].label;
        expect(label.props).toEqual({
            text: i18n.t('common:multisigOp.labelTransactionFee'),
            tooltip: i18n.t('common:multisigOp.executeFeeTooltip'),
        });
    });
});

describe('MultisigOperationSection partial sale', () => {
    const REST = 'What stays (0.3 Alpha) is worth under 0.02 TAO, so the network unstakes it too.';
    const asked = () => sendMessageMock.mock.calls.filter(([type]) => type === 'get_swept_rests');

    beforeEach(() => {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((type: string, payload: any) =>
            type === 'get_swept_rests'
                ? Promise.resolve([{ netuid: 64, amountRao: '300000000', minimumRao: '20000000' }])
                : base(type, payload),
        );
    });

    it.each([
        ['approved', () => renderSection(), openApprove],
        ['executed', () => renderSection(executableOp()), openExecute],
    ])('says what the network unstakes with it when it is %s', async (_, renderIt, open) => {
        renderIt();
        open();
        expect(await screen.findByText(REST)).toBeTruthy();
        expect(asked()).toEqual([['get_swept_rests', { address: MULTISIG, callDataHex: '0x0400' }]]);
    });

    it('asks once the call data is entered, and never to cancel', async () => {
        renderSection(executableOp({ callDataHex: null }));
        openExecute();
        await act(async () => {});
        expect(asked()).toEqual([]);
        const input = within(screen.getByTestId('bottom-sheet')).getByPlaceholderText('0x...');
        fireEvent.input(input, { target: { value: '0x0400' } });
        expect(await screen.findByText(REST)).toBeTruthy();
        cleanup();

        sendMessageMock.mockClear();
        renderSection();
        fireEvent.click(screen.getByText(i18n.t('common:multisigOp.cancelAction')));
        fireEvent.click(screen.getByText(i18n.t('common:multisigOp.cancelAlertConfirm')));
        await act(async () => {});
        expect(asked()).toEqual([]);
    });
});

describe('MultisigOperationSection manual call data for Execute', () => {
    function mockDecode(decode: (hex: string) => Promise<unknown>): void {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((type: string, payload: any) =>
            type === 'decode_call_data' ? decode(payload.hex) : base(type, payload),
        );
    }
    function decodeCalls(): unknown[][] {
        return sendMessageMock.mock.calls.filter(([type]) => type === 'decode_call_data');
    }
    function typeCallData(value: string): void {
        const input = within(screen.getByTestId('bottom-sheet')).getByPlaceholderText('0x...');
        fireEvent.input(input, { target: { value } });
    }

    it('keeps the signer and skips the estimate while the entered hex does not decode', async () => {
        mockDecode(() => Promise.resolve(undefined));
        renderSection(executableOp({ callDataHex: null }));
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        typeCallData('0x0500');

        await waitFor(() => expect(decodeCalls()).toHaveLength(1));
        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));
        expect(feeCalls()).toHaveLength(0);
        expect(screen.queryByTestId('alert-sheet')).toBeNull();
        expect(screen.getByTestId('fee-breakdown').getAttribute('data-loading')).toBe('false');
        expect(executeFooterButton()).toBeTruthy();
    });

    it('ignores a decode result that arrives after the entered hex changed', async () => {
        const firstDecode = deferred<unknown>();
        mockDecode((hex) => (hex === '0x0500' ? firstDecode.promise : Promise.resolve({ section: 'balances' })));
        const fee = queueFee(SOFTWARE);
        renderSection(executableOp({ callDataHex: null }));
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        typeCallData('0x0500');
        await waitFor(() => expect(decodeCalls()).toHaveLength(1));
        typeCallData('0x0400');
        await waitFor(() => expect(feeCalls()).toHaveLength(1));
        expect(feeCalls()[0][1]).toEqual(expect.objectContaining({ innerCallHex: '0x0400' }));

        firstDecode.resolve(undefined);
        fee.resolve({ estimatedFeeRao: '100' });
        await waitFor(() => expect(screen.getByTestId('auth-confirm').getAttribute('data-disabled')).toBe('false'));
        expect(feeCalls()).toHaveLength(1);
        expect(feeBreakdownPropsMock.mock.calls.at(-1)?.[0].items[0].amountRao).toBe('100');
    });

    it('shows the execution error with retry when decoding the entered hex fails', async () => {
        let attempts = 0;
        mockDecode(() => (++attempts === 1 ? Promise.reject(new Error('offline')) : Promise.resolve({})));
        renderSection(executableOp({ callDataHex: null }));
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        typeCallData('0x0400');

        const alert = await screen.findByTestId('alert-sheet');
        expect(within(alert).getByText(i18n.t('common:multisigOp.executeFeeEstimateFailedTitle'))).toBeTruthy();
        fireEvent.click(within(alert).getByText(i18n.t('common:tryAgain')));
        await waitFor(() => expect(feeCalls()).toHaveLength(1));
        await waitFor(() => expect(screen.queryByTestId('alert-sheet')).toBeNull());
    });

    it('does not decode cached call data before estimating', async () => {
        renderSection(executableOp());
        openExecute();
        fireEvent.click(screen.getByTestId('pick-software'));
        await waitFor(() => expect(feeCalls()).toHaveLength(1));
        expect(decodeCalls()).toHaveLength(0);
    });
});
