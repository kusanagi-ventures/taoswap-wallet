/**
 * Entry bundle for the sidepanel UI (Vite).
 */
import { render } from 'preact';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { initThemePreference } from '../lib/theme';
import { initLanguage } from '../../i18n/index';
import { App } from '../popup/App';

const root = document.getElementById('app');
if (root) {
    document.documentElement.dataset.uiMode = 'sidepanel';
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
