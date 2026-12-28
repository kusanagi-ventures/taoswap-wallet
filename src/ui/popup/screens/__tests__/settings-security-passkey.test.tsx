/**
 * Unit tests for SettingsSecurityPasskey popup block.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../../i18n';
import { SettingsSecurityPasskey } from '../SettingsSecurityPasskey';
import { walletState } from '../../../lib/store';
import { performPasskeySetup } from '../../../lib/passkey-setup';
import { PrfUnsupportedError } from '../../../lib/passkey-setup';
import type { PopupState } from '../../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES, AUTHENTICATOR_TYPE } from '../../../../shared/constants';

const { isPasskeyUiAllowedMock, isPasskeyAvailableMock, sendMessageMock, popMock } = vi.hoisted(() => ({
    isPasskeyUiAllowedMock: vi.fn(() => true),
    isPasskeyAvailableMock: vi.fn(async () => ({ available: true, platformAvailable: true })),
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
}));

vi.mock('../../../lib/passkey-host', () => ({
    isPasskeyUiAllowed: () => isPasskeyUiAllowedMock(),
}));

vi.mock('../../../../platform/passkey', async () => {
    const actual = await vi.importActual<typeof import('../../../../platform/passkey')>('../../../../platform/passkey');
    return {
        ...actual,
        isPasskeyAvailable: () => isPasskeyAvailableMock(),
        isPasskeyDismissed: () => false,
    };
});

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    pop: () => popMock(),
}));

vi.mock('../../../lib/passkey-setup', async () => {
    const { PrfUnsupportedError: ActualPrf } =
        await vi.importActual<typeof import('../../../lib/passkey-setup')>('../../../lib/passkey-setup');
    return {
        performPasskeySetup: vi.fn(),
        PrfUnsupportedError: ActualPrf,
    };
});

vi.mock('../../../components/Header', () => ({
    Header: ({ title, onBack }: { title: string; onBack?: () => void }) => (
        <div data-testid="header">
            {onBack && <button data-testid="header-back" onClick={onBack} />}
            {title}
        </div>
    ),
}));

vi.mock('../../../components/ui', () => ({
    Button: ({ children, onClick, disabled, variant }: any) => (
        <button data-variant={variant} disabled={disabled} onClick={onClick}>
            {children}
        </button>
    ),
    Spinner: () => <span data-testid="spinner" />,
}));

vi.mock('../../../components/PasswordInput', () => ({
    PasswordInput: ({ onInput, error }: { onInput?: (v: string) => void; error?: string }) => (
        <>
            <input data-testid="password-input" onInput={(e: any) => onInput?.((e.target as HTMLInputElement).value)} />
            {error && <div data-testid="password-error">{error}</div>}
        </>
    ),
}));

vi.mock('../../../components/icons', () => ({
    FingerprintIcon: ({ size }: { size: number }) => <span data-testid="fingerprint-icon" data-size={size} />,
    KeyIcon: ({ size }: { size: number }) => <span data-testid="key-icon" data-size={size} />,
}));

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, title, children, footer }: { open: boolean; title?: string; children: any; footer?: any }) =>
        open ? (
            <div data-testid="bottom-sheet">
                {title && <div data-testid="bottom-sheet-title">{title}</div>}
                {children}
                {footer}
            </div>
        ) : null,
}));

vi.mock('../../../components/AuthConfirm', () => ({
    AuthConfirm: ({ onAuth, onPasswordChange, error, submitLabel, loading: authLoading }: any) => (
        <div data-testid="auth-confirm">
            <input
                data-testid="auth-password"
                onInput={(e: any) => onPasswordChange?.((e.target as HTMLInputElement).value)}
            />
            <button data-testid="auth-passkey-btn" onClick={() => onAuth({ passkeyPrfOutput: 'mock-prf-output' })}>
                Use passkey
            </button>
            {submitLabel && (
                <button
                    data-testid="auth-submit"
                    onClick={() => onAuth({ password: 'typed-pw' })}
                    disabled={authLoading}
                >
                    {submitLabel}
                </button>
            )}
            {error && <div data-testid="auth-error">{error}</div>}
        </div>
    ),
}));

vi.mock('../../../components/PrfUnsupportedSheet', () => ({
    PrfUnsupportedSheet: ({
        open,
        onRetry,
        onDismiss,
    }: {
        open: boolean;
        onRetry: () => void;
        onDismiss: () => void;
    }) =>
        open ? (
            <div data-testid="prf-unsupported-sheet">
                <span>Incompatible Passkey Provider</span>
                <button data-testid="prf-retry" onClick={onRetry}>
                    Try Again
                </button>
                <button data-testid="prf-dismiss" onClick={onDismiss}>
                    Cancel
                </button>
            </div>
        ) : null,
}));

function makeState(overrides: Partial<PopupState> = {}): PopupState {
    return {
        hasVault: true,
        isLocked: false,
        accounts: [],
        verboseLogging: false,
        passkeyEnabled: false,
        autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
        network: { ...DEFAULT_NETWORK },
        permissions: [],
        pendingRequests: [],
        developerMode: false,
        devModeAutoDisableHours: 0,
        devModeEnabledAt: null,
        devModeExpiredNotice: false,
        enabledDevAccounts: [],
        proxyRelationships: [],
        pendingAnnouncements: [],
        pureProxyMetas: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        ...overrides,
        blockTimeSeconds: 12,
    } as PopupState;
}

beforeAll(async () => {
    await initLanguage();
});

describe('SettingsSecurityPasskey', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        walletState.value = makeState();
        (globalThis as any).chrome = {
            sidePanel: {},
            runtime: { id: 'test-ext-id' },
        };
    });

    afterEach(() => {
        cleanup();
        delete (globalThis as any).chrome;
    });

    it('renders "Not available in popup" when in popup mode and platform is available', () => {
        isPasskeyUiAllowedMock.mockReturnValue(false);
        isPasskeyAvailableMock.mockResolvedValue({ available: true, platformAvailable: true });

        render(<SettingsSecurityPasskey />);

        expect(screen.getByText('Not available in popup')).toBeTruthy();
        expect(screen.getByText(/Passkey setup requires the side panel/)).toBeTruthy();
        expect(screen.getByText('Open Side Panel')).toBeTruthy();
        expect(screen.queryByText('Enable passkey')).toBeNull();
    });

    it('renders enable form in side panel mode', async () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        isPasskeyAvailableMock.mockResolvedValue({ available: true, platformAvailable: true });

        render(<SettingsSecurityPasskey />);

        expect(screen.queryByText('Not available in popup')).toBeNull();
        expect(screen.getByText('Unlock with passkey')).toBeTruthy();
        expect(screen.getByText('Enable passkey')).toBeTruthy();
    });

    it('shows KeyIcon when passkey is enabled with cross-platform authenticator', () => {
        walletState.value = makeState({
            passkeyEnabled: true,
            passkeyAuthenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        render(<SettingsSecurityPasskey />);
        expect(screen.getByTestId('key-icon')).toBeTruthy();
        expect(screen.queryByTestId('fingerprint-icon')).toBeNull();
    });

    it('shows FingerprintIcon when passkey is enabled with platform authenticator', () => {
        walletState.value = makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM });
        render(<SettingsSecurityPasskey />);
        expect(screen.getByTestId('fingerprint-icon')).toBeTruthy();
        expect(screen.queryByTestId('key-icon')).toBeNull();
    });

    it.each([
        ['Macintosh; Intel Mac OS X 10_15_7', 153, ['iCloud Keychain', 'Google Password Manager']],
        ['Macintosh; Intel Mac OS X 10_15_7', 152, ['iCloud Keychain']],
        ['Windows NT 10.0; Win64; x64', 153, ['Windows Hello', 'Google Password Manager']],
        ['X11; Linux x86_64', 153, ['Google Password Manager']],
    ])('names where a passkey may be kept on %s, Chrome %i', (system, version, places) => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(`Mozilla/5.0 (${system}) Chrome/${version}.0.0.0`);
        isPasskeyUiAllowedMock.mockReturnValue(true);
        isPasskeyAvailableMock.mockResolvedValue({ available: true, platformAvailable: true });
        render(<SettingsSecurityPasskey />);
        const listed = [...document.querySelectorAll('ul')].map((list) =>
            [...list.querySelectorAll('li')].map((item) => item.textContent),
        );
        expect(listed[0].slice(0, -1)).toEqual(places);
        expect(listed[0].at(-1)).toMatch(/FIDO2/);
        expect(listed[1].includes('Google Password Manager')).toBe(version < 153);
        vi.restoreAllMocks();
    });

    it('shows compatibility info block in enable view', async () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        isPasskeyAvailableMock.mockResolvedValue({ available: true, platformAvailable: true });
        render(<SettingsSecurityPasskey />);
        expect(screen.getByText(/Supported/)).toBeTruthy();
        expect(screen.getByText(/FIDO2/)).toBeTruthy();
        expect(screen.getByText(/Phone passkeys/)).toBeTruthy();
        expect(screen.getByText(/Not compatible/)).toBeTruthy();
    });

    it('shows cross-platform text in Passkey Disabled sheet', async () => {
        walletState.value = makeState({
            passkeyEnabled: true,
            passkeyAuthenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        sendMessageMock.mockResolvedValue(makeState({ passkeyEnabled: false }));
        render(<SettingsSecurityPasskey />);

        fireEvent.click(screen.getByText('Disable security key'));

        await waitFor(() => {
            expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
        });

        const authConfirm = screen.getByTestId('auth-confirm');
        expect(authConfirm).toBeTruthy();
    });

    it('enables the passkey and leaves the screen opened since as it is', async () => {
        let answer!: (state: PopupState) => void;
        sendMessageMock.mockResolvedValue(makeState());
        vi.mocked(performPasskeySetup).mockReturnValue(new Promise((resolve) => (answer = resolve)));
        const { unmount } = render(<SettingsSecurityPasskey />);
        fireEvent.input(screen.getByTestId('password-input'), { target: { value: 'testpassword' } });
        fireEvent.click(screen.getByText('Enable passkey'));
        await vi.waitFor(() => expect(performPasskeySetup).toHaveBeenCalled());
        unmount();
        await act(async () => answer(makeState({ passkeyEnabled: true })));
        expect(walletState.value.passkeyEnabled).toBe(true);
        expect(popMock).not.toHaveBeenCalled();
    });

    it('shows PrfUnsupportedSheet when performPasskeySetup throws PrfUnsupportedError', async () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        isPasskeyAvailableMock.mockResolvedValue({ available: true, platformAvailable: true });
        sendMessageMock.mockResolvedValue(makeState());
        vi.mocked(performPasskeySetup).mockRejectedValue(new PrfUnsupportedError());

        render(<SettingsSecurityPasskey />);

        const passwordInput = screen.getByTestId('password-input');
        fireEvent.input(passwordInput, { target: { value: 'testpassword' } });

        const enableButton = screen.getByText('Enable passkey');
        fireEvent.click(enableButton);

        await waitFor(() => {
            expect(screen.getByTestId('prf-unsupported-sheet')).toBeTruthy();
            expect(screen.getByText('Incompatible Passkey Provider')).toBeTruthy();
        });
    });

    it('names the security key that unlocks the wallet', () => {
        walletState.value = makeState({
            passkeyEnabled: true,
            passkeyAuthenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        render(<SettingsSecurityPasskey />);
        expect(screen.getByText('Unlock with security key')).toBeTruthy();
    });
});

describe('reconfigure flow', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (globalThis as any).chrome = {
            sidePanel: {},
            runtime: { id: 'test-ext-id' },
        };
    });

    afterEach(() => {
        cleanup();
        delete (globalThis as any).chrome;
    });

    it('shows Reconfigure button when passkey enabled in side panel', () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        walletState.value = makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM });
        render(<SettingsSecurityPasskey />);
        expect(screen.getByText('Reconfigure Passkey')).toBeTruthy();
    });

    it('hides Reconfigure button in popup mode', () => {
        isPasskeyUiAllowedMock.mockReturnValue(false);
        walletState.value = makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM });
        render(<SettingsSecurityPasskey />);
        expect(screen.queryByText('Reconfigure Passkey')).toBeNull();
        expect(screen.getByText('Disable passkey')).toBeTruthy();
    });

    it('clicking Reconfigure opens BottomSheet with AuthConfirm', () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        walletState.value = makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM });
        render(<SettingsSecurityPasskey />);

        fireEvent.click(screen.getByText('Reconfigure Passkey'));

        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
        expect(screen.getByTestId('bottom-sheet-title').textContent).toBe('Reconfigure Passkey');
        expect(screen.getByTestId('auth-confirm')).toBeTruthy();
        expect(screen.getByText('Reconfigure')).toBeTruthy();
    });

    it('Cancel in reconfigure sheet closes it', () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        walletState.value = makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM });
        render(<SettingsSecurityPasskey />);

        fireEvent.click(screen.getByText('Reconfigure Passkey'));
        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();

        fireEvent.click(screen.getByText('Cancel'));

        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
        expect(screen.getByText('Enabled')).toBeTruthy();
    });

    it('reconfigure via passkey calls performPasskeySetup without password', async () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        walletState.value = makeState({
            passkeyEnabled: true,
            passkeyAuthenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        vi.mocked(performPasskeySetup).mockResolvedValue(
            makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM }),
        );

        render(<SettingsSecurityPasskey />);

        fireEvent.click(screen.getByText('Reconfigure Passkey'));
        fireEvent.click(screen.getByTestId('auth-passkey-btn'));

        await waitFor(() => {
            expect(vi.mocked(performPasskeySetup)).toHaveBeenCalledWith(undefined, { skipExclude: true });
        });

        expect(sendMessageMock).not.toHaveBeenCalledWith('unlock', expect.anything());
    });

    it('reconfigure via password unlocks first then calls performPasskeySetup', async () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        walletState.value = makeState({
            passkeyEnabled: true,
            passkeyAuthenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        sendMessageMock.mockResolvedValue(undefined);
        vi.mocked(performPasskeySetup).mockResolvedValue(
            makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM }),
        );

        render(<SettingsSecurityPasskey />);

        fireEvent.click(screen.getByText('Reconfigure Passkey'));
        fireEvent.input(screen.getByTestId('auth-password'), { target: { value: 'my-password' } });
        fireEvent.click(screen.getByText('Reconfigure'));

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('unlock', { password: 'my-password' });
            expect(vi.mocked(performPasskeySetup)).toHaveBeenCalledWith('my-password', { skipExclude: true });
        });
    });

    it('reconfigure via passkey does not pop', async () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        walletState.value = makeState({
            passkeyEnabled: true,
            passkeyAuthenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        vi.mocked(performPasskeySetup).mockResolvedValue(
            makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM }),
        );

        render(<SettingsSecurityPasskey />);

        fireEvent.click(screen.getByText('Reconfigure Passkey'));
        fireEvent.click(screen.getByTestId('auth-passkey-btn'));

        await waitFor(() => {
            expect(screen.getByText('Enabled')).toBeTruthy();
        });

        expect(popMock).not.toHaveBeenCalled();
    });

    it('shows keychain hint after reconfigure from platform', async () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        walletState.value = makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM });
        vi.mocked(performPasskeySetup).mockResolvedValue(
            makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM }),
        );

        render(<SettingsSecurityPasskey />);

        fireEvent.click(screen.getByText('Reconfigure Passkey'));
        fireEvent.click(screen.getByTestId('auth-passkey-btn'));

        await waitFor(() => {
            expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
            expect(screen.getByText('Passkey Reconfigured')).toBeTruthy();
        });
    });

    it('keychain hint Done returns to enabled view after reconfigure', async () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        walletState.value = makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM });
        vi.mocked(performPasskeySetup).mockResolvedValue(
            makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM }),
        );

        render(<SettingsSecurityPasskey />);

        fireEvent.click(screen.getByText('Reconfigure Passkey'));
        fireEvent.click(screen.getByTestId('auth-passkey-btn'));

        await waitFor(() => {
            expect(screen.getByText('Done')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Done'));

        await waitFor(() => {
            expect(screen.getByText('Enabled')).toBeTruthy();
        });

        expect(popMock).not.toHaveBeenCalled();
    });

    it('no keychain hint after reconfigure from cross-platform', async () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        walletState.value = makeState({
            passkeyEnabled: true,
            passkeyAuthenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        vi.mocked(performPasskeySetup).mockResolvedValue(
            makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM }),
        );

        render(<SettingsSecurityPasskey />);

        fireEvent.click(screen.getByText('Reconfigure Passkey'));
        fireEvent.click(screen.getByTestId('auth-passkey-btn'));

        await waitFor(() => {
            expect(screen.getByText('Enabled')).toBeTruthy();
        });

        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
    });

    it('wrong password shows error in reconfigure sheet', async () => {
        isPasskeyUiAllowedMock.mockReturnValue(true);
        walletState.value = makeState({ passkeyEnabled: true, passkeyAuthenticatorType: AUTHENTICATOR_TYPE.PLATFORM });
        sendMessageMock.mockRejectedValue(new Error('Invalid'));

        render(<SettingsSecurityPasskey />);

        fireEvent.click(screen.getByText('Reconfigure Passkey'));
        fireEvent.input(screen.getByTestId('auth-password'), { target: { value: 'wrong-pw' } });
        fireEvent.click(screen.getByText('Reconfigure'));

        await waitFor(() => {
            expect(screen.getByTestId('auth-error')).toBeTruthy();
            expect(screen.getByText('Incorrect password')).toBeTruthy();
        });

        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
    });
});
