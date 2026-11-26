/**
 * Entry bundle for the vault-scan UI (Vite).
 * Opens in a browser tab where getUserMedia is allowed.
 */
import { render } from 'preact';
import { debug, errDetail } from '../../shared/logger';
import { initLanguage } from '../../i18n/index';
import { VaultScanPage } from './VaultScanPage';

try {
    const { initThemePreference } = await import('../lib/theme');
    await initThemePreference();
} catch (err) {
    debug('[vault-scan]', 'initThemePreference failed', errDetail(err));
}

await initLanguage();
render(<VaultScanPage />, document.getElementById('app')!);
