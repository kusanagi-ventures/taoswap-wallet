/**
 * Popup client utilities: passkey setup.
 */
import { setupPasskeyCredential } from '../../platform/passkey';
export { PrfUnsupportedError } from '../../platform/passkey';
import { sendMessage } from './api';
import { debug, errDetail } from '../../shared/logger';
import type { PopupState } from '../../shared/types';
import type { PasskeyInfoResult } from '../../shared/messages';

async function getOldCredentialId(): Promise<string | undefined> {
    try {
        const info: PasskeyInfoResult = await sendMessage('get_passkey_info');
        if (info.credentialId) return info.credentialId;
    } catch (err) {
        debug('[passkey-setup]', 'get passkey info failed', errDetail(err));
    }
    return undefined;
}

interface PasskeySetupOptions {
    skipExclude?: boolean;
    deviceOnly?: boolean;
}

/** Without a password, the passkey wraps the session of the wallet, which must be unlocked. */
export async function performPasskeySetup(
    password?: string,
    { skipExclude = false, deviceOnly = false }: PasskeySetupOptions = {},
): Promise<PopupState> {
    const oldCredentialId = skipExclude ? undefined : await getOldCredentialId();
    const result = await setupPasskeyCredential(oldCredentialId, deviceOnly);
    return sendMessage('enable_passkey', {
        ...(password != null ? { password } : {}),
        credentialId: result.credentialId,
        prfOutput: result.prfOutput,
        prfSalt: result.prfSalt,
        authenticatorType: result.authenticatorType,
    });
}
