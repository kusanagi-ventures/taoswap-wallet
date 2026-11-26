/**
 * Entry bundle for the approval UI (Vite).
 */
import { render } from 'preact';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { initThemePreference } from '../lib/theme';
import { initLanguage } from '../../i18n/index';
import { ApprovalApp } from './App';

const root = document.getElementById('app');
if (root) {
    document.documentElement.dataset.uiMode = 'approval';
    root.style.width = '100%';
    root.style.height = '100%';
    void (async () => {
        await initThemePreference();
        await initLanguage();
        render(
            <ErrorBoundary>
                <ApprovalApp />
            </ErrorBoundary>,
            root,
        );
    })();
}
