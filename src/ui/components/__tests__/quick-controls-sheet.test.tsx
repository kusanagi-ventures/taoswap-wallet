/**
 * Unit tests for QuickControlsSheet (src/ui/components/QuickControlsSheet.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { DEFAULT_STAKING_PREFERENCES } from '../../../shared/staking-preferences';
import { signal } from '@preact/signals';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import type { PopupState } from '../../../shared/types';
import {
    DEFAULT_NETWORK,
    DEFAULT_AUTO_LOCK_MINUTES,
    DEFAULT_BLOCK_TIME_SECONDS,
    FINNEY_GENESIS_HASH,
    TESTNET_GENESIS_HASH,
} from '../../../shared/constants';

const walletStateSig = signal<PopupState>({
    hasVault: true,
    isLocked: false,
    accounts: [],
    network: { ...DEFAULT_NETWORK },
    autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
    blockTimeSeconds: DEFAULT_BLOCK_TIME_SECONDS,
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
});

const showBalancesSig = signal<boolean>(true);
const showThemeShortcutSig = signal<boolean>(false);
const showViewModeShortcutSig = signal<boolean>(false);
const showPendingTabSig = signal<boolean>(true);
const pendingBadgeCountSig = signal<number>(0);

const { sendMessageMock, pushMock, toggleShowBalancesMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    pushMock: vi.fn(),
    toggleShowBalancesMock: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../lib/navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
    openFromHome: (open: () => void) => open(),
}));

vi.mock('../../lib/store', () => ({
    walletState: walletStateSig,
    showBalances: showBalancesSig,
    toggleShowBalances: (...args: unknown[]) => toggleShowBalancesMock(...args),
    showThemeShortcut: showThemeShortcutSig,
    showViewModeShortcut: showViewModeShortcutSig,
    showPendingTab: showPendingTabSig,
    pendingBadgeCount: pendingBadgeCountSig,
}));

vi.mock('../BottomSheet', () => ({
    BottomSheet: ({
        open,
        children,
        title,
        subtitle,
    }: {
        open: boolean;
        children: any;
        title: string;
        subtitle?: string;
    }) =>
        open ? (
            <div data-testid="qcs-sheet" data-title={title} data-subtitle={subtitle ?? ''} role="dialog">
                {children}
            </div>
        ) : null,
}));

vi.mock('../../../platform/browser', () => ({
    webext: {
        storage: { local: { get: vi.fn(() => Promise.resolve({})) } },
    },
}));

function setupState(overrides?: Partial<PopupState>) {
    walletStateSig.value = {
        hasVault: true,
        isLocked: false,
        accounts: [],
        network: { ...DEFAULT_NETWORK },
        autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
        blockTimeSeconds: DEFAULT_BLOCK_TIME_SECONDS,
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
        pureProxyChainStatuses: {},
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
        ...overrides,
    };
    showBalancesSig.value = true;
    showThemeShortcutSig.value = false;
    showViewModeShortcutSig.value = false;
    showPendingTabSig.value = true;
    pendingBadgeCountSig.value = 0;
}

let QuickControlsSheet: typeof import('../QuickControlsSheet').QuickControlsSheet;
const onClose = vi.fn();
const onError = vi.fn();

beforeAll(async () => {
    await initLanguage();
});

beforeEach(async () => {
    vi.useFakeTimers();
    sendMessageMock.mockReset();
    pushMock.mockReset();
    toggleShowBalancesMock.mockReset();
    onClose.mockReset();
    onError.mockReset();
    setupState();
    ({ QuickControlsSheet } = await import('../QuickControlsSheet'));
});

afterEach(() => {
    vi.useRealTimers();
    cleanup();
});

describe('QuickControlsSheet — title / subtitle', () => {
    it('renders Quick Controls as title', () => {
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        const sheet = screen.getByTestId('qcs-sheet');
        expect(sheet.dataset.title).toBe('Quick Controls');
    });

    it('shows network label with TAO price in subtitle on Finney', () => {
        setupState({ taoPriceInFiat: 212.44, fiatCurrency: 'usd' });
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        const sheet = screen.getByTestId('qcs-sheet');
        expect(sheet.dataset.subtitle).toContain('Finney');
        expect(sheet.dataset.subtitle).toContain('TAO/USD');
        expect(sheet.dataset.subtitle).toContain('212.44');
    });

    it('shows network label without price when price is null', () => {
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        const sheet = screen.getByTestId('qcs-sheet');
        expect(sheet.dataset.subtitle).toContain('Finney');
        expect(sheet.dataset.subtitle).not.toContain('TAO');
    });

    it.each([
        ['Finney: Custom', FINNEY_GENESIS_HASH],
        ['Testnet: Custom', TESTNET_GENESIS_HASH],
        ['Custom', `0x${'ab'.repeat(32)}`],
    ])('names the chain that a custom endpoint serves: %s', (label, genesisHash) => {
        setupState({ network: { ...DEFAULT_NETWORK, rpcEndpoint: 'wss://node.example', genesisHash } });
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.getByTestId('qcs-sheet').dataset.subtitle).toBe(label);
    });

    it('shows network label without price for non-Finney networks', () => {
        setupState({
            taoPriceInFiat: 100,
            network: { ...DEFAULT_NETWORK, genesisHash: 'non-finney' },
        });
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        const sheet = screen.getByTestId('qcs-sheet');
        expect(sheet.dataset.subtitle).not.toContain('TAO');
    });
});

describe('QuickControlsSheet — developer mode', () => {
    it('shows warning banner with countdown when dev mode active', () => {
        setupState({
            developerMode: true,
            devModeAutoDisableHours: 4,
            devModeEnabledAt: new Date().toISOString(),
        });
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.getByText(/Developer Mode is active.*Auto-disables in/)).toBeDefined();
    });

    it('hides warning banner when dev mode off', () => {
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.queryByText(/Developer Mode is active/)).toBeNull();
    });

    it('shows dev mode settings link when dev mode active', () => {
        setupState({
            developerMode: true,
            devModeAutoDisableHours: 4,
            devModeEnabledAt: new Date().toISOString(),
        });
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.getByText('Developer Mode settings')).toBeDefined();
    });

    it('navigates to developer settings and closes sheet', () => {
        setupState({
            developerMode: true,
            devModeAutoDisableHours: 4,
            devModeEnabledAt: new Date().toISOString(),
        });
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        fireEvent.click(screen.getByText('Developer Mode settings'));
        expect(onClose).toHaveBeenCalled();
        expect(pushMock).toHaveBeenCalledWith('settings-developer');
    });

    it('hides warning banner when devModeEnabledAt is missing', () => {
        setupState({
            developerMode: true,
            devModeAutoDisableHours: 4,
            devModeEnabledAt: null,
        });
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.queryByText(/Developer Mode is active/)).toBeNull();
    });

    it('hides warning banner when countdown has expired', () => {
        setupState({
            developerMode: true,
            devModeAutoDisableHours: 1,
            devModeEnabledAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        });
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.queryByText(/Developer Mode is active/)).toBeNull();
    });

    it('shows no-expiry text when devModeAutoDisableHours is 0', () => {
        setupState({
            developerMode: true,
            devModeAutoDisableHours: 0,
            devModeEnabledAt: new Date().toISOString(),
        });
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.getByText(/No auto-disable/)).toBeDefined();
    });
});

describe('QuickControlsSheet — balance toggle', () => {
    it('shows hide balances when balances visible', () => {
        showBalancesSig.value = true;
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.getByText('Hide balances')).toBeDefined();
    });

    it('shows show balances when balances hidden', () => {
        showBalancesSig.value = false;
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.getByText('Show balances')).toBeDefined();
    });

    it('calls toggleShowBalances on click', () => {
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        fireEvent.click(screen.getByText('Hide balances'));
        expect(toggleShowBalancesMock).toHaveBeenCalled();
    });
});

describe('QuickControlsSheet — theme', () => {
    it('hides theme row when showThemeShortcut is false', () => {
        showThemeShortcutSig.value = false;
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.queryByText(/Theme:/)).toBeNull();
    });

    it('shows theme row when showThemeShortcut is true', () => {
        showThemeShortcutSig.value = true;
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.getByText(/Theme:/)).toBeDefined();
    });
});

describe('QuickControlsSheet — lock wallet', () => {
    it('renders lock wallet button', () => {
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.getByText('Lock wallet')).toBeDefined();
    });

    it('calls lock and updates state', async () => {
        const lockedState: PopupState = {
            ...walletStateSig.value,
            isLocked: true,
            accounts: [],
        };
        sendMessageMock.mockImplementation(async (msg: string) => {
            if (msg === 'lock') return undefined;
            if (msg === 'get_state') return lockedState;
            return undefined;
        });

        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        fireEvent.click(screen.getByText('Lock wallet'));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('lock');
            expect(sendMessageMock).toHaveBeenCalledWith('get_state');
        });
    });

    it('calls onError on lock failure', async () => {
        sendMessageMock.mockRejectedValue(new Error('Lock failed'));

        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        fireEvent.click(screen.getByText('Lock wallet'));

        await vi.waitFor(() => {
            expect(onError).toHaveBeenCalledWith('Lock failed');
        });
    });
});

describe('QuickControlsSheet — pending operations', () => {
    it('shows pending row with badge when tab hidden and count > 0', () => {
        showPendingTabSig.value = false;
        pendingBadgeCountSig.value = 3;
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.getByText('Pending operations')).toBeDefined();
        expect(screen.getByText('3')).toBeDefined();
    });

    it('hides pending row when tab is visible', () => {
        showPendingTabSig.value = true;
        pendingBadgeCountSig.value = 3;
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.queryByText('Pending operations')).toBeNull();
    });

    it('hides pending row when count is 0', () => {
        showPendingTabSig.value = false;
        pendingBadgeCountSig.value = 0;
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        expect(screen.queryByText('Pending operations')).toBeNull();
    });

    it('navigates to announcements and closes sheet', () => {
        showPendingTabSig.value = false;
        pendingBadgeCountSig.value = 2;
        render(<QuickControlsSheet open={true} onClose={onClose} onError={onError} />);
        fireEvent.click(screen.getByText('Pending operations'));
        expect(onClose).toHaveBeenCalled();
        expect(pushMock).toHaveBeenCalledWith('announcements');
    });
});

describe('QuickControlsSheet — closed state', () => {
    it('returns null when open is false', () => {
        const { container } = render(<QuickControlsSheet open={false} onClose={onClose} onError={onError} />);
        expect(container.innerHTML).toBe('');
    });
});
