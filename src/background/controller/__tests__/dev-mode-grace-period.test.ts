/**
 * Unit tests for dev mode grace period: two-phase auto-disable.
 *
 * When the dev mode alarm fires, network switch is deferred by a 1-minute
 * grace alarm so the user can re-enable or acknowledge the change.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VaultPlaintext, VaultUnlockedState, PopupState } from '../../../shared/types';
import {
    DEV_MODE_ALARM_NAME,
    DEV_MODE_NETWORK_SWITCH_ALARM_NAME,
    DEV_MODE_NETWORK_SWITCH_DELAY_MINUTES,
    DEFAULT_DEV_MODE_AUTO_DISABLE_HOURS,
    DEFAULT_NETWORK,
    NETWORK_PRESETS,
    endpointRequiresDevMode,
} from '../../../shared/constants';

vi.mock('../../../platform/browser', () => ({
    webext: {
        storage: {
            local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
            session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
        },
        alarms: { create: vi.fn(), clear: vi.fn() },
        runtime: { getURL: vi.fn(), onConnect: { addListener: vi.fn() } },
    },
}));

vi.mock('../../../platform/alarms', () => ({
    scheduleAlarm: vi.fn(async () => undefined),
    clearAlarm: vi.fn(async () => undefined),
}));

vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async () => null),
    setLocalStorageValue: vi.fn(async () => undefined),
    removeLocalStorageValue: vi.fn(async () => undefined),
    getSessionStorageValue: vi.fn(async () => null),
    setSessionStorageValue: vi.fn(async () => undefined),
    setSessionStorageValues: vi.fn(async () => undefined),
}));

vi.mock('../../../platform/notifications', () => ({
    showNotification: vi.fn(),
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(async () => undefined),
    closeConnection: vi.fn(),
}));

import {
    handleDevModeAlarm,
    handleDevModeNetworkSwitchAlarm,
    extendDevMode,
    dismissDevModeNotice,
    type SettingsControllerContext,
} from '../settings';
import { scheduleAlarm, clearAlarm } from '../../../platform/alarms';
import { setSessionStorageValue } from '../../../platform/storage';

const TESTNET_ENDPOINT = NETWORK_PRESETS.find((p) => p.id === 'testnet')!.rpcEndpoint;
const KUSANAGI_ENDPOINT = NETWORK_PRESETS.find((p) => p.id === 'archive-kusanagi')!.rpcEndpoint;

function makeCtx(
    overrides: {
        developerMode?: boolean;
        rpcEndpoint?: string;
        devModeExpiredNotice?: boolean;
    } = {},
): SettingsControllerContext {
    const state: VaultUnlockedState = {
        settings: {
            developerMode: overrides.developerMode ?? true,
            devModeAutoDisableHours: DEFAULT_DEV_MODE_AUTO_DISABLE_HOURS,
            devModeEnabledAt: new Date().toISOString(),
            autoLockMinutes: 15,
            network: {
                name: 'Testnet',
                rpcEndpoint: overrides.rpcEndpoint ?? TESTNET_ENDPOINT,
                genesisHash: '',
                chainId: 'bittensor-testnet',
            },
            verboseLogging: false,
            permissions: {},
        },
        accounts: [],
        pureProxyMetas: [],
        pendingOperations: [],
        pendingAnnouncements: [],
        updatedAt: new Date().toISOString(),
    } as unknown as VaultUnlockedState;

    const updateNetworkMock = vi.fn(async (payload: { rpcEndpoint: string }) => {
        state.settings.network = {
            name: 'Archive (Kusanagi)',
            rpcEndpoint: payload.rpcEndpoint,
            genesisHash: '',
            chainId: 'bittensor-finney',
        };
        return {} as PopupState;
    });

    let ctx!: SettingsControllerContext;
    const permissionCoordinator = {
        mutate: (fn: Parameters<SettingsControllerContext['permissionCoordinator']['mutate']>[0]) =>
            ctx.vault.patchAndPersistVault(fn),
    } as SettingsControllerContext['permissionCoordinator'];
    ctx = {
        vault: {
            unlockedState: state,
            requireUnlockedState: () => state,
            patchAndPersistVault: vi.fn(
                async (fn: (v: VaultPlaintext) => { patched: VaultPlaintext; result: unknown }) => {
                    const result = fn({
                        settings: state.settings,
                        accounts: [],
                        updatedAt: state.updatedAt,
                    } as unknown as VaultPlaintext);
                    state.settings = result.patched.settings;
                    state.updatedAt = result.patched.updatedAt;
                    return result.result;
                },
            ),
        },
        requireInitialized: vi.fn(),
        getPopupState: vi.fn(() => ({ network: state.settings.network }) as PopupState),
        devModeExpiredNotice: overrides.devModeExpiredNotice ?? false,
        syncDevModeBadge: vi.fn(),
        syncVerboseLogging: vi.fn(),
        updateNetwork: updateNetworkMock,
        devSigningKeys: new Map(),
        enabledDevAccounts: new Set(),
        permissionCoordinator,
    } as unknown as SettingsControllerContext;
    return ctx;
}

describe('endpointRequiresDevMode', () => {
    it('returns true for testnet', () => {
        expect(endpointRequiresDevMode(TESTNET_ENDPOINT)).toBe(true);
    });

    it('returns true for custom endpoints', () => {
        expect(endpointRequiresDevMode('wss://my-custom-node.example.com:443')).toBe(true);
    });

    it('returns false for the Kusanagi archive', () => {
        expect(endpointRequiresDevMode(KUSANAGI_ENDPOINT)).toBe(false);
    });

    it('returns false for OTF', () => {
        const otfEndpoint = NETWORK_PRESETS.find((p) => p.id === 'finney')!.rpcEndpoint;
        expect(endpointRequiresDevMode(otfEndpoint)).toBe(false);
    });
});

describe('handleDevModeAlarm', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('schedules grace alarm instead of switching network when on testnet', async () => {
        const ctx = makeCtx({ developerMode: true, rpcEndpoint: TESTNET_ENDPOINT });

        await handleDevModeAlarm(ctx);

        expect(scheduleAlarm).toHaveBeenCalledWith(
            DEV_MODE_NETWORK_SWITCH_ALARM_NAME,
            DEV_MODE_NETWORK_SWITCH_DELAY_MINUTES,
        );
        expect(ctx.updateNetwork).not.toHaveBeenCalled();
        expect(ctx.devModeExpiredNotice).toBe(true);
    });

    it('schedules grace alarm for custom endpoints', async () => {
        const ctx = makeCtx({ developerMode: true, rpcEndpoint: 'wss://custom.node:443' });

        await handleDevModeAlarm(ctx);

        expect(scheduleAlarm).toHaveBeenCalledWith(
            DEV_MODE_NETWORK_SWITCH_ALARM_NAME,
            DEV_MODE_NETWORK_SWITCH_DELAY_MINUTES,
        );
    });

    it('does NOT schedule grace alarm when on the Kusanagi archive', async () => {
        const ctx = makeCtx({ developerMode: true, rpcEndpoint: KUSANAGI_ENDPOINT });
        ctx.vault.unlockedState!.settings.network = {
            ...ctx.vault.unlockedState!.settings.network,
            name: 'Archive (Kusanagi)',
            rpcEndpoint: KUSANAGI_ENDPOINT,
        };

        await handleDevModeAlarm(ctx);

        const graceAlarmCalls = vi
            .mocked(scheduleAlarm)
            .mock.calls.filter((c) => c[0] === DEV_MODE_NETWORK_SWITCH_ALARM_NAME);
        expect(graceAlarmCalls).toHaveLength(0);
        expect(ctx.devModeExpiredNotice).toBe(true);
    });

    it('clears the dev mode alarm after firing', async () => {
        const ctx = makeCtx({ developerMode: true, rpcEndpoint: TESTNET_ENDPOINT });

        await handleDevModeAlarm(ctx);

        expect(clearAlarm).toHaveBeenCalledWith(DEV_MODE_ALARM_NAME);
    });

    it('does nothing when dev mode is already off', async () => {
        const ctx = makeCtx({ developerMode: false, rpcEndpoint: TESTNET_ENDPOINT });

        await handleDevModeAlarm(ctx);

        expect(scheduleAlarm).not.toHaveBeenCalled();
        expect(clearAlarm).not.toHaveBeenCalled();
    });
});

describe('handleDevModeNetworkSwitchAlarm', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('switches network when dev mode is off and endpoint requires dev mode', async () => {
        const ctx = makeCtx({ developerMode: false, rpcEndpoint: TESTNET_ENDPOINT, devModeExpiredNotice: true });
        ctx.vault.unlockedState!.settings.developerMode = false;

        await handleDevModeNetworkSwitchAlarm(ctx);

        expect(ctx.updateNetwork).toHaveBeenCalledWith(
            expect.objectContaining({
                rpcEndpoint: DEFAULT_NETWORK.rpcEndpoint,
            }),
        );
        expect(ctx.devModeExpiredNotice).toBe(false);
    });

    it('does NOT switch network when dev mode was re-enabled', async () => {
        const ctx = makeCtx({ developerMode: true, rpcEndpoint: TESTNET_ENDPOINT });

        await handleDevModeNetworkSwitchAlarm(ctx);

        expect(ctx.updateNetwork).not.toHaveBeenCalled();
        expect(ctx.devModeExpiredNotice).toBe(false);
    });

    it('does NOT switch network when on production endpoint', async () => {
        const ctx = makeCtx({ developerMode: false, rpcEndpoint: KUSANAGI_ENDPOINT });
        ctx.vault.unlockedState!.settings.developerMode = false;
        ctx.vault.unlockedState!.settings.network = {
            ...ctx.vault.unlockedState!.settings.network,
            name: 'Archive (Kusanagi)',
            rpcEndpoint: KUSANAGI_ENDPOINT,
        };

        await handleDevModeNetworkSwitchAlarm(ctx);

        expect(ctx.updateNetwork).not.toHaveBeenCalled();
    });

    it('clears devModeExpiredNotice after firing', async () => {
        const ctx = makeCtx({ developerMode: false, rpcEndpoint: TESTNET_ENDPOINT, devModeExpiredNotice: true });
        ctx.vault.unlockedState!.settings.developerMode = false;

        await handleDevModeNetworkSwitchAlarm(ctx);

        expect(ctx.devModeExpiredNotice).toBe(false);
        expect(setSessionStorageValue).toHaveBeenCalledWith(expect.stringContaining('dev_mode_expired_notice'), false);
    });
});

describe('extendDevMode', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('cancels the grace alarm when re-enabling dev mode', async () => {
        const ctx = makeCtx({ developerMode: false, rpcEndpoint: TESTNET_ENDPOINT, devModeExpiredNotice: true });
        ctx.vault.unlockedState!.settings.developerMode = false;

        await extendDevMode(ctx, { hours: 4 });

        expect(clearAlarm).toHaveBeenCalledWith(DEV_MODE_NETWORK_SWITCH_ALARM_NAME);
        expect(ctx.devModeExpiredNotice).toBe(false);
    });

    it('reschedules the dev mode alarm', async () => {
        const ctx = makeCtx({ developerMode: false, rpcEndpoint: TESTNET_ENDPOINT });
        ctx.vault.unlockedState!.settings.developerMode = false;

        await extendDevMode(ctx, { hours: 2 });

        expect(scheduleAlarm).toHaveBeenCalledWith(DEV_MODE_ALARM_NAME, 2 * 60);
    });
});

describe('dismissDevModeNotice', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('switches network and cancels grace alarm when on dev endpoint', async () => {
        const ctx = makeCtx({ developerMode: false, rpcEndpoint: TESTNET_ENDPOINT, devModeExpiredNotice: true });
        ctx.vault.unlockedState!.settings.developerMode = false;

        await dismissDevModeNotice(ctx);

        expect(clearAlarm).toHaveBeenCalledWith(DEV_MODE_NETWORK_SWITCH_ALARM_NAME);
        expect(ctx.updateNetwork).toHaveBeenCalledWith(
            expect.objectContaining({
                rpcEndpoint: DEFAULT_NETWORK.rpcEndpoint,
            }),
        );
        expect(ctx.devModeExpiredNotice).toBe(false);
    });

    it('does NOT switch network when on production endpoint', async () => {
        const ctx = makeCtx({ developerMode: false, rpcEndpoint: KUSANAGI_ENDPOINT, devModeExpiredNotice: true });
        ctx.vault.unlockedState!.settings.developerMode = false;
        ctx.vault.unlockedState!.settings.network = {
            ...ctx.vault.unlockedState!.settings.network,
            name: 'Archive (Kusanagi)',
            rpcEndpoint: KUSANAGI_ENDPOINT,
        };

        await dismissDevModeNotice(ctx);

        expect(clearAlarm).toHaveBeenCalledWith(DEV_MODE_NETWORK_SWITCH_ALARM_NAME);
        expect(ctx.updateNetwork).not.toHaveBeenCalled();
        expect(ctx.devModeExpiredNotice).toBe(false);
    });
});
