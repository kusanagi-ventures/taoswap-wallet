import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../i18n';
import { AUTHENTICATOR_TYPE, passkeyMethodName } from '../constants';

beforeAll(async () => {
    await initLanguage();
});

const on = (platform: string) =>
    vi.stubGlobal('navigator', { userAgent: `Mozilla/5.0 (${platform}) AppleWebKit/537.36` });

describe('passkeyMethodName', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('names what the device asks with', () => {
        on('Macintosh; Intel Mac OS X 10_15_7');
        expect(passkeyMethodName()).toBe('Touch ID');
        expect(passkeyMethodName(AUTHENTICATOR_TYPE.PLATFORM)).toBe('Touch ID');
        on('Windows NT 10.0; Win64; x64');
        expect(passkeyMethodName()).toBe('Windows Hello');
    });

    it('says passkey where the device has no name for it', () => {
        on('X11; Linux x86_64');
        expect(passkeyMethodName()).toBe('passkey');
        on('X11; CrOS x86_64 14541.0.0');
        expect(passkeyMethodName()).toBe('passkey');
        vi.stubGlobal('navigator', undefined);
        expect(passkeyMethodName()).toBe('passkey');
    });

    it('names a security key as such, whatever the device', () => {
        on('Macintosh; Intel Mac OS X 10_15_7');
        expect(passkeyMethodName(AUTHENTICATOR_TYPE.CROSS_PLATFORM)).toBe('security key');
    });
});
