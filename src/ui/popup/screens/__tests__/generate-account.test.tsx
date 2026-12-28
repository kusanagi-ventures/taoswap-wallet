/**
 * Unit tests for GenerateAccount seed verification flow.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { GenerateAccount } from '../GenerateAccount';
import { walletState } from '../../../lib/store';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../../shared/constants';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { initLanguage } from '../../../../i18n';
import type { PopupState } from '../../../../shared/types';

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const TEST_ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const { sendMessageMock, replaceMock, selectAccountMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    replaceMock: vi.fn(),
    selectAccountMock: vi.fn(),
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

vi.mock('../../../lib/store', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../lib/store')>();
    return {
        ...actual,
        selectAccount: (...args: unknown[]) => selectAccountMock(...args),
    };
});

function makeState(): PopupState {
    return {
        hasVault: true,
        isLocked: false,
        accounts: [],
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
}

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((resolvePromise) => {
        resolve = resolvePromise;
    });
    return { promise, resolve };
}

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    sendMessageMock.mockReset();
    replaceMock.mockReset();
    selectAccountMock.mockReset();
    walletState.value = makeState();
    Object.defineProperty(window.navigator, 'clipboard', {
        value: { writeText: vi.fn(async () => undefined) },
        configurable: true,
    });

    sendMessageMock.mockImplementation((method: string) => {
        if (method === 'preview_generate_account') {
            return Promise.resolve({ mnemonic: TEST_MNEMONIC, address: TEST_ADDRESS });
        }
        if (method === 'add_account_import') {
            return Promise.resolve(makeState());
        }
        return Promise.resolve({});
    });
});

afterEach(cleanup);

describe('GenerateAccount seed verification flow', () => {
    it('shows seed phrase and confirm button on initial render', async () => {
        render(<GenerateAccount />);
        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });
        expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
    });

    it('prefills default software account name from existing wallet count', async () => {
        walletState.value = {
            ...makeState(),
            accounts: [
                { address: '5Alice', label: 'Account 1' },
                { address: '5Bob', label: 'Account 2' },
            ] as PopupState['accounts'],
        };

        render(<GenerateAccount />);

        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        const nameInput = screen.getByPlaceholderText('e.g. Main, Trading, Cold...') as HTMLInputElement;
        expect(nameInput.value).toBe('Account 3');
    });

    it('transitions to verify step when confirm button is clicked', async () => {
        render(<GenerateAccount />);
        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Confirm & Add Account'));

        await waitFor(() => {
            expect(screen.getByText('Verify Recovery Phrase')).toBeTruthy();
        });
    });

    it('transitions to verify step on Enter key in account name input', async () => {
        render(<GenerateAccount />);
        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        const nameInput = screen.getByPlaceholderText('e.g. Main, Trading, Cold...');
        fireEvent.keyDown(nameInput, { key: 'Enter' });

        await waitFor(() => {
            expect(screen.getByText('Verify Recovery Phrase')).toBeTruthy();
        });
    });

    it('returns to show step when back button is clicked on verify step', async () => {
        render(<GenerateAccount />);
        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Confirm & Add Account'));

        await waitFor(() => {
            expect(screen.getByText('Verify Recovery Phrase')).toBeTruthy();
        });

        const backButton = screen.getByLabelText('Go back');
        fireEvent.click(backButton);

        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });
    });

    it('preserves account name between show and verify steps', async () => {
        render(<GenerateAccount />);
        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        const nameInput = screen.getByPlaceholderText('e.g. Main, Trading, Cold...') as HTMLInputElement;
        fireEvent.input(nameInput, { target: { value: 'My Test Account' } });
        expect(nameInput.value).toBe('My Test Account');

        fireEvent.click(screen.getByText('Confirm & Add Account'));
        await waitFor(() => {
            expect(screen.getByText('Verify Recovery Phrase')).toBeTruthy();
        });

        const backButton = screen.getByLabelText('Go back');
        fireEvent.click(backButton);

        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        const restoredInput = screen.getByPlaceholderText('e.g. Main, Trading, Cold...') as HTMLInputElement;
        expect(restoredInput.value).toBe('My Test Account');
    });

    it('shows word challenge inputs on verify step', async () => {
        render(<GenerateAccount />);
        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Confirm & Add Account'));

        await waitFor(() => {
            expect(screen.getByText('Verify Recovery Phrase')).toBeTruthy();
        });

        const inputs = screen.getAllByRole('textbox');
        expect(inputs.length).toBe(3);
    });

    it('shows verify and add button with custom label', async () => {
        render(<GenerateAccount />);
        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Confirm & Add Account'));

        await waitFor(() => {
            expect(screen.getByText('Verify & Add Account')).toBeTruthy();
        });
    });

    async function verifyPhrase() {
        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Confirm & Add Account'));

        await waitFor(() => {
            expect(screen.getByText('Verify Recovery Phrase')).toBeTruthy();
        });

        const words = TEST_MNEMONIC.split(' ');
        const inputs = screen.getAllByRole('textbox');

        for (const input of inputs) {
            const id = input.getAttribute('id') ?? '';
            const match = id.match(/mnemonic-word-(\d+)/);
            if (match) {
                const wordIndex = parseInt(match[1], 10);
                fireEvent.input(input, { target: { value: words[wordIndex] } });
            }
        }

        const verifyButton = screen.getByText('Verify & Add Account');
        fireEvent.click(verifyButton);
    }

    it('calls add_account_import and navigates back after correct verification', async () => {
        render(<GenerateAccount />);
        await verifyPhrase();

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith(
                'add_account_import',
                expect.objectContaining({
                    mnemonic: TEST_MNEMONIC,
                }),
            );
        });

        await waitFor(() => {
            expect(selectAccountMock).toHaveBeenCalledWith(TEST_ADDRESS);
            expect(replaceMock).toHaveBeenCalledWith('home');
        });
    });

    it('adds the account and moves nothing once it was left', async () => {
        const added = createDeferred<PopupState>();
        const { unmount } = render(<GenerateAccount />);
        await waitFor(() => expect(screen.getByText('Confirm & Add Account')).toBeTruthy());
        sendMessageMock.mockReturnValue(added.promise);
        await verifyPhrase();
        unmount();
        await act(async () => added.resolve(makeState()));
        expect(sendMessageMock).toHaveBeenLastCalledWith('add_account_import', expect.anything());
        expect([selectAccountMock, replaceMock].flatMap((move) => move.mock.calls)).toEqual([]);
    });

    it('shows error for incorrect word entries', async () => {
        render(<GenerateAccount />);
        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Confirm & Add Account'));

        await waitFor(() => {
            expect(screen.getByText('Verify Recovery Phrase')).toBeTruthy();
        });

        const inputs = screen.getAllByRole('textbox');
        for (const input of inputs) {
            fireEvent.input(input, { target: { value: 'wrong' } });
        }

        const verifyButton = screen.getByText('Verify & Add Account');
        fireEvent.click(verifyButton);

        await waitFor(() => {
            const errorElements = screen.getAllByText('Incorrect word');
            expect(errorElements.length).toBeGreaterThan(0);
        });

        expect(sendMessageMock).not.toHaveBeenCalledWith('add_account_import', expect.anything());
    });

    it('shows address preview on verify step', async () => {
        render(<GenerateAccount />);
        await waitFor(() => {
            expect(screen.getByText('Confirm & Add Account')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Confirm & Add Account'));

        await waitFor(() => {
            expect(screen.getByText('Verify Recovery Phrase')).toBeTruthy();
        });

        const addressEl = document.querySelector('.truncated-address');
        expect(addressEl?.textContent).toContain('5Grwva');
    });

    it('opens the warning only after a successful clipboard write', async () => {
        const copy = createDeferred<void>();
        const writeText = vi.fn(() => copy.promise);
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText },
            configurable: true,
        });
        render(<GenerateAccount />);
        await screen.findByText('Confirm & Add Account');

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        expect(screen.queryByText('Clear your clipboard')).toBeNull();

        await act(async () => {
            copy.resolve();
            await copy.promise;
        });
        expect(await screen.findByText('Clear your clipboard')).toBeDefined();
    });

    it('does not open the warning when the clipboard write fails', async () => {
        Object.defineProperty(window.navigator, 'clipboard', {
            value: {
                writeText: vi.fn(async () => {
                    throw new Error('clipboard denied');
                }),
            },
            configurable: true,
        });
        render(<GenerateAccount />);
        await screen.findByText('Confirm & Add Account');

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));

        await waitFor(() => expect(screen.getByRole('button', { name: 'Copy seed phrase' })).toBeDefined());
        expect(screen.queryByText('Clear your clipboard')).toBeNull();
    });

    it('keeps acknowledgement through verify and back for the same mnemonic', async () => {
        render(<GenerateAccount />);
        await screen.findByText('Confirm & Add Account');

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        fireEvent.click(await screen.findByRole('button', { name: 'I understand' }));
        fireEvent.click(screen.getByText('Confirm & Add Account'));
        await screen.findByText('Verify Recovery Phrase');
        fireEvent.click(screen.getByLabelText('Go back'));
        await screen.findByText('Confirm & Add Account');

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        expect(screen.queryByText('Clear your clipboard')).toBeNull();
    });

    it('requires acknowledgement after a different mnemonic is generated', async () => {
        render(<GenerateAccount />);
        await screen.findByText('Confirm & Add Account');
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        fireEvent.click(await screen.findByRole('button', { name: 'I understand' }));

        sendMessageMock.mockResolvedValueOnce({
            mnemonic: 'legal winner thank year wave sausage worth useful legal winner thank yellow',
            address: TEST_ADDRESS,
        });
        fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
        await waitFor(() => expect(screen.getAllByText('legal')).toHaveLength(2));

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        expect(await screen.findByText('Clear your clipboard')).toBeDefined();
    });

    it('keeps acknowledgement when generation returns the same mnemonic', async () => {
        render(<GenerateAccount />);
        await screen.findByText('Confirm & Add Account');
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        fireEvent.click(await screen.findByRole('button', { name: 'I understand' }));

        fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenLastCalledWith('preview_generate_account', {
                wordCount: 12,
                cryptoType: 'sr25519',
            }),
        );
        await waitFor(() =>
            expect((screen.getByRole('button', { name: 'Copy seed phrase' }) as HTMLButtonElement).disabled).toBe(
                false,
            ),
        );

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        expect(screen.queryByText('Clear your clipboard')).toBeNull();
    });

    it('keeps acknowledgement after generation failure and crypto-type change', async () => {
        render(<GenerateAccount />);
        await screen.findByText('Confirm & Add Account');
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        fireEvent.click(await screen.findByRole('button', { name: 'I understand' }));

        sendMessageMock.mockRejectedValueOnce(new Error('generation failed'));
        fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
        await screen.findByText('generation failed');

        sendMessageMock.mockResolvedValueOnce({ address: TEST_ADDRESS });
        fireEvent.click(screen.getByRole('button', { name: 'Key type sr25519', exact: true }));
        fireEvent.click(screen.getByRole('button', { name: 'ed25519', exact: true }));
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('derive_address', {
                mnemonic: TEST_MNEMONIC,
                cryptoType: 'ed25519',
            }),
        );

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        expect(screen.queryByText('Clear your clipboard')).toBeNull();
    });

    it('does not let a late copy callback acknowledge a newer mnemonic', async () => {
        const oldCopy = createDeferred<void>();
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText: vi.fn(() => oldCopy.promise) },
            configurable: true,
        });
        render(<GenerateAccount />);
        await screen.findByText('Confirm & Add Account');

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        sendMessageMock.mockResolvedValueOnce({
            mnemonic: 'legal winner thank year wave sausage worth useful legal winner thank yellow',
            address: TEST_ADDRESS,
        });
        fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
        await waitFor(() => expect(screen.getAllByText('legal')).toHaveLength(2));

        await act(async () => {
            oldCopy.resolve();
            await oldCopy.promise;
        });
        fireEvent.click(await screen.findByRole('button', { name: 'I understand' }));

        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText: vi.fn(async () => undefined) },
            configurable: true,
        });
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed phrase' }));
        expect(await screen.findByText('Clear your clipboard')).toBeDefined();
    });
});

describe('GenerateAccount skip verification', () => {
    async function openVerification() {
        render(<GenerateAccount />);
        await screen.findByText('Confirm & Add Account');
        fireEvent.click(screen.getByText('Confirm & Add Account'));
        await screen.findByText('Verify Recovery Phrase');
    }

    it.each([
        { hasVault: false, isLocked: false },
        { hasVault: true, isLocked: true },
    ])('does not offer skipping for wallet state %j', async (state) => {
        walletState.value = { ...makeState(), ...state };
        await openVerification();
        expect(screen.queryByRole('button', { name: 'Skip Verification' })).toBeNull();
    });

    it.each(['cancel', 'escape', 'backdrop'] as const)(
        'dismisses with %s without saving or clearing answers',
        async (dismiss) => {
            await openVerification();
            const input = screen.getAllByRole('textbox')[0] as HTMLInputElement;
            fireEvent.input(input, { target: { value: 'partial answer' } });
            const skip = screen.getByRole('button', { name: 'Skip Verification' });
            skip.focus();
            fireEvent.click(skip);
            const dialog = screen.getByRole('dialog', { name: 'Skip verification?' });
            expect(sendMessageMock).not.toHaveBeenCalledWith('add_account_import', expect.anything());
            if (dismiss === 'cancel') fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
            if (dismiss === 'escape') fireEvent.keyDown(dialog, { key: 'Escape' });
            if (dismiss === 'backdrop') fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            expect(input.value).toBe('partial answer');
            expect(document.activeElement).toBe(skip);
            expect(sendMessageMock).not.toHaveBeenCalledWith('add_account_import', expect.anything());
        },
    );

    it('adds the displayed account only after confirmation and prevents duplicate submission', async () => {
        const pending = createDeferred<PopupState>();
        sendMessageMock.mockImplementation((method: string) => {
            if (method === 'preview_generate_account')
                return Promise.resolve({ mnemonic: TEST_MNEMONIC, address: TEST_ADDRESS });
            if (method === 'derive_address') return Promise.resolve({ address: TEST_ADDRESS });
            if (method === 'add_account_import') return pending.promise;
            return Promise.resolve({});
        });
        render(<GenerateAccount />);
        await screen.findByText('Confirm & Add Account');
        expect(screen.queryByRole('button', { name: 'Skip Verification' })).toBeNull();
        fireEvent.input(screen.getByPlaceholderText('e.g. Main, Trading, Cold...'), {
            target: { value: 'Second account' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Key type sr25519', exact: true }));
        fireEvent.click(screen.getByRole('button', { name: 'ed25519', exact: true }));
        await waitFor(() =>
            expect((screen.getByText('Confirm & Add Account') as HTMLButtonElement).disabled).toBe(false),
        );
        fireEvent.click(screen.getByText('Confirm & Add Account'));
        fireEvent.click(await screen.findByRole('button', { name: 'Skip Verification' }));
        expect(sendMessageMock).not.toHaveBeenCalledWith('add_account_import', expect.anything());
        const confirm = screen.getByRole('button', { name: 'Skip & Add Account' });
        act(() => {
            fireEvent.click(confirm);
            fireEvent.click(confirm);
        });
        expect(sendMessageMock.mock.calls.filter(([method]) => method === 'add_account_import')).toEqual([
            ['add_account_import', { mnemonic: TEST_MNEMONIC, label: 'Second account', cryptoType: 'ed25519' }],
        ]);
        expect((screen.getByRole('button', { name: 'Skip Verification' }) as HTMLButtonElement).disabled).toBe(true);
        expect(replaceMock).not.toHaveBeenCalled();
        await act(async () => {
            pending.resolve(makeState());
            await pending.promise;
        });
        expect(selectAccountMock).toHaveBeenCalledWith(TEST_ADDRESS);
        expect(replaceMock).toHaveBeenCalledWith('home');
    });

    it('shows a save error and allows a new explicit confirmation', async () => {
        await openVerification();
        sendMessageMock.mockRejectedValueOnce(new Error('Unable to save account'));
        fireEvent.click(screen.getByRole('button', { name: 'Skip Verification' }));
        fireEvent.click(screen.getByRole('button', { name: 'Skip & Add Account' }));
        await screen.findByText('Unable to save account');
        expect(replaceMock).not.toHaveBeenCalled();
        expect(selectAccountMock).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'OK' }));
        fireEvent.click(screen.getByRole('button', { name: 'Skip Verification' }));
        fireEvent.click(screen.getByRole('button', { name: 'Skip & Add Account' }));
        await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('home'));
        expect(sendMessageMock.mock.calls.filter(([method]) => method === 'add_account_import')).toHaveLength(2);
    });

    it('revokes an open confirmation when the wallet locks', async () => {
        await openVerification();
        fireEvent.click(screen.getByRole('button', { name: 'Skip Verification' }));
        await act(async () => {
            walletState.value = { ...makeState(), isLocked: true };
        });
        expect(screen.queryByRole('dialog', { name: 'Skip verification?' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Skip Verification' })).toBeNull();
        await act(async () => {
            walletState.value = makeState();
        });
        expect(screen.queryByRole('dialog', { name: 'Skip verification?' })).toBeNull();
        expect(sendMessageMock).not.toHaveBeenCalledWith('add_account_import', expect.anything());
    });
});

it('regenerates 24 English words for a post-quantum profile and hides unsupported word counts', async () => {
    render(<GenerateAccount />);
    await screen.findByRole('button', { name: 'Key type sr25519', exact: true });
    const phrase = 'abandon '.repeat(23) + 'art';
    sendMessageMock.mockImplementation((method: string) =>
        Promise.resolve(method === 'preview_generate_account' ? { mnemonic: phrase, address: TEST_ADDRESS } : {}),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Key type sr25519', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Falcon-1024 · Rotating', exact: true }));
    await waitFor(() =>
        expect(sendMessageMock).toHaveBeenCalledWith('preview_generate_account', {
            wordCount: 24,
            cryptoType: 'falcon1024-rotating',
        }),
    );
    expect(screen.queryByRole('button', { name: '12' })).toBeNull();
    expect(screen.queryByRole('button', { name: '15' })).toBeNull();
});
