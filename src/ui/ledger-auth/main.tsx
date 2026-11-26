/**
 * Entry bundle for the ledger-auth UI (Vite).
 */
import { render } from 'preact';
import { debug, errDetail } from '../../shared/logger';
import { initLanguage } from '../../i18n/index';
import { LedgerAuthPage } from './LedgerAuthPage';

try {
    const { initThemePreference } = await import('../lib/theme');
    await initThemePreference();
} catch (err) {
    debug('[ledger-auth]', 'initThemePreference failed', errDetail(err));
}

await initLanguage();
render(<LedgerAuthPage />, document.getElementById('app')!);
