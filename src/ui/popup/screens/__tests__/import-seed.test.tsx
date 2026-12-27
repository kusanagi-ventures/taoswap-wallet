/**
 * Unit tests for ImportSeed onboarding form.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { ImportSeed } from '../ImportSeed';
import { clearOnboarding, setOnboardingPassword, startOnboarding } from '../../lib/onboardingFlow';
import { initLanguage } from '../../../../i18n';
import { isPasskeyAvailable } from '../../../../platform/passkey';

const { sendMessageMock, replaceMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    replaceMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));
vi.mock('../../../lib/useAvailableCryptoProfiles', async () => {
    const { CRYPTO_PROFILES } = await import('../../../../domain/subtensor-crypto/types');
    const profiles = Object.keys(CRYPTO_PROFILES);
    return { useAvailableCryptoProfiles: () => profiles };
});

vi.mock('../../../lib/navigate', () => ({
    replace: (...args: unknown[]) => replaceMock(...args),
    canGoBack: { value: true },
}));

vi.mock('../../../../platform/passkey', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../platform/passkey')>()),
    isPasskeyAvailable: vi.fn(async () => ({ available: false, platformAvailable: false })),
}));
vi.mock('../../../lib/passkey-host', () => ({ isPasskeyUiAllowed: () => true }));

vi.mock('../../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
}));

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    clearOnboarding();
    sendMessageMock.mockReset();
    replaceMock.mockReset();
});

afterEach(cleanup);

describe('ImportSeed', () => {
    it('redirects to create-password when onboarding password is missing', () => {
        startOnboarding('import');
        render(<ImportSeed />);

        expect(replaceMock).toHaveBeenCalledWith('create-password');
    });

    it('renders i18n form labels and prefills default software account name', () => {
        startOnboarding('import');
        setOnboardingPassword('SecurePass1!');

        render(<ImportSeed />);

        expect(screen.getByText('Seed Phrase')).toBeTruthy();
        expect(screen.getByPlaceholderText(/Enter seed phrase \(12–24 words\)/)).toBeTruthy();
        expect(screen.getByText('Wallet Name')).toBeTruthy();
        expect(screen.getByPlaceholderText('e.g. Main, Trading, Cold...')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Import Wallet' })).toBeTruthy();

        const nameInput = screen.getByPlaceholderText('e.g. Main, Trading, Cold...') as HTMLInputElement;
        expect(nameInput.value).toBe('Account 1');
    });

    it('offers a passkey for the new wallet, and never again once told later', async () => {
        vi.mocked(isPasskeyAvailable).mockResolvedValue({ available: true, platformAvailable: true });
        const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh) Chrome/140');
        sendMessageMock.mockImplementation(async (action: string) =>
            action === 'derive_address'
                ? { address: '5New' }
                : { accounts: [], passkeyEnabled: false, isLocked: false },
        );
        const importWallet = () => {
            startOnboarding('import');
            setOnboardingPassword('SecurePass1!');
            render(<ImportSeed />);
            fireEvent.input(screen.getByPlaceholderText(/Enter seed phrase/), {
                target: { value: `0x${'11'.repeat(32)}` },
            });
            fireEvent.click(screen.getByRole('button', { name: 'Import Wallet' }));
        };
        importWallet();
        fireEvent.click(await screen.findByText('Later'));
        expect(replaceMock).toHaveBeenCalledExactlyOnceWith('home');

        cleanup();
        replaceMock.mockReset();
        importWallet();
        await waitFor(() => expect(replaceMock).toHaveBeenCalledExactlyOnceWith('home'));
        expect(screen.queryByText('Later')).toBeNull();
        agent.mockRestore();
    });

    it('shows i18n word-count validation error for invalid mnemonic length', () => {
        startOnboarding('import');
        setOnboardingPassword('SecurePass1!');

        render(<ImportSeed />);

        const textarea = screen.getByPlaceholderText(/Enter seed phrase \(12–24 words\)/);
        fireEvent.input(textarea, { target: { value: 'one two three' } });

        expect(screen.getByText('3 words — need 12, 15, 18, 21, or 24')).toBeTruthy();
    });
});
