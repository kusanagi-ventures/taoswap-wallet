// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../shared/staking-preferences';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { DevCustomExtrinsic } from './DevCustomExtrinsic';
import { screenStack } from '../../lib/navigate';
import { walletState, selectedAddress } from '../../lib/store';
import { KIND } from '../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../shared/constants';
import { initLanguage } from '../../../i18n';

const { sendMessageMock, popMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../lib/navigate', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../lib/navigate')>();
    return {
        ...actual,
        pop: (...args: unknown[]) => popMock(...args),
    };
});

vi.mock('../../../shared/vault-settings', () => ({
    isVaultV7Enabled: vi.fn(async () => false),
    setVaultV7Enabled: vi.fn(async () => undefined),
}));

const SIGNER_ADDRESS = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const SECOND_ADDRESS = '5FxP1CGMfQdetov1bgdmBiSPEe58LvpGfevEFyC6r54pQLVu';

interface SetupOptions {
    twoAccounts?: boolean;
    balanceTao?: number;
}

function setup({ twoAccounts = false, balanceTao = 12.3456 }: SetupOptions = {}) {
    const balanceRao = Math.floor(balanceTao * 1_000_000_000).toString();
    const accounts = [
        {
            id: 'acct_main',
            label: 'Main Account',
            address: SIGNER_ADDRESS,
            createdAt: '2024-01-01T00:00:00.000Z',
            signer: { kind: KIND.software },
        },
    ];
    if (twoAccounts) {
        accounts.push({
            id: 'acct_second',
            label: 'Second Account',
            address: SECOND_ADDRESS,
            createdAt: '2024-01-02T00:00:00.000Z',
            signer: { kind: KIND.software },
        });
    }
    walletState.value = {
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
    selectedAddress.value = SIGNER_ADDRESS;
    sendMessageMock.mockImplementation((action: string) => {
        if (action === 'get_account_balances') {
            return Promise.resolve({ [SIGNER_ADDRESS]: balanceRao });
        }
        return Promise.resolve({});
    });
}

describe('DevCustomExtrinsic', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    beforeEach(() => {
        sendMessageMock.mockReset();
        popMock.mockReset();
    });
    afterEach(cleanup);

    it('renders signer account label and formatted balance', async () => {
        setup();
        render(<DevCustomExtrinsic />);
        expect(screen.getByText('Signer Account')).toBeTruthy();
        await vi.waitFor(() => {
            expect(screen.getByText('12.345600000 TAO')).toBeTruthy();
        });
    });

    it('fetches balance for selected account on mount', () => {
        setup();
        render(<DevCustomExtrinsic />);
        expect(sendMessageMock).toHaveBeenCalledWith('get_account_balances', { addresses: [SIGNER_ADDRESS] });
    });

    it('opens account picker with correct title', async () => {
        setup({ twoAccounts: true });
        render(<DevCustomExtrinsic />);
        fireEvent.click(screen.getByText('Main Account'));
        await vi.waitFor(() => {
            expect(screen.getByText('Select Signer Account')).toBeTruthy();
        });
    });

    it('calls pop() when Back is clicked in error sheet', async () => {
        setup();
        const baseMock = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_custom_extrinsic_fee') return Promise.reject(new Error('Test error'));
            return baseMock(action, payload);
        });
        render(<DevCustomExtrinsic />);
        fireEvent.input(screen.getByPlaceholderText('0x...'), { target: { value: '0x1234abcd' } });
        fireEvent.click(screen.getByText('Estimate Fee'));
        await vi.waitFor(() => {
            expect(screen.getByText('Test error')).toBeTruthy();
        });
        fireEvent.click(screen.getByText('Back'));
        expect(popMock).toHaveBeenCalled();
    });

    it('keeps its way back until its order starts, and has it again if the order is refused', async () => {
        setup();
        screenStack.value = ['home', 'dev-custom-extrinsic'];
        const baseMock = sendMessageMock.getMockImplementation()!;
        let refuse!: (error: Error) => void;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_custom_extrinsic_fee') return Promise.resolve({ estimatedFeeRao: '1000' });
            if (action === 'submit_custom_extrinsic') return new Promise((_, reject) => (refuse = reject));
            return baseMock(action, payload);
        });
        render(<DevCustomExtrinsic />);
        const back = () => screen.queryByRole('button', { name: 'Go back' }) !== null;
        fireEvent.input(screen.getByPlaceholderText('0x...'), { target: { value: '0x1234abcd' } });
        fireEvent.click(screen.getByText('Estimate Fee'));
        expect(back()).toBe(true);
        await vi.waitFor(() => expect(document.querySelector('input[type=password]')).not.toBeNull());
        const password = document.querySelector('input[type=password]')!;
        fireEvent.input(password, { target: { value: 'x' } });
        fireEvent.keyDown(password, { key: 'Enter' });
        await vi.waitFor(() => expect(back()).toBe(false));
        refuse(new Error('Wrong password.'));
        await vi.waitFor(() => expect(back()).toBe(true));
    });

    it('says what the network unstakes with a partial sale, once the call is priced', async () => {
        setup();
        const baseMock = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation((action: string, payload?: unknown) => {
            if (action === 'estimate_custom_extrinsic_fee') return Promise.resolve({ estimatedFeeRao: '1000' });
            if (action === 'get_swept_rests')
                return Promise.resolve([{ netuid: 64, amountRao: '300000000', minimumRao: '20000000' }]);
            return baseMock(action, payload);
        });
        render(<DevCustomExtrinsic />);
        fireEvent.input(screen.getByPlaceholderText('0x...'), { target: { value: '0x1234abcd' } });
        expect(sendMessageMock).not.toHaveBeenCalledWith('get_swept_rests', expect.anything());
        fireEvent.click(screen.getByText('Estimate Fee'));

        const rest = 'What stays (0.3 Alpha) is worth under 0.02 TAO, so the network unstakes it too.';
        await vi.waitFor(() => expect(screen.getByText(rest)).toBeTruthy());
        expect(sendMessageMock).toHaveBeenCalledWith('get_swept_rests', {
            address: SIGNER_ADDRESS,
            callDataHex: '0x1234abcd',
        });
    });
});
