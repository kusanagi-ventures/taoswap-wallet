/**
 * Background controller: permissions RPC handlers and helpers.
 */
import type { ControllerContext } from './context';
import { assertString } from '../../shared/guards';
import { INVALID_OR_AMBIGUOUS_ACCOUNT_SELECTION_ERROR } from '../../shared/constants';
import type { PopupState } from '../../shared/types';
import { allowOriginForAccountIds, revokeOrigin as revokeOriginInVault } from '../../domain/vault';
import type { RevokeOriginPayload, UpdateOriginAccountsPayload } from '../../shared/messages';
import type { PermissionCoordinator } from '../permissions/coordinator';
import { resolveAccountIdentity } from '../permissions/identity';

export interface PermissionsControllerContext extends ControllerContext {
    readonly permissionCoordinator: PermissionCoordinator;
    revokeOrigin(payload: RevokeOriginPayload): Promise<PopupState>;
}

/** Removes a site from the connected-sites allowlist. */
export async function revokeOrigin(
    ctx: PermissionsControllerContext,
    payload: RevokeOriginPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const origin = assertString(payload.origin, 'Origin');

    await ctx.permissionCoordinator.mutate((vault) => {
        const patched = revokeOriginInVault(vault, origin);
        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Updates which accounts a dApp origin may use. */
export async function updateOriginAccounts(
    ctx: PermissionsControllerContext,
    payload: UpdateOriginAccountsPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const origin = assertString(payload.origin, 'Origin');
    const addresses = Array.isArray(payload.addresses)
        ? payload.addresses.map((a) => String(a).trim()).filter(Boolean)
        : [];

    if (addresses.length === 0) {
        return ctx.revokeOrigin({ origin });
    }

    const selectedLogicalIds = new Set<string>();
    for (const address of addresses) {
        const identity = resolveAccountIdentity(address, state.accounts);
        if (identity.status !== 'found') {
            throw new Error(INVALID_OR_AMBIGUOUS_ACCOUNT_SELECTION_ERROR);
        }
        selectedLogicalIds.add(identity.accountId);
    }
    const accountIds = state.accounts
        .filter((account) => {
            const identity = resolveAccountIdentity(account.address, [account]);
            return identity.status === 'found' && selectedLogicalIds.has(identity.accountId);
        })
        .map((account) => account.id);

    if (accountIds.length === 0) {
        return ctx.revokeOrigin({ origin });
    }

    await ctx.permissionCoordinator.mutate((vault) => {
        const patched = allowOriginForAccountIds(vault, origin, accountIds);
        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}
