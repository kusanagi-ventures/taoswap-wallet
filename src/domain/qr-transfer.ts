/**
 * Wallet backup over a series of QR codes — the frames the mobile app collects.
 *
 * One frame reads `tawbqr:1:<sha256>:<index>/<total>:<byteLength>:<chunk>`: the SHA-256 and the
 * byte length of the whole UTF-8 message, which part this is (from 1), and that part's bytes in
 * standard base64. Every part but the last carries exactly `chunkBytes` bytes. The series has no
 * size budget: a larger backup is simply more frames, shown in a loop until the phone has them all.
 *
 * The format is shared with the mobile app byte for byte; both sides test against the same
 * fixture, produced by an independent oracle.
 */
import { u8aToHex } from '@polkadot/util';
import { toBase64 } from '../shared/base64';
import {
    QR_TRANSFER_HASH_ALGORITHM,
    QR_TRANSFER_MAX_FRAMES,
    QR_TRANSFER_MAX_MESSAGE_BYTES,
    QR_TRANSFER_PREFIX,
    QR_TRANSFER_VERSION,
} from '../shared/constants';

/** Splits a message into the frames that carry it, in order. */
export async function encodeQrTransferFrames(message: string, chunkBytes: number): Promise<string[]> {
    if (!Number.isSafeInteger(chunkBytes) || chunkBytes < 1) {
        throw new Error('QR transfer chunk size must be a positive integer.');
    }
    const bytes = new TextEncoder().encode(message);
    if (bytes.length === 0) {
        throw new Error('QR transfer message is empty.');
    }
    const total = Math.ceil(bytes.length / chunkBytes);
    // The phone drops a series past its sanity ceilings; showing one it cannot take helps nobody.
    if (bytes.length > QR_TRANSFER_MAX_MESSAGE_BYTES || total > QR_TRANSFER_MAX_FRAMES) {
        throw new Error('QR transfer message exceeds what the mobile app accepts.');
    }
    const sha256 = u8aToHex(new Uint8Array(await crypto.subtle.digest(QR_TRANSFER_HASH_ALGORITHM, bytes)), -1, false);
    const header = `${QR_TRANSFER_PREFIX}:${QR_TRANSFER_VERSION}:${sha256}`;
    const frames: string[] = [];
    for (let index = 0; index < total; index += 1) {
        const chunk = bytes.subarray(index * chunkBytes, (index + 1) * chunkBytes);
        frames.push(`${header}:${index + 1}/${total}:${bytes.length}:${toBase64(chunk)}`);
    }
    return frames;
}
