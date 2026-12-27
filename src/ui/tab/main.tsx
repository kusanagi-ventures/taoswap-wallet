/**
 * Entry bundle for the wallet in a tab of its own (Vite).
 */
import { render } from 'preact';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { initThemePreference } from '../lib/theme';
import { initLanguage } from '../../i18n/index';
import { App } from '../popup/App';

const root = document.getElementById('app');
if (root) {
    document.documentElement.dataset.uiMode = 'tab';
    void (async () => {
        await initThemePreference();
        await initLanguage();
        render(
            <ErrorBoundary>
                <App />
            </ErrorBoundary>,
            root,
        );
    })();
}
