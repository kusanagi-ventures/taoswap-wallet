import { beforeAll, describe, expect, it } from 'vitest';
import { initLanguage } from '../index';
import { resolveTranslation } from '../resolve-translation';

beforeAll(async () => {
    await initLanguage();
});

describe('resolveTranslation', () => {
    it('returns empty string for null', () => {
        expect(resolveTranslation(null)).toBe('');
    });

    it('returns empty string for undefined', () => {
        expect(resolveTranslation(undefined)).toBe('');
    });

    it('resolves a simple key string', () => {
        expect(resolveTranslation('common:execution.permissionsUnverified')).toBe(
            'Proxy permissions could not be verified. The network may reject this transaction.',
        );
    });

    it('resolves a parameterized object', () => {
        expect(
            resolveTranslation({
                key: 'common:execution.cannotExecute',
                params: { proxyType: 'Registration', callName: 'addStakeLimit' },
            }),
        ).toBe('Proxy type "Registration" cannot execute addStakeLimit.');
    });

    it('returns empty string for empty string input', () => {
        expect(resolveTranslation('')).toBe('');
    });

    it('returns raw string as-is when it is not a known i18n key', () => {
        expect(resolveTranslation('Chain error: amount exceeds balance')).toBe('Chain error: amount exceeds balance');
    });

    it('returns raw string as-is when it contains a colon but is not a known namespace', () => {
        expect(resolveTranslation('Something failed: unexpected value')).toBe('Something failed: unexpected value');
    });
});
