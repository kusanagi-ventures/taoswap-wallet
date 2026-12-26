/**
 * Entry bundle for the webauthn UI (Vite).
 */
import { render } from 'preact';
import { debug, errDetail } from '../../shared/logger';
import { initLanguage } from '../../i18n/index';
import { WebAuthnPage } from './WebAuthnPage';

try {
    const { initThemePreference } = await import('../lib/theme');
    await initThemePreference();
} catch (err) {
    debug('[webauthn]', 'initThemePreference failed', errDetail(err));
}

await initLanguage();
render(<WebAuthnPage />, document.getElementById('app')!);
