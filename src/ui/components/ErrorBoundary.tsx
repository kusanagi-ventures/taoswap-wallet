/**
 * Reusable popup/approval UI: ErrorBoundary.
 */
import { Component, type ComponentChildren } from 'preact';
import { error } from '../../shared/logger';
import { Button } from './ui';
import { i18n } from '../../i18n';

interface Props {
    children: ComponentChildren;
}

interface State {
    error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
    state: State = { error: null };

    static getDerivedStateFromError(error: Error): State {
        return { error };
    }

    componentDidCatch(err: Error, info: { componentStack?: string }) {
        error('[ErrorBoundary]', err, info.componentStack);
    }

    render() {
        if (this.state.error) {
            return (
                <div class="app-shell">
                    <div class="center u-gap-3 u-flex-1 u-p-6">
                        <p class="u-role-medium u-color-danger">{i18n.t('common:error')}</p>
                        <p class="u-color-3 u-text-sm u-break-word">{this.state.error.message}</p>
                        <Button variant="primary" class="u-mt-4" onClick={() => window.location.reload()}>
                            {i18n.t('common:reload')}
                        </Button>
                    </div>
                </div>
            );
        }
        return this.props.children;
    }
}
