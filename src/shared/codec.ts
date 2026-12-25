import { hexToU8a, stringToU8a, u8aWrapBytes } from '@polkadot/util';
import { debug, errDetail } from './logger';
import { isHexString } from './utils';

/**
 * Convert a byte-like value (Uint8Array, number[], PAPI byte-object {0:b, 1:b, ...},
 * or PAPI hex string "0x...") into a Uint8Array.
 * Returns null if the input is not a recognized byte container.
 */
export function toBytes(raw: unknown): Uint8Array | null {
    if (raw instanceof Uint8Array) return raw;
    if (typeof raw === 'string') {
        if (!raw.startsWith('0x') || raw.length < 4 || raw.length % 2 !== 0) return null;
        const hex = raw.slice(2);
        const bytes = new Uint8Array(hex.length / 2);
        for (let i = 0; i < bytes.length; i++) {
            bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
        }
        return bytes;
    }
    if (Array.isArray(raw)) {
        if (raw.length === 0) return null;
        if (raw.every((b) => typeof b === 'number' && b >= 0 && b <= 255)) return new Uint8Array(raw);
        return null;
    }
    if (raw && typeof raw === 'object') {
        const keys = Object.keys(raw)
            .map(Number)
            .filter((k) => !isNaN(k));
        if (keys.length === 0) return null;
        keys.sort((a, b) => a - b);
        const bytes = keys.map((k) => (raw as Record<number, number>)[k]);
        if (bytes.every((b) => typeof b === 'number' && b >= 0 && b <= 255)) return new Uint8Array(bytes);
    }
    return null;
}

/**
 * Decode a hex-encoded string OR a byte-like value (Uint8Array, byte-object) to a UTF-8 string.
 * Handles both PJS hex strings ("0x...") and PAPI binary representations.
 */
export function decodeHex(raw: unknown): string {
    if (typeof raw === 'string') {
        if (!raw.startsWith('0x') || raw.length < 4) return '';
        const hex = raw.slice(2);
        const bytes = new Uint8Array(hex.length / 2);
        for (let i = 0; i < bytes.length; i++) {
            bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
        }
        const decoded = new TextDecoder().decode(bytes).trim();
        return decoded.includes('\u0000') ? '' : decoded;
    }
    const bytes = toBytes(raw);
    if (!bytes || bytes.length === 0) return '';
    try {
        const decoded = new TextDecoder().decode(bytes).trim();
        return decoded.includes('\u0000') ? '' : decoded;
    } catch (err) {
        debug('[codec]', 'decodeHex byte decode failed', errDetail(err));
        return '';
    }
}

export type MultiSignatureType = 'Ed25519' | 'Sr25519' | 'Ecdsa';

/** MultiSignature enum variant indices (Substrate sp_runtime::MultiSignature). */
export const MULTI_SIGNATURE_PREFIX: Record<MultiSignatureType, number> = {
    Ed25519: 0x00,
    Sr25519: 0x01,
    Ecdsa: 0x02,
};

const MULTI_SIGNATURE_TYPE_BY_PREFIX: Record<number, MultiSignatureType> = Object.fromEntries(
    Object.entries(MULTI_SIGNATURE_PREFIX).map(([type, prefix]) => [prefix, type as MultiSignatureType]),
);

const RAW_SIGNATURE_BYTE_LENGTH = 64;
const PREFIXED_SIGNATURE_BYTE_LENGTH = 65;

export interface ParsedMultiSignature {
    bytes: Uint8Array;
    signingType: MultiSignatureType;
}

/**
 * Parse a signature hex string into raw signature bytes + signing type.
 *
 * Signer adapters return a SCALE MultiSignature: a crypto-type prefix byte
 * (0x00 Ed25519, 0x01 Sr25519, 0x02 Ecdsa) followed by the 64-byte signature.
 * A bare 64-byte signature is treated as Sr25519.
 *
 * Throws on unknown prefix bytes or unexpected lengths instead of guessing:
 * a wrong signing type produces an extrinsic the chain silently rejects.
 */
export function parseMultiSignature(signatureHex: string): ParsedMultiSignature {
    const hex = signatureHex.startsWith('0x') ? signatureHex : `0x${signatureHex}`;
    if (!/^0x(?:[0-9a-fA-F]{2})+$/.test(hex)) {
        throw new Error('parseMultiSignature: signature is not a valid hex string');
    }
    const bytes = toBytes(hex);
    if (!bytes) {
        throw new Error('parseMultiSignature: signature is not a valid hex string');
    }
    if (bytes.length === RAW_SIGNATURE_BYTE_LENGTH) {
        debug('[codec]', 'parseMultiSignature: bare signature, defaulting type', { signingType: 'Sr25519' });
        return { bytes, signingType: 'Sr25519' };
    }
    if (bytes.length === PREFIXED_SIGNATURE_BYTE_LENGTH) {
        const signingType = MULTI_SIGNATURE_TYPE_BY_PREFIX[bytes[0]];
        if (!signingType) {
            throw new Error(`parseMultiSignature: unknown MultiSignature prefix 0x${bytes[0].toString(16)}`);
        }
        debug('[codec]', 'parseMultiSignature: prefixed signature', { signingType });
        return { bytes: bytes.slice(1), signingType };
    }
    throw new Error(`parseMultiSignature: unexpected signature length ${bytes.length} bytes`);
}

/**
 * Deep-copy a value into a plain JSON-safe object, converting bigints to
 * decimal strings. Returns undefined when the value cannot be serialized.
 */
export function toBigIntSafeObject(data: unknown): unknown {
    try {
        return JSON.parse(JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
    } catch (err) {
        debug('[codec]', 'toBigIntSafeObject serialization failed', errDetail(err));
        return undefined;
    }
}

/**
 * Decode a compact u8 array (number[], Uint8Array, or PAPI byte-object) to a UTF-8 string.
 */
export function decodeCompactU8Array(arr: unknown): string {
    const bytes = toBytes(arr);
    if (!bytes || bytes.length === 0) return '';
    try {
        return new TextDecoder().decode(bytes).trim();
    } catch (err) {
        debug('[codec]', 'decodeCompactU8Array decode failed', errDetail(err));
        return '';
    }
}

/** The bytes a message stands for: those its hex spells, or its own characters. */
export function messageBytes(data: string): Uint8Array {
    return isHexString(data) ? hexToU8a(data) : stringToU8a(data);
}

/**
 * Normalizes signRaw request data into the exact bytes every signer must sign:
 * hex/utf-8 decode, then ensure the `<Bytes>…</Bytes>` wrap. `u8aWrapBytes`
 * is a no-op when the dApp already wrapped the data, so this never
 * double-wraps. The wrap is applied regardless of `request.type`, matching
 * polkadot-js extension and Talisman: Polkadot Vault and Ledger refuse
 * unwrapped messages, and verifiers (`signatureVerify`, SIWS) retry with the
 * wrap toggled, so signatures over wrapped bytes always validate.
 */
export function signableMessageBytes(data: string): Uint8Array {
    return u8aWrapBytes(messageBytes(data));
}

const ORDER_ID_BYTES = 32;
/** What opens the sentence of a limit order, in the two wordings the chain reads. */
const ORDER_SENTENCE = /^(?:Limit|TAO\.com) order v/;

/**
 * Whether signing a message can place a limit order: the chain takes one signed as its 32-byte id inside `<Bytes>`, and
 * from a Ledger also as its sentence, which the device hashes past 256 bytes as the chain does.
 */
export function canPlaceLimitOrder(data: string, isLedger: boolean): boolean {
    // Latin-1 gives one character per byte.
    const signed = new TextDecoder('latin1').decode(signableMessageBytes(data));
    const inside = /^<Bytes>([^]*)<\/Bytes>$/.exec(signed)?.[1];
    if (inside === undefined) return false;
    return inside.length === ORDER_ID_BYTES || (isLedger && ORDER_SENTENCE.test(inside));
}

/** The text of a message, to the last space, or null when its bytes are not one a screen can show. */
export function messageText(data: string): string | null {
    try {
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(messageBytes(data));
        return text && !/[^\P{Cc}\n\r\t]/u.test(text) ? text : null;
    } catch {
        return null;
    }
}

/** Whether a text hides some of its characters: spaces around it, or marks that turn its reading order. */
export function hidesCharacters(text: string): boolean {
    return text !== text.trim() || /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/.test(text);
}
