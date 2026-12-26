/**
 * Background controller: settings RPC handlers and helpers.
 */
import { assertString } from '../../shared/guards';
import {
    DEFAULT_AUTO_LOCK_MINUTES,
    DEFAULT_BLOCK_TIME_SECONDS,
    DEFAULT_DEV_MODE_AUTO_DISABLE_HOURS,
    DEFAULT_NETWORK,
    DEV_MODE_ALARM_NAME,
    DEV_MODE_NETWORK_SWITCH_ALARM_NAME,
    DEV_MODE_NETWORK_SWITCH_DELAY_MINUTES,
    SESSION_KEYS,
    STORAGE_KEYS,
    NOTIFICATION_TITLE,
    NOTIFICATION_ID_DEV_MODE_EXPIRED,
    NOTIFICATION_BODY_DEV_MODE_EXPIRED,
    endpointRequiresDevMode,
} from '../../shared/constants';
import { showNotification } from '../../platform/notifications';
import type { NetworkConfig, PopupState } from '../../shared/types';
import {
    updateAutoLockMinutes,
    updateDeveloperMode as updateDeveloperModeInVault,
    updateNetwork as updateNetworkInVault,
    updateVerboseLogging as updateVerboseLoggingInVault,
    updateShowTxCountdown as updateShowTxCountdownInVault,
    removeAllDevAccountsFromVault,
} from '../../domain/vault';
import { scheduleAlarm, clearAlarm } from '../../platform/alarms';
import { setSessionStorageValue, setLocalStorageValue } from '../../platform/storage';
import { debug, errDetail } from '../../shared/logger';
import { wsRpcCall } from '../rpc';
import type {
    UpdateAutoLockPayload,
    UpdateDeveloperModePayload,
    UpdateNetworkPayload,
    UpdateVerboseLoggingPayload,
    UpdateShowTxCountdownPayload,
    ExtendDevModePayload,
} from '../../shared/messages';
import { clearDevAccountRuntime, type DevControllerContext } from './dev';

export const RPC_PROTOCOL_RE = /^wss?:\/\/.+/;
const WS_PROTOCOL_RE = /^wss?:\/\//;
const GENESIS_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const genesisHashCache = new Map<string, string>();

const ERR_INVALID_RPC_PROTOCOL = 'RPC endpoint must use ws:// or wss:// protocol.';
const ERR_WS_ONLY = 'Cannot resolve network identity: endpoint must use ws:// or wss:// protocol.';
const ERR_INVALID_GENESIS = 'Could not verify network identity. Invalid genesis hash from node.';
const ERR_GENESIS_FAILED = 'Could not verify network identity. Check the RPC endpoint and try again.';

const GENESIS_RESOLVE_TIMEOUT_MS = 15_000;

class NetworkIdentityError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'NetworkIdentityError';
    }
}

export interface SettingsControllerContext extends DevControllerContext {
    devModeExpiredNotice: boolean;
    syncDevModeBadge(enabled: boolean): void;
    syncVerboseLogging(): void;
    updateNetwork(payload: UpdateNetworkPayload): Promise<PopupState>;
    /** Monotonic counter incremented on each network switch; used to detect superseded calls. */
    readonly networkSwitchGen: number;
}

/** Switches RPC endpoint and persists network in the vault. */
export async function updateNetwork(
    ctx: SettingsControllerContext,
    payload: UpdateNetworkPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    const { network: left } = ctx.vault.requireUnlockedState().settings;

    const gen = ctx.networkSwitchGen;
    const rpcEndpoint = assertString(payload.rpcEndpoint, 'RPC endpoint');
    if (!RPC_PROTOCOL_RE.test(rpcEndpoint)) {
        throw new Error(ERR_INVALID_RPC_PROTOCOL);
    }

    // The reads below close the line of the network that is left: an order that waited on it would leave by a new one.
    if (rpcEndpoint !== left.rpcEndpoint) ctx.vault.signingSessionRevision++;
    const blockTimePromise = resolveBlockTime(rpcEndpoint);

    let genesisHash = String(payload.genesisHash ?? '').trim();
    if (!GENESIS_HASH_RE.test(genesisHash)) {
        genesisHash = await resolveGenesisHash(rpcEndpoint);
    }

    const blockTime = await blockTimePromise;

    if (ctx.networkSwitchGen !== gen) return ctx.getPopupState();

    ctx.blockTimeSeconds = blockTime;
    void setLocalStorageValue(STORAGE_KEYS.blockTimeSeconds, ctx.blockTimeSeconds).catch((err) => {
        debug('[controller]', 'operation failed', errDetail(err));
    });

    const network: NetworkConfig = {
        name: assertString(payload.name, 'Network name'),
        rpcEndpoint,
        genesisHash,
        chainId: assertString(payload.chainId, 'Chain ID'),
    };

    await ctx.permissionCoordinator.patchVaultAndRefreshProjection((vault) => {
        const patched = updateNetworkInVault(vault, network);
        return { patched, result: undefined };
    });

    ctx.lastNetwork = { ...network };
    void setSessionStorageValue(SESSION_KEYS.lastNetwork, ctx.lastNetwork).catch((err) => {
        debug('[controller]', 'operation failed', errDetail(err));
    });

    return ctx.getPopupState();
}

/** Changes idle timeout before the vault auto-locks. */
export async function updateAutoLock(
    ctx: SettingsControllerContext,
    payload: UpdateAutoLockPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const minutes = Math.max(1, Number(payload.minutes || DEFAULT_AUTO_LOCK_MINUTES));

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = updateAutoLockMinutes(vault, minutes);
        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Resets network to the built-in default preset. */
export async function updateNetworkToDefault(ctx: SettingsControllerContext): Promise<void> {
    try {
        await ctx.updateNetwork({
            name: DEFAULT_NETWORK.name,
            rpcEndpoint: DEFAULT_NETWORK.rpcEndpoint,
            genesisHash: DEFAULT_NETWORK.genesisHash,
            chainId: DEFAULT_NETWORK.chainId,
        });
    } catch (err) {
        debug('[settings]', 'update network to default failed', errDetail(err));
    }
}

/** Toggles dev features and schedules auto-expiry alarm. */
export async function updateDeveloperMode(
    ctx: SettingsControllerContext,
    payload: UpdateDeveloperModePayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const enabled = Boolean(payload.enabled);
    const autoDisableHours = enabled
        ? Math.max(0, Number(payload.autoDisableHours ?? DEFAULT_DEV_MODE_AUTO_DISABLE_HOURS))
        : (ctx.vault.unlockedState!.settings.devModeAutoDisableHours ?? DEFAULT_DEV_MODE_AUTO_DISABLE_HOURS);
    const now = new Date().toISOString();

    await ctx.permissionCoordinator.mutate((vault) => {
        let patched = updateDeveloperModeInVault(vault, enabled, autoDisableHours, now);
        if (!enabled) patched = removeAllDevAccountsFromVault(patched);
        return { patched, result: undefined };
    });

    if (!enabled) {
        clearDevAccountRuntime(ctx);
    }

    try {
        if (enabled && autoDisableHours > 0) {
            await scheduleAlarm(DEV_MODE_ALARM_NAME, autoDisableHours * 60);
        } else {
            await clearAlarm(DEV_MODE_ALARM_NAME);
        }
    } catch (error) {
        debug('[settings]', 'update Developer Mode alarm after commit failed', errDetail(error));
    }

    if (!enabled) {
        if (endpointRequiresDevMode(ctx.vault.unlockedState!.settings.network.rpcEndpoint)) {
            await updateNetworkToDefault(ctx);
        }
    }

    ctx.devModeExpiredNotice = false;
    void setSessionStorageValue(SESSION_KEYS.devModeExpiredNotice, false).catch((err) => {
        debug('[controller]', 'operation failed', errDetail(err));
    });
    ctx.syncDevModeBadge(enabled);
    ctx.syncVerboseLogging();

    return ctx.getPopupState();
}

/** Disables dev mode when the scheduled window ends. */
export async function handleDevModeAlarm(ctx: SettingsControllerContext): Promise<void> {
    const state = ctx.vault.unlockedState;
    if (!state?.settings.developerMode) return;

    await ctx.permissionCoordinator.mutate((vault) => {
        let patched = updateDeveloperModeInVault(vault, false);
        patched = removeAllDevAccountsFromVault(patched);
        return { patched, result: undefined };
    });

    clearDevAccountRuntime(ctx);

    if (endpointRequiresDevMode(state.settings.network.rpcEndpoint)) {
        await scheduleAlarm(DEV_MODE_NETWORK_SWITCH_ALARM_NAME, DEV_MODE_NETWORK_SWITCH_DELAY_MINUTES);
    }

    ctx.devModeExpiredNotice = true;
    void setSessionStorageValue(SESSION_KEYS.devModeExpiredNotice, true).catch((err) => {
        debug('[controller]', 'operation failed', errDetail(err));
    });
    ctx.syncDevModeBadge(false);
    showNotification(NOTIFICATION_ID_DEV_MODE_EXPIRED, NOTIFICATION_TITLE, NOTIFICATION_BODY_DEV_MODE_EXPIRED);
    ctx.syncVerboseLogging();
    await clearAlarm(DEV_MODE_ALARM_NAME);
}

/** Toggles debug logging in the service worker. */
export async function updateVerboseLogging(
    ctx: SettingsControllerContext,
    payload: UpdateVerboseLoggingPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const enabled = Boolean(payload.enabled);

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = updateVerboseLoggingInVault(vault, enabled);
        return { patched, result: undefined };
    });

    ctx.syncVerboseLogging();
    return ctx.getPopupState();
}

/** Toggles the transaction timeout countdown display. */
export async function updateShowTxCountdown(
    ctx: SettingsControllerContext,
    payload: UpdateShowTxCountdownPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const enabled = Boolean(payload.enabled);

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = updateShowTxCountdownInVault(vault, enabled);
        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Pushes back the dev-mode expiry time. */
export async function extendDevMode(
    ctx: SettingsControllerContext,
    payload: ExtendDevModePayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const hours = Math.max(1, Number(payload.hours || DEFAULT_DEV_MODE_AUTO_DISABLE_HOURS));
    const now = new Date().toISOString();

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = updateDeveloperModeInVault(vault, true, hours, now);
        return { patched, result: undefined };
    });

    await scheduleAlarm(DEV_MODE_ALARM_NAME, hours * 60);
    await clearAlarm(DEV_MODE_NETWORK_SWITCH_ALARM_NAME);
    ctx.devModeExpiredNotice = false;
    void setSessionStorageValue(SESSION_KEYS.devModeExpiredNotice, false).catch((err) => {
        debug('[controller]', 'operation failed', errDetail(err));
    });
    ctx.syncDevModeBadge(true);

    return ctx.getPopupState();
}

/** Dismisses the notice and switches network to default if the current endpoint requires dev mode. */
export async function dismissDevModeNotice(ctx: SettingsControllerContext): Promise<PopupState> {
    await clearAlarm(DEV_MODE_NETWORK_SWITCH_ALARM_NAME);

    const state = ctx.vault.unlockedState;
    if (state && !state.settings.developerMode && endpointRequiresDevMode(state.settings.network.rpcEndpoint)) {
        await updateNetworkToDefault(ctx);
    }

    ctx.devModeExpiredNotice = false;
    void setSessionStorageValue(SESSION_KEYS.devModeExpiredNotice, false).catch((err) => {
        debug('[controller]', 'operation failed', errDetail(err));
    });
    return ctx.getPopupState();
}

/** Switches network to default after the grace period expires. */
export async function handleDevModeNetworkSwitchAlarm(ctx: SettingsControllerContext): Promise<void> {
    const state = ctx.vault.unlockedState;
    if (!state) return;

    if (!state.settings.developerMode && endpointRequiresDevMode(state.settings.network.rpcEndpoint)) {
        await updateNetworkToDefault(ctx);
    }

    ctx.devModeExpiredNotice = false;
    void setSessionStorageValue(SESSION_KEYS.devModeExpiredNotice, false).catch((err) => {
        debug('[controller]', 'operation failed', errDetail(err));
    });
}

const MAX_SLOT_DURATION_MS = 10 * 60 * 1000;

/**
 * Fetches aura.slotDuration from the chain via a lightweight state_call. Returns seconds.
 *
 * Uses wsRpcCall directly because this runs during network switching,
 * before ChainHandle is initialized for the new endpoint.
 */
export async function resolveBlockTime(rpcEndpoint: string): Promise<number> {
    try {
        const result = await wsRpcCall(
            rpcEndpoint,
            'state_call',
            ['AuraApi_slot_duration', '0x'],
            GENESIS_RESOLVE_TIMEOUT_MS,
        );
        if (typeof result === 'string' && result.startsWith('0x') && result.length >= 18) {
            const hex = result.slice(2, 18);
            let ms = 0;
            for (let i = 0; i < 8; i++) {
                ms += parseInt(hex.slice(i * 2, i * 2 + 2), 16) * 2 ** (i * 8);
            }
            if (ms > 0 && ms < MAX_SLOT_DURATION_MS) {
                return ms / 1000;
            }
        }
        debug('[network]', 'unexpected AuraApi_slot_duration result, using default', { result });
    } catch (err) {
        debug('[network]', 'failed to resolve block time from chain, using default', errDetail(err));
    }
    return DEFAULT_BLOCK_TIME_SECONDS;
}

/**
 * Resolves the genesis hash for a given RPC endpoint.
 *
 * Uses wsRpcCall directly because this is part of network identity verification
 * that runs before ChainHandle exists for the target endpoint.
 */
async function resolveGenesisHash(rpcEndpoint: string): Promise<string> {
    const cached = genesisHashCache.get(rpcEndpoint);
    if (cached) {
        debug('[network]', 'genesis hash from cache', { rpcEndpoint });
        return cached;
    }

    if (!WS_PROTOCOL_RE.test(rpcEndpoint)) {
        throw new NetworkIdentityError(ERR_WS_ONLY);
    }

    debug('[network]', 'resolving genesis hash', { rpcEndpoint });

    try {
        const result = await wsRpcCall(rpcEndpoint, 'chain_getBlockHash', [0], GENESIS_RESOLVE_TIMEOUT_MS);
        const hash = String(result ?? '');
        if (!GENESIS_HASH_RE.test(hash)) {
            throw new NetworkIdentityError(ERR_INVALID_GENESIS);
        }
        genesisHashCache.set(rpcEndpoint, hash);
        debug('[network]', 'genesis hash resolved', { rpcEndpoint, hash });
        return hash;
    } catch (err) {
        if (err instanceof NetworkIdentityError) throw err;
        debug('[settings]', 'resolve genesis hash failed', errDetail(err));
        throw new NetworkIdentityError(ERR_GENESIS_FAILED);
    }
}
