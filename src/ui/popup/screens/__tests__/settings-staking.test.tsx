/**
 * Unit tests for SettingsStaking screen.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';
import { cleanup, render, screen, fireEvent } from '@testing-library/preact';
import { signal } from '@preact/signals';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { FINNEY_GENESIS_HASH } from '../../../../shared/constants';
import type { PopupState } from '../../../../shared/types';

const { TEST_RELAY } = vi.hoisted(() => ({
    TEST_RELAY: {
        submitUrl: 'https://relay.example.invalid/api/relay/submit',
        feeRecipient: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        feeRao: '210000',
    },
}));
vi.mock('../../../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../shared/constants')>()),
    EXTERNAL_RELAY: TEST_RELAY,
}));

const DEFAULT_NETWORK = {
    name: 'Finney',
    rpcEndpoint: 'wss://finney.example',
    genesisHash: FINNEY_GENESIS_HASH,
    chainId: 'bittensor-finney',
};

const SOFTWARE_ACCOUNT = {
    id: '1',
    label: 'Main',
    address: '5Main',
    createdAt: new Date().toISOString(),
    signer: { kind: 'software' as const },
};

const walletStateSig = signal<PopupState>({
    hasVault: true,
    isLocked: false,
    accounts: [SOFTWARE_ACCOUNT],
    network: DEFAULT_NETWORK,
    autoLockMinutes: 15,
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
    blockTimeSeconds: 12,
    stakingPreferences: { ...DEFAULT_STAKING_PREFERENCES },
    minStakeRao: null,
});

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((resolvePromise) => {
        resolve = resolvePromise;
    });
    return { promise, resolve };
}

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
    updateState: vi.fn(),
}));

vi.mock('../../../lib/navigate', () => ({
    pop: vi.fn(),
    push: vi.fn(),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title }: any) => <div data-testid="header">{title}</div>,
}));

vi.mock('../../../components/ToggleSwitch', () => ({
    ToggleSwitch: ({ checked }: any) => <span data-testid="toggle" data-checked={checked} />,
}));

vi.mock('../../../components/ui', () => ({
    Tooltip: ({ children }: any) => <span>{children}</span>,
}));

vi.mock('../../../components/icons', () => ({
    HelpCircleIcon: () => null,
}));

vi.mock('../../../approval/screens/sign-wizard/AccountInfoCard', () => ({
    AccountInfoCard: () => null,
}));

vi.mock('../stake/RelayAccountPicker', () => ({
    RelayAccountPicker: () => null,
}));

vi.mock('../../../components/WarningCallout', () => ({
    WarningCallout: ({ messages }: any) => <div data-testid="warning">{messages?.join(', ')}</div>,
}));

let SettingsStaking: typeof import('../SettingsStaking').SettingsStaking;

beforeAll(async () => {
    await initLanguage();
});

beforeEach(async () => {
    sendMessageMock.mockReset();
    sendMessageMock.mockResolvedValue(walletStateSig.value);
    walletStateSig.value = {
        ...walletStateSig.value,
        network: DEFAULT_NETWORK,
        stakingPreferences: { ...DEFAULT_STAKING_PREFERENCES },
    };
    ({ SettingsStaking } = await import('../SettingsStaking'));
});

afterEach(cleanup);

describe('SettingsStaking', () => {
    it('shows MEV Shield toggle defaulting to checked', () => {
        render(<SettingsStaking />);
        const mevLabel = screen.getByText('MEV Shield');
        expect(mevLabel).toBeTruthy();
        const toggleInRow = mevLabel.closest('button')?.querySelector('[data-testid="toggle"]');
        expect(toggleInRow).not.toBeNull();
        expect(toggleInRow!.getAttribute('data-checked')).toBe('true');
    });

    it('hides relay controls when MEV Shield is off', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            stakingPreferences: { ...DEFAULT_STAKING_PREFERENCES, mevShield: false },
        };
        render(<SettingsStaking />);
        expect(screen.queryByText('Relay Service')).toBeNull();
    });

    it('shows relay controls when MEV Shield is on', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            stakingPreferences: { ...DEFAULT_STAKING_PREFERENCES, mevShield: true },
        };
        render(<SettingsStaking />);
        expect(screen.getByText('Relay Service')).toBeTruthy();
    });

    it('hides mode/account controls when relay is off', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            stakingPreferences: { ...DEFAULT_STAKING_PREFERENCES, mevShield: true, relayEnabled: false },
        };
        render(<SettingsStaking />);
        expect(screen.queryByText('External relay')).toBeNull();
    });

    it('shows mode options when relay is enabled', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            stakingPreferences: { ...DEFAULT_STAKING_PREFERENCES, mevShield: true, relayEnabled: true },
        };
        render(<SettingsStaking />);
        expect(screen.getByText('External relay')).toBeTruthy();
        expect(screen.getByText('Personal')).toBeTruthy();
    });

    it('keeps relay mode in one named group and persists only the arrow-selected preference', () => {
        const preferences = {
            ...DEFAULT_STAKING_PREFERENCES,
            mevShield: true,
            relayEnabled: true,
            relayMode: 'external' as const,
        };
        walletStateSig.value = { ...walletStateSig.value, stakingPreferences: preferences };
        render(<SettingsStaking />);

        const group = screen.getByRole('radiogroup', { name: 'Relay Service' });
        const options = screen.getAllByRole('radio');
        expect(options.filter((option) => option.getAttribute('aria-checked') === 'true')).toHaveLength(1);
        expect(options.filter((option) => option.tabIndex === 0)).toHaveLength(1);

        fireEvent.keyDown(screen.getByRole('radio', { name: /External/ }), { key: 'ArrowRight' });

        expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith('save_staking_preferences', {
            preferences: { ...preferences, relayMode: 'personal' },
        });
        expect(group.contains(document.activeElement)).toBe(true);
    });

    it('keeps pending relay selection optimistic and deduplicates repeated Space persistence', async () => {
        const pending = createDeferred<PopupState>();
        const preferences = {
            ...DEFAULT_STAKING_PREFERENCES,
            mevShield: true,
            relayEnabled: true,
            relayMode: 'external' as const,
        };
        walletStateSig.value = { ...walletStateSig.value, stakingPreferences: preferences };
        sendMessageMock.mockImplementation((action: string) =>
            action === 'save_staking_preferences' ? pending.promise : Promise.resolve(walletStateSig.value),
        );
        render(<SettingsStaking />);
        const external = screen.getByRole('radio', { name: /External/ });
        const personal = screen.getByRole('radio', { name: /Personal/ });

        fireEvent.keyDown(external, { key: 'ArrowRight' });
        expect(personal.getAttribute('aria-checked')).toBe('true');
        expect(personal.tabIndex).toBe(0);

        fireEvent.keyDown(personal, { key: ' ' });

        expect(sendMessageMock.mock.calls.filter(([action]) => action === 'save_staking_preferences')).toHaveLength(1);
        pending.resolve(walletStateSig.value);
        await pending.promise;
    });

    it('does not persist repeated pointer or Space activation of the selected relay option', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            stakingPreferences: {
                ...DEFAULT_STAKING_PREFERENCES,
                mevShield: true,
                relayEnabled: true,
                relayMode: 'external',
            },
        };
        render(<SettingsStaking />);
        const external = screen.getByRole('radio', { name: /External/ });

        fireEvent.click(external);
        fireEvent.click(external);
        fireEvent.keyDown(external, { key: ' ' });

        expect(sendMessageMock.mock.calls.filter(([action]) => action === 'save_staking_preferences')).toHaveLength(0);
    });

    it('disables external relay option on non-Finney', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            network: { ...DEFAULT_NETWORK, genesisHash: '0xaabbccdd' },
            stakingPreferences: { ...DEFAULT_STAKING_PREFERENCES, mevShield: true, relayEnabled: true },
        };
        render(<SettingsStaking />);
        const externalBtn = screen.getByText('External relay').closest('button');
        expect(externalBtn?.disabled).toBe(true);
    });

    it('calls save_staking_preferences when MEV Shield is toggled', () => {
        render(<SettingsStaking />);
        const mevBtn = screen.getByText('MEV Shield').closest('button');
        fireEvent.click(mevBtn!);
        expect(sendMessageMock).toHaveBeenCalledWith('save_staking_preferences', {
            preferences: expect.objectContaining({ mevShield: false }),
        });
    });

    it('calls save_staking_preferences when relay is toggled', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            stakingPreferences: { ...DEFAULT_STAKING_PREFERENCES, mevShield: true },
        };
        render(<SettingsStaking />);
        const relayBtn = screen.getByText('Relay Service').closest('button');
        fireEvent.click(relayBtn!);
        expect(sendMessageMock).toHaveBeenCalledWith('save_staking_preferences', {
            preferences: expect.objectContaining({ relayEnabled: true }),
        });
    });

    it('toggles compensate relay fee via the shared switch row', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            stakingPreferences: {
                ...DEFAULT_STAKING_PREFERENCES,
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: '5Main',
                compensateRelayFee: true,
            },
        };
        render(<SettingsStaking />);
        const compensateBtn = screen.getByText('Compensate relay fee').closest('button');
        expect(compensateBtn?.getAttribute('role')).toBe('switch');
        fireEvent.click(compensateBtn!);
        expect(sendMessageMock).toHaveBeenCalledWith('save_staking_preferences', {
            preferences: expect.objectContaining({ compensateRelayFee: false }),
        });
    });
});
