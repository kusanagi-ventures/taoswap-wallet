import { chromiumVersion } from '../../platform/passkey';

/** From this version on, Chromium keeps the toolbar popup open under a passkey dialog, but on Linux. */
const POPUP_PASSKEY_CHROMIUM = 132;

/**
 * Whether this window outlives the passkey dialog.
 *
 * popup/main.tsx     sets dataset.uiMode = 'popup'
 * sidepanel/main.tsx sets dataset.uiMode = 'sidepanel'
 * tab/main.tsx       sets dataset.uiMode = 'tab'
 * approval/main.tsx  sets dataset.uiMode = 'approval'
 * webauthn/main.tsx  leaves dataset.uiMode undefined in its standalone tab
 */
export function isPasskeyUiAllowed(): boolean {
    if (typeof document === 'undefined') return false;
    if (document.documentElement.dataset.uiMode !== 'popup') return true;
    return /Mac|Windows/.test(navigator.userAgent) && chromiumVersion() >= POPUP_PASSKEY_CHROMIUM;
}
