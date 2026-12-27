// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPasskeyUiAllowed } from '../passkey-host';

const open = (uiMode: string, chromium: string, platform = 'Macintosh; Intel Mac OS X 10_15_7') => {
    document.documentElement.dataset.uiMode = uiMode;
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
        `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) ${chromium} Safari/537.36`,
    );
    return isPasskeyUiAllowed();
};

afterEach(() => {
    vi.restoreAllMocks();
    delete document.documentElement.dataset.uiMode;
});

describe('isPasskeyUiAllowed', () => {
    it('opens the popup to it once the browser keeps that window under a passkey dialog', () => {
        expect(open('popup', 'Chrome/131.0.0.0')).toBe(false);
        expect(open('popup', 'Chrome/132.0.0.0')).toBe(true);
        expect(open('popup', 'Chrome/159.0.0.0')).toBe(true);
        expect(open('popup', 'Version/18.0')).toBe(false);
        expect(open('popup', 'Chrome/159.0.0.0', 'Windows NT 10.0; Win64; x64')).toBe(true);
        expect(open('popup', 'Chrome/159.0.0.0', 'X11; Linux x86_64')).toBe(false);
    });

    it('never closed the windows that stay', () => {
        expect(open('sidepanel', 'Chrome/127.0.0.0')).toBe(true);
        expect(open('approval', 'Chrome/127.0.0.0')).toBe(true);
    });
});
