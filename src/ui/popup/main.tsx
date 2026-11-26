/**
 * Entry bundle for the popup UI (Vite).
 */
import { render } from 'preact';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { initThemePreference } from '../lib/theme';
import { initLanguage } from '../../i18n/index';
import { App } from './App';

const root = document.getElementById('app');
if (root) {
    document.documentElement.dataset.uiMode = 'popup';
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
