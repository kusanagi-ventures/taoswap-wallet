/**
 * Background controller: dev RPC handlers and helpers.
 */
import type { ControllerContext } from './context';
import { DEV_ACCOUNTS, DEV_ACCOUNTS_STORAGE_KEY } from '../../shared/constants';
import { removeLocalStorageValue } from '../../platform/storage';
import { buildDevAccountPublicInfo, deriveDevKeyPair } from '../../domain/accounts';
import { addDevAccountToVault, removeDevAccountFromVault } from '../../domain/vault';
import type { DevSigner, PopupState, VaultAccountPublicInfo } from '../../shared/types';
import { KIND } from '../../shared/types';
import type { ToggleDevAccountPayload } from '../../shared/messages';
import type { PermissionCoordinator } from '../permissions/coordinator';
import { debug, errDetail } from '../../shared/logger';

export interface DevControllerContext extends ControllerContext {
    readonly permissionCoordinator: PermissionCoordinator;
    enabledDevAccounts: Set<string>;
    devSigningKeys: Map<string, { publicKey: Uint8Array; secretKey: Uint8Array; address: string }>;
}

/** Zeroizes and clears all runtime-only Developer Mode account state. */
export function clearDevAccountRuntime(ctx: DevControllerContext): void {
    ctx.enabledDevAccounts.clear();
    for (const key of ctx.devSigningKeys.values()) {
        key.secretKey.fill(0);
        key.publicKey.fill(0);
    }
    ctx.devSigningKeys.clear();
}

/** Derives enabled dev accounts from the encrypted vault and removes the legacy duplicate cache. */
export async function loadEnabledDevAccounts(ctx: DevControllerContext): Promise<void> {
    clearDevAccountRuntime(ctx);
    const state = ctx.vault.unlockedState;
    if (!state) return;

    for (const account of state.accounts) {
        if (account.signer.kind !== KIND.dev) continue;
        const name = (account.signer as DevSigner).name;
        if (!DEV_ACCOUNTS.some((definition) => definition.name === name)) continue;
        ctx.enabledDevAccounts.add(name);
        const key = deriveDevKeyPair(name);
        ctx.devSigningKeys.set(key.address, key);
    }
    try {
        await removeLocalStorageValue(DEV_ACCOUNTS_STORAGE_KEY);
    } catch (error) {
        debug('[dev-accounts]', 'remove legacy dev account cache failed', errDetail(error));
    }
}

/** Lists dev accounts for the popup state. */
export function getDevAccountsForPopup(ctx: DevControllerContext): VaultAccountPublicInfo[] {
    const state = ctx.vault.unlockedState;
    if (!state?.settings.developerMode) return [];
    const vaultAddresses = new Set(state.accounts.map((a) => a.address));
    const result: VaultAccountPublicInfo[] = [];
    for (const name of ctx.enabledDevAccounts) {
        const info = buildDevAccountPublicInfo(name);
        if (info && !vaultAddresses.has(info.address)) result.push(info);
    }
    return result;
}

/** True if the address is a known dev fixture. */
export function isDevAccountAddress(address: string): boolean {
    return DEV_ACCOUNTS.some((d) => d.address === address);
}

/** Resolves dev account label by address. */
export function findDevAccountName(address: string): string | undefined {
    return DEV_ACCOUNTS.find((d) => d.address === address)?.name;
}

/** Enables or disables one dev account for signing. */
export async function toggleDevAccount(
    ctx: DevControllerContext,
    payload: ToggleDevAccountPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    if (!state.settings.developerMode) {
        throw new Error('Developer mode is disabled.');
    }

    const name = String(payload.name).toLowerCase();
    if (!DEV_ACCOUNTS.some((d) => d.name === name)) {
        throw new Error(`Unknown dev account: ${name}`);
    }

    if (payload.enabled) {
        const def = DEV_ACCOUNTS.find((d) => d.name === name)!;
        await ctx.vault.patchAndPersistVault((vault) => {
            const patched = addDevAccountToVault(vault, name, def.address, def.label);
            return { patched, result: undefined };
        });
        ctx.enabledDevAccounts.add(name);
        const key = deriveDevKeyPair(name);
        ctx.devSigningKeys.set(key.address, key);
    } else {
        const def = DEV_ACCOUNTS.find((d) => d.name === name);
        if (def) {
            await ctx.permissionCoordinator.mutate((vault) => ({
                patched: removeDevAccountFromVault(vault, def.address),
                result: undefined,
            }));
            ctx.enabledDevAccounts.delete(name);
            const cached = ctx.devSigningKeys.get(def.address);
            if (cached) {
                cached.secretKey.fill(0);
                cached.publicKey.fill(0);
            }
            ctx.devSigningKeys.delete(def.address);
        }
    }

    return ctx.getPopupState();
}
