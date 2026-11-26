/**
 * Background controller: QR signer (Polkadot Vault) RPC handlers.
 */
import { requirePermissionCoordinator, type ControllerContext } from './context';
import { assertString } from '../../shared/guards';
import type { PopupState } from '../../shared/types';
import { DEFAULT_CRYPTO_TYPE } from '../../shared/constants';
import { addQrSignerAccountToVault, createVaultWithQrSignerAccount } from '../../domain/vault';
import { u8aToHex } from '@polkadot/util';
import type {
    AddQrSignerAccountPayload,
    CreateWalletVaultPayload,
    GetQrSigningPayloadPayload,
    GetQrSigningPayloadResult,
    RegenerateQrPayloadPayload,
    SubmitQrSignaturePayload,
} from '../../shared/messages';
import { QrSignerAdapter } from '../qr-signer/adapter';
import { createUnlockSession } from '../../domain/crypto';
import { finalizeWalletReplacementAfterCommit } from './wallet';

export interface QrSignerControllerContext extends ControllerContext {
    qrSigningSessions: Map<string, QrSignerAdapter>;
}

/** Adds a QR-signer-backed account to an existing vault. */
export async function addQrSignerAccount(
    ctx: QrSignerControllerContext,
    payload: AddQrSignerAccountPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const address = assertString(payload.address, 'Address');
    const publicKeyHex = assertString(payload.publicKeyHex, 'Public key');
    const cryptoType = payload.cryptoType ?? DEFAULT_CRYPTO_TYPE;

    await requirePermissionCoordinator(ctx).patchVaultAndRefreshProjection((vault) => {
        const patched = addQrSignerAccountToVault(vault, {
            label: payload.label,
            address,
            publicKeyHex,
            cryptoType,
        });

        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Creates a new vault whose first account is QR-signer-backed (Polkadot Vault). */
export async function createWalletWithQrSignerAccount(
    ctx: QrSignerControllerContext,
    payload: CreateWalletVaultPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    if (ctx.vault.hasVault) {
        throw new Error('Wallet already exists. Use add account instead.');
    }

    const password = assertString(payload.password, 'Password');
    const created = await createVaultWithQrSignerAccount(password, {
        label: payload.label,
        address: assertString(payload.address, 'Address'),
        publicKeyHex: assertString(payload.publicKeyHex, 'Public key'),
        cryptoType: payload.cryptoType ?? DEFAULT_CRYPTO_TYPE,
    });

    const session = await createUnlockSession(password, created.encryptedVault);
    await requirePermissionCoordinator(ctx).replaceWalletVault(created.encryptedVault, created.vault, session);
    await finalizeWalletReplacementAfterCommit(ctx);
    return ctx.getPopupState();
}

/**
 * Returns the pending UOS payload for a QR signing session (if ready).
 * The approval flow creates a QrSignerAdapter and stores it in qrSigningSessions.
 */
export async function getQrSigningPayload(
    ctx: QrSignerControllerContext,
    payload: GetQrSigningPayloadPayload,
): Promise<GetQrSigningPayloadResult> {
    ctx.requireInitialized();
    const requestId = assertString(payload.requestId, 'Request ID');

    const adapter = ctx.qrSigningSessions.get(requestId);
    if (!adapter) {
        throw new Error('No active QR signing session for this request.');
    }

    await adapter.payloadReady;

    if (!adapter.pendingUosPayload) {
        throw new Error('QR signing payload is not yet available.');
    }

    return { uosPayload: u8aToHex(adapter.pendingUosPayload) };
}

/** Re-encodes the UOS payload after a v7 toggle change. */
export async function regenerateQrPayload(
    ctx: QrSignerControllerContext,
    payload: RegenerateQrPayloadPayload,
): Promise<GetQrSigningPayloadResult> {
    ctx.requireInitialized();
    const requestId = assertString(payload.requestId, 'Request ID');

    const adapter = ctx.qrSigningSessions.get(requestId);
    if (!adapter) throw new Error('No active QR signing session for this request.');

    const uosPayload = await adapter.regeneratePayload(payload.isV7);
    return { uosPayload: u8aToHex(uosPayload) };
}

/** Submits a scanned QR signature to the pending signing session. */
export async function submitQrSignature(
    ctx: QrSignerControllerContext,
    payload: SubmitQrSignaturePayload,
): Promise<null> {
    ctx.requireInitialized();
    const requestId = assertString(payload.requestId, 'Request ID');
    const signature = assertString(payload.signature, 'Signature');

    const adapter = ctx.qrSigningSessions.get(requestId);
    if (!adapter) {
        throw new Error('No active QR signing session for this request.');
    }

    adapter.submitSignature(signature);
    return null;
}
