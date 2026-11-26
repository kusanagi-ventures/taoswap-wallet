/**
 * Unit tests for ledger-capabilities (src/shared/__tests__/ledger-capabilities.test.ts).
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { detectLedgerCapabilities } from '../ledger-capabilities';

const originalNavigator = globalThis.navigator;

function mockNavigator(
    overrides: Partial<{
        userAgent: string;
        hid: { getDevices: () => void } | undefined;
        usb: { getDevices: () => void } | undefined;
    }>,
) {
    Object.defineProperty(globalThis, 'navigator', {
        value: {
            userAgent: overrides.userAgent ?? '',
            hid: overrides.hid,
            usb: overrides.usb,
        },
        configurable: true,
        writable: true,
    });
}

afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', {
        value: originalNavigator,
        configurable: true,
        writable: true,
    });
});

describe('detectLedgerCapabilities', () => {
    it('detects WebHID support', () => {
        mockNavigator({
            userAgent: 'Chrome/120',
            hid: { getDevices: vi.fn() },
        });
        const caps = detectLedgerCapabilities();
        expect(caps.hid).toBe(true);
        expect(caps.ledgerSupported).toBe(true);
        expect(caps.reason).toBeUndefined();
    });

    it('detects WebUSB support', () => {
        mockNavigator({
            userAgent: 'Chrome/120',
            usb: { getDevices: vi.fn() },
        });
        const caps = detectLedgerCapabilities();
        expect(caps.usb).toBe(true);
        expect(caps.ledgerSupported).toBe(true);
    });

    it('returns both HID and USB when both present', () => {
        mockNavigator({
            userAgent: 'Chrome/120',
            hid: { getDevices: vi.fn() },
            usb: { getDevices: vi.fn() },
        });
        const caps = detectLedgerCapabilities();
        expect(caps.hid).toBe(true);
        expect(caps.usb).toBe(true);
        expect(caps.ledgerSupported).toBe(true);
    });

    it('returns generic reason for unknown browser without HID/USB', () => {
        mockNavigator({ userAgent: 'SomeRandomBrowser/1.0' });
        const caps = detectLedgerCapabilities();
        expect(caps.ledgerSupported).toBe(false);
        expect(caps.reason).toContain('WebHID or WebUSB');
    });

    it('hid without getDevices is not detected as HID', () => {
        mockNavigator({ userAgent: 'Chrome/120', hid: {} as any });
        const caps = detectLedgerCapabilities();
        expect(caps.hid).toBe(false);
    });
});
