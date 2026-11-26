/**
 * Parses a Polkadot Vault signature response from QR code data.
 * Vault emits two formats (parity-signer sign_transaction.rs, `ToString for
 * SignatureAndChecksum`):
 * - transaction: SCALE-encoded MultiSignature — 1 crypto-type byte
 *   (0x00=Ed25519, 0x01=Sr25519, 0x02=Ecdsa) + 64 signature bytes;
 * - message: the raw 64-byte signature, no type byte.
 */
import { u8aToHex, hexToU8a, isHex } from '@polkadot/util';
import { sendMessage } from '../lib/api';

const VALID_CRYPTO_PREFIXES = new Set([0x00, 0x01, 0x02]);

/**
 * Validates the scanned QR data from Polkadot Vault and returns the signature
 * hex exactly as Vault produced it (65 bytes for transactions, 64 for
 * messages) — the same passthrough Talisman and polkadot-js extension use.
 * Strictly validates hex input — rejects non-hex data to avoid ambiguous
 * binary reinterpretation.
 */
export function parseSignatureResponse(data: string): string {
    const hex = data.startsWith('0x') ? data : `0x${data}`;
    if (!isHex(hex, -1, false)) {
        throw new Error(
            'Invalid signature: scanned data is not a hex string. ' +
                'Make sure you are scanning a Polkadot Vault signature QR code.',
        );
    }
    const bytes = hexToU8a(hex);

    if (bytes.length === 65) {
        if (!VALID_CRYPTO_PREFIXES.has(bytes[0])) {
            throw new Error(
                `Invalid signature: unsupported crypto prefix 0x${bytes[0].toString(16).padStart(2, '0')}. ` +
                    'Expected 0x00 (Ed25519), 0x01 (Sr25519), or 0x02 (Ecdsa).',
            );
        }
        return u8aToHex(bytes);
    }

    // Raw message signature: pass through verbatim. dApps and verifiers
    // (e.g. Signet's SIWS backend) expect the unprefixed 64 bytes.
    if (bytes.length === 64) {
        return u8aToHex(bytes);
    }

    throw new Error(`Invalid signature: expected 64 or 65 bytes, got ${bytes.length}.`);
}

/**
 * Parses scanned QR data and submits the signature to the background signing session.
 * Single source of truth for the scan→parse→submit pipeline, used by
 * inline QrSigningFlow.
 */
export async function processScannedSignature(data: string, requestId: string): Promise<void> {
    const signatureHex = parseSignatureResponse(data);
    await sendMessage('submit_qr_signature', { requestId, signature: signatureHex });
}
