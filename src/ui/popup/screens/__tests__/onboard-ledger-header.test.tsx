/**
 * Unit tests for OnboardLedger navigation behaviour.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { sendMessage } from '../../../lib/api';
import { updateState } from '../../../lib/store';
import { OnboardLedger } from '../OnboardLedger';
import { onboardingPassword, setOnboardingPassword, startOnboarding } from '../../lib/onboardingFlow';
import { initLanguage } from '../../../../i18n';
import { currentScreen, screenStack } from '../../../lib/navigate';

const { useLedgerFlowMock, resetFlowMock } = vi.hoisted(() => ({
    useLedgerFlowMock: vi.fn(),
    resetFlowMock: vi.fn(),
}));

vi.mock('../../hooks/useLedgerFlow', () => ({
    useLedgerFlow: () => useLedgerFlowMock(),
}));

vi.mock('../../../lib/navigate', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../lib/navigate')>();
    return {
        ...actual,
        replace: vi.fn(),
    };
});

vi.mock('../../../lib/api', () => ({
    sendMessage: vi.fn(),
}));

vi.mock('../../../lib/store', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../lib/store')>();
    return {
        ...actual,
        updateState: vi.fn(),
    };
});

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    startOnboarding('ledger');
    setOnboardingPassword('Abcd1234!');
    screenStack.value = ['welcome', 'create-password', 'onboard-ledger'];
    useLedgerFlowMock.mockReset();
    resetFlowMock.mockReset();
});

afterEach(cleanup);

describe('OnboardLedger wallet creation', () => {
    it('goes on from the accounts it lacks when a later one failed', async () => {
        const ledgerAccount = (accountIndex: number, address: string) => ({
            address,
            accountIndex,
            addressOffset: 0,
            derivationPath: `m/44'/354'/${accountIndex}'/0'/0'`,
            publicKeyHex: '0x' + '11'.repeat(32),
        });
        const selectedAccounts = [ledgerAccount(0, '5First'), ledgerAccount(1, '5Second')];
        useLedgerFlowMock.mockReturnValue({
            capabilities: { ledgerSupported: true },
            devices: [{ id: 'device' }],
            deviceName: 'Nano',
            appOpen: true,
            accounts: selectedAccounts,
            selectedAccounts,
            selectedAddresses: new Set(['5First', '5Second']),
            sequentialCount: 3,
            byIndexInput: '',
            loading: false,
            error: '',
            errorCode: null,
            accountLabels: {},
            balanceMap: new Map(),
            setByIndexInput: vi.fn(),
            authorizeDevice: vi.fn(),
            checkAppOpen: vi.fn(),
            loadMoreSequential: vi.fn(),
            loadByIndex: vi.fn(),
            toggleSelectedAddress: vi.fn(),
            renameAccount: vi.fn(),
            resetFlow: resetFlowMock,
        });
        const wallet = (...addresses: string[]) => ({ accounts: addresses.map((address) => ({ address })) }) as never;
        vi.mocked(sendMessage)
            .mockResolvedValueOnce(wallet('5First'))
            .mockRejectedValueOnce(new Error('device unplugged'))
            .mockResolvedValueOnce(wallet('5First', '5Second'));
        render(<OnboardLedger />);

        const create = () => fireEvent.click(screen.getByRole('button', { name: /^Create wallet/ }));
        create();
        await screen.findByText(/device unplugged/);
        create();
        await waitFor(() => expect(updateState).toHaveBeenCalledWith(wallet('5First', '5Second')));

        expect(
            vi.mocked(sendMessage).mock.calls.map(([action, payload]) => [action, (payload as any).address]),
        ).toEqual([
            ['create_wallet_ledger', '5First'],
            ['add_account_ledger', '5Second'],
            ['add_account_ledger', '5Second'],
        ]);
    });
});

describe('OnboardLedger back navigation', () => {
    it('pops to create-password without clearing the onboarding password', () => {
        useLedgerFlowMock.mockReturnValue({
            capabilities: { ledgerSupported: true },
            devices: [],
            appOpen: false,
            accounts: [],
            selectedAccounts: [],
            selectedAddresses: new Set<string>(),
            sequentialCount: 3,
            byIndexInput: '',
            loading: false,
            error: '',
            errorCode: null,
            accountLabels: {},
            setByIndexInput: vi.fn(),
            authorizeDevice: vi.fn(),
            checkAppOpen: vi.fn(),
            loadMoreSequential: vi.fn(),
            loadByIndex: vi.fn(),
            toggleSelectedAddress: vi.fn(),
            renameAccount: vi.fn(),
            resetFlow: resetFlowMock,
        });

        render(<OnboardLedger />);

        fireEvent.click(screen.getByLabelText('Go back'));

        expect(resetFlowMock).toHaveBeenCalled();
        expect(currentScreen.value).toBe('create-password');
        expect(screenStack.value).toEqual(['welcome', 'create-password']);
        expect(onboardingPassword.value).toBe('Abcd1234!');
    });
});
