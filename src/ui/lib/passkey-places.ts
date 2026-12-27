/**
 * Popup client utilities: where a passkey may be kept.
 */
import { i18n } from '../../i18n';
import { acceptsGooglePasskeys } from '../../platform/passkey';

export const isMac = () => navigator.userAgent.includes('Mac');

/** Where the wallet takes a passkey from, the system of this device first, before security keys. */
export function passkeyPlaces(): string[] {
    return [
        ...(isMac() ? [i18n.t('settings:passkey.supportedIcloud')] : []),
        ...(navigator.userAgent.includes('Windows') ? ['Windows Hello'] : []),
        ...(acceptsGooglePasskeys() ? [i18n.t('settings:passkey.google')] : []),
    ];
}
