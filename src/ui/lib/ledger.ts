/**
 * Popup client utilities: ledger.
 */
import { sendMessage } from './api';
import {
    getLedgerErrorCode,
    isLedgerAppNotOpenError,
    isLedgerBusyError,
    mapLedgerError,
} from '../../shared/ledger-errors';
import { catchDebug, debug, errDetail } from '../../shared/logger';
import { openOrFocusTab } from './tabs';
import type { LedgerCapabilities, LedgerConnectedDevice, LedgerAccountCandidate } from '../../shared/types';
import type { LedgerFetchAccountsPayload, LedgerIsAppOpenResult } from '../../shared/messages';

export { mapLedgerError };
export { isLedgerBusyError };
export { isLedgerAppNotOpenError };
export { getLedgerErrorCode };

function isLikelyLedger(vendorId?: number, productName?: string | null): boolean {
    if (vendorId === 0x2c97) return true;
    const name = (productName ?? '').toLowerCase();
    return name.includes('ledger') || name.includes('nano');
}

function mapDevice(device: {
    vendorId: number;
    productId: number;
    productName?: string | null;
    opened?: boolean;
}): LedgerConnectedDevice {
    return {
        vendorId: device.vendorId,
        productId: device.productId,
        productName: device.productName || 'Ledger Device',
        opened: Boolean(device.opened),
    };
}

export async function getLedgerCapabilities(): Promise<LedgerCapabilities> {
    return sendMessage('ledger_get_capabilities');
}

export function notifyDeviceAuthorized(): void {
    sendMessage('ledger_request_device_access', { transport: 'hid', selected: true }).catch(
        catchDebug('[ledger]', 'notify device authorized failed'),
    );
}

export async function openLedgerAuthWindow(): Promise<void> {
    const { webext } = await import('../../platform/browser');
    const url = webext.runtime.getURL('ui/ledger-auth/index.html');
    await openOrFocusTab({ url, logTag: '[ledger]' });
}

export async function listAuthorizedLedgerDevices(): Promise<LedgerConnectedDevice[]> {
    const out: LedgerConnectedDevice[] = [];

    if (navigator.hid?.getDevices) {
        const hid = await navigator.hid.getDevices();
        for (const d of hid) {
            if (isLikelyLedger(d.vendorId, d.productName)) out.push(mapDevice(d));
        }
    }

    let fromBackground: LedgerConnectedDevice[] = [];
    try {
        fromBackground = await sendMessage('ledger_list_devices');
    } catch (err) {
        debug('[ledger]', 'list ledger devices from background failed', errDetail(err));
        // background may not have HID context
    }

    const byKey = new Map<string, LedgerConnectedDevice>();
    for (const device of [...out, ...fromBackground]) {
        const key = `${device.vendorId}:${device.productId}:${device.productName}`;
        if (!byKey.has(key)) byKey.set(key, device);
    }
    return [...byKey.values()];
}

export async function isPolkadotAppOpen(): Promise<LedgerIsAppOpenResult> {
    return sendMessage('ledger_is_app_open');
}

export interface LedgerFetchResult {
    accounts: LedgerAccountCandidate[];
    deviceName?: string;
}

export async function fetchLedgerAccounts(payload: LedgerFetchAccountsPayload): Promise<LedgerFetchResult> {
    const result = await sendMessage('ledger_fetch_accounts', payload);
    return { accounts: result.accounts, deviceName: result.deviceName };
}
