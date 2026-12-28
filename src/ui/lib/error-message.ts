import { i18n } from '../../i18n';
import { resolveTranslation } from '../../i18n/resolve-translation';

interface UiErrorLike {
    message?: unknown;
    i18nKey?: unknown;
}

/** The window waited `POPUP_ANSWER_TIMEOUT_MS`: what it asked may still be under way. */
export const NOT_RESPONDING_ERROR = 'Extension is not responding. Please reload the extension.';

/** What tells one refusal from another: its key in the catalogs, or its text. */
export function errorName(error: unknown): string | undefined {
    const { i18nKey, message } = (error ?? {}) as { i18nKey?: string; message?: string };
    return i18nKey ?? message;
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
