import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import {
    BinaryBitmap,
    ChecksumException,
    FormatException,
    HybridBinarizer,
    NotFoundException,
    QRCodeReader,
    RGBLuminanceSource,
} from '@zxing/library';
import type { EncryptedVault, VaultAccount } from '../../../../src/shared/types';
import { E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';

export const QR_TRANSFER_UI_TEXT = {
    qrImage: 'Transfer QR code',
    showQrCodes: 'Show QR Codes',
    transferToMobile: 'Transfer to TAOApp Mobile',
    reveal: 'Reveal',
    showCode: 'Show confirmation code',
    done: 'Done',
} as const;

// The contract as the phone knows it (docs/technical/qr-transfer.md), written out rather than taken
// from the extension's constants, so a change on one side alone fails here.
export const QR_TRANSFER_CONTRACT = {
    backupFormat: 'taoapp-wallet-backup',
    accountFormat: 'taoapp-account-transfer',
    codeDigits: 16,
} as const;
const FRAME_PATTERN = /^tawbqr:1:([0-9a-f]{64}):(\d+)\/(\d+):(\d+):([A-Za-z0-9+/=]+)$/;
const AES_KEY_BYTES = 32;
const GCM_TAG_BYTES = 16;

/** The pixels of a screenshot as one luminance byte each, decoded by the browser itself. */
export async function screenshotLuminance(
    page: Page,
    png: Buffer,
): Promise<{ width: number; height: number; gray: string }> {
    return page.evaluate(async (base64) => {
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('No 2D context to read the screenshot.');
        context.drawImage(bitmap, 0, 0);
        const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
        let gray = '';
        for (let offset = 0; offset < data.length; offset += 4) {
            gray += String.fromCharCode((data[offset]! + 2 * data[offset + 1]! + data[offset + 2]!) >> 2);
        }
        return { width: bitmap.width, height: bitmap.height, gray: btoa(gray) };
    }, png.toString('base64'));
}

/** One QR read from the screen, or null when this shot holds none a camera could read. */
export function decodeQr(width: number, height: number, gray: string): string | null {
    const source = new RGBLuminanceSource(new Uint8ClampedArray(Buffer.from(gray, 'base64')), width, height);
    try {
        return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source))).getText();
    } catch (error) {
        if (
            error instanceof NotFoundException ||
            error instanceof ChecksumException ||
            error instanceof FormatException
        ) {
            return null;
        }
        throw error;
    }
}

/**
 * Reads the looping QR series off the screen the way the phone does — from the pixels shown, in
 * whatever order the frames come — and returns the message once every part is in and its
 * SHA-256 and length check out (docs/technical/qr-transfer.md).
 */
export async function readQrTransferMessage(page: Page): Promise<string> {
    const qr = page.getByRole('img', { name: QR_TRANSFER_UI_TEXT.qrImage });
    await expect(qr).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });

    let header: { sha256: string; total: number; byteLength: number } | null = null;
    const parts = new Map<number, Buffer>();
    const deadline = Date.now() + E2E_UI_SETTLE_TIMEOUT_MS;
    while (header === null || parts.size < header.total) {
        if (Date.now() > deadline) {
            throw new Error(`QR series incomplete: ${parts.size} of ${header?.total ?? '?'} parts read.`);
        }
        const { width, height, gray } = await screenshotLuminance(page, await qr.screenshot());
        const text = decodeQr(width, height, gray);
        if (text === null) continue;
        const match = FRAME_PATTERN.exec(text);
        if (!match) throw new Error(`Not a transfer frame: ${text.slice(0, 40)}`);
        const [, sha256, index, total, byteLength, chunk] = match;
        const frameHeader = { sha256: sha256!, total: Number(total), byteLength: Number(byteLength) };
        header ??= frameHeader;
        // Every frame of one series names the same whole message.
        expect(frameHeader).toEqual(header);
        parts.set(Number(index), Buffer.from(chunk!, 'base64'));
    }

    const indexes = [...parts.keys()].sort((a, b) => a - b);
    expect(indexes).toEqual(Array.from({ length: header.total }, (_, i) => i + 1));
    const message = Buffer.concat(indexes.map((index) => parts.get(index)!));
    expect(message.length).toBe(header.byteLength);
    expect(createHash('sha256').update(message).digest('hex')).toBe(header.sha256);
    return message.toString('utf8');
}

/** Opens a sealed vault with Node's own crypto, as the phone does, independently of the extension. */
export function openTransferVault(vault: EncryptedVault, secret: string): { accounts: VaultAccount[] } {
    const key = pbkdf2Sync(
        secret,
        Buffer.from(vault.kdf.salt, 'base64'),
        vault.kdf.iterations,
        AES_KEY_BYTES,
        'sha256',
    );
    const sealed = Buffer.from(vault.ciphertext, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(vault.cipher.iv, 'base64'));
    // WebCrypto appends the GCM tag to the ciphertext.
    decipher.setAuthTag(sealed.subarray(-GCM_TAG_BYTES));
    const plaintext = Buffer.concat([decipher.update(sealed.subarray(0, -GCM_TAG_BYTES)), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8'));
}
