/**
 * Background controller: passkey RPC handlers and helpers.
 */
import { requirePermissionCoordinator, type ControllerContext } from './context';
import { assertString } from '../../shared/guards';
import type { PopupState } from '../../shared/types';
import { fromBase64 } from '../../shared/base64';
import { wrapSession, unwrapSession } from '../../domain/passkey-session';
import { decryptVaultWithSession, deserializeUnlockSession, serializeUnlockSession } from '../../domain/crypto';
import { debug, errDetail } from '../../shared/logger';
import { SESSION_KEYS, AUTHENTICATOR_TYPE, type AuthenticatorType } from '../../shared/constants';
import { setSessionStorageValue } from '../../platform/storage';
import type { EnablePasskeyPayload, UnlockPasskeyPayload, PasskeyInfoResult } from '../../shared/messages';

export interface PasskeyControllerContext extends ControllerContext {
    syncVerboseLogging(): void;
}

/** Stores WebAuthn credential and wraps unlock session. */
export async function enablePasskey(ctx: PasskeyControllerContext, payload: EnablePasskeyPayload): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const credentialId = assertString(payload.credentialId, 'Credential ID');
    const prfOutputB64 = assertString(payload.prfOutput, 'PRF output');
    const prfSalt = assertString(payload.prfSalt, 'PRF salt');

    if (payload.password) {
        const password = assertString(payload.password, 'Password');
        const unlocked = await ctx.vault.unlockWithPasswordAndLockout(password);
        if (ctx.vault.unlockedState) ctx.vault.unlockSession = unlocked.session;
    }

    const session = ctx.vault.requireUnlockSession();
    const serialized = await serializeUnlockSession(session);
    const prfOutput = fromBase64(prfOutputB64);

    const wrapped = await wrapSession(serialized, prfOutput);
    const authenticatorType: AuthenticatorType =
        payload.authenticatorType === AUTHENTICATOR_TYPE.CROSS_PLATFORM
            ? AUTHENTICATOR_TYPE.CROSS_PLATFORM
            : AUTHENTICATOR_TYPE.PLATFORM;
    await ctx.vault.savePasskeyBlob({
        credentialId,
        wrappedSession: wrapped.encrypted,
        iv: wrapped.iv,
        prfSalt,
        authenticatorType,
    });

    return ctx.getPopupState();
}

/** Clears passkey credentials and wrapped session. */
export async function disablePasskey(ctx: PasskeyControllerContext): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();
    await ctx.vault.clearPasskeyBlob();
    return ctx.getPopupState();
}

/** Unlocks using PRF output from WebAuthn. */
export async function unlockPasskey(ctx: PasskeyControllerContext, payload: UnlockPasskeyPayload): Promise<PopupState> {
    ctx.requireInitialized();

    const prfOutputB64 = assertString(payload.prfOutput, 'PRF output');

    const blob = await ctx.vault.loadPasskeyBlob();
    if (!blob) {
        throw new Error('Passkey unlock is not set up.');
    }

    const prfOutput = fromBase64(prfOutputB64);
    let serialized;
    try {
        serialized = await unwrapSession(blob.wrappedSession, blob.iv, prfOutput);
    } catch (err) {
        debug('[passkey]', 'unwrap session failed', errDetail(err));
        await ctx.vault.clearPasskeyBlob();
        throw new Error('Passkey data is outdated. Please unlock with your password and re-enable passkey unlock.');
    }

    const session = await deserializeUnlockSession(serialized);
    const encrypted = ctx.vault.requireVault();

    let vault;
    try {
        vault = await decryptVaultWithSession(encrypted, session);
    } catch (err) {
        debug('[passkey]', 'decrypt vault with passkey session failed', errDetail(err));
        await ctx.vault.clearPasskeyBlob();
        throw new Error('Passkey data is outdated. Please unlock with your password and re-enable passkey unlock.');
    }

    await requirePermissionCoordinator(ctx).activateUnlockedVault(session, vault);
    await ctx.vault.touchActivityAfterCommit();
    ctx.lastNetwork = { ...ctx.vault.unlockedState!.settings.network };
    void setSessionStorageValue(SESSION_KEYS.lastNetwork, ctx.lastNetwork).catch((err) => {
        debug('[controller]', 'operation failed', errDetail(err));
    });
    ctx.syncVerboseLogging();

    return ctx.getPopupState();
}

/** Get passkey info with details. */
export async function getPasskeyInfoWithDetails(ctx: PasskeyControllerContext): Promise<PasskeyInfoResult> {
    ctx.requireInitialized();
    const blob = await ctx.vault.loadPasskeyBlob();
    if (!blob) {
        return { enabled: false };
    }
    return {
        enabled: true,
        credentialId: blob.credentialId,
        prfSalt: blob.prfSalt,
        authenticatorType: blob.authenticatorType,
    };
}
