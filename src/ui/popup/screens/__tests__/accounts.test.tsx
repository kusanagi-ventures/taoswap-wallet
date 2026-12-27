/**
 * Unit tests for accountsx (src/ui/popup/screens/__tests__/accounts.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';

beforeAll(async () => {
    await initLanguage();
});
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { Accounts } from '../Accounts';
import {
    walletState,
    selectedAddress,
    selectedProxyDetailId,
    sendTaoPrefilledRecipient,
    sendTaoPrefilledSender,
    createProxyPrefilledReal,
    createProxyPrefilledDelegate,
} from '../../../lib/store';
import { KIND, type PopupState, type ProxyRelationship, type VaultAccountPublicInfo } from '../../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../../shared/constants';

vi.mock('../../../../shared/mobile-transfer', () => ({ MOBILE_TRANSFER_ENABLED: true }));

const qrMock = vi.hoisted(() => ({ fails: false }));
const { sendMessageMock, pushMock, switchTabMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    pushMock: vi.fn(),
    switchTabMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
    switchTab: (...args: unknown[]) => switchTabMock(...args),
    canGoBack: { value: true },
}));

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({
        open,
        children,
        footer,
        title,
        dismissible = true,
        onClose,
    }: {
        open: boolean;
        children: any;
        footer?: any;
        title: string;
        dismissible?: boolean;
        onClose: () => void;
    }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title} data-dismissible={String(dismissible)} role="dialog">
                <div>{title}</div>
                <button
                    type="button"
                    data-testid="sheet-backdrop"
                    onClick={() => {
                        if (dismissible) onClose();
                    }}
                />
                {children}
                {footer && <div data-testid="sheet-footer">{footer}</div>}
            </div>
        ) : null,
}));

vi.mock('../../../components/BackupQrDisplay', () => ({
    BackupQrDisplay: ({
        message,
        chunkBytes,
        onError,
    }: {
        message: string;
        chunkBytes?: number;
        onError: (failure: 'encode' | 'render') => void;
    }) => {
        if (qrMock.fails) queueMicrotask(() => onError('render'));
        return (
            <div data-testid="backup-qr" data-chunk-bytes={chunkBytes}>
                {message}
            </div>
        );
    },
}));

vi.mock('../../../components/MnemonicGrid', () => ({
    MnemonicGrid: ({ words }: { words: string[] }) => <div data-testid="mnemonic-grid">{words.join(' ')}</div>,
}));

vi.mock('../../../components/ContextMenu', () => ({
    ContextMenu: ({
        items,
        isOpen,
        onToggle,
    }: {
        items: Array<{ label: string; onClick: () => void; hidden?: boolean; danger?: boolean; disabled?: boolean }>;
        isOpen: boolean;
        onToggle: () => void;
    }) => (
        <div data-testid="context-menu">
            <button
                aria-label="More actions"
                type="button"
                onClick={(e: any) => {
                    e.stopPropagation();
                    onToggle();
                }}
            >
                ⋯
            </button>
            {isOpen &&
                items
                    .filter((i: any) => !i.hidden)
                    .map((item: any, idx: number) => (
                        <button key={idx} role="menuitem" type="button" disabled={item.disabled} onClick={item.onClick}>
                            {item.label}
                        </button>
                    ))}
        </div>
    ),
}));

const ADDR_1 = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const ADDR_2 = '5FxP1CGMfQdetov1bgdmBiSPEe58LvpGfevEFyC6r54pQLVu';
const ADDR_MSIG = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';

function makeAccount(addr: string, label: string, isLedger = false): VaultAccountPublicInfo {
    return {
        id: `acct_${addr.slice(-8)}`,
        label,
        address: addr,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: isLedger
            ? {
                  kind: KIND.ledger,
                  publicKeyHex: '0x00',
                  derivationPath: "m/44'/354'/0'/0'/0'",
                  ledgerAccountIndex: 0,
                  ledgerAddressOffset: 0,
              }
            : { kind: KIND.software },
    };
}

function makeState(accounts: Array<{ address: string; label: string; isLedger?: boolean }>): PopupState {
    return {
        hasVault: true,
        isLocked: false,
        accounts: accounts.map((a) => makeAccount(a.address, a.label, a.isLedger)),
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

function setupTwoAccounts() {
    const state = makeState([
        { address: ADDR_1, label: 'Main Account' },
        { address: ADDR_2, label: 'Secondary' },
    ]);
    walletState.value = state;
    selectedAddress.value = ADDR_1;
}

beforeEach(() => {
    sendMessageMock.mockReset();
    pushMock.mockReset();
    switchTabMock.mockReset();
    setupTwoAccounts();
    Object.defineProperty(window.navigator, 'clipboard', {
        value: { writeText: vi.fn(async () => undefined) },
        configurable: true,
    });
});

afterEach(cleanup);

describe('Accounts — rendering', () => {
    it('renders all accounts', () => {
        render(<Accounts />);
        expect(screen.getByText('Main Account')).toBeDefined();
        expect(screen.getByText('Secondary')).toBeDefined();
    });

    it('renders the pinned add-account footer button', () => {
        render(<Accounts />);
        expect(screen.getByRole('button', { name: 'Add account' })).toBeDefined();
    });

    it('clicking the add-account footer button navigates to add-account', () => {
        render(<Accounts />);
        fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
        expect(pushMock).toHaveBeenCalledWith('add-account');
    });

    it('highlights active account', () => {
        render(<Accounts />);
        const mainCard = screen.getByLabelText('Select Main Account');
        expect(mainCard.closest('.account-list-item')?.className).toContain('is-selected');
        expect(mainCard.getAttribute('aria-pressed')).toBe('true');
    });
});

describe('Accounts — delete flow', () => {
    function openMenuAndClick(label: string, menuIndex = 0) {
        const menuTriggers = screen.getAllByLabelText('More actions');
        fireEvent.click(menuTriggers[menuIndex]);
        fireEvent.click(screen.getByText(label));
    }

    it('shows confirmation when Remove from Wallet clicked from menu', () => {
        render(<Accounts />);
        openMenuAndClick('Remove from wallet');
        const confirmButton = screen.getByRole('button', { name: 'Remove' });
        expect(screen.getByText('Remove this account?')).toBeDefined();
        expect(confirmButton.className).toContain('confirm-bar__action--danger');
        expect(screen.getAllByText('Remove').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText('Cancel')).toBeDefined();
    });

    it('shows last-account warning when only one account', () => {
        walletState.value = makeState([{ address: ADDR_1, label: 'Only' }]);
        selectedAddress.value = ADDR_1;
        render(<Accounts />);

        openMenuAndClick('Remove from wallet');
        expect(screen.getByText(/remove the last account/i)).toBeDefined();
    });

    it('removes account on confirm', async () => {
        const updatedState = makeState([{ address: ADDR_2, label: 'Secondary' }]);
        sendMessageMock.mockResolvedValue(updatedState);

        render(<Accounts />);
        openMenuAndClick('Remove from wallet');
        const confirmBtns = screen.getAllByText('Remove');
        fireEvent.click(confirmBtns[confirmBtns.length - 1]);

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('remove_account', { address: ADDR_1 });
        });
    });

    it('cancels deletion', () => {
        render(<Accounts />);
        openMenuAndClick('Remove from wallet');
        fireEvent.click(screen.getByText('Cancel'));
        expect(screen.queryByText('Remove this account?')).toBeNull();
    });

    it('navigates to add-account when last account removed', async () => {
        walletState.value = makeState([{ address: ADDR_1, label: 'Last' }]);
        selectedAddress.value = ADDR_1;
        const emptyState = makeState([]);
        sendMessageMock.mockResolvedValue(emptyState);

        render(<Accounts />);
        openMenuAndClick('Remove from wallet');
        const confirmBtns = screen.getAllByText('Remove');
        fireEvent.click(confirmBtns[confirmBtns.length - 1]);

        await vi.waitFor(() => {
            expect(pushMock).toHaveBeenCalledWith('add-account');
        });
    });
});

describe('Accounts — rename flow', () => {
    function openMenuAndClickRename(menuIndex = 0) {
        const menuTriggers = screen.getAllByLabelText('More actions');
        fireEvent.click(menuTriggers[menuIndex]);
        fireEvent.click(screen.getByText('Rename'));
    }

    it('shows rename input when Rename clicked from menu', () => {
        render(<Accounts />);
        openMenuAndClickRename();

        const input = screen.getByDisplayValue('Main Account') as HTMLInputElement;
        expect(input).toBeDefined();
    });

    it('saves rename on blur', async () => {
        const updatedState = makeState([
            { address: ADDR_1, label: 'Renamed' },
            { address: ADDR_2, label: 'Secondary' },
        ]);
        sendMessageMock.mockResolvedValue(updatedState);

        render(<Accounts />);
        openMenuAndClickRename();

        const input = screen.getByDisplayValue('Main Account') as HTMLInputElement;
        fireEvent.input(input, { target: { value: 'Renamed' } });
        // preact/compat remaps onBlur → focusout listener; dispatchEvent bypasses
        // @testing-library/preact's act() wrapper which breaks focusout in jsdom
        input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, cancelable: false, composed: true }));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('rename_account', {
                address: ADDR_1,
                newLabel: 'Renamed',
            });
        });
    });

    it('saves rename on Enter key', async () => {
        const updatedState = makeState([
            { address: ADDR_1, label: 'Renamed' },
            { address: ADDR_2, label: 'Secondary' },
        ]);
        sendMessageMock.mockResolvedValue(updatedState);

        render(<Accounts />);
        openMenuAndClickRename();

        const input = screen.getByDisplayValue('Main Account') as HTMLInputElement;
        fireEvent.input(input, { target: { value: 'Renamed' } });
        fireEvent.keyDown(input, { key: 'Enter' });

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('rename_account', {
                address: ADDR_1,
                newLabel: 'Renamed',
            });
        });
    });

    it('cancels rename on Escape', () => {
        render(<Accounts />);
        openMenuAndClickRename();

        const input = screen.getByDisplayValue('Main Account') as HTMLInputElement;
        fireEvent.keyDown(input, { key: 'Escape' });

        expect(screen.getByText('Main Account')).toBeDefined();
    });

    it('does not save empty name', async () => {
        render(<Accounts />);
        openMenuAndClickRename();

        const input = screen.getByDisplayValue('Main Account') as HTMLInputElement;
        fireEvent.input(input, { target: { value: '   ' } });
        fireEvent.blur(input);

        expect(sendMessageMock).not.toHaveBeenCalled();
    });
});

describe('Accounts — export seed phrase', () => {
    const MNEMONIC = 'word1 word2 word3 word4 word5 word6 word7 word8 word9 word10 word11 word12';
    const HEX_SEED = `0x${'12'.repeat(32)}`;

    function openMenuAndClickExport(menuIndex = 0) {
        const menuTriggers = screen.getAllByLabelText('More actions');
        if (!screen.queryByText('Export seed')) {
            fireEvent.click(menuTriggers[menuIndex]);
        }
        fireEvent.click(screen.getByText('Export seed'));
    }

    async function revealExport(secret: string) {
        sendMessageMock.mockImplementation((method: string) =>
            Promise.resolve(method === 'export_mnemonic' ? { mnemonic: secret } : {}),
        );
        render(<Accounts />);
        openMenuAndClickExport();

        const passwordInput = screen.getByPlaceholderText('Enter your wallet password');
        fireEvent.input(passwordInput, { target: { value: 'mypassword' } });
        fireEvent.click(screen.getByText('Reveal'));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith(
                'export_mnemonic',
                expect.objectContaining({
                    address: ADDR_1,
                    password: 'mypassword',
                }),
            );
        });
        if (secret === HEX_SEED) {
            await screen.findByText(HEX_SEED);
        } else {
            await screen.findByTestId('mnemonic-grid');
        }
    }

    it('shows nothing under one account of what was asked for another', async () => {
        let answer!: (result: object) => void;
        sendMessageMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        const reveals = () => {
            fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'pw' } });
            fireEvent.click(screen.getByText('Reveal'));
        };
        render(<Accounts />);
        openMenuAndClickExport();
        reveals();
        fireEvent.click(screen.getByTestId('sheet-backdrop'));
        fireEvent.click(screen.getAllByLabelText('More actions')[1]);
        openMenuAndClickExport();
        await act(async () => answer({ mnemonic: MNEMONIC }));
        expect(screen.queryByTestId('mnemonic-grid')).toBeNull();

        sendMessageMock.mockResolvedValue({ mnemonic: MNEMONIC });
        reveals();
        expect(await screen.findByTestId('mnemonic-grid')).toBeDefined();
        const asked = sendMessageMock.mock.calls.filter(([action]) => action === 'export_mnemonic');
        expect(asked.map(([, { address }]) => address)).toEqual([ADDR_1, ADDR_2]);
    });

    it('reveals and copies complete typed recovery without dropping its passphrase', async () => {
        const typed = {
            cryptoType: 'mldsa65-fixed',
            recovery: { kind: 'mnemonic', phrase: 'abandon '.repeat(23) + 'art', passphrase: ' exact ' },
        };
        sendMessageMock.mockResolvedValue(typed);
        render(<Accounts />);
        openMenuAndClickExport();
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'password' } });
        fireEvent.click(screen.getByText('Reveal'));
        await vi.waitFor(() => expect(document.body.textContent).toContain('"passphrase": " exact "'));
        expect(document.body.textContent).toContain('"cryptoType": "mldsa65-fixed"');
        expect(screen.queryByTestId('mnemonic-grid')).toBeNull();
    });

    it('shows export sheet for software accounts', () => {
        render(<Accounts />);
        openMenuAndClickExport();

        expect(screen.getByTestId('bottom-sheet')).toBeDefined();
        expect(screen.getByText(/verify your identity/i)).toBeDefined();
    });

    it('hides export option for hardware accounts', () => {
        walletState.value = makeState([{ address: ADDR_1, label: 'Ledger', isLedger: true }]);
        selectedAddress.value = ADDR_1;
        render(<Accounts />);

        const menuTrigger = screen.getByLabelText('More actions');
        fireEvent.click(menuTrigger);
        expect(screen.queryByText('Export seed')).toBeNull();
    });

    it('reveals mnemonic after password entry', async () => {
        sendMessageMock.mockResolvedValue({
            mnemonic: MNEMONIC,
        });

        render(<Accounts />);
        openMenuAndClickExport();

        const passwordInput = screen.getByPlaceholderText('Enter your wallet password');
        fireEvent.input(passwordInput, { target: { value: 'mypassword' } });
        fireEvent.click(screen.getByText('Reveal'));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith(
                'export_mnemonic',
                expect.objectContaining({
                    address: ADDR_1,
                    password: 'mypassword',
                }),
            );
            expect(screen.getByTestId('mnemonic-grid')).toBeDefined();
        });
    });

    it('replaces the mnemonic with a non-dismissible warning after successful Copy and restores focus', async () => {
        await revealExport(MNEMONIC);

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed' }));

        expect(await screen.findByText('Clear your clipboard')).toBeDefined();
        expect(screen.getByText(/After saving your recovery phrase safely/)).toBeDefined();
        expect(screen.queryByTestId('mnemonic-grid')).toBeNull();
        expect(screen.getAllByTestId('bottom-sheet')).toHaveLength(1);
        expect(screen.getByTestId('bottom-sheet').getAttribute('data-dismissible')).toBe('false');
        await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'I understand' })));

        fireEvent.click(screen.getByTestId('sheet-backdrop'));
        expect(screen.getByText('Clear your clipboard')).toBeDefined();

        fireEvent.click(screen.getByRole('button', { name: 'I understand' }));

        expect(await screen.findByTestId('mnemonic-grid')).toBeDefined();
        await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copy seed' })));
    });

    it('uses the hex-seed warning and restores the same hex seed', async () => {
        await revealExport(HEX_SEED);

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed' }));

        expect(await screen.findByText(/After saving your hex seed safely/)).toBeDefined();
        expect(screen.queryByText(HEX_SEED)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'I understand' }));
        expect(await screen.findByText(HEX_SEED)).toBeDefined();
    });

    it('shows the warning once per export session and resets it after reopening', async () => {
        await revealExport(MNEMONIC);
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed' }));
        fireEvent.click(await screen.findByRole('button', { name: 'I understand' }));

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed' }));
        expect(screen.queryByText('Clear your clipboard')).toBeNull();
        fireEvent.click(screen.getByText('Done'));
        expect(screen.queryByTestId('mnemonic-grid')).toBeNull();

        sendMessageMock.mockResolvedValueOnce({ mnemonic: MNEMONIC });
        openMenuAndClickExport();
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), {
            target: { value: 'mypassword' },
        });
        fireEvent.click(screen.getByText('Reveal'));
        await screen.findByTestId('mnemonic-grid');
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed' }));

        expect(await screen.findByText('Clear your clipboard')).toBeDefined();
    });

    it('preserves the existing copy error UI without opening the warning', async () => {
        Object.defineProperty(window.navigator, 'clipboard', {
            value: {
                writeText: vi.fn(async () => {
                    throw new Error('clipboard denied');
                }),
            },
            configurable: true,
        });
        await revealExport(MNEMONIC);

        fireEvent.click(screen.getByRole('button', { name: 'Copy seed' }));

        expect(await screen.findByText('Failed to copy')).toBeDefined();
        expect(screen.queryByText('Clear your clipboard')).toBeNull();
    });

    it('never writes an empty clipboard value when Done or backdrop closes the export', async () => {
        const writeText = vi.fn(async () => undefined);
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText },
            configurable: true,
        });
        await revealExport(MNEMONIC);
        fireEvent.click(screen.getByRole('button', { name: 'Copy seed' }));
        fireEvent.click(await screen.findByRole('button', { name: 'I understand' }));
        fireEvent.click(screen.getByText('Done'));

        expect(writeText).toHaveBeenCalledWith(MNEMONIC);
        expect(writeText).not.toHaveBeenCalledWith('');

        openMenuAndClickExport();
        fireEvent.click(screen.getByTestId('sheet-backdrop'));
        expect(writeText).not.toHaveBeenCalledWith('');
    });

    it('shows inline error on wrong password', async () => {
        sendMessageMock.mockRejectedValue(new Error('Invalid password.'));

        render(<Accounts />);
        openMenuAndClickExport();

        const passwordInput = screen.getByPlaceholderText('Enter your wallet password');
        fireEvent.input(passwordInput, { target: { value: 'wrongpass' } });
        fireEvent.click(screen.getByText('Reveal'));

        await vi.waitFor(() => {
            expect(screen.getByText('Invalid password.')).toBeDefined();
        });
    });
});

describe('Accounts — account selection', () => {
    it('switches account on card click', () => {
        render(<Accounts />);
        const secondCard = screen.getByLabelText('Select Secondary');
        fireEvent.click(secondCard);
        expect(switchTabMock).toHaveBeenCalledWith('home');
    });
});

function makeMultisigAccount(addr: string, label: string): VaultAccountPublicInfo {
    return {
        id: `acct_${addr.slice(-8)}`,
        label,
        address: addr,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.multisig, signatories: [ADDR_1, ADDR_2], threshold: 2 },
    };
}

function setupWithMultisig() {
    const msig = makeMultisigAccount(ADDR_MSIG, 'My Multisig');
    const normal = makeAccount(ADDR_1, 'Main Account');
    const state: PopupState = {
        hasVault: true,
        isLocked: false,
        accounts: [normal, msig],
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
    walletState.value = state;
    selectedAddress.value = ADDR_1;
}

describe('Accounts — multisig context menu', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        pushMock.mockReset();
        switchTabMock.mockReset();
        setupWithMultisig();
    });

    function openMultisigMenu() {
        const triggers = screen.getAllByLabelText('More actions');
        fireEvent.click(triggers[1]);
    }

    it('shows multisig-specific menu items for multisig account', () => {
        render(<Accounts />);
        openMultisigMenu();

        expect(screen.getByText('New operation')).toBeDefined();
        expect(screen.getByText('Proxy setup')).toBeDefined();
        expect(screen.getByText('Add funds')).toBeDefined();
        expect(screen.getByText('Import multisig setup')).toBeDefined();
        expect(screen.getByText('Share multisig setup')).toBeDefined();
        expect(screen.getByText('Hide from portfolio')).toBeDefined();
        expect(screen.getByText('Remove from wallet')).toBeDefined();
        expect(screen.getByText('View on explorer')).toBeDefined();
    });

    it('does not show generic Remove for multisig account', () => {
        render(<Accounts />);
        openMultisigMenu();

        const menuItems = screen.getAllByRole('menuitem');
        const labels = menuItems.map((el) => el.textContent);
        expect(labels).not.toContain('Remove');
    });

    it('shows generic menu for non-multisig account', () => {
        render(<Accounts />);
        const triggers = screen.getAllByLabelText('More actions');
        fireEvent.click(triggers[0]);

        expect(screen.getByText('Copy address')).toBeDefined();
        expect(screen.getByText('Rename')).toBeDefined();
        expect(screen.getByText('Remove from wallet')).toBeDefined();
        expect(screen.getByText('View on explorer')).toBeDefined();
        expect(screen.queryByText('New operation')).toBeNull();
    });

    it('calls selectAccount + push on New Operation click', () => {
        render(<Accounts />);
        openMultisigMenu();
        fireEvent.click(screen.getByText('New operation'));

        expect(selectedAddress.value).toBe(ADDR_MSIG);
        expect(pushMock).toHaveBeenCalledWith('multisig-initiate');
    });

    it('calls selectAccount + push on Add Funds click', () => {
        render(<Accounts />);
        openMultisigMenu();
        fireEvent.click(screen.getByText('Add funds'));

        expect(selectedAddress.value).toBe(ADDR_MSIG);
        expect(pushMock).toHaveBeenCalledWith('send');
    });
});

const ADDR_PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';

function makePureProxyAccount(addr: string, label: string): VaultAccountPublicInfo {
    return {
        id: `acct_${addr.slice(-8)}`,
        label,
        address: addr,
        createdAt: '2024-06-15T12:00:00.000Z',
        signer: { kind: KIND.pure_proxy },
    };
}

function setupWithPureProxy() {
    const pure = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
    const normal = makeAccount(ADDR_1, 'Main Account');
    const pureLink: ProxyRelationship = {
        id: 'rel_accounts_pure',
        kind: KIND.pure_proxy,
        delegateAddress: ADDR_1,
        realAddress: ADDR_PURE,
        proxyType: 'Any',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        realPaysFee: false,
        verified: true,
    };
    const state: PopupState = {
        hasVault: true,
        isLocked: false,
        accounts: [normal, pure],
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
        proxyRelationships: [pureLink],
        pendingAnnouncements: [],
        pureProxyMetas: [
            {
                address: ADDR_PURE,
                spawner: ADDR_1,
                proxyType: 'Any',
                spawnerIndex: 0,
                creationHeight: 100,
                creationExtrinsicIndex: 1,
            },
        ],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };
    walletState.value = state;
    selectedAddress.value = ADDR_1;
}

describe('Accounts — pure proxy context menu', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        pushMock.mockReset();
        switchTabMock.mockReset();
        sendTaoPrefilledRecipient.value = '';
        sendTaoPrefilledSender.value = '';
        selectedProxyDetailId.value = '';
        setupWithPureProxy();
    });

    function openPureProxyMenu() {
        const triggers = screen.getAllByLabelText('More actions');
        fireEvent.click(triggers[1]);
    }

    it('offers the transfer to mobile on a pure proxy too', () => {
        render(<Accounts />);
        openPureProxyMenu();
        expect(screen.getByText('Transfer to mobile')).toBeDefined();
    });

    it('shows pure-proxy-specific menu items', () => {
        render(<Accounts />);
        openPureProxyMenu();

        expect(screen.getByText('Add proxy type')).toBeDefined();
        expect(screen.getByText('Add funds')).toBeDefined();
        expect(screen.getByText('Withdraw funds')).toBeDefined();
        expect(screen.getByText('Rename')).toBeDefined();
        expect(screen.getByText('Copy address')).toBeDefined();
        expect(screen.getByText('Hide from portfolio')).toBeDefined();
        expect(screen.getByText('Destroy Pure Proxy')).toBeDefined();
        expect(screen.getByText('View on explorer')).toBeDefined();
    });

    it('does not show generic Remove for pure proxy account', () => {
        render(<Accounts />);
        openPureProxyMenu();

        const menuItems = screen.getAllByRole('menuitem');
        const labels = menuItems.map((el) => el.textContent);
        expect(labels).not.toContain('Remove');
    });

    it('sets sendTaoPrefilledRecipient and pushes send on Add Funds click', () => {
        render(<Accounts />);
        openPureProxyMenu();
        fireEvent.click(screen.getByText('Add funds'));

        expect(sendTaoPrefilledRecipient.value).toBe(ADDR_PURE);
        expect(pushMock).toHaveBeenCalledWith('send');
    });

    it('sets sendTaoPrefilledSender and pushes send on Withdraw Funds click', () => {
        render(<Accounts />);
        openPureProxyMenu();
        fireEvent.click(screen.getByText('Withdraw funds'));

        expect(sendTaoPrefilledSender.value).toBe(ADDR_PURE);
        expect(pushMock).toHaveBeenCalledWith('send');
    });

    it('navigates to pure-proxy-details on Destroy Pure Proxy click', () => {
        render(<Accounts />);
        openPureProxyMenu();
        fireEvent.click(screen.getByText('Destroy Pure Proxy'));

        expect(selectedProxyDetailId.value).toBe(ADDR_PURE);
        expect(pushMock).toHaveBeenCalledWith('pure-proxy-details');
    });

    it('navigates to pure-proxy-add-type on Add Proxy Type click', () => {
        render(<Accounts />);
        openPureProxyMenu();
        fireEvent.click(screen.getByText('Add proxy type'));

        expect(selectedProxyDetailId.value).toBe(ADDR_PURE);
        expect(pushMock).toHaveBeenCalledWith('pure-proxy-add-type');
    });

    it('calls toggle_pin_account on Hide from portfolio click', async () => {
        sendMessageMock.mockResolvedValueOnce({ ...walletState.value });
        render(<Accounts />);
        openPureProxyMenu();
        fireEvent.click(screen.getByText('Hide from portfolio'));

        expect(sendMessageMock).toHaveBeenCalledWith('toggle_pin_account', {
            address: ADDR_PURE,
            pinned: false,
        });
    });
});

const ADDR_PROXY_REAL = '5GNJqTPyNqANBkUVMN1LPPrxXnFouWA2MRQg3gKXc4RTXLSA';
const ADDR_PROXY_DELEGATE = '5HpG9w8EBLe5XCrbczpwq5TSXvedjrBGCwqxK1iQ7qUsSWFc';
const ADDR_PROXY_DELEGATE2 = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';

function setupWithProxyAccount(delegateCount: 1 | 2 = 1) {
    const real = makeAccount(ADDR_PROXY_REAL, 'Real With Proxy');
    const delegate1 = makeAccount(ADDR_PROXY_DELEGATE, 'Delegate 1');
    const rels: ProxyRelationship[] = [
        {
            id: 'rel_proxy_1',
            kind: KIND.proxy,
            delegateAddress: ADDR_PROXY_DELEGATE,
            realAddress: ADDR_PROXY_REAL,
            proxyType: 'Any',
            delay: 0,
            createdAt: '2024-01-01T00:00:00.000Z',
            realPaysFee: false,
            verified: true,
        },
    ];
    const accounts = [real, delegate1];
    if (delegateCount === 2) {
        accounts.push(makeAccount(ADDR_PROXY_DELEGATE2, 'Delegate 2'));
        rels.push({
            id: 'rel_proxy_2',
            kind: KIND.proxy,
            delegateAddress: ADDR_PROXY_DELEGATE2,
            realAddress: ADDR_PROXY_REAL,
            proxyType: 'Staking',
            delay: 5,
            createdAt: '2024-01-02T00:00:00.000Z',
            realPaysFee: false,
            verified: true,
        });
    }
    const state: PopupState = {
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
        proxyRelationships: rels,
        pendingAnnouncements: [],
        pureProxyMetas: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };
    walletState.value = state;
    selectedAddress.value = ADDR_PROXY_REAL;
}

describe('Accounts — proxy account context menu', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        pushMock.mockReset();
        switchTabMock.mockReset();
        createProxyPrefilledReal.value = '';
        createProxyPrefilledDelegate.value = '';
    });

    function openProxyRealMenu() {
        const triggers = screen.getAllByLabelText('More actions');
        fireEvent.click(triggers[triggers.length - 1]);
    }

    it('shows Add Proxy Type as first menu item for real account with proxies', () => {
        setupWithProxyAccount(1);
        render(<Accounts />);
        openProxyRealMenu();

        const items = screen.getAllByRole('menuitem');
        expect(items[0].textContent).toBe('Add proxy type');
    });

    it('sets createProxyPrefilledReal and delegate when single delegate, navigates to proxy-create', () => {
        setupWithProxyAccount(1);
        render(<Accounts />);
        openProxyRealMenu();
        fireEvent.click(screen.getByText('Add proxy type'));

        expect(createProxyPrefilledReal.value).toBe(ADDR_PROXY_REAL);
        expect(createProxyPrefilledDelegate.value).toBe(ADDR_PROXY_DELEGATE);
        expect(pushMock).toHaveBeenCalledWith('proxy-create');
    });

    it('does not prefill delegate when multiple delegates exist', () => {
        setupWithProxyAccount(2);
        render(<Accounts />);
        openProxyRealMenu();
        fireEvent.click(screen.getByText('Add proxy type'));

        expect(createProxyPrefilledReal.value).toBe(ADDR_PROXY_REAL);
        expect(createProxyPrefilledDelegate.value).toBe('');
        expect(pushMock).toHaveBeenCalledWith('proxy-create');
    });
});

describe('Accounts — transfer to mobile', () => {
    const SEALED = {
        envelope: { format: 'taoapp-account-transfer', version: 1, createdAt: 'now', accountCount: 1, vault: {} },
        code: '4821093755126604',
    };

    it('offers the transfer on every account: a key, a Ledger, a multisig', () => {
        render(<Accounts />);
        fireEvent.click(screen.getAllByLabelText('More actions')[0]);
        expect(screen.getByText('Transfer to mobile')).toBeDefined();
        cleanup();

        walletState.value = makeState([{ address: ADDR_1, label: 'Ledger', isLedger: true }]);
        selectedAddress.value = ADDR_1;
        render(<Accounts />);
        fireEvent.click(screen.getByLabelText('More actions'));
        expect(screen.getByText('Transfer to mobile')).toBeDefined();
        cleanup();

        // The phone decides what it can do with an account; the extension sends any of them.
        setupWithMultisig();
        render(<Accounts />);
        fireEvent.click(screen.getAllByLabelText('More actions')[1]);
        expect(screen.getByText('Transfer to mobile')).toBeDefined();
    });

    it('shows the sealed account as QR codes, and the code only in their place', async () => {
        sendMessageMock.mockImplementation((method: string) =>
            Promise.resolve(method === 'export_account_transfer' ? SEALED : {}),
        );
        render(<Accounts />);
        fireEvent.click(screen.getAllByLabelText('More actions')[0]);
        fireEvent.click(screen.getByText('Transfer to mobile'));
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'pw' } });
        fireEvent.click(screen.getByText('Reveal'));

        const qr = await screen.findByTestId('backup-qr');
        expect(qr.textContent).toBe(JSON.stringify(SEALED.envelope));
        // One account goes in the smaller frames, so its QR leaves the popup room for the rest.
        expect(qr.getAttribute('data-chunk-bytes')).toBe('256');
        // The next step and the way out sit in the pinned footer, never below the fold.
        const footer = screen.getByTestId('sheet-footer');
        expect(footer.textContent).toContain('Show confirmation code');
        expect(footer.textContent).toContain('Cancel');
        expect(sendMessageMock).toHaveBeenCalledWith('export_account_transfer', {
            address: ADDR_1,
            password: 'pw',
            passkeyPrfOutput: undefined,
        });
        expect(screen.queryByTestId('account-transfer-code')).toBeNull();

        fireEvent.click(screen.getByText('Show confirmation code'));
        expect(screen.getByTestId('account-transfer-code').textContent).toBe('4821 0937 5512 6604');
        expect(screen.queryByTestId('backup-qr')).toBeNull();

        expect(screen.getByTestId('sheet-footer').textContent).toContain('Done');

        fireEvent.click(screen.getByText('Back to QR codes'));
        expect(screen.getByTestId('backup-qr')).toBeDefined();

        // On the QR codes the way out is Cancel; past the code it is Done.
        fireEvent.click(screen.getByText('Cancel'));
        expect(screen.queryByTestId('backup-qr')).toBeNull();
    });

    it('says a code it cannot draw, and offers only the way out', async () => {
        qrMock.fails = true;
        try {
            sendMessageMock.mockImplementation((method: string) =>
                Promise.resolve(method === 'export_account_transfer' ? SEALED : {}),
            );
            render(<Accounts />);
            fireEvent.click(screen.getAllByLabelText('More actions')[0]);
            fireEvent.click(screen.getByText('Transfer to mobile'));
            fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'pw' } });
            fireEvent.click(screen.getByText('Reveal'));

            expect((await screen.findByRole('alert')).textContent).toBe("Couldn't draw the QR codes. Try again.");
            expect(screen.queryByText('Show confirmation code')).toBeNull();
            expect(screen.getByTestId('sheet-footer').textContent).toContain('Cancel');
        } finally {
            qrMock.fails = false;
        }
    });

    it('drops an answer that arrives after its sheet was closed', async () => {
        let answer: (value: unknown) => void = () => undefined;
        sendMessageMock.mockImplementation((method: string) =>
            method === 'export_account_transfer'
                ? new Promise((resolve) => {
                      answer = resolve;
                  })
                : Promise.resolve({}),
        );
        render(<Accounts />);
        fireEvent.click(screen.getAllByLabelText('More actions')[0]);
        fireEvent.click(screen.getByText('Transfer to mobile'));
        fireEvent.input(screen.getByPlaceholderText('Enter your wallet password'), { target: { value: 'pw' } });
        fireEvent.click(screen.getByText('Reveal'));
        await vi.waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('export_account_transfer', expect.anything()),
        );

        fireEvent.click(screen.getByTestId('sheet-backdrop'));
        if (!screen.queryByText('Transfer to mobile')) {
            fireEvent.click(screen.getAllByLabelText('More actions')[0]);
        }
        fireEvent.click(screen.getByText('Transfer to mobile'));

        // The closed sheet's answer lands on the reopened one: it is not shown there.
        answer(SEALED);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(screen.getByPlaceholderText('Enter your wallet password')).toBeDefined();
        expect(screen.queryByTestId('backup-qr')).toBeNull();
    });
});
