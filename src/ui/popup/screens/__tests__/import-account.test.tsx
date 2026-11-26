/**
 * Unit tests for ImportAccount component navigation.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { initLanguage } from '../../../../i18n';
import { KEY_JSON_MAX_FILE_BYTES } from '../../../../domain/key-json';

const DERIVED_ADDRESS = '5DerivedImportAddrXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX';
const TWELVE_WORDS = 'a b c d e f g h i j k l';

const { sendMessageMock, navigateToAccountByAddressMock, walletStateSig, debugMock } = vi.hoisted(() => {
    const { signal: sig } = require('@preact/signals') as typeof import('@preact/signals');
    return {
        sendMessageMock: vi.fn(),
        navigateToAccountByAddressMock: vi.fn(),
        walletStateSig: sig({ accounts: [] as unknown[] }),
        debugMock: vi.fn(),
    };
});

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));
vi.mock('../../../lib/useAvailableCryptoProfiles', async () => {
    const { CRYPTO_PROFILES } = await import('../../../../domain/subtensor-crypto/types');
    const profiles = Object.keys(CRYPTO_PROFILES);
    return { useAvailableCryptoProfiles: () => profiles };
});

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
}));

vi.mock('../../../lib/account-navigation', () => ({
    navigateToAccountByAddress: (...args: unknown[]) => navigateToAccountByAddressMock(...args),
}));

vi.mock('../../../../shared/logger', () => ({
    debug: (...args: unknown[]) => debugMock(...args),
    error: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
    catchDebug: vi.fn((_t: string, _m: string, fallback?: (e: unknown) => void) => (e: unknown) => {
        fallback?.(e);
    }),
}));

import { ImportAccount } from '../ImportAccount';

const JSON_FILE_CONTENT = '{"address":"disposable-test-address"}';
const IMPORTED_ADDRESS = '5ImportedJsonAddressXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX';

function createJsonFile(contents = JSON_FILE_CONTENT, name = 'account.json'): File {
    const file = new File([contents], name, { type: 'application/json' });
    Object.defineProperty(file, 'text', {
        configurable: true,
        value: vi.fn(async () => contents),
    });
    return file;
}

function createDeferredJsonFile(name: string): {
    file: File;
    resolve: (contents: string) => void;
    reject: (reason?: unknown) => void;
} {
    let resolve!: (contents: string) => void;
    let reject!: (reason?: unknown) => void;
    const text = new Promise<string>((complete, fail) => {
        resolve = complete;
        reject = fail;
    });
    const file = createJsonFile('', name);
    Object.defineProperty(file, 'text', {
        configurable: true,
        value: vi.fn(() => text),
    });
    return { file, resolve, reject };
}

function createFileList(file: File): FileList {
    return {
        0: file,
        length: 1,
        item: (index: number) => (index === 0 ? file : null),
        [Symbol.iterator]: function* () {
            yield file;
        },
    } as unknown as FileList;
}

function getJsonFileInput(): HTMLInputElement {
    const input = document.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error('Key JSON file input was not rendered.');
    return input;
}

function dispatchJsonFileSelection(file: File): void {
    const input = getJsonFileInput();
    Object.defineProperty(input, 'files', { configurable: true, value: createFileList(file) });
    expect(input.files?.[0]).toBe(file);
    expect(input.files?.item(0)).toBe(file);
    fireEvent(input, new Event('change', { bubbles: true }));
}

async function selectJsonFile(file: File): Promise<void> {
    dispatchJsonFileSelection(file);
    await vi.waitFor(() => expect(screen.getByText(`Selected file: ${file.name}`)).toBeTruthy());
}

async function openJsonImport(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: 'JSON file' }));
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /Choose a key JSON file/ })).toBeTruthy());
}

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    walletStateSig.value = { accounts: [] as unknown[] };
});

describe('ImportAccount', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    it('prefills default software account name from existing wallet count', () => {
        walletStateSig.value = {
            accounts: [
                { address: '5Alice', label: 'Account 1' },
                { address: '5Bob', label: 'Account 2' },
            ],
        };

        render(<ImportAccount />);

        const nameInput = screen.getByPlaceholderText('e.g. Main, Trading, Cold...') as HTMLInputElement;
        expect(nameInput.value).toBe('Account 3');
    });

    it('activates the imported account and routes home after import', async () => {
        sendMessageMock.mockImplementation((type: string) => {
            if (type === 'derive_address') return Promise.resolve({ address: DERIVED_ADDRESS });
            if (type === 'add_account_import') return Promise.resolve({ accounts: [{ address: DERIVED_ADDRESS }] });
            return Promise.resolve({});
        });

        render(<ImportAccount />);

        fireEvent.input(screen.getByPlaceholderText(/Enter seed phrase/), { target: { value: TWELVE_WORDS } });

        await vi.waitFor(
            () => {
                expect(screen.getByText('Wallet Address')).toBeTruthy();
            },
            { timeout: 2000 },
        );

        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));

        await vi.waitFor(() => {
            expect(navigateToAccountByAddressMock).toHaveBeenCalledWith(
                [{ address: DERIVED_ADDRESS }],
                DERIVED_ADDRESS,
            );
        });
    });

    it('opens the JSON file picker from a native button', async () => {
        render(<ImportAccount />);
        await openJsonImport();

        const fileInput = getJsonFileInput();
        const click = vi.spyOn(fileInput, 'click');
        const picker = screen.getByRole('button', { name: /Choose a key JSON file/ });

        fireEvent.click(picker);

        expect(fileInput.accept).toBe('.json');
        expect(picker.tagName).toBe('BUTTON');
        expect(click).toHaveBeenCalledOnce();
    });

    it('truncates a long selected filename while preserving the full name as a tooltip', async () => {
        const fileName = `${'long-account-name-'.repeat(16)}.json`;

        render(<ImportAccount />);
        await openJsonImport();
        await selectJsonFile(createJsonFile(JSON_FILE_CONTENT, fileName));

        const selectedFile = screen.getByText(`Selected file: ${fileName}`);
        expect(selectedFile.classList.contains('truncate')).toBe(true);
        expect(selectedFile.getAttribute('title')).toBe(fileName);
    });

    it('passes the selected file unchanged to the JSON import action without deriving an address or a curve override', async () => {
        const state = { accounts: [{ address: '5Existing' }, { address: IMPORTED_ADDRESS }] };
        sendMessageMock.mockResolvedValue({ state, importedAddress: IMPORTED_ADDRESS });

        render(<ImportAccount />);
        await openJsonImport();
        const file = createJsonFile(JSON_FILE_CONTENT, 'advisory-extension.txt');
        await selectJsonFile(file);
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'test-password' },
        });
        fireEvent.input(screen.getByPlaceholderText('e.g. Main, Trading, Cold...'), {
            target: { value: 'Cold account' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('import_key_json', {
                encryptedJson: JSON_FILE_CONTENT,
                password: 'test-password',
                label: 'Cold account',
            });
        });
        expect(sendMessageMock).not.toHaveBeenCalledWith('derive_address', expect.anything());
        expect(navigateToAccountByAddressMock).toHaveBeenCalledWith(state.accounts, IMPORTED_ADDRESS);
    });

    it('keeps malformed file content in the encrypted JSON channel and presents the localized safe error', async () => {
        sendMessageMock.mockRejectedValue(
            Object.assign(new Error('key_json_import:invalid_input'), { i18nKey: 'accounts:jsonImport.invalidInput' }),
        );

        render(<ImportAccount />);
        await openJsonImport();
        await selectJsonFile(createJsonFile('not-json', 'malformed.txt'));
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'test-password' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));

        await vi.waitFor(() =>
            expect(
                screen.getByText(
                    "This isn't a supported password-protected key JSON file. Export the account from PolkadotJS or Talisman and try again.",
                ),
            ).toBeTruthy(),
        );
        expect(sendMessageMock).toHaveBeenCalledWith(
            'import_key_json',
            expect.objectContaining({ encryptedJson: 'not-json' }),
        );
    });

    it('retains JSON import fields for an editable retry after a backend failure', async () => {
        sendMessageMock.mockRejectedValue(
            Object.assign(new Error('key_json_import:invalid_password'), {
                i18nKey: 'accounts:jsonImport.invalidPassword',
            }),
        );

        render(<ImportAccount />);
        await openJsonImport();
        await selectJsonFile(createJsonFile(JSON_FILE_CONTENT, 'retry.json'));
        const passwordInput = screen.getByPlaceholderText('Enter export password') as HTMLInputElement;
        const nameInput = screen.getByPlaceholderText('e.g. Main, Trading, Cold...') as HTMLInputElement;
        fireEvent.input(passwordInput, { target: { value: 'test-password' } });
        fireEvent.input(nameInput, { target: { value: 'Retry account' } });
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));

        await vi.waitFor(() => expect(screen.getByText('Incorrect export password. Try again.')).toBeTruthy());
        expect(screen.getByText('Selected file: retry.json')).toBeTruthy();
        expect(passwordInput.value).toBe('test-password');
        expect(nameInput.value).toBe('Retry account');
        expect((screen.getByRole('button', { name: 'Import Account' }) as HTMLButtonElement).disabled).toBe(false);

        fireEvent.click(screen.getByRole('button', { name: 'OK' }));
        expect(screen.queryByText('Incorrect export password. Try again.')).toBeNull();
        expect(screen.getByText('Selected file: retry.json')).toBeTruthy();
        expect(passwordInput.value).toBe('test-password');
        expect(nameInput.value).toBe('Retry account');
        expect((screen.getByRole('button', { name: 'Import Account' }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('clears the native input so the same file can be selected again after an import error', async () => {
        sendMessageMock.mockRejectedValue(
            Object.assign(new Error('key_json_import:invalid_password'), {
                i18nKey: 'accounts:jsonImport.invalidPassword',
            }),
        );
        const file = createJsonFile();

        render(<ImportAccount />);
        await openJsonImport();
        await selectJsonFile(file);
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'test-password' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));
        await vi.waitFor(() => expect(screen.getByText('Incorrect export password. Try again.')).toBeTruthy());

        expect(getJsonFileInput().value).toBe('');
        await selectJsonFile(file);
        expect((file.text as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
        expect(screen.queryByText('Incorrect export password. Try again.')).toBeNull();
    });

    it('accepts a file at the size limit and rejects one byte over it before reading', async () => {
        const acceptedFile = createJsonFile(JSON_FILE_CONTENT, 'at-limit.json');
        Object.defineProperty(acceptedFile, 'size', { configurable: true, value: KEY_JSON_MAX_FILE_BYTES });
        const oversizedFile = createJsonFile(JSON_FILE_CONTENT, 'too-large.json');
        Object.defineProperty(oversizedFile, 'size', { configurable: true, value: KEY_JSON_MAX_FILE_BYTES + 1 });

        render(<ImportAccount />);
        await openJsonImport();
        await selectJsonFile(acceptedFile);
        expect(acceptedFile.text).toHaveBeenCalledOnce();
        dispatchJsonFileSelection(oversizedFile);

        await vi.waitFor(() =>
            expect(
                screen.getByText('This file exceeds the 128 KiB limit. Choose a smaller key JSON file.'),
            ).toBeTruthy(),
        );
        expect(oversizedFile.text).not.toHaveBeenCalled();
        expect(getJsonFileInput().value).toBe('');
    });

    it('presents a safe error when reading the selected file fails', async () => {
        const file = createJsonFile();
        Object.defineProperty(file, 'text', {
            configurable: true,
            value: vi.fn(async () => Promise.reject(new Error('file read failure'))),
        });

        render(<ImportAccount />);
        await openJsonImport();
        dispatchJsonFileSelection(file);

        await vi.waitFor(() =>
            expect(
                screen.getByText("We couldn't read this file. Select it again or choose another key JSON file."),
            ).toBeTruthy(),
        );
    });

    it('does not restore a pending file after switching import modes', async () => {
        const pending = createDeferredJsonFile('pending.json');

        render(<ImportAccount />);
        await openJsonImport();
        dispatchJsonFileSelection(pending.file);
        await vi.waitFor(() => expect(pending.file.text).toHaveBeenCalledOnce());

        fireEvent.click(screen.getByRole('button', { name: 'Seed phrase or secret' }));
        pending.resolve(JSON_FILE_CONTENT);
        await Promise.resolve();
        await Promise.resolve();

        await openJsonImport();
        expect(screen.queryByText('Selected file: pending.json')).toBeNull();
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'password-alone' },
        });
        expect((screen.getByRole('button', { name: 'Import Account' }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));
        expect(sendMessageMock).not.toHaveBeenCalledWith('import_key_json', expect.anything());
    });

    it('logs a stale file read rejection without restoring cleared JSON state', async () => {
        const pending = createDeferredJsonFile('rejected.json');

        render(<ImportAccount />);
        await openJsonImport();
        dispatchJsonFileSelection(pending.file);
        await vi.waitFor(() => expect(pending.file.text).toHaveBeenCalledOnce());

        fireEvent.click(screen.getByRole('button', { name: 'Seed phrase or secret' }));
        pending.reject(new Error('disposable file read failure'));
        await vi.waitFor(() =>
            expect(debugMock).toHaveBeenCalledWith('[ImportAccount]', 'key JSON file read failed', 'file_read_failed'),
        );

        await openJsonImport();
        expect(screen.queryByText('Selected file: rejected.json')).toBeNull();
        expect(
            screen.queryByText("We couldn't read this file. Select it again or choose another key JSON file."),
        ).toBeNull();
        expect((screen.getByPlaceholderText('Enter export password') as HTMLInputElement).value).toBe('');
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'password-alone' },
        });
        expect((screen.getByRole('button', { name: 'Import Account' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('keeps a newer file when an older file read finishes later', async () => {
        const slowFile = createDeferredJsonFile('slow.json');
        const fastFile = createJsonFile('{"address":"fast-disposable-address"}', 'fast.json');
        sendMessageMock.mockResolvedValue({ state: { accounts: [] }, importedAddress: IMPORTED_ADDRESS });

        render(<ImportAccount />);
        await openJsonImport();
        dispatchJsonFileSelection(slowFile.file);
        await vi.waitFor(() => expect(slowFile.file.text).toHaveBeenCalledOnce());
        await selectJsonFile(fastFile);
        slowFile.resolve('{"address":"slow-disposable-address"}');
        await Promise.resolve();
        await Promise.resolve();

        expect(screen.getByText('Selected file: fast.json')).toBeTruthy();
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'test-password' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));
        await vi.waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'import_key_json',
                expect.objectContaining({ encryptedJson: '{"address":"fast-disposable-address"}' }),
            ),
        );
    });

    it('disables JSON controls while the import is in flight', async () => {
        let resolveImport!: (result: { state: { accounts: unknown[] }; importedAddress: string }) => void;
        sendMessageMock.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveImport = resolve;
                }),
        );

        render(<ImportAccount />);
        await openJsonImport();
        await selectJsonFile(createJsonFile());
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'test-password' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));

        await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Importing...' })).toBeTruthy());
        expect(getJsonFileInput().disabled).toBe(true);
        expect((screen.getByRole('button', { name: 'JSON file' }) as HTMLButtonElement).disabled).toBe(true);
        expect((screen.getByRole('button', { name: /Choose a key JSON file/ }) as HTMLButtonElement).disabled).toBe(
            true,
        );

        resolveImport({ state: { accounts: [] }, importedAddress: IMPORTED_ADDRESS });
    });

    it('clears encrypted JSON state on mode changes and after a successful import while preserving typed seed input', async () => {
        const state = { accounts: [{ address: IMPORTED_ADDRESS }] };
        sendMessageMock.mockResolvedValue({ state, importedAddress: IMPORTED_ADDRESS });

        render(<ImportAccount />);
        const seedInput = screen.getByPlaceholderText(/Enter seed phrase/) as HTMLTextAreaElement;
        fireEvent.input(seedInput, { target: { value: TWELVE_WORDS } });
        await openJsonImport();
        await selectJsonFile(createJsonFile());
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'test-password' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Seed phrase or secret' }));

        expect((screen.getByPlaceholderText(/Enter seed phrase/) as HTMLTextAreaElement).value).toBe(TWELVE_WORDS);
        await openJsonImport();
        expect(screen.queryByText('Selected file: account.json')).toBeNull();
        expect((screen.getByPlaceholderText('Enter export password') as HTMLInputElement).value).toBe('');
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'password-alone' },
        });
        expect((screen.getByRole('button', { name: 'Import Account' }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));
        expect(sendMessageMock).not.toHaveBeenCalledWith('import_key_json', expect.anything());

        await selectJsonFile(createJsonFile());
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'test-password' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));
        await vi.waitFor(() =>
            expect(navigateToAccountByAddressMock).toHaveBeenCalledWith(state.accounts, IMPORTED_ADDRESS),
        );

        expect(screen.queryByText('Selected file: account.json')).toBeNull();
        expect((screen.getByPlaceholderText('Enter export password') as HTMLInputElement).value).toBe('');
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'password-alone' },
        });
        expect((screen.getByRole('button', { name: 'Import Account' }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));
        expect(sendMessageMock.mock.calls.filter(([type]) => type === 'import_key_json')).toHaveLength(1);
    });

    it('presents the localized duplicate error through ErrorSheet', async () => {
        sendMessageMock.mockRejectedValue(
            Object.assign(new Error('key_json_import:duplicate'), { i18nKey: 'accounts:import.alreadyExists' }),
        );

        render(<ImportAccount />);
        await openJsonImport();
        await selectJsonFile(createJsonFile());
        fireEvent.input(screen.getByPlaceholderText('Enter export password'), {
            target: { value: 'test-password' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));

        await vi.waitFor(() => expect(screen.getByText('This account already exists in the wallet')).toBeTruthy());
    });
});

it('imports a selected versioned profile with the exact passphrase through the existing form', async () => {
    sendMessageMock.mockImplementation((action: string) =>
        Promise.resolve(
            action === 'derive_address' ? { address: DERIVED_ADDRESS } : { accounts: [{ address: DERIVED_ADDRESS }] },
        ),
    );
    render(<ImportAccount />);
    fireEvent.click(screen.getByRole('button', { name: 'Key type sr25519', exact: true }));
    expect(screen.getByRole('button', { name: 'sr25519', exact: true }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'ML-DSA-65 · Fixed', exact: true }));
    const phrase = 'abandon '.repeat(23) + 'art';
    fireEvent.input(screen.getByLabelText('Recovery passphrase (optional)'), {
        target: { value: ' exact passphrase ' },
    });
    fireEvent.input(screen.getByRole('textbox', { name: /Seed/ }), { target: { value: phrase } });
    await vi.waitFor(() => expect(screen.getByText('Wallet Address')).toBeTruthy(), { timeout: 2000 });
    fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));
    await vi.waitFor(() =>
        expect(sendMessageMock).toHaveBeenCalledWith(
            'add_account_import',
            expect.objectContaining({
                cryptoType: 'mldsa65-fixed',
                recovery: { kind: 'mnemonic', phrase, passphrase: ' exact passphrase ' },
            }),
        ),
    );
    const payload = sendMessageMock.mock.calls.find(([action]) => action === 'add_account_import')![1];
    expect(payload).not.toHaveProperty('mnemonic');
});
