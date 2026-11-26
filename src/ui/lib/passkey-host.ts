/**
 * Passkey (WebAuthn) UI is only usable in hosts whose window survives focus
 * loss — side panel and approval windows.  The action popup closes on blur,
 * which breaks the WebAuthn ceremony.
 *
 * popup/main.tsx     sets dataset.uiMode = 'popup'
 * sidepanel/main.tsx sets dataset.uiMode = 'sidepanel'
 * approval/main.tsx  sets dataset.uiMode = 'approval'
 * webauthn/main.tsx  leaves dataset.uiMode undefined in its standalone tab
 *
 * So `!== 'popup'` is true for sidepanel, approval, and the webauthn tab.
 */
export function isPasskeyUiAllowed(): boolean {
    return typeof document !== 'undefined' && document.documentElement.dataset.uiMode !== 'popup';
}
