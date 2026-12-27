import { isPasskeyAvailable } from '../../platform/passkey';
import { PASSKEY_OFFER_CLOSED_KEY } from '../../shared/constants';
import { isPasskeyUiAllowed } from './passkey-host';

/** Whether a wallet that a password has just opened may offer to do without it: until the user says no, once. */
export async function shouldOfferPasskey(passkeyEnabled: boolean): Promise<boolean> {
    if (passkeyEnabled || !isPasskeyUiAllowed() || localStorage.getItem(PASSKEY_OFFER_CLOSED_KEY)) return false;
    const { available, platformAvailable } = await isPasskeyAvailable();
    return available && platformAvailable;
}

export function closePasskeyOffer(): void {
    localStorage.setItem(PASSKEY_OFFER_CLOSED_KEY, '1');
}
