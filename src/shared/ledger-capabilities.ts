import type { LedgerCapabilities } from './types';

/** Whether WebHID/WebUSB are available for Ledger in this browser. */
export function detectLedgerCapabilities(): LedgerCapabilities {
    const hid = typeof navigator !== 'undefined' && !!navigator.hid && typeof navigator.hid.getDevices === 'function';
    const usb = typeof navigator !== 'undefined' && !!navigator.usb && typeof navigator.usb.getDevices === 'function';
    const ledgerSupported = hid || usb;

    if (ledgerSupported) {
        return { hid, usb, ledgerSupported: true };
    }

    return {
        hid,
        usb,
        ledgerSupported: false,
        reason: 'Ledger hardware support requires WebHID or WebUSB support.',
    };
}
