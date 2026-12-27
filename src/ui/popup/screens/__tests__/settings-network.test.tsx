// @vitest-environment jsdom

import { signal } from '@preact/signals';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';
import {
    DEFAULT_AUTO_LOCK_MINUTES,
    DEFAULT_BLOCK_TIME_SECONDS,
    DEFAULT_NETWORK,
    NETWORK_PRESETS,
} from '../../../../shared/constants';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import type { PopupState } from '../../../../shared/types';

const CUSTOM_ENDPOINT = 'wss://custom.example.invalid';

const walletStateSig = signal({
    hasVault: true,
    isLocked: false,
    accounts: [],
    network: { ...DEFAULT_NETWORK, rpcEndpoint: CUSTOM_ENDPOINT },
    autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
    blockTimeSeconds: DEFAULT_BLOCK_TIME_SECONDS,
    permissions: [],
    pendingRequests: [],
    developerMode: true,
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
} as PopupState);

const { sendMessageMock, switchTabMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    switchTabMock: vi.fn(),
}));

vi.mock('../../../lib/store', () => ({ walletState: walletStateSig }));
vi.mock('../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));
vi.mock('../../../lib/navigate', () => ({
    canGoBack: signal(false),
    pop: vi.fn(),
    push: vi.fn(),
    switchTab: switchTabMock,
}));

let SettingsNetwork: typeof import('../SettingsNetwork').SettingsNetwork;

beforeAll(async () => {
    await initLanguage();
    ({ SettingsNetwork } = await import('../SettingsNetwork'));
});

beforeEach(() => {
    switchTabMock.mockReset();
    sendMessageMock.mockReset().mockImplementation(async (action: string, payload?: Record<string, unknown>) => {
        if (action === 'update_network') {
            return { ...walletStateSig.value, network: payload };
        }
        return undefined;
    });
    walletStateSig.value = {
        ...walletStateSig.value,
        network: { ...DEFAULT_NETWORK, rpcEndpoint: CUSTOM_ENDPOINT },
        developerMode: true,
    };
    Object.defineProperty(window.navigator, 'clipboard', {
        value: { writeText: vi.fn(async () => undefined) },
        configurable: true,
    });
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('SettingsNetwork', () => {
    it('keeps custom endpoint selection and copy as isolated sibling controls', async () => {
        const requestAnimationFrameSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
        const { container } = render(<SettingsNetwork />);
        const group = screen.getByRole('radiogroup', { name: 'Network' });
        const options = screen.getAllByRole('radio');
        const copy = screen.getByRole('button', { name: 'Copy' });
        const input = screen.getByRole('textbox', { name: 'RPC Endpoint' });
        const boundary = copy.closest<HTMLElement>('[data-list-row="true"]')!;
        const primary = boundary.querySelector<HTMLElement>('[aria-checked="true"]')!;
        const ownedIds = group.getAttribute('aria-owns')?.split(/\s+/) ?? [];

        expect(boundary.getAttribute('data-interactive')).toBe('false');
        expect(boundary.getAttribute('role')).toBeNull();
        expect(primary.tagName).toBe('BUTTON');
        expect(copy.tagName).toBe('BUTTON');
        expect(primary.contains(copy)).toBe(false);
        expect(container.querySelector('button button')).toBeNull();
        expect(ownedIds).toEqual(options.map((option) => option.id));
        expect(group.querySelector('[role="radio"]')).toBeNull();
        expect(group.contains(copy)).toBe(false);
        expect(group.contains(input)).toBe(false);
        expect(copy.tabIndex).toBe(0);
        expect(input.tabIndex).toBe(0);

        fireEvent.click(copy);
        await waitFor(() =>
            expect(window.navigator.clipboard.writeText).toHaveBeenCalledExactlyOnceWith(CUSTOM_ENDPOINT),
        );
        expect(requestAnimationFrameSpy).not.toHaveBeenCalled();

        fireEvent.click(primary);
        expect(requestAnimationFrameSpy).toHaveBeenCalledOnce();
        expect(window.navigator.clipboard.writeText).toHaveBeenCalledOnce();
        expect(sendMessageMock.mock.calls.filter(([action]) => action === 'update_network')).toHaveLength(0);
    });

    it('keeps the disabled developer choice outside the network group', () => {
        walletStateSig.value = { ...walletStateSig.value, developerMode: false };
        render(<SettingsNetwork />);

        const primary = screen.getByRole('radio', { name: 'Custom' }) as HTMLButtonElement;
        const group = screen.getByRole('radiogroup', { name: 'Network' });
        const developerLink = screen.getByRole('button', { name: 'Developer Mode' });

        expect(primary.disabled).toBe(true);
        expect(group.contains(developerLink)).toBe(false);
        expect(developerLink.tabIndex).toBe(0);
    });

    it('keeps production and developer choices in one named group and saves only the selected network', async () => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
        render(<SettingsNetwork />);

        expect(screen.getByRole('radiogroup', { name: 'Network' })).toBeTruthy();
        expect(screen.getByText('Finney Endpoints')).toBeTruthy();
        expect(screen.getByText('Developer Endpoints')).toBeTruthy();

        fireEvent.keyDown(screen.getByRole('radio', { name: /^Custom/ }), { key: 'Home' });

        expect(
            screen
                .getByRole('radio', { name: new RegExp(`^${NETWORK_PRESETS[0].label}`) })
                .getAttribute('aria-checked'),
        ).toBe('true');
        expect(sendMessageMock.mock.calls.some(([action]) => action === 'update_network')).toBe(false);

        fireEvent.click(screen.getByRole('button', { name: 'Save network' }));

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('update_network', {
                name: NETWORK_PRESETS[0].label,
                rpcEndpoint: NETWORK_PRESETS[0].rpcEndpoint,
                genesisHash: NETWORK_PRESETS[0].genesisHash,
                chainId: NETWORK_PRESETS[0].chainId,
            }),
        );
        expect(sendMessageMock.mock.calls.filter(([action]) => action === 'update_network')).toHaveLength(1);
    });

    it.each([
        ['home', false],
        ['nowhere once its screen is left', true],
    ])('leads %s when the network is saved', async (_where, isLeft) => {
        const answer = sendMessageMock.getMockImplementation()!;
        let endSave!: () => void;
        const save = new Promise<void>((resolve) => (endSave = resolve));
        sendMessageMock.mockImplementation(async (action: string, payload?: Record<string, unknown>) => {
            if (action === 'update_network') await save;
            return answer(action, payload);
        });
        const { unmount } = render(<SettingsNetwork />);
        fireEvent.click(screen.getByRole('radio', { name: new RegExp(`^${NETWORK_PRESETS[0].label}`) }));
        fireEvent.click(screen.getByRole('button', { name: 'Save network' }));

        if (isLeft) unmount();
        endSave();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(switchTabMock.mock.calls).toEqual(isLeft ? [] : [['home']]);
    });
});
