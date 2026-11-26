/**
 * Entry bundle for the webauthn UI (Vite).
 */
import { render } from 'preact';
import { debug, errDetail } from '../../shared/logger';
import { WebAuthnPage } from './WebAuthnPage';

try {
    const { initThemePreference } = await import('../lib/theme');
    await initThemePreference();
} catch (err) {
    debug('[webauthn]', 'initThemePreference failed', errDetail(err));
}

render(<WebAuthnPage />, document.getElementById('app')!);
