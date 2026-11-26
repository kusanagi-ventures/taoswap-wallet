/** Pairing-page path; deployers must supply their own verified app associations. */
export const APP_LINK_PATH = '/wc';

/** The app's own scheme for the same link, for when the phone opened the page instead of the app. */
const APP_SCHEME_LINK = 'taoapp://wc';
const PAIRING_URI_PARAM = 'uri';
const PAIRING_URI_PREFIX = 'wc:';

/**
 * The `taoapp://` link that opens the app with the pairing request carried by this page's query,
 * or null when the query carries no WalletConnect pairing URI.
 */
export function appSchemeLinkFor(search: string): string | null {
    const query = search.replace(/^\?/, '');
    const pairingUri = new URLSearchParams(query).get(PAIRING_URI_PARAM);
    if (!pairingUri?.startsWith(PAIRING_URI_PREFIX)) return null;
    return `${APP_SCHEME_LINK}?${query}`;
}
