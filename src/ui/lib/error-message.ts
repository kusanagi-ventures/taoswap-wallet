import { i18n } from '../../i18n';
import { resolveTranslation } from '../../i18n/resolve-translation';

interface UiErrorLike {
    message?: unknown;
    i18nKey?: unknown;
}

export function resolveUiErrorMessage(error: unknown): string {
    if (error && typeof error === 'object') {
        const candidate = error as UiErrorLike;
        if (typeof candidate.i18nKey === 'string' && candidate.i18nKey.trim()) {
            return i18n.t(candidate.i18nKey);
        }
        if (typeof candidate.message === 'string' && candidate.message.trim()) {
            return resolveTranslation(candidate.message);
        }
    }
    if (typeof error === 'string' && error.trim()) return resolveTranslation(error);
    return i18n.t('common:operationFailed');
}
