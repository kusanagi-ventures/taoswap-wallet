/**
 * Unit tests for onboarding-guards-and-cleanupx (src/ui/popup/screens/__tests__/onboarding-guards-and-cleanup.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { ImportSeed } from '../ImportSeed';
import { OnboardLedger } from '../OnboardLedger';
import {
    clearOnboarding,
    onboardingIntent,
    onboardingPassword,
    setOnboardingPassword,
    startOnboarding,
} from '../../lib/onboardingFlow';
import { DEFAULT_AUTO_LOCK_MINUTES, DEFAULT_NETWORK } from '../../../../shared/constants';
import { initLanguage } from '../../../../i18n';

const { replaceMock, sendMessageMock, updateStateMock, useLedgerFlowMock } = vi.hoisted(() => ({
    replaceMock: vi.fn(),
    sendMessageMock: vi.fn(),
    updateStateMock: vi.fn(),
    useLedgerFlowMock: vi.fn(),
}));

vi.mock('../../../lib/navigate', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../lib/navigate')>();
    return {
        ...actual,
        replace: (...args: unknown[]) => replaceMock(...args),
    };
});

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/store', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../lib/store')>();
    return {
        ...actual,
        updateState: (...args: unknown[]) => updateStateMock(...args),
    };
});

vi.mock('../../hooks/useLedgerFlow', () => ({
    useLedgerFlow: () => useLedgerFlowMock(),
}));

describe('Onboarding guards and cleanup', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    beforeEach(() => {
        clearOnboarding();
        replaceMock.mockReset();
        sendMessageMock.mockReset();
        updateStateMock.mockReset();
        useLedgerFlowMock.mockReset();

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
            resetFlow: vi.fn(),
        });
    });

    afterEach(cleanup);

    it('redirects ImportSeed to create-password when onboarding password is missing', async () => {
        onboardingPassword.value = null;
        render(<ImportSeed />);

        await waitFor(() => {
            expect(replaceMock).toHaveBeenCalledWith('create-password');
        });
        expect(onboardingIntent.value).toBe('import');
    });

    it('redirects OnboardLedger to create-password when onboarding password is missing', async () => {
        onboardingPassword.value = null;
        render(<OnboardLedger />);

        await waitFor(() => {
            expect(replaceMock).toHaveBeenCalledWith('create-password');
        });
        expect(onboardingIntent.value).toBe('ledger');
    });

    it('clears onboarding state after successful ImportSeed flow', async () => {
        startOnboarding('import');
        setOnboardingPassword('Abcd1234!');

        const mockState = {
            hasVault: true,
            isLocked: false,
            accounts: [],
            network: DEFAULT_NETWORK,
            autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
            permissions: [],
            pendingRequests: [],
        };

        sendMessageMock.mockImplementation((type: string) => {
            if (type === 'derive_address') {
                return Promise.resolve({ address: '5FxP1CGMfQdetov1bgdmBiSPEe58LvpGfevEFyC6r54pQLVu' });
            }
            if (type === 'create_wallet') {
                return Promise.resolve(undefined);
            }
            if (type === 'get_state') {
                return Promise.resolve(mockState);
            }
            return Promise.resolve(undefined);
        });

        render(<ImportSeed />);

        fireEvent.input(screen.getByLabelText('Seed Phrase'), {
            target: { value: 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Import Wallet' }));

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('create_wallet', expect.any(Object));
        });
        await waitFor(() => {
            expect(replaceMock).toHaveBeenCalledWith('home');
        });
        expect(replaceMock).not.toHaveBeenCalledWith('create-password');
        expect(onboardingIntent.value).toBeNull();
        expect(onboardingPassword.value).toBeNull();
    });
});
