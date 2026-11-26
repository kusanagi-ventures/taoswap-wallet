/**
 * Background controller: ledger RPC handlers and helpers.
 */
import { requirePermissionCoordinator, type ControllerContext } from './context';
import { assertString } from '../../shared/guards';
import { sleep } from '../../shared/utils';
import { isWatchOnly as isWatchOnlyHelper, KIND } from '../../shared/types';
import type { LedgerSigner, PopupState } from '../../shared/types';
import { ledgerService } from '../ledger/service';
import { addLedgerAccountToVault, createVaultWithLedgerAccount } from '../../domain/vault';
import type {
    AddLedgerAccountPayload,
    CreateWalletLedgerPayload,
    LedgerFetchAccountsPayload,
    LedgerFetchAccountsResult,
    LedgerIsAppOpenResult,
    LedgerRequestDeviceAccessPayload,
} from '../../shared/messages';
import { debug, errDetail } from '../../shared/logger';
import { createUnlockSession } from '../../domain/crypto';
import { finalizeWalletReplacementAfterCommit } from './wallet';

/** Returns WebHID/WebUSB availability for Ledger. */
export function getLedgerCapabilities() {
    return ledgerService.getCapabilities();
}

/** Prompts user to pick a Ledger via HID/USB. */
export async function requestLedgerDeviceAccess(
    payload?: LedgerRequestDeviceAccessPayload,
): Promise<{ authorized: boolean }> {
    const capabilities = ledgerService.getCapabilities();
    if (!capabilities.ledgerSupported) {
        throw new Error(capabilities.reason ?? 'Ledger hardware support is not available in this browser.');
    }
    if (payload?.transport === 'hid' || payload?.transport === 'webusb') {
        ledgerService.setPreferredTransport(payload.transport);
    }
    await ledgerService.clearClient();
    for (let attempt = 0; attempt < 8; attempt += 1) {
        const devices = await ledgerService.listAuthorizedDevices();
        if (devices.length > 0) {
            return { authorized: true };
        }
        await sleep(125);
    }
    return { authorized: Boolean(payload?.selected) };
}

/** Enumerates connected Ledger devices. */
export async function listLedgerDevices() {
    return ledgerService.listAuthorizedDevices();
}

/** Probes whether the Polkadot app is open on device. */
export async function ledgerIsAppOpen(): Promise<LedgerIsAppOpenResult> {
    return ledgerService.isPolkadotAppOpen();
}

/** Derives Ledger accounts for import or display. */
export async function ledgerFetchAccounts(
    ctx: ControllerContext,
    payload: LedgerFetchAccountsPayload,
): Promise<LedgerFetchAccountsResult> {
    ctx.requireInitialized();
    const state = ctx.vault.unlockedState;
    const allAccounts = state?.accounts ?? [];
    const existing = new Set<string>();
    const watchOnly = new Set<string>();
    for (const a of allAccounts) {
        if (isWatchOnlyHelper(a)) {
            watchOnly.add(a.address);
        } else {
            existing.add(a.address);
        }
    }
    const accounts = await ledgerService.fetchAccounts({
        mode: payload.mode,
        count: payload.count,
        startAccountIndex: payload.startAccountIndex,
        accountIndices: payload.accountIndices,
        addressOffset: payload.addressOffset,
        existingAddresses: existing,
        watchOnlyAddresses: watchOnly,
    });

    let deviceName: string | undefined;
    try {
        const devices = await ledgerService.listAuthorizedDevices();
        if (devices.length > 0) {
            deviceName = devices[0].productName;
        }
    } catch (err) {
        debug('[ledger]', 'device name lookup failed', errDetail(err));
    }

    return { accounts, deviceName };
}

/** Creates a new vault whose first account is Ledger-backed. */
export async function createWalletWithLedgerAccount(
    ctx: ControllerContext,
    payload: CreateWalletLedgerPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    if (ctx.vault.hasVault) {
        throw new Error('Wallet already exists. Use add account instead.');
    }

    const password = assertString(payload.password, 'Password');
    const created = await createVaultWithLedgerAccount(password, {
        label: payload.label,
        address: assertString(payload.address, 'Address'),
        publicKeyHex: assertString(payload.publicKeyHex, 'Public key'),
        derivationPath: assertString(payload.derivationPath, 'Derivation path'),
        ledgerAccountIndex: Number(payload.ledgerAccountIndex),
        ledgerAddressOffset: Number(payload.ledgerAddressOffset),
        ledgerDeviceName: payload.ledgerDeviceName,
        ledgerKeyHint: payload.ledgerKeyHint,
    });

    const session = await createUnlockSession(password, created.encryptedVault);
    await requirePermissionCoordinator(ctx).replaceWalletVault(created.encryptedVault, created.vault, session);
    await finalizeWalletReplacementAfterCommit(ctx);
    return ctx.getPopupState();
}

/** Adds a Ledger-backed account to an existing vault. */
export async function addLedgerAccount(ctx: ControllerContext, payload: AddLedgerAccountPayload): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const address = assertString(payload.address, 'Address');
    const ledgerSigner: LedgerSigner = {
        kind: KIND.ledger,
        publicKeyHex: assertString(payload.publicKeyHex, 'Public key'),
        derivationPath: assertString(payload.derivationPath, 'Derivation path'),
        ledgerAccountIndex: Number(payload.ledgerAccountIndex),
        ledgerAddressOffset: Number(payload.ledgerAddressOffset),
        ...(payload.ledgerDeviceName ? { ledgerDeviceName: payload.ledgerDeviceName } : {}),
        ...(payload.ledgerKeyHint ? { ledgerKeyHint: payload.ledgerKeyHint } : {}),
    };

    await requirePermissionCoordinator(ctx).patchVaultAndRefreshProjection((vault) => {
        const patched = addLedgerAccountToVault(vault, {
            label: payload.label,
            address,
            ...ledgerSigner,
        });

        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}
