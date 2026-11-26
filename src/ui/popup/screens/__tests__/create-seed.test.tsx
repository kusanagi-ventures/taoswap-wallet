/**
 * Unit tests for CreateSeed recovery phrase screen.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { CreateSeed } from '../CreateSeed';
import { VerifySeed } from '../VerifySeed';
import {
    clearOnboarding,
    onboardingAddress,
    onboardingLabel,
    onboardingMnemonic,
    onboardingSecretAcknowledgedRevision,
    onboardingSecretRevision,
    setOnboardingPassword,
    startOnboarding,
} from '../../lib/onboardingFlow';
import { initLanguage } from '../../../../i18n';
import { screenStack } from '../../../lib/navigate';

const TEST_ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const WORDS_24 = Array.from({ length: 24 }, (_, i) => `word${i + 1}`);

const { sendMessageMock, pushMock, popMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    pushMock: vi.fn(),
    popMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));
vi.mock('../../../lib/useAvailableCryptoProfiles', async () => {
    const { CRYPTO_PROFILES } = await import('../../../../domain/subtensor-crypto/types');
    const profiles = Object.keys(CRYPTO_PROFILES);
    return { useAvailableCryptoProfiles: () => profiles };
});

vi.mock('../../../lib/navigate', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../lib/navigate')>();
    return {
        ...actual,
        push: (...args: unknown[]) => pushMock(...args),
        pop: (...args: unknown[]) => popMock(...args),
    };
});

vi.mock('../../../../platform/passkey', () => ({
    isPasskeyAvailable: vi.fn(async () => ({ available: false, platformAvailable: false })),
}));

function activeSegmentLabel(sectionLabel: string): string | undefined {
    const label = screen.getByText(sectionLabel);
    const section = label.parentElement;
    return section?.querySelector('.segmented__option--active')?.textContent ?? undefined;
}

function sectionOrder(): string[] {
    const labels = screen.getAllByText(/^(Key type|Seed phrase length)$/);
    return labels.map((node) => node.textContent ?? '');
}

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function renderExistingSecret() {
    startOnboarding('create');
    setOnboardingPassword('SecurePass1!');
    onboardingMnemonic.value = WORDS_24;
    onboardingAddress.value = TEST_ADDRESS;
    onboardingSecretRevision.value = 1;
    return render(<CreateSeed />);
}

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    clearOnboarding();
    sendMessageMock.mockReset();
    pushMock.mockReset();
    popMock.mockReset();
    screenStack.value = ['welcome', 'create-password', 'create-seed'];
    Object.defineProperty(window.navigator, 'clipboard', {
        value: { writeText: vi.fn(async () => undefined) },
        configurable: true,
    });
});

afterEach(cleanup);

describe('CreateSeed', () => {
    it('requires word verification during initial wallet creation without offering a skip', () => {
        startOnboarding('create');
        setOnboardingPassword('SecurePass1!');
        onboardingMnemonic.value = WORDS_24;
        render(<VerifySeed />);
        expect(screen.getAllByRole('textbox')).toHaveLength(3);
        expect(screen.queryByRole('button', { name: /skip/i })).toBeNull();
        expect((screen.getByRole('button', { name: 'Verify & Continue' }) as HTMLButtonElement).disabled).toBe(true);
        expect(sendMessageMock).not.toHaveBeenCalledWith('create_wallet', expect.anything());
    });

    it('syncs seed phrase length selector with an existing 24-word mnemonic on mount', () => {
        startOnboarding('create');
        setOnboardingPassword('SecurePass1!');
        onboardingMnemonic.value = WORDS_24;
        onboardingAddress.value = TEST_ADDRESS;

        render(<CreateSeed />);

        expect(screen.getAllByText(/^word\d+$/)).toHaveLength(24);
        expect(activeSegmentLabel('Seed phrase length')).toBe('24');
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    it('places Key type above Seed phrase length', () => {
        startOnboarding('create');
        setOnboardingPassword('SecurePass1!');
        onboardingMnemonic.value = WORDS_24;
        onboardingAddress.value = TEST_ADDRESS;

        render(<CreateSeed />);

        expect(sectionOrder()).toEqual(['Key type', 'Seed phrase length']);
    });

    it('generates a new mnemonic when onboarding mnemonic is empty', async () => {
        startOnboarding('create');
        setOnboardingPassword('SecurePass1!');
        sendMessageMock.mockResolvedValue({
            mnemonic: 'abandon '.repeat(11).trim() + ' about',
            address: TEST_ADDRESS,
        });

        render(<CreateSeed />);

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('preview_generate_account', {
                wordCount: 12,
                cryptoType: 'sr25519',
            });
        });
        await waitFor(() => {
            expect(activeSegmentLabel('Seed phrase length')).toBe('12');
        });
    });

    it('restores account name after verify step back navigation', () => {
        startOnboarding('create');
        setOnboardingPassword('SecurePass1!');
        onboardingMnemonic.value = WORDS_24;
        onboardingAddress.value = TEST_ADDRESS;

        const { unmount: unmountCreateSeed } = render(<CreateSeed />);

        const nameInput = screen.getByPlaceholderText('e.g. Main, Trading, Cold...') as HTMLInputElement;
        fireEvent.input(nameInput, { target: { value: 'My Saved Account' } });
        fireEvent.click(screen.getByLabelText('I have saved my seed phrase securely'));
        fireEvent.click(screen.getByText('Verify Seed Phrase'));

        expect(onboardingLabel.value).toBe('My Saved Account');
        expect(pushMock).toHaveBeenCalledWith('verify-seed');

        unmountCreateSeed();
        screenStack.value = ['welcome', 'create-password', 'create-seed', 'verify-seed'];

        const { unmount: unmountVerify } = render(<VerifySeed />);
        fireEvent.click(screen.getByLabelText('Go back'));
        expect(popMock).toHaveBeenCalled();
        unmountVerify();

        render(<CreateSeed />);

        const restoredInput = screen.getByPlaceholderText('e.g. Main, Trading, Cold...') as HTMLInputElement;
        expect(restoredInput.value).toBe('My Saved Account');
    });

    it('opens the warning only after a successful clipboard write and blocks implicit dismissal', async () => {
        const copy = createDeferred<void>();
        const writeText = vi.fn(() => copy.promise);
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText },
            configurable: true,
        });
        renderExistingSecret();

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        expect(screen.queryByText('Clear your clipboard')).toBeNull();

        await act(async () => {
            copy.resolve();
            await copy.promise;
        });
        expect(await screen.findByText('Clear your clipboard')).toBeDefined();

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.getByText('Clear your clipboard')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Close dialog' })).toBeNull();
    });

    it('does not open the warning when the clipboard write fails', async () => {
        const writeText = vi.fn(async () => {
            throw new Error('clipboard denied');
        });
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText },
            configurable: true,
        });
        renderExistingSecret();

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));

        await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
        expect(screen.queryByText('Clear your clipboard')).toBeNull();
    });

    it('acknowledges one revision across Verify Seed back navigation', async () => {
        const { unmount: unmountCreateSeed } = renderExistingSecret();

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        fireEvent.click(await screen.findByRole('button', { name: 'I understand' }));
        await waitFor(() => expect(screen.queryByText('Clear your clipboard')).toBeNull());

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        expect(screen.queryByText('Clear your clipboard')).toBeNull();

        fireEvent.click(screen.getByLabelText('I have saved my seed phrase securely'));
        fireEvent.click(screen.getByText('Verify Seed Phrase'));
        unmountCreateSeed();

        screenStack.value = ['welcome', 'create-password', 'create-seed', 'verify-seed'];
        const { unmount: unmountVerify } = render(<VerifySeed />);
        fireEvent.click(screen.getByLabelText('Go back'));
        unmountVerify();

        render(<CreateSeed />);
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));

        expect(onboardingSecretAcknowledgedRevision.value).toBe(1);
        expect(screen.queryByText('Clear your clipboard')).toBeNull();
    });

    it('requires acknowledgement for a different generated mnemonic', async () => {
        renderExistingSecret();
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        fireEvent.click(await screen.findByRole('button', { name: 'I understand' }));

        sendMessageMock.mockResolvedValue({
            mnemonic: Array.from({ length: 24 }, (_, index) => `new${index + 1}`).join(' '),
            address: TEST_ADDRESS,
        });
        fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
        await screen.findByText('new1');

        expect(onboardingSecretRevision.value).toBe(2);
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        expect(await screen.findByText('Clear your clipboard')).toBeDefined();
    });

    it('does not advance the revision after a generation error or crypto-type change', async () => {
        renderExistingSecret();
        sendMessageMock.mockRejectedValueOnce(new Error('generation failed'));

        fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
        await screen.findByText('generation failed');
        expect(onboardingSecretRevision.value).toBe(1);

        sendMessageMock.mockResolvedValueOnce({ address: TEST_ADDRESS });
        fireEvent.click(screen.getByRole('button', { name: 'Key type sr25519', exact: true }));
        fireEvent.click(screen.getByRole('button', { name: 'ed25519', exact: true }));
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('derive_address', {
                mnemonic: WORDS_24.join(' '),
                cryptoType: 'ed25519',
            }),
        );
        expect(onboardingSecretRevision.value).toBe(1);
    });

    it('does not let a late copy callback acknowledge a newer mnemonic', async () => {
        const oldCopy = createDeferred<void>();
        const writeText = vi.fn(() => oldCopy.promise);
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText },
            configurable: true,
        });
        renderExistingSecret();

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        sendMessageMock.mockResolvedValue({
            mnemonic: Array.from({ length: 24 }, (_, index) => `new${index + 1}`).join(' '),
            address: TEST_ADDRESS,
        });
        fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
        await screen.findByText('new1');

        await act(async () => {
            oldCopy.resolve();
            await oldCopy.promise;
        });
        fireEvent.click(await screen.findByRole('button', { name: 'I understand' }));

        expect(onboardingSecretRevision.value).toBe(2);
        expect(onboardingSecretAcknowledgedRevision.value).toBe(1);

        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText: vi.fn(async () => undefined) },
            configurable: true,
        });
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        expect(await screen.findByText('Clear your clipboard')).toBeDefined();
    });
});
