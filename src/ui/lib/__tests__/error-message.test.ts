import { describe, expect, it } from 'vitest';
import { errorName, resolveUiErrorMessage } from '../error-message';

describe('resolveUiErrorMessage', () => {
    it('prefers a localized i18n key over the technical error message', () => {
        expect(
            resolveUiErrorMessage({
                i18nKey: 'common:operationFailed',
                message: 'Unable to persist permission state.',
            }),
        ).toBe('Operation failed');
    });

    it('preserves an existing safe message when there is no i18n key', () => {
        expect(resolveUiErrorMessage(new Error('Request expired.'))).toBe('Request expired.');
    });

    it('resolves an i18n key stored in error.message', () => {
        expect(resolveUiErrorMessage(new Error('common:operationFailed'))).toBe('Operation failed');
    });

    it('falls back to the localized generic failure', () => {
        expect(resolveUiErrorMessage(null)).toBe('Operation failed');
    });
});

describe('errorName', () => {
    it.each<[unknown, string | undefined]>([
        [Object.assign(new Error('Operation failed'), { i18nKey: 'common:operationFailed' }), 'common:operationFailed'],
        [new Error('Request expired.'), 'Request expired.'],
        [null, undefined],
    ])('of %o is %s', (error, name) => {
        expect(errorName(error)).toBe(name);
    });
});
