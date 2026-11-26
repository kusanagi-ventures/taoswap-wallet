/**
 * Strict decoder for password-protected PolkadotJS-compatible key JSON exports.
 */
import { decodeAddress, ed25519PairFromSeed, jsonDecrypt } from '@polkadot/util-crypto';
import { base64Decode } from '@polkadot/util-crypto/base64';
import { scryptFromU8a } from '@polkadot/util-crypto/scrypt';
import { hexToU8a, u8aEq, u8aToHex } from '@polkadot/util';
import { getPublicKey } from '@scure/sr25519';
import { CRYPTO_TYPE } from '../shared/types';
import { debug } from '../shared/logger';

export const KEY_JSON_MAX_FILE_BYTES = 128 * 1024;
const KEY_JSON_MAX_ENCODED_CHARACTERS = 96 * 1024;
const KEY_JSON_VERSION = '3';
const KEY_JSON_PLAINTEXT_LENGTH = 117;
const PKCS8_HEADER_LENGTH = 16;
const PKCS8_SECRET_LENGTH = 64;
const PKCS8_DIVIDER_LENGTH = 5;
const PKCS8_PUBLIC_KEY_LENGTH = 32;
const PKCS8_HEADER = new Uint8Array([48, 83, 2, 1, 1, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32]);
const PKCS8_DIVIDER = new Uint8Array([161, 35, 3, 33, 0]);
const KEY_JSON_CONTENT_PREFIX = 'pkcs8';
const KEY_JSON_ENCODING: readonly string[] = ['scrypt', 'xsalsa20-poly1305'];
const HEX_ENCODED_PATTERN = /^0x(?:[0-9a-fA-F]{2})+$/;
const BASE64_ENCODED_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

type KeyJsonCurve = typeof CRYPTO_TYPE.sr25519 | typeof CRYPTO_TYPE.ed25519;

export type KeyJsonImportErrorCategory =
    'invalid_input' | 'invalid_password' | 'unsupported_crypto' | 'invalid_key' | 'duplicate';

const KEY_JSON_IMPORT_I18N_KEY: Record<KeyJsonImportErrorCategory, string> = {
    invalid_input: 'accounts:jsonImport.invalidInput',
    invalid_password: 'accounts:jsonImport.invalidPassword',
    unsupported_crypto: 'accounts:jsonImport.unsupportedCrypto',
    invalid_key: 'accounts:jsonImport.invalidKey',
    duplicate: 'accounts:import.alreadyExists',
};

interface EncryptedKeyJson {
    address: string;
    encoded: string;
    encoding: {
        content: string[];
        type: string[];
        version: string;
    };
}

export interface DecodedKeyJson {
    cryptoType: KeyJsonCurve;
    secret: string;
}

export type KeyJsonDecryptor = (json: Parameters<typeof jsonDecrypt>[0], password: string) => Uint8Array;

export class KeyJsonImportError extends Error {
    readonly i18nKey: string;

    constructor(readonly category: KeyJsonImportErrorCategory) {
        super(`key_json_import:${category}`);
        this.name = 'KeyJsonImportError';
        this.i18nKey = KEY_JSON_IMPORT_I18N_KEY[category];
    }
}

function fail(category: KeyJsonImportErrorCategory): never {
    throw new KeyJsonImportError(category);
}

function logKeyJsonImportFailure(category: KeyJsonImportErrorCategory): void {
    debug('[key-json]', 'key JSON import failed', category);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactDescriptors(actual: unknown, expected: readonly string[]): actual is string[] {
    return (
        Array.isArray(actual) &&
        actual.length === expected.length &&
        actual.every((value, index) => typeof value === 'string' && value === expected[index])
    );
}

function parseCurve(value: unknown): KeyJsonCurve {
    if (value === CRYPTO_TYPE.sr25519 || value === CRYPTO_TYPE.ed25519) return value;
    fail('unsupported_crypto');
}

function isValidEncodedBlob(value: string): boolean {
    if (value.length === 0 || value.length > KEY_JSON_MAX_ENCODED_CHARACTERS) return false;
    return HEX_ENCODED_PATTERN.test(value) || BASE64_ENCODED_PATTERN.test(value);
}

function isWithinFileSizeLimit(input: string): boolean {
    const bytes = new TextEncoder().encode(input);
    try {
        return bytes.length <= KEY_JSON_MAX_FILE_BYTES;
    } finally {
        bytes.fill(0);
    }
}

function validateScryptHeader(encoded: string): void {
    let encrypted: Uint8Array | undefined;
    try {
        encrypted = encoded.startsWith('0x') ? hexToU8a(encoded) : base64Decode(encoded);
        scryptFromU8a(encrypted);
    } catch {
        logKeyJsonImportFailure('invalid_input');
        fail('invalid_input');
    } finally {
        encrypted?.fill(0);
    }
}

function parseEncryptedKeyJson(input: string, password: string): EncryptedKeyJson {
    if (input.length === 0 || !isWithinFileSizeLimit(input) || password.length === 0) {
        fail('invalid_input');
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(input);
    } catch {
        logKeyJsonImportFailure('invalid_input');
        fail('invalid_input');
    }

    if (!isRecord(parsed) || !isRecord(parsed.encoding)) fail('invalid_input');

    const { address, encoded, encoding } = parsed;
    if (
        typeof address !== 'string' ||
        typeof encoded !== 'string' ||
        typeof encoding.version !== 'string' ||
        !Array.isArray(encoding.content) ||
        !Array.isArray(encoding.type) ||
        encoding.version !== KEY_JSON_VERSION ||
        !isValidEncodedBlob(encoded)
    ) {
        fail('invalid_input');
    }

    if (encoding.content[0] !== KEY_JSON_CONTENT_PREFIX) fail('invalid_input');

    const curve = parseCurve(encoding.content[1]);
    if (
        !hasExactDescriptors(encoding.content, [KEY_JSON_CONTENT_PREFIX, curve]) ||
        !hasExactDescriptors(encoding.type, KEY_JSON_ENCODING)
    ) {
        fail('invalid_input');
    }
    validateScryptHeader(encoded);

    return {
        address,
        encoded,
        encoding: {
            content: encoding.content,
            type: encoding.type,
            version: encoding.version,
        },
    };
}

function decodeAddressPublicKey(address: string): Uint8Array {
    try {
        const publicKey = decodeAddress(address);
        if (publicKey.length !== PKCS8_PUBLIC_KEY_LENGTH) {
            publicKey.fill(0);
            fail('invalid_key');
        }
        return publicKey;
    } catch (error) {
        logKeyJsonImportFailure('invalid_key');
        if (error instanceof KeyJsonImportError) throw error;
        fail('invalid_key');
    }
}

function deriveSr25519PublicKey(secret: Uint8Array): Uint8Array {
    try {
        return getPublicKey(secret);
    } catch {
        logKeyJsonImportFailure('invalid_key');
        fail('invalid_key');
    }
}

function deriveEd25519PublicKey(seed: Uint8Array): Uint8Array {
    let pair: { publicKey: Uint8Array; secretKey: Uint8Array } | undefined;
    try {
        pair = ed25519PairFromSeed(seed);
        return Uint8Array.from(pair.publicKey);
    } catch {
        logKeyJsonImportFailure('invalid_key');
        fail('invalid_key');
    } finally {
        pair?.publicKey.fill(0);
        pair?.secretKey.fill(0);
    }
    return fail('invalid_key');
}

function decryptKeyJson(json: EncryptedKeyJson, password: string, decryptor: KeyJsonDecryptor): Uint8Array {
    try {
        return decryptor(json as Parameters<typeof jsonDecrypt>[0], password);
    } catch {
        logKeyJsonImportFailure('invalid_password');
        fail('invalid_password');
    }
}

/**
 * Decrypts and verifies a current PolkadotJS/Talisman single-account export.
 * The returned string is intentionally the existing software-account storage format.
 */
export function decodeKeyJson(
    input: string,
    password: string,
    decryptor: KeyJsonDecryptor = jsonDecrypt,
): DecodedKeyJson {
    let plaintext: Uint8Array | undefined;
    let importedSecret: Uint8Array | undefined;
    let embeddedPublicKey: Uint8Array | undefined;
    let addressPublicKey: Uint8Array | undefined;
    let derivedPublicKey: Uint8Array | undefined;

    try {
        const json = parseEncryptedKeyJson(input, password);
        const cryptoType = parseCurve(json.encoding.content[1]);
        plaintext = decryptKeyJson(json, password, decryptor);

        if (plaintext.length !== KEY_JSON_PLAINTEXT_LENGTH) fail('invalid_key');
        if (!u8aEq(plaintext.subarray(0, PKCS8_HEADER_LENGTH), PKCS8_HEADER)) fail('invalid_key');
        if (
            !u8aEq(
                plaintext.subarray(
                    PKCS8_HEADER_LENGTH + PKCS8_SECRET_LENGTH,
                    PKCS8_HEADER_LENGTH + PKCS8_SECRET_LENGTH + PKCS8_DIVIDER_LENGTH,
                ),
                PKCS8_DIVIDER,
            )
        ) {
            fail('invalid_key');
        }

        importedSecret = Uint8Array.from(
            plaintext.subarray(PKCS8_HEADER_LENGTH, PKCS8_HEADER_LENGTH + PKCS8_SECRET_LENGTH),
        );
        embeddedPublicKey = Uint8Array.from(plaintext.subarray(KEY_JSON_PLAINTEXT_LENGTH - PKCS8_PUBLIC_KEY_LENGTH));
        addressPublicKey = decodeAddressPublicKey(json.address);

        if (cryptoType === CRYPTO_TYPE.sr25519) {
            derivedPublicKey = deriveSr25519PublicKey(importedSecret);
        } else {
            const seed = importedSecret.subarray(0, PKCS8_PUBLIC_KEY_LENGTH);
            derivedPublicKey = deriveEd25519PublicKey(seed);
            if (!u8aEq(importedSecret.subarray(PKCS8_PUBLIC_KEY_LENGTH), derivedPublicKey)) fail('invalid_key');
        }

        if (!u8aEq(derivedPublicKey, embeddedPublicKey) || !u8aEq(derivedPublicKey, addressPublicKey)) {
            fail('invalid_key');
        }

        const secret =
            cryptoType === CRYPTO_TYPE.sr25519
                ? u8aToHex(importedSecret)
                : u8aToHex(importedSecret.subarray(0, PKCS8_PUBLIC_KEY_LENGTH));

        return { cryptoType, secret };
    } catch (error) {
        const mapped = error instanceof KeyJsonImportError ? error : new KeyJsonImportError('invalid_key');
        logKeyJsonImportFailure(mapped.category);
        throw mapped;
    } finally {
        plaintext?.fill(0);
        importedSecret?.fill(0);
        embeddedPublicKey?.fill(0);
        addressPublicKey?.fill(0);
        derivedPublicKey?.fill(0);
    }
}

export function isKeyJsonImportError(error: unknown): error is KeyJsonImportError {
    return error instanceof KeyJsonImportError;
}

export function keyJsonImportDuplicateError(): KeyJsonImportError {
    return new KeyJsonImportError('duplicate');
}
