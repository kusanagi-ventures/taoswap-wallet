/**
 * Runtime validation for persisted vault blobs and dApp signing payloads.
 * Throws with explicit messages on bad input (background boundary).
 */
import type { EncryptedVault, SignPayloadRequest, SignRawRequest } from './types';
import {
    BITTENSOR_SIGNED_EXTENSIONS_ALLOWLIST,
    MAX_SIGN_PAYLOAD_METHOD_BYTES,
    MAX_SIGN_RAW_BYTES,
    MAX_SIGNED_EXTENSIONS,
} from './constants';
import { isHexString } from './utils';

/** Ensures `value` matches `EncryptedVault` shape before use. */
export function validateEncryptedVault(value: unknown): EncryptedVault {
    if (!value || typeof value !== 'object') {
        throw new Error('EncryptedVault: expected an object.');
    }
    const v = value as Record<string, unknown>;

    if (v.version !== 1) throw new Error('EncryptedVault: unsupported version.');
    if (typeof v.updatedAt !== 'string') throw new Error('EncryptedVault: updatedAt must be a string.');
    if (typeof v.ciphertext !== 'string' || v.ciphertext.length === 0)
        throw new Error('EncryptedVault: ciphertext must be a non-empty string.');

    const kdf = v.kdf as Record<string, unknown> | undefined;
    if (!kdf || typeof kdf !== 'object') throw new Error('EncryptedVault: kdf must be an object.');
    if (kdf.algorithm !== 'PBKDF2') throw new Error('EncryptedVault: kdf.algorithm must be PBKDF2.');
    if (kdf.hash !== 'SHA-256') throw new Error('EncryptedVault: kdf.hash must be SHA-256.');
    if (typeof kdf.iterations !== 'number' || !Number.isInteger(kdf.iterations) || kdf.iterations <= 0)
        throw new Error('EncryptedVault: kdf.iterations must be a positive integer.');
    if (typeof kdf.salt !== 'string' || kdf.salt.length === 0)
        throw new Error('EncryptedVault: kdf.salt must be a non-empty string.');

    const cipher = v.cipher as Record<string, unknown> | undefined;
    if (!cipher || typeof cipher !== 'object') throw new Error('EncryptedVault: cipher must be an object.');
    if (cipher.algorithm !== 'AES-GCM') throw new Error('EncryptedVault: cipher.algorithm must be AES-GCM.');
    if (typeof cipher.iv !== 'string' || cipher.iv.length === 0)
        throw new Error('EncryptedVault: cipher.iv must be a non-empty string.');

    return value as EncryptedVault;
}

/** Parses and bounds-checks `wallet_signRaw` params from a page. */
export function parseSignRawRequest(value: unknown): SignRawRequest {
    if (!value || typeof value !== 'object') {
        throw new Error('Invalid signRaw payload.');
    }

    const request = value as Record<string, unknown>;
    const address = String(request.address ?? '');
    const data = String(request.data ?? '');
    const rawType = String(request.type ?? '').trim();
    const type = rawType === 'payload' ? 'payload' : rawType === 'bytes' ? 'bytes' : null;

    if (!address) {
        throw new Error('signRaw address is required.');
    }

    if (!data) {
        throw new Error('signRaw data is required.');
    }

    if (!type) {
        throw new Error('signRaw type must be "bytes" or "payload".');
    }

    let dataBytes = 0;
    if (isHexString(data)) {
        dataBytes = (data.length - 2) / 2;
    } else {
        dataBytes = new TextEncoder().encode(data).byteLength;
    }

    if (dataBytes > MAX_SIGN_RAW_BYTES) {
        throw new Error(`signRaw data is too large (${dataBytes} bytes).`);
    }

    return {
        id: request.id as string | number | undefined,
        address,
        data,
        type,
    };
}

/** A whole number in a form that reads the same wherever it is shown or signed: a number, its digits or its hex. */
function parseWholeNumber(request: Record<string, unknown>, field: string): string | number {
    const value = request[field] ?? '0';
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
    if (typeof value === 'string' && /^(0x[\da-f]+|\d+)$/i.test(value)) return value;
    throw new Error(`signPayload ${field} must be a whole number.`);
}

/** Parses and bounds-checks `wallet_signPayload` params from a page. */
export function parseSignPayloadRequest(value: unknown): SignPayloadRequest {
    if (!value || typeof value !== 'object') {
        throw new Error('Invalid signPayload payload.');
    }

    const request = value as Record<string, unknown>;

    // Whole bytes, written as the wallet writes its own: all that reads or compares them then finds the same.
    const [blockHash, era, genesisHash, method] = ['blockHash', 'era', 'genesisHash', 'method'].map((field) => {
        const hex = String(request[field] ?? '').toLowerCase();
        if (!/^0x([\da-f]{2})+$/.test(hex)) throw new Error(`signPayload field ${field} must be a hex string.`);
        return hex;
    });

    if (blockHash.length !== 66) {
        throw new Error('signPayload blockHash must be 32-byte hex.');
    }

    if (genesisHash.length !== 66) {
        throw new Error('signPayload genesisHash must be 32-byte hex.');
    }

    if ((method.length - 2) / 2 > MAX_SIGN_PAYLOAD_METHOD_BYTES) {
        throw new Error('signPayload method is too large.');
    }

    // A first byte of zero is an era by itself, and what follows it is read as the start of the nonce.
    if (era !== '0x00' && (era.length !== 6 || era.startsWith('0x00'))) {
        throw new Error('signPayload era must be 0x00, or 2 bytes that start with another.');
    }

    const address = String(request.address ?? '');
    if (!address) {
        throw new Error('signPayload address is required.');
    }

    const version = Number(request.version ?? 4);
    if (!Number.isInteger(version) || version < 0 || version > 255) {
        throw new Error('signPayload version must be an integer in range 0..255.');
    }

    let signedExtensions: string[] | undefined;
    if (request.signedExtensions !== undefined) {
        if (!Array.isArray(request.signedExtensions)) {
            throw new Error('signPayload signedExtensions must be an array of strings.');
        }
        if (request.signedExtensions.length > MAX_SIGNED_EXTENSIONS) {
            throw new Error('signPayload signedExtensions is too large.');
        }

        const seen = new Set<string>();
        const normalized: string[] = [];
        for (const ext of request.signedExtensions) {
            const name = String(ext).trim();
            if (!name) {
                throw new Error('signPayload signedExtensions contains an empty value.');
            }
            if (!BITTENSOR_SIGNED_EXTENSIONS_ALLOWLIST.has(name)) {
                throw new Error(`signPayload signedExtensions contains unsupported extension: ${name}`);
            }
            if (seen.has(name)) {
                throw new Error(`signPayload signedExtensions contains duplicate extension: ${name}`);
            }
            seen.add(name);
            normalized.push(name);
        }
        signedExtensions = normalized;
    }

    if (String(request.assetId ?? '').trim()) {
        throw new Error('signPayload assetId is not supported: fees are paid in TAO.');
    }

    const mode = request.mode === undefined || request.mode === null ? undefined : Number(request.mode);
    if (mode !== undefined && mode !== 0 && mode !== 1) {
        throw new Error('signPayload mode must be 0 or 1.');
    }

    // The mode that signs no digest leaves this one out, so nothing after it takes the request at its word.
    const metadataHash = mode === 1 ? String(request.metadataHash ?? '').toLowerCase() : null;
    if (metadataHash !== null && (!isHexString(metadataHash) || metadataHash.length !== 66)) {
        throw new Error('signPayload metadataHash must be 32-byte hex in mode 1.');
    }

    return {
        id: request.id as string | number | undefined,
        address,
        blockHash,
        blockNumber: (request.blockNumber as string | number) ?? '0',
        era,
        genesisHash,
        method,
        nonce: parseWholeNumber(request, 'nonce'),
        specVersion: parseWholeNumber(request, 'specVersion'),
        tip: parseWholeNumber(request, 'tip'),
        transactionVersion: parseWholeNumber(request, 'transactionVersion'),
        version,
        signedExtensions,
        metadataHash,
        mode,
        withSignedTransaction: Boolean(request.withSignedTransaction),
    };
}

/** Non-empty trimmed string or throws (generic RPC arg guard). */
export function assertString(value: unknown, name: string): string {
    const result = String(value ?? '').trim();
    if (!result) {
        throw new Error(`${name} is required.`);
    }
    return result;
}
