/**
 * Unit tests for src/ui/popup/screens/send-taox (src/ui/popup/screens/send-tao.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});
import { DEFAULT_STAKING_PREFERENCES } from '../../../shared/staking-preferences';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { SendTao } from './SendTao';
import { walletState, selectedAddress, newOperationPureProxy } from '../../lib/store';
import { KIND, type PureProxyMetaEntry, type ProxyRelationship } from '../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES, REVIEW_PROMPT_STORAGE_KEY } from '../../../shared/constants';
import { reviewPromptVisible } from '../../lib/review-prompt';
import { screenStack } from '../../lib/navigate';
import type { TxOperationStatus } from '../../../shared/types';

const { sendMessageMock, popMock, pushMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
    pushMock: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../lib/navigate', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../lib/navigate')>();
    return {
        ...actual,
        pop: (...args: unknown[]) => popMock(...args),
        push: (...args: unknown[]) => pushMock(...args),
    };
});

vi.mock('../../../shared/vault-settings', () => ({
    isVaultV7Enabled: vi.fn(async () => false),
    setVaultV7Enabled: vi.fn(async () => undefined),
}));
vi.mock('../../components/OperationDetailsSheet', () => ({
    OperationDetailsSheet: () => null,
}));

const SENDER_ADDRESS = '5Fxune7f71ZbpP2FoY3mhYcmM596Erhv1gRue4nsPwkxMR4n';
const VALID_RECIPIENT = '5FxP1CGMfQdetov1bgdmBiSPEe58LvpGfevEFyC6r54pQLVu';
const ADDR_PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_CONTROLLER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_MULTISIG = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';

function setup(available = 6.8262) {
    const balanceRao = Math.floor(available * 1_000_000_000).toString();
    walletState.value = {
        hasVault: true,
        isLocked: false,
        accounts: [
            {
                id: 'acct_roman',
                label: 'Roman',
                address: SENDER_ADDRESS,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
        ],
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
    selectedAddress.value = SENDER_ADDRESS;
    sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
        if (action === 'get_account_balances') {
            return Promise.resolve({ [SENDER_ADDRESS]: balanceRao });
        }
        return Promise.resolve({});
    });
}

describe('SendTao — review invitation after result closure', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        setup();
        newOperationPureProxy.value = null;
        localStorage.clear();
        localStorage.setItem(REVIEW_PROMPT_STORAGE_KEY, JSON.stringify({ successes: 2, disabled: false }));
        reviewPromptVisible.value = false;
        screenStack.value = ['home', 'send'];
    });
    afterEach(cleanup);

    async function submit(patch: Partial<TxOperationStatus> = {}) {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '100000' });
            if (action === 'start_send_tao') return Promise.resolve({ operationId: 'send-review-op' });
            if (action === 'get_tx_operation_status')
                return Promise.resolve({
                    operationId: 'send-review-op',
                    kind: 'transfer',
                    signerKind: 'software',
                    phase: 'done',
                    txHash: '0xtx',
                    blockHash: '0xblock',
                    createdAt: 0,
                    updatedAt: 0,
                    ...patch,
                });
            return base(action, payload);
        });
        render(<SendTao />);
        await screen.findByText('6.8262 TAO');
        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '1' } });
        fireEvent.click(screen.getByText('Review transfer'));
        await screen.findByText('Confirm Send');
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'TestPass1!' } });
        fireEvent.click(screen.getByText('Confirm & Send'));
    }

    it('waits for Done and ignores an explorer click', async () => {
        await submit();
        const done = await screen.findByRole('button', { name: 'Done' });
        expect(reviewPromptVisible.value).toBe(false);
        fireEvent.click(screen.getByRole('link'));
        expect(reviewPromptVisible.value).toBe(false);
        fireEvent.click(done);
        expect(screenStack.value).toEqual(['home']);
        expect(reviewPromptVisible.value).toBe(true);
    });

    it('honors permanent opt-out while still closing the result', async () => {
        localStorage.setItem(REVIEW_PROMPT_STORAGE_KEY, JSON.stringify({ successes: 2, disabled: true }));
        await submit();
        fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
        expect(screenStack.value).toEqual(['home']);
        expect(reviewPromptVisible.value).toBe(false);
    });

    it('breaks the accumulated run when submission fails', async () => {
        await submit({ phase: 'error', error: 'Send failed for test' });
        await screen.findByText('Send failed for test');
        expect(JSON.parse(localStorage.getItem(REVIEW_PROMPT_STORAGE_KEY)!)).toMatchObject({ successes: 0 });
        expect(reviewPromptVisible.value).toBe(false);
    });
});

describe('SendTao — an order under way', () => {
    afterEach(cleanup);

    it('keeps its review up until its end', async () => {
        sendMessageMock.mockReset();
        setup();
        newOperationPureProxy.value = null;
        screenStack.value = ['home', 'send'];
        const status = { operationId: 'op', phase: 'submitting', error: undefined as string | undefined };
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) => {
            if (action === 'estimate_fee') return { estimatedFeeRao: '100000' };
            if (action === 'start_send_tao') return { operationId: 'op' };
            return action === 'get_tx_operation_status' ? { ...status } : base(action, payload);
        });
        render(<SendTao />);
        await screen.findByText('6.8262 TAO');
        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '1' } });
        fireEvent.click(screen.getByText('Review transfer'));
        await screen.findByText('Confirm Send');
        expect(screen.getByLabelText('Go back')).toBeTruthy();
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'pw' } });
        fireEvent.click(screen.getByText('Confirm & Send'));
        expect(screen.queryByLabelText('Go back')).toBeNull();
        await vi.waitFor(() => expect(sendMessageMock.mock.lastCall?.[0]).toBe('get_tx_operation_status'));
        expect(screen.queryByLabelText('Go back')).toBeNull();
        Object.assign(status, { phase: 'error', error: 'Refused' });
        expect(await screen.findByLabelText('Go back', undefined, { timeout: 3_000 })).toBeTruthy();
    });
});

describe('SendTao — amount input validation', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        setup();
    });
    afterEach(cleanup);

    it('allows digits and a single decimal point', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '1.5' } });
        expect(input.value).toBe('1.5');
    });

    it('strips letters from input', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '1abc5' } });
        expect(input.value).toBe('15');
    });

    it('strips commas from input', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '1,000.5' } });
        expect(input.value).toBe('1000.5');
    });

    it('prevents multiple decimal points', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '1.2.3' } });
        expect(input.value).toBe('1.23');
    });

    it('allows plain integer input', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '100' } });
        expect(input.value).toBe('100');
    });

    it('allows leading decimal (e.g. ".5")', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '.5' } });
        expect(input.value).toBe('.5');
    });

    it('drops a sign and spells an exponent out', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '-1.5e3' } });
        expect(input.value).toBe('1500');
    });
});

describe('SendTao — insufficient / range guard', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        setup(6.8262);
    });
    afterEach(cleanup);

    it('disables Review transfer when amount exceeds balance', async () => {
        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '10' } });

        expect((screen.getByText('Review transfer') as HTMLButtonElement).disabled).toBe(true);
    });

    it('keeps Review transfer enabled when amount equals balance (Max)', async () => {
        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.click(screen.getByText('Max'));

        expect((screen.getByText('Review transfer') as HTMLButtonElement).disabled).toBe(false);
    });

    it('does not call estimate_fee for an out-of-range huge amount', async () => {
        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '9'.repeat(40) } });
        fireEvent.click(screen.getByText('Review transfer'));

        expect(sendMessageMock).not.toHaveBeenCalledWith('estimate_fee', expect.anything());
    });

    it('waits for the current balance before manual direct review or Enter', async () => {
        let resolveBalance!: (result: Record<string, string>) => void;
        const balancePromise = new Promise<Record<string, string>>((resolve) => {
            resolveBalance = resolve;
        });
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_account_balances') return balancePromise;
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '125000000' });
            return Promise.resolve({});
        });

        render(<SendTao />);
        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        const amountInput = screen.getByPlaceholderText('0.00');
        fireEvent.input(amountInput, { target: { value: '1' } });

        const review = screen.getByText('Review transfer') as HTMLButtonElement;
        expect(review.disabled).toBe(true);
        fireEvent.keyDown(amountInput, { key: 'Enter' });
        fireEvent.click(review);
        expect(sendMessageMock).not.toHaveBeenCalledWith('estimate_fee', expect.anything());
        expect(screen.queryByText('Confirm Send')).toBeNull();

        resolveBalance({ [SENDER_ADDRESS]: '6826200000' });
        await vi.waitFor(() => expect(review.disabled).toBe(false));
        fireEvent.click(review);

        await vi.waitFor(() => expect(screen.getByText('Confirm Send')).toBeTruthy());
    });

    it('does not use a balance loaded for a previous network', async () => {
        let resolveCurrentBalance!: (result: Record<string, string>) => void;
        const currentBalancePromise = new Promise<Record<string, string>>((resolve) => {
            resolveCurrentBalance = resolve;
        });
        let balanceRequestCount = 0;
        sendMessageMock.mockImplementation((action: string, payload?: { addresses?: string[] }) => {
            if (action === 'get_account_balances') {
                if (payload?.addresses?.[0] !== SENDER_ADDRESS) {
                    return Promise.resolve({ [VALID_RECIPIENT]: '0' });
                }
                balanceRequestCount += 1;
                if (balanceRequestCount === 1) return Promise.resolve({ [SENDER_ADDRESS]: '6826200000' });
                return currentBalancePromise;
            }
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '125000000' });
            return Promise.resolve({});
        });

        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());
        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '6' } });
        const review = screen.getByText('Review transfer') as HTMLButtonElement;
        expect(review.disabled).toBe(false);

        walletState.value = {
            ...walletState.value,
            network: {
                ...walletState.value.network,
                genesisHash: `0x${'11'.repeat(32)}`,
                rpcEndpoint: 'ws://127.0.0.1:19944',
            },
        };

        await vi.waitFor(() => expect(review.disabled).toBe(true));
        await vi.waitFor(() => expect(balanceRequestCount).toBe(2));
        fireEvent.click(review);
        expect(sendMessageMock).not.toHaveBeenCalledWith('estimate_fee', expect.anything());
        expect(screen.queryByText('Confirm Send')).toBeNull();

        resolveCurrentBalance({ [SENDER_ADDRESS]: '1000000000' });
        await vi.waitFor(() => expect(screen.getByText('1 TAO')).toBeTruthy());
        expect(review.disabled).toBe(true);
    });

    it('rejects a manually entered full balance after fee estimation', async () => {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '125000000' });
            return base(action, payload);
        });

        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '6.8262' } });
        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => {
            expect(screen.getByText('Insufficient balance to cover network fee.')).toBeTruthy();
        });
        expect(sendMessageMock).toHaveBeenCalledWith(
            'estimate_fee',
            expect.objectContaining({ amountRao: '6826200000', isMaxSend: false }),
        );
        expect((screen.getByPlaceholderText('0.00') as HTMLInputElement).value).toBe('6.8262');
        expect(screen.queryByText('Confirm Send')).toBeNull();
        expect(sendMessageMock).not.toHaveBeenCalledWith('start_send_tao', expect.anything());
    });

    it('allows a manual direct amount plus fee equal to the sender balance', async () => {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '125000000' });
            return base(action, payload);
        });

        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '6.7012' } });
        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => expect(screen.getByText('Confirm Send')).toBeTruthy());
        expect(screen.queryByText('Insufficient balance to cover network fee.')).toBeNull();
        expect(sendMessageMock).toHaveBeenCalledWith(
            'estimate_fee',
            expect.objectContaining({ amountRao: '6701200000', isMaxSend: false }),
        );
    });

    it('ignores a stale manual-direct fee estimate after the draft changes', async () => {
        let resolveEstimate!: (result: { estimatedFeeRao: string }) => void;
        const estimatePromise = new Promise<{ estimatedFeeRao: string }>((resolve) => {
            resolveEstimate = resolve;
        });
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee') return estimatePromise;
            return base(action, payload);
        });

        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '1' } });
        fireEvent.click(screen.getByText('Review transfer'));
        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_fee',
                expect.objectContaining({ amountRao: '1000000000', isMaxSend: false }),
            );
        });

        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '6.8262' } });
        resolveEstimate({ estimatedFeeRao: '125000000' });

        await vi.waitFor(() => {
            expect((screen.getByText('Review transfer') as HTMLButtonElement).disabled).toBe(false);
        });
        expect(screen.queryByText('Confirm Send')).toBeNull();

        fireEvent.click(screen.getByText('Review transfer'));
        await vi.waitFor(() => {
            expect(screen.getByText('Insufficient balance to cover network fee.')).toBeTruthy();
        });
        expect(screen.queryByText('Confirm Send')).toBeNull();
        expect(sendMessageMock).not.toHaveBeenCalledWith('start_send_tao', expect.anything());
    });
});

describe('SendTao — self-send validation', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        setup();
    });
    afterEach(cleanup);

    it('shows warning when recipient equals sender address', () => {
        render(<SendTao />);
        const recipientInput = screen.getByPlaceholderText('5...') as HTMLInputElement;

        fireEvent.input(recipientInput, { target: { value: SENDER_ADDRESS } });

        expect(
            screen.getByText('Sending to your own address is a no-op (funds stay in place, fee will be charged).'),
        ).toBeTruthy();
    });

    it('does NOT disable Review transfer button for self-send', async () => {
        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());
        const recipientInput = screen.getByPlaceholderText('5...') as HTMLInputElement;
        const amountInput = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        fireEvent.input(recipientInput, { target: { value: SENDER_ADDRESS } });
        fireEvent.input(amountInput, { target: { value: '1' } });

        const continueBtn = screen.getByText('Review transfer');
        expect((continueBtn as HTMLButtonElement).disabled).toBe(false);
    });

    it('shows resolved recipient card for a valid address', () => {
        render(<SendTao />);
        const recipientInput = screen.getByPlaceholderText('5...') as HTMLInputElement;

        fireEvent.input(recipientInput, { target: { value: VALID_RECIPIENT } });

        expect(screen.queryByPlaceholderText('5...')).toBeNull();
        const recipientTruncated = VALID_RECIPIENT.slice(0, 8) + '...' + VALID_RECIPIENT.slice(-6);
        expect(screen.getByText(recipientTruncated)).toBeTruthy();
    });

    it('allows estimate_fee for self-send (no longer blocking)', async () => {
        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());
        const recipientInput = screen.getByPlaceholderText('5...') as HTMLInputElement;
        const amountInput = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        fireEvent.input(recipientInput, { target: { value: SENDER_ADDRESS } });
        fireEvent.input(amountInput, { target: { value: '1' } });
        fireEvent.click(screen.getByText('Review transfer'));

        expect(sendMessageMock).toHaveBeenCalledWith('estimate_fee', expect.anything());
    });
});

describe('SendTao — address validation edge cases', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        setup();
    });
    afterEach(cleanup);

    it('rejects address that is too short', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('5...') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '5GTZtWVdKjQjBh' } });

        expect(screen.getByText('Invalid SS58 address.')).toBeTruthy();
    });

    it('rejects address not starting with 5', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('5...') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '1' + VALID_RECIPIENT.slice(1) } });

        expect(screen.getByText('Invalid SS58 address.')).toBeTruthy();
    });

    it('rejects address with invalid characters (0, O, I, l)', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('5...') as HTMLInputElement;

        const badAddress = '5' + '0'.repeat(47);
        fireEvent.input(input, { target: { value: badAddress } });

        expect(screen.getByText('Invalid SS58 address.')).toBeTruthy();
    });

    it('shows no validation feedback for empty input', () => {
        render(<SendTao />);
        const input = screen.getByPlaceholderText('5...') as HTMLInputElement;

        fireEvent.input(input, { target: { value: '' } });

        expect(screen.queryByText('Valid address')).toBeNull();
        expect(screen.queryByText('Invalid SS58 address.')).toBeNull();
    });
});

describe('SendTao — Max button', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
    });
    afterEach(cleanup);

    it('fills amount with available balance', async () => {
        setup(6.8262);
        render(<SendTao />);

        await vi.waitFor(() => {
            expect(screen.getByText('6.8262 TAO')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Max'));
        const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        expect(input.value).toBe('6.8262');
    });

    it('fills quarter and half balance from quick actions', async () => {
        setup(8);
        render(<SendTao />);

        await vi.waitFor(() => expect(screen.getByText('8 TAO')).toBeTruthy());
        const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        fireEvent.click(screen.getByText('25%'));
        expect(input.value).toBe('2');

        fireEvent.click(screen.getByText('50%'));
        expect(input.value).toBe('4');
    });

    it('does nothing when balance is zero', async () => {
        setup(0);
        render(<SendTao />);

        await vi.waitFor(() => {
            expect(screen.getByText('0 TAO')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Max'));
        const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;

        expect(input.value).toBe('');
    });

    it('sends isMaxSend: true in estimate_fee after Max + Review transfer', async () => {
        setup(6.8262);
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee')
                return Promise.resolve({
                    estimatedFeeRao: '125000000',
                    transferQuote: {
                        estimatedAmountRao: '6701200000',
                        registrationDepositRao: '0',
                        feePayer: SENDER_ADDRESS,
                        fundsOwner: SENDER_ADDRESS,
                    },
                });
            return base(action, payload);
        });

        render(<SendTao />);

        await vi.waitFor(() => {
            expect(screen.getByText('6.8262 TAO')).toBeTruthy();
        });

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.click(screen.getByText('Max'));
        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_fee',
                expect.objectContaining({
                    isMaxSend: true,
                }),
            );
        });
        await vi.waitFor(() => expect(screen.getByText('Confirm Send')).toBeTruthy());
        expect(screen.getByText('6.7012 TAO')).toBeTruthy();
        expect(screen.getAllByText('6.8262 TAO')).toHaveLength(2);
    });

    it('invalidates a direct Max draft and stale fee estimate after a network change', async () => {
        setup(6.8262);
        let resolveEstimate!: (result: { estimatedFeeRao: string }) => void;
        const estimatePromise = new Promise<{ estimatedFeeRao: string }>((resolve) => {
            resolveEstimate = resolve;
        });
        let resolveCurrentBalance!: (result: Record<string, string>) => void;
        const currentBalancePromise = new Promise<Record<string, string>>((resolve) => {
            resolveCurrentBalance = resolve;
        });
        let senderBalanceRequestCount = 0;
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: { addresses?: string[] }) => {
            if (action === 'get_account_balances' && payload?.addresses?.[0] === SENDER_ADDRESS) {
                senderBalanceRequestCount += 1;
                if (senderBalanceRequestCount === 1) return Promise.resolve({ [SENDER_ADDRESS]: '6826200000' });
                return currentBalancePromise;
            }
            if (action === 'estimate_fee') return estimatePromise;
            return base(action, payload);
        });

        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());
        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.click(screen.getByText('Max'));
        fireEvent.click(screen.getByText('Review transfer'));
        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('estimate_fee', expect.objectContaining({ isMaxSend: true }));
        });

        walletState.value = {
            ...walletState.value,
            network: {
                ...walletState.value.network,
                genesisHash: `0x${'22'.repeat(32)}`,
                rpcEndpoint: 'ws://127.0.0.1:29944',
            },
        };
        await vi.waitFor(() => expect(senderBalanceRequestCount).toBe(2));
        resolveEstimate({ estimatedFeeRao: '125000000' });

        await vi.waitFor(() => {
            expect((screen.getByText('Review transfer') as HTMLButtonElement).disabled).toBe(true);
        });
        expect(screen.queryByText('Confirm Send')).toBeNull();
        expect(sendMessageMock).not.toHaveBeenCalledWith('start_send_tao', expect.anything());

        const amountInput = screen.getByPlaceholderText('0.00');
        fireEvent.click(screen.getByText('Review transfer'));
        fireEvent.keyDown(amountInput, { key: 'Enter' });
        expect(sendMessageMock.mock.calls.filter(([action]) => action === 'estimate_fee')).toHaveLength(1);

        resolveCurrentBalance({ [SENDER_ADDRESS]: '6826200000' });
        await vi.waitFor(() => {
            expect((screen.getByText('Review transfer') as HTMLButtonElement).disabled).toBe(false);
        });
    });
});

describe('SendTao — confirm screen', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        setup();
    });
    afterEach(cleanup);

    it('shows identicon and truncated address for both From and To', async () => {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '125000000' });
            return base(action, payload);
        });

        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '0.01' } });
        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => {
            expect(screen.getByText('Confirm Send')).toBeTruthy();
        });

        expect(screen.getByText('From')).toBeTruthy();
        expect(screen.getByText('To')).toBeTruthy();

        const fromTruncated = SENDER_ADDRESS.slice(0, 8) + '...' + SENDER_ADDRESS.slice(-6);
        const toTruncated = VALID_RECIPIENT.slice(0, 8) + '...' + VALID_RECIPIENT.slice(-6);
        expect(screen.getByText(fromTruncated)).toBeTruthy();
        expect(screen.getByText(toTruncated)).toBeTruthy();
    });

    it('displays amount, fee, and total correctly', async () => {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '100000' });
            return base(action, payload);
        });

        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '1' } });
        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => {
            expect(screen.getByText('Confirm Send')).toBeTruthy();
        });

        expect(screen.getByText('1 TAO')).toBeTruthy();
        expect(screen.getByText('0.0001 TAO')).toBeTruthy();
        expect(screen.getByText('1.0001 TAO')).toBeTruthy();
    });

    it('Back button returns to form without losing data', async () => {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '100000' });
            return base(action, payload);
        });

        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '2.5' } });
        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => {
            expect(screen.getByText('Confirm Send')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Back'));

        await vi.waitFor(() => {
            expect(screen.getByText('Send TAO')).toBeTruthy();
        });

        const amountInput = screen.getByPlaceholderText('0.00') as HTMLInputElement;
        expect(amountInput.value).toBe('2.5');
    });
});

describe('SendTao — password verification on confirm screen', () => {
    async function goToConfirmScreen() {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '100000' });
            if (action === 'start_send_tao') return Promise.resolve({ operationId: 'txop-default' });
            return base(action, payload);
        });
        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '1' } });
        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => {
            expect(screen.getByText('Confirm Send')).toBeTruthy();
        });
    }

    beforeEach(() => {
        sendMessageMock.mockReset();
        setup();
    });
    afterEach(cleanup);

    it('shows password input on confirm screen', async () => {
        await goToConfirmScreen();
        expect(screen.getByPlaceholderText('Enter your wallet password')).toBeTruthy();
    });

    it('disables Confirm & Send button when password is empty', async () => {
        await goToConfirmScreen();
        const btn = screen.getByText('Confirm & Send');
        expect((btn as HTMLButtonElement).disabled).toBe(true);
    });

    it('enables Confirm & Send button when password is entered', async () => {
        await goToConfirmScreen();
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'MyPass1!' } });
        const btn = screen.getByText('Confirm & Send');
        expect((btn as HTMLButtonElement).disabled).toBe(false);
    });

    it('sends password to background with start_send_tao message', async () => {
        await goToConfirmScreen();
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'start_send_tao') return Promise.resolve({ operationId: 'txop-1' });
            return base(action, payload);
        });

        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), {
            target: { value: 'SecurePass1!' },
        });
        fireEvent.click(screen.getByText('Confirm & Send'));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_send_tao',
                expect.objectContaining({ password: 'SecurePass1!' }),
            );
        });
    });

    it('displays error when password is rejected', async () => {
        await goToConfirmScreen();
        sendMessageMock.mockRejectedValueOnce(new Error('Invalid password'));

        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'WrongPass' } });
        fireEvent.click(screen.getByText('Confirm & Send'));

        await vi.waitFor(() => {
            expect(screen.getByText('Invalid password')).toBeTruthy();
        });
    });

    it('clears password when going back to form', async () => {
        await goToConfirmScreen();
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'MyPass' } });
        fireEvent.click(screen.getByText('Back'));

        await vi.waitFor(() => {
            expect(screen.getByText('Send TAO')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => {
            expect(screen.getByText('Confirm Send')).toBeTruthy();
        });

        const pwInput = screen.getByPlaceholderText('Enter your wallet password') as HTMLInputElement;
        expect(pwInput.value).toBe('');
    });
});

const ADDR_WATCH_ONLY = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

describe('SendTao — regular proxy as sender', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        const balanceRao = Math.floor(3.5 * 1_000_000_000).toString();
        const regularProxyRel: ProxyRelationship = {
            id: 'rel_reg_1',
            kind: KIND.proxy,
            delegateAddress: ADDR_CONTROLLER,
            realAddress: ADDR_WATCH_ONLY,
            proxyType: 'Any',
            delay: 0,
            createdAt: '2024-01-01T00:00:00.000Z',
            realPaysFee: false,
            verified: true,
        };
        walletState.value = {
            hasVault: true,
            isLocked: false,
            accounts: [
                {
                    id: 'watch1',
                    label: 'Watched Account',
                    address: ADDR_WATCH_ONLY,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.watch_only },
                },
                {
                    id: 'ctrl1',
                    label: 'Controller',
                    address: ADDR_CONTROLLER,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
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
            proxyRelationships: [regularProxyRel],
            pendingAnnouncements: [],
            pureProxyMetas: [],
            taoPriceInFiat: null,
            fiatCurrency: 'usd',
            stakingPreferences: DEFAULT_STAKING_PREFERENCES,
            minStakeRao: null,
        };
        selectedAddress.value = ADDR_WATCH_ONLY;
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_account_balances') {
                return Promise.resolve({ [ADDR_WATCH_ONLY]: balanceRao });
            }
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '125000000' });
            return Promise.resolve({});
        });
    });
    afterEach(cleanup);

    it('includes watch-only account with regular proxy delegate in eligible senders', () => {
        render(<SendTao />);
        expect(screen.getByText('Send TAO')).toBeTruthy();
        expect(popMock).not.toHaveBeenCalled();
    });

    it('calls estimate_fee with controller address and viaPureProxy for regular proxy', async () => {
        render(<SendTao />);

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '0.01' } });
        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_fee',
                expect.objectContaining({
                    fromAddress: ADDR_CONTROLLER,
                    toAddress: VALID_RECIPIENT,
                    viaPureProxy: { pureAddress: ADDR_WATCH_ONLY, proxyType: 'Any' },
                }),
            );
        });
    });

    it('ends on what was sent, though its proxy has got a delay since', async () => {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) => {
            if (action === 'start_send_tao') {
                const [relation] = walletState.value.proxyRelationships;
                walletState.value = { ...walletState.value, proxyRelationships: [{ ...relation, delay: 10 }] };
                return { operationId: 'op' };
            }
            if (action === 'get_tx_operation_status') return { operationId: 'op', phase: 'done', txHash: '0xtx' };
            return base(action, payload);
        });
        render(<SendTao />);
        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '0.01' } });
        fireEvent.click(screen.getByText('Review transfer'));
        await screen.findByText('Confirm Send');
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'pw' } });
        fireEvent.click(screen.getByText('Confirm & Send'));
        expect(await screen.findByText('Send complete')).toBeTruthy();
        expect(screen.getByText('0.01 TAO sent to')).toBeTruthy();
    });

    describe('when several types may act for it', () => {
        const relation = (delegateAddress: string, proxyType: string): ProxyRelationship => ({
            ...walletState.value.proxyRelationships[0],
            id: `${delegateAddress}:${proxyType}`,
            delegateAddress,
            proxyType,
        });
        const open = async (relationships: ProxyRelationship[], answers: Record<string, () => unknown> = {}) => {
            const second = { ...walletState.value.accounts[1], id: 'ctrl2', label: 'Payer', address: SENDER_ADDRESS };
            walletState.value = {
                ...walletState.value,
                accounts: [...walletState.value.accounts, second],
                proxyRelationships: relationships,
            };
            const types = Object.entries({ Staking: false, Transfer: true });
            const asked = sendMessageMock.getMockImplementation()!;
            sendMessageMock.mockImplementation(async (action: string, payload: unknown) => {
                if (action === 'get_proxy_types')
                    return types.map(([name, sendsTao], index) => ({ name, index, deprecated: false, sendsTao }));
                return answers[action]?.() ?? asked(action, payload);
            });
            render(<SendTao />);
            await vi.waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('get_proxy_types'));
            await act(async () => {});
        };
        const review = async (...form: Parameters<typeof open>) => {
            await open(...form);
            fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
            fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '0.01' } });
            fireEvent.click(screen.getByText('Review transfer'));
            await vi.waitFor(() =>
                expect(sendMessageMock.mock.calls.map(([action]) => action)).toContain('estimate_fee'),
            );
            return sendMessageMock.mock.calls.find(([action]) => action === 'estimate_fee')![1];
        };

        it('signs with the delegate whose type may send TAO', async () => {
            const relationships = [relation(ADDR_CONTROLLER, 'Staking'), relation(SENDER_ADDRESS, 'Transfer')];
            expect(await review(relationships)).toMatchObject({
                fromAddress: SENDER_ADDRESS,
                viaPureProxy: { pureAddress: ADDR_WATCH_ONLY, proxyType: 'Transfer' },
            });
        });

        it('names the type when none may', async () => {
            const refusal = 'Proxy type "Staking" is not allowed for this call.';
            const estimate_fee = () => Promise.reject(new Error(refusal));
            const pure = { ...walletState.value.accounts[0], address: ADDR_PURE, signer: { kind: KIND.pure_proxy } };
            walletState.value = { ...walletState.value, accounts: [pure, walletState.value.accounts[1]] };
            selectedAddress.value = ADDR_PURE;
            const held = { ...relation(ADDR_CONTROLLER, 'Staking'), kind: KIND.pure_proxy, realAddress: ADDR_PURE };
            expect(await review([held], { estimate_fee })).toMatchObject({
                fromAddress: ADDR_CONTROLLER,
                viaPureProxy: { pureAddress: ADDR_PURE, proxyType: 'Staking' },
            });
            expect(await screen.findByText(refusal)).toBeTruthy();
        });

        it.each([
            ['Staking', 0],
            ['Transfer', 1],
        ])('offers as a sender an account that %s acts for: %i', async (proxyType, offered) => {
            selectedAddress.value = ADDR_CONTROLLER;
            await open([relation(ADDR_CONTROLLER, proxyType)]);
            fireEvent.click(screen.getAllByText('Controller')[0]);
            expect(screen.queryAllByText('Watched Account')).toHaveLength(offered);
        });
    });

    it('pops watch-only account without proxy delegate', () => {
        walletState.value = {
            ...walletState.value,
            proxyRelationships: [],
        };
        render(<SendTao />);
        expect(popMock).toHaveBeenCalled();
    });
});

describe('SendTao — Pure Proxy as sender', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        const balanceRao = Math.floor(6.8262 * 1_000_000_000).toString();
        const pureMeta = {
            spawner: ADDR_CONTROLLER,
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight: 100,
            creationExtrinsicIndex: 1,
        };
        const pureProxyRel: ProxyRelationship = {
            id: 'rel_1',
            kind: KIND.pure_proxy,
            delegateAddress: ADDR_CONTROLLER,
            realAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
            createdAt: '2024-01-01T00:00:00.000Z',
            realPaysFee: false,
            verified: true,
        };
        const pureProxyMetaEntry: PureProxyMetaEntry = {
            address: ADDR_PURE,
            ...pureMeta,
        };
        walletState.value = {
            hasVault: true,
            isLocked: false,
            accounts: [
                {
                    id: 'pure1',
                    label: 'Pure',
                    address: ADDR_PURE,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.pure_proxy },
                },
                {
                    id: 'ctrl1',
                    label: 'Controller',
                    address: ADDR_CONTROLLER,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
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
            proxyRelationships: [pureProxyRel],
            pendingAnnouncements: [],
            pureProxyMetas: [pureProxyMetaEntry],
            taoPriceInFiat: null,
            fiatCurrency: 'usd',
            stakingPreferences: DEFAULT_STAKING_PREFERENCES,
            minStakeRao: null,
        };
        selectedAddress.value = ADDR_PURE;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'get_account_balances') {
                return Promise.resolve({ [ADDR_PURE]: balanceRao });
            }
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '125000000' });
            return Promise.resolve({});
        });
    });
    afterEach(cleanup);

    it('calls estimate_fee with controller address and viaPureProxy', async () => {
        render(<SendTao />);

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '0.01' } });
        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_fee',
                expect.objectContaining({
                    fromAddress: ADDR_CONTROLLER,
                    toAddress: VALID_RECIPIENT,
                    viaPureProxy: { pureAddress: ADDR_PURE, proxyType: 'Any' },
                }),
            );
        });
    });

    it('confirm screen shows Signed by, network fee label, and hides Total', async () => {
        render(<SendTao />);

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '1' } });
        fireEvent.click(screen.getByText('Review transfer'));

        await vi.waitFor(() => {
            expect(screen.getByText('Confirm Send')).toBeTruthy();
        });

        expect(screen.getByText('Signed by')).toBeTruthy();
        expect(screen.getByText('Network fee')).toBeTruthy();
        expect(screen.queryByText('Total')).toBeNull();
    });
});

describe('SendTao — multisig as sender', () => {
    function setupMultisig() {
        walletState.value = {
            hasVault: true,
            isLocked: false,
            accounts: [
                {
                    id: 'msig1',
                    label: 'MyMultisig',
                    address: ADDR_MULTISIG,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.multisig, signatories: [SENDER_ADDRESS, ADDR_CONTROLLER], threshold: 2 },
                },
                {
                    id: 'acct_roman',
                    label: 'Roman',
                    address: SENDER_ADDRESS,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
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
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_account_balances') {
                return Promise.resolve({ [ADDR_MULTISIG]: '0', [SENDER_ADDRESS]: '6826200000' });
            }
            return Promise.resolve({});
        });
    }

    beforeEach(() => {
        sendMessageMock.mockReset();
        popMock.mockReset();
        pushMock.mockReset();
        newOperationPureProxy.value = null;
    });
    afterEach(cleanup);

    it('shows AlertSheet when active account is multisig', () => {
        setupMultisig();
        selectedAddress.value = ADDR_MULTISIG;
        render(<SendTao />);
        expect(screen.getByText('Multisig account')).toBeTruthy();
        expect(screen.getByText('To send funds from a multisig, create a transfer operation.')).toBeTruthy();
    });

    it('navigates to multisig-initiate on Create Operation click', () => {
        setupMultisig();
        selectedAddress.value = ADDR_MULTISIG;
        render(<SendTao />);
        fireEvent.click(screen.getByText('Create operation'));
        expect(pushMock).toHaveBeenCalledWith('multisig-initiate');
        expect(selectedAddress.value).toBe(ADDR_MULTISIG);
        expect(newOperationPureProxy.value).toBeNull();
    });

    it('pops on Cancel click for direct multisig', () => {
        setupMultisig();
        selectedAddress.value = ADDR_MULTISIG;
        render(<SendTao />);
        fireEvent.click(screen.getByText('Cancel'));
        expect(popMock).toHaveBeenCalled();
    });

    it('shows AlertSheet when multisig selected in sender picker', () => {
        setupMultisig();
        selectedAddress.value = SENDER_ADDRESS;
        render(<SendTao />);
        expect(screen.queryByText('Multisig account')).toBeNull();

        fireEvent.click(screen.getByText('Roman'));
        fireEvent.click(screen.getByText('MyMultisig'));

        expect(screen.getByText('Multisig account')).toBeTruthy();
    });
});

describe('SendTao recipient-aware prepared confirmation', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        setup();
    });
    afterEach(cleanup);
    it('displays the backend MAX estimate and retained balance without promising the receipt', async () => {
        const quote = {
            recipientAddress: VALID_RECIPIENT,
            feeRao: '100000000',
            registrationDepositRao: '500000000',
            registrationSponsor: SENDER_ADDRESS,
            feePayer: SENDER_ADDRESS,
            fundsOwner: SENDER_ADDRESS,
            amountRao: '6826200000',
            estimatedAmountRao: '5000000000',
            retainedBalanceRao: '1226200000',
            isMaxSend: true,
        };
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee')
                return Promise.resolve({ estimatedFeeRao: quote.feeRao, transferQuote: quote });
            if (action === 'start_send_tao') return Promise.resolve({ operationId: 'prepared' });
            return base(action, payload);
        });
        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());
        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_RECIPIENT } });
        fireEvent.click(screen.getByText('Max'));
        fireEvent.click(screen.getByText('Review transfer'));
        await vi.waitFor(() => expect(screen.getByText('Confirm Send')).toBeTruthy());
        expect(screen.getByText('Estimated amount')).toBeTruthy();
        expect(screen.getByText('5 TAO')).toBeTruthy();
        const retainedBalanceRow = screen.getByText('Required remaining balance').closest('.data-summary__row');
        expect(retainedBalanceRow?.querySelector('.data-summary__value--amount')?.textContent).toBe('1.2262 TAO');
        expect(screen.getByRole('button', { name: 'Copy Fee payer' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Copy Funds owner' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Copy Registration sponsor' })).toBeTruthy();
        expect(screen.queryByText(SENDER_ADDRESS)).toBeNull();
        expect(screen.getAllByText('Permanent reserve (not refundable)')).toHaveLength(1);
        expect(screen.getByText(/MAX is an estimate/)).toBeTruthy();
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'Password1!' } });
        fireEvent.click(screen.getByText('Confirm & Send'));
        await vi.waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_send_tao',
                expect.objectContaining({
                    amountRao: quote.amountRao,
                    isMaxSend: true,
                    transferQuote: quote,
                }),
            ),
        );
    });
    it('keeps a complete tao_ input and sends the exact reviewed backend quote', async () => {
        const receiving = `tao_${'a'.repeat(220)}`;
        const quote = {
            recipient: receiving,
            recipientAddress: VALID_RECIPIENT,
            feeRao: '100',
            registrationDepositRao: '500',
            registrationSponsor: SENDER_ADDRESS,
            feePayer: SENDER_ADDRESS,
            innerCallHex: '0xguarded',
            callDataHex: '0xfinal',
            amountRao: '1000000000',
        };
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee') return Promise.resolve({ estimatedFeeRao: '100', transferQuote: quote });
            if (action === 'start_send_tao') return Promise.resolve({ operationId: 'prepared' });
            return base(action, payload);
        });
        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());
        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: receiving } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '1' } });
        fireEvent.click(screen.getByText('Review transfer'));
        await vi.waitFor(() => expect(screen.getByText('Confirm Send')).toBeTruthy());
        expect(sendMessageMock).toHaveBeenCalledWith('estimate_fee', expect.objectContaining({ toAddress: receiving }));
        expect(screen.getAllByText(/Permanent reserve/).length).toBeGreaterThan(0);
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'Password1!' } });
        fireEvent.click(screen.getByText('Confirm & Send'));
        await vi.waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_send_tao',
                expect.objectContaining({ transferQuote: quote, toAddress: receiving }),
            ),
        );
    });
    it('opens the explicit sponsor prerequisite and never starts the downstream transfer', async () => {
        const receiving = `tao_${'b'.repeat(220)}`;
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_fee')
                return Promise.resolve({ estimatedFeeRao: '0', transferQuote: { requiredRegistration: receiving } });
            if (action === 'prepare_recipient_registration')
                return Promise.resolve({
                    recipient: receiving,
                    address: VALID_RECIPIENT,
                    status: 'registration_required',
                    feeRao: '0',
                    depositRao: '0',
                });
            return base(action, payload);
        });
        render(<SendTao />);
        await vi.waitFor(() => expect(screen.getByText('6.8262 TAO')).toBeTruthy());
        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: receiving } });
        fireEvent.input(screen.getByPlaceholderText('0.00'), { target: { value: '1' } });
        fireEvent.click(screen.getByText('Review transfer'));
        await vi.waitFor(() => expect(screen.getByText('Register receiving account')).toBeTruthy());
        expect(screen.queryByText('Confirm Send')).toBeNull();
        expect(sendMessageMock.mock.calls.some(([action]) => action === 'start_send_tao')).toBe(false);
    });
});
