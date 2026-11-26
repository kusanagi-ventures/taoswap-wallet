/**
 * Entry bundle for the standalone "Inspect on chain" page (Vite).
 * Opens in a browser tab; reads the operation context from the URL query string.
 */
import { render } from 'preact';
import { debug, errDetail } from '../../shared/logger';
import { initLanguage } from '../../i18n/index';
import { OperationDetailsPage } from './OperationDetailsPage';

try {
    const { initThemePreference } = await import('../lib/theme');
    await initThemePreference();
} catch (err) {
    debug('[operation-details]', 'initThemePreference failed', errDetail(err));
}

await initLanguage();
render(<OperationDetailsPage />, document.getElementById('app')!);
