import { describe, it, expect, vi, afterEach } from 'vitest';
import { detectPlatformAuthLabel } from '../constants';

describe('detectPlatformAuthLabel', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('returns Touch ID for macOS user agent', () => {
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' });
        expect(detectPlatformAuthLabel()).toBe('Touch ID');
    });

    it('returns Windows Hello for Windows user agent', () => {
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' });
        expect(detectPlatformAuthLabel()).toBe('Windows Hello');
    });

    it('returns ChromeOS for CrOS user agent', () => {
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36' });
        expect(detectPlatformAuthLabel()).toBe('ChromeOS');
    });

    it('returns Device unlock for Linux user agent', () => {
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36' });
        expect(detectPlatformAuthLabel()).toBe('Device unlock');
    });

    it('returns Device unlock when navigator is undefined', () => {
        vi.stubGlobal('navigator', undefined);
        expect(detectPlatformAuthLabel()).toBe('Device unlock');
    });
});
