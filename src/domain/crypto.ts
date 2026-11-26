import { assertAccountRecovery } from './subtensor-crypto/recovery';
/**
 * Password-based vault encryption (PBKDF2 + AES-GCM) and unlock session material.
 */
import { fromBase64, toBase64 } from '../shared/base64';
import { debug, errDetail } from '../shared/logger';
import { TRANSFER_CODE_DIGITS } from '../shared/constants';
import type { AccountTransferPlaintext, EncryptedVault, VaultPlaintext } from '../shared/types';
import { nowIso } from '../shared/utils';

const PBKDF2_ITERATIONS = 600_000;
const PBKDF2_HASH = 'SHA-256';
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
/** The largest multiple of ten a byte holds: bytes from here up are dropped so no digit is likelier. */
const DIGIT_BYTE_LIMIT = 250;

/** What the vault cipher seals: the vault itself, or one account carried to the mobile app. */
type SealedPlaintext = VaultPlaintext | AccountTransferPlaintext;
const MIN_ITERATIONS = 10_000;
const MAX_ITERATIONS = 1_000_000;

/** Live WebCrypto key + params while the vault is unlocked. */
export interface VaultUnlockSession {
    key: CryptoKey;
    salt: Uint8Array;
    iterations: number;
}

/** JSON-serializable session for passkey wrapping. */
export interface SerializedUnlockSession {
    key: string;
    salt: string;
    iterations: number;
}

function assertPassword(password: string): void {
    if (!password || password.length < 8) {
        throw new Error('Password must be at least 8 characters long.');
    }
}

export interface PasswordRequirements {
    minLength: boolean;
    hasUppercase: boolean;
    hasDigit: boolean;
    hasSpecial: boolean;
}

/** Result of password strength validation. */
export interface PasswordStrengthResult {
    valid: boolean;
    error: string | null;
    requirements: PasswordRequirements;
}

export function validateNewPasswordStrength(password: string): PasswordStrengthResult {
    const requirements: PasswordRequirements = {
        minLength: password.length >= 8,
        hasUppercase: /[A-Z]/.test(password),
        hasDigit: /\d/.test(password),
        hasSpecial: /[^a-zA-Z0-9]/.test(password),
    };
    const valid =
        requirements.minLength && requirements.hasUppercase && requirements.hasDigit && requirements.hasSpecial;
    let error: string | null = null;
    if (!valid) {
        if (!requirements.minLength) error = 'Password must be at least 8 characters.';
        else if (!requirements.hasUppercase) error = 'Add at least one uppercase letter.';
        else if (!requirements.hasDigit) error = 'Add at least one number.';
        else error = 'Add at least one special character.';
    }
    return { valid, error, requirements };
}

export function assertNewPassword(password: string): void {
    const result = validateNewPasswordStrength(password);
    if (!result.valid) {
        throw new Error(result.error!);
    }
}

function encodeUtf8(value: string): Uint8Array {
    return new TextEncoder().encode(value);
}

function decodeUtf8(bytes: Uint8Array): string {
    return new TextDecoder().decode(bytes);
}

function randomBytes(length: number): Uint8Array {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return bytes;
}

function asBufferSource(value: Uint8Array): BufferSource {
    return value as unknown as BufferSource;
}

async function importPasswordKey(password: string): Promise<CryptoKey> {
    return crypto.subtle.importKey('raw', asBufferSource(encodeUtf8(password)), 'PBKDF2', false, ['deriveKey']);
}

async function deriveAesKey(
    password: string,
    salt: Uint8Array,
    iterations: number,
    extractable = false,
): Promise<CryptoKey> {
    if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
        throw new Error(`PBKDF2 iteration count out of safe range (${MIN_ITERATIONS}–${MAX_ITERATIONS}).`);
    }
    const passwordKey = await importPasswordKey(password);

    return crypto.subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt: asBufferSource(salt),
            iterations,
            hash: PBKDF2_HASH,
        },
        passwordKey,
        {
            name: 'AES-GCM',
            length: 256,
        },
        extractable,
        ['encrypt', 'decrypt'],
    );
}

async function encryptWithSession(
    plaintext: SealedPlaintext,
    session: VaultUnlockSession,
    existing?: EncryptedVault,
): Promise<EncryptedVault> {
    const iv = randomBytes(IV_LENGTH);
    const payloadBytes = encodeUtf8(JSON.stringify(plaintext));
    const ciphertextBuffer = await crypto.subtle.encrypt(
        {
            name: 'AES-GCM',
            iv: asBufferSource(iv),
        },
        session.key,
        asBufferSource(payloadBytes),
    );

    const now = nowIso();

    return {
        version: 1,
        updatedAt: now,
        kdf: {
            algorithm: 'PBKDF2',
            hash: 'SHA-256',
            iterations: session.iterations,
            salt: toBase64(session.salt),
        },
        cipher: {
            algorithm: 'AES-GCM',
            iv: toBase64(iv),
        },
        ciphertext: toBase64(new Uint8Array(ciphertextBuffer)),
    };
}

async function decryptWithSession(encrypted: EncryptedVault, session: VaultUnlockSession): Promise<VaultPlaintext> {
    const iv = fromBase64(encrypted.cipher.iv);
    const ciphertext = fromBase64(encrypted.ciphertext);

    let cleartextBuffer: ArrayBuffer;
    try {
        cleartextBuffer = await crypto.subtle.decrypt(
            {
                name: 'AES-GCM',
                iv: asBufferSource(iv),
            },
            session.key,
            asBufferSource(ciphertext),
        );
    } catch (err) {
        debug('[crypto]', 'vault decrypt failed', errDetail(err));
        throw Object.assign(new Error('Invalid password.'), { isAuthError: true });
    }

    const decoded = decodeUtf8(new Uint8Array(cleartextBuffer));
    return assertVaultPlaintext(JSON.parse(decoded));
}

function assertVaultPlaintext(parsed: unknown): VaultPlaintext {
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid vault data after decryption.');
    const v = parsed as Record<string, unknown>;
    if (v.version !== 1 && v.version !== 2) throw new Error('Unsupported vault version.');
    if (typeof v.updatedAt !== 'string') throw new Error('Invalid vault data: missing updatedAt.');
    if (!Array.isArray(v.accounts)) throw new Error('Invalid vault data: missing accounts array.');
    if (typeof v.settings !== 'object' || v.settings === null) throw new Error('Invalid vault data: missing settings.');
    for (const account of (parsed as VaultPlaintext).accounts) assertAccountRecovery(account, v.version);
    return parsed as VaultPlaintext;
}

export async function createUnlockSession(
    password: string,
    encryptedVault: EncryptedVault,
): Promise<VaultUnlockSession> {
    const salt = fromBase64(encryptedVault.kdf.salt);
    const iterations = encryptedVault.kdf.iterations;
    // Must be exportable so the session can survive MV3 SW hibernation
    // via chrome.storage.session, then be cleared by TTL or browser close.
    const key = await deriveAesKey(password, salt, iterations, true);

    return {
        key,
        salt,
        iterations,
    };
}

export async function serializeUnlockSession(session: VaultUnlockSession): Promise<SerializedUnlockSession> {
    const exportedKey = new Uint8Array(await crypto.subtle.exportKey('raw', session.key));
    const result: SerializedUnlockSession = {
        key: toBase64(exportedKey),
        salt: toBase64(session.salt),
        iterations: session.iterations,
    };
    exportedKey.fill(0);
    return result;
}

export async function deserializeUnlockSession(serialized: SerializedUnlockSession): Promise<VaultUnlockSession> {
    const keyBytes = fromBase64(serialized.key);
    const key = await crypto.subtle.importKey('raw', asBufferSource(keyBytes), { name: 'AES-GCM', length: 256 }, true, [
        'encrypt',
        'decrypt',
    ]);
    keyBytes.fill(0);
    return {
        key,
        salt: fromBase64(serialized.salt),
        iterations: serialized.iterations,
    };
}

export function needsIterationUpgrade(session: VaultUnlockSession): boolean {
    return session.iterations < PBKDF2_ITERATIONS;
}

export async function upgradeSessionIterations(
    password: string,
    vault: VaultPlaintext,
    existing: EncryptedVault,
): Promise<{ encryptedVault: EncryptedVault; session: VaultUnlockSession }> {
    const salt = randomBytes(SALT_LENGTH);
    const key = await deriveAesKey(password, salt, PBKDF2_ITERATIONS, true);
    const session: VaultUnlockSession = { key, salt, iterations: PBKDF2_ITERATIONS };
    const encryptedVault = await encryptWithSession(vault, session, existing);
    return { encryptedVault, session };
}

export async function encryptVaultWithSession(
    plaintext: VaultPlaintext,
    session: VaultUnlockSession,
    existing?: EncryptedVault,
): Promise<EncryptedVault> {
    return encryptWithSession(plaintext, session, existing);
}

export async function decryptVaultWithSession(
    encrypted: EncryptedVault,
    session: VaultUnlockSession,
): Promise<VaultPlaintext> {
    return decryptWithSession(encrypted, session);
}

/** A one-time confirmation code of uniformly random digits (`TRANSFER_CODE_DIGITS` long). */
export function generateTransferCode(): string {
    let code = '';
    while (code.length < TRANSFER_CODE_DIGITS) {
        for (const byte of randomBytes(TRANSFER_CODE_DIGITS)) {
            if (byte < DIGIT_BYTE_LIMIT && code.length < TRANSFER_CODE_DIGITS) code += String(byte % 10);
        }
    }
    return code;
}

export async function encryptVault(
    plaintext: SealedPlaintext,
    password: string,
    existing?: EncryptedVault,
): Promise<EncryptedVault> {
    assertPassword(password);

    const salt = existing ? fromBase64(existing.kdf.salt) : randomBytes(SALT_LENGTH);
    const iterations = existing?.kdf.iterations ?? PBKDF2_ITERATIONS;
    const key = await deriveAesKey(password, salt, iterations);

    return encryptWithSession(
        plaintext,
        {
            key,
            salt,
            iterations,
        },
        existing,
    );
}

export async function decryptVault(encrypted: EncryptedVault, password: string): Promise<VaultPlaintext> {
    const session = await createUnlockSession(password, encrypted);
    return decryptWithSession(encrypted, session);
}
