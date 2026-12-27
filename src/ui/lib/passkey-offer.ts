/**
 * Popup client utilities: when the wallet offers a passkey, and when it asks for it by itself.
 */
import { isPasskeyAvailable } from '../../platform/passkey';
import { PASSKEY_OFFER_CLOSED_KEY, PASSKEY_PROMPT_UP_KEY } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { isPasskeyUiAllowed } from './passkey-host';
import { passkeyPlaces } from './passkey-places';

/** What cannot be read counts as set: the wallet then neither offers nor asks by itself. */
function isMarked(key: string): boolean {
    try {
        return localStorage.getItem(key) !== null;
    } catch (err) {
        debug('[passkey-offer]', `read ${key} failed`, errDetail(err));
        return true;
    }
}

function mark(key: string, marked: boolean): void {
    try {
        if (marked) localStorage.setItem(key, '1');
        else localStorage.removeItem(key);
    } catch (err) {
        debug('[passkey-offer]', `write ${key} failed`, errDetail(err));
    }
}

/** Whether an unlocked wallet may offer to do without its password: until the user says no, once. */
export async function shouldOfferPasskey(passkeyEnabled: boolean): Promise<boolean> {
    if (passkeyEnabled || !isPasskeyUiAllowed() || !passkeyPlaces().length) return false;
    if (isMarked(PASSKEY_OFFER_CLOSED_KEY)) return false;
    const { available, platformAvailable } = await isPasskeyAvailable();
    return available && platformAvailable;
}

export const closePasskeyOffer = () => mark(PASSKEY_OFFER_CLOSED_KEY, true);

/** Set while a prompt that came by itself is up. Still set in a new window, it took the last one with it. */
export const lastPromptClosedItsWindow = () => isMarked(PASSKEY_PROMPT_UP_KEY);
export const markPromptUp = (up: boolean) => mark(PASSKEY_PROMPT_UP_KEY, up);
