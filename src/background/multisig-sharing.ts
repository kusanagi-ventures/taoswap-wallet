/**
 * Service worker module: multisig sharing.
 */
import type { PendingAnnouncement, PureProxyMeta } from '../shared/types';
import { debug, errDetail } from '../shared/logger';
import { MULTISIG_SETUP_QR_FORMAT, MULTISIG_SETUP_QR_VERSION } from '../shared/constants';

export interface MultisigSharePayload {
    version: 1;
    genesisHash?: string;
    networkName?: string;
    signatories: string[];
    threshold: number;
    label?: string;
    linkedPureProxies?: Array<{
        address: string;
        label?: string;
        meta: PureProxyMeta;
        proxyType: string;
        delay: number;
    }>;
    pendingCallData?: Record<string, string>;
    pendingAnnouncements?: Record<string, PendingAnnouncement[]>;
}

export type DecryptedMultisigSetup = MultisigSharePayload & { multisigAddress: string };

const SCHEME = 'taomsig';
const VERSION = 1;
export const PREFIX = `${SCHEME}:v${VERSION}:`;
const KDF_SALT_LENGTH = 16;
const AES_GCM_IV_LENGTH = 12;
const ITERATIONS = 600000;
export const MIN_PASSPHRASE_LENGTH = 8;

/**
 * The message a shared setup travels in over QR codes (docs/technical/qr-transfer.md): compact
 * JSON naming its format, with the encrypted `taomsig:v1:` string as Copy gives it.
 */
export function multisigSetupQrMessage(encryptedSetup: string): string {
    if (!encryptedSetup.startsWith(PREFIX)) throw new Error('Not a multisig setup.');
    return JSON.stringify({
        format: MULTISIG_SETUP_QR_FORMAT,
        version: MULTISIG_SETUP_QR_VERSION,
        setup: encryptedSetup,
    });
}

async function deriveKey(multisigAddress: string, passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
    const password = `${multisigAddress}:${passphrase}`;
    const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
        'deriveKey',
    ]);
    return crypto.subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt: salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer,
            iterations: ITERATIONS,
            hash: 'SHA-256',
        },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
    );
}

function toBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
}

function fromBase64(str: string): Uint8Array {
    const binary = atob(str);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

export async function encryptMultisigSetup(
    multisigAddress: string,
    payload: MultisigSharePayload,
    passphrase: string,
): Promise<string> {
    const salt = crypto.getRandomValues(new Uint8Array(KDF_SALT_LENGTH));
    const key = await deriveKey(multisigAddress, passphrase, salt);
    const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_LENGTH));
    const plaintext = new TextEncoder().encode(JSON.stringify(payload));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

    const combined = new Uint8Array(salt.length + iv.length + new Uint8Array(ciphertext).length);
    combined.set(salt);
    combined.set(iv, salt.length);
    combined.set(new Uint8Array(ciphertext), salt.length + iv.length);

    return PREFIX + multisigAddress + ':' + toBase64(combined.buffer);
}

export async function decryptMultisigSetup(
    encryptedString: string,
    passphrase: string,
): Promise<DecryptedMultisigSetup> {
    if (!encryptedString.startsWith(PREFIX)) {
        throw new Error(`Invalid format: missing ${PREFIX} prefix.`);
    }
    const afterPrefix = encryptedString.slice(PREFIX.length);
    const colonIdx = afterPrefix.indexOf(':');
    if (colonIdx < 1) {
        throw new Error('Invalid format: missing multisig address segment.');
    }

    const multisigAddress = afterPrefix.slice(0, colonIdx);
    const b64 = afterPrefix.slice(colonIdx + 1);

    const combined = fromBase64(b64);
    const minLength = KDF_SALT_LENGTH + AES_GCM_IV_LENGTH + 1;
    if (combined.length < minLength) {
        throw new Error('Invalid format: data too short.');
    }

    const salt = combined.slice(0, KDF_SALT_LENGTH);
    const iv = combined.slice(KDF_SALT_LENGTH, KDF_SALT_LENGTH + AES_GCM_IV_LENGTH);
    const ciphertext = combined.slice(KDF_SALT_LENGTH + AES_GCM_IV_LENGTH);

    const key = await deriveKey(multisigAddress, passphrase, salt);
    let plaintext: ArrayBuffer;
    try {
        plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    } catch (err) {
        debug('[multisig-sharing]', 'decrypt share payload failed', errDetail(err));
        throw new Error('Decryption failed. Make sure you entered the correct passphrase.');
    }

    const json = new TextDecoder().decode(plaintext);
    const payload = assertSharePayload(JSON.parse(json));
    return { ...payload, multisigAddress };
}

type Check = (value: unknown) => boolean;
const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
const isText: Check = (value) => typeof value === 'string';
const isListOf =
    (check: Check): Check =>
    (value) =>
        Array.isArray(value) && value.every(check);
const isMapOf =
    (check: Check): Check =>
    (value) =>
        isRecord(value) && Object.values(value).every(check);

/** What a field that may be left out is, when it is there. */
const OPTIONAL_FIELDS: Record<string, Check> = {
    genesisHash: (value) => value === '' || /^0x[\da-f]{64}$/.test(String(value)),
    networkName: isText,
    label: isText,
    linkedPureProxies: isListOf(
        (pure) => isRecord(pure) && isText(pure.address) && isRecord(pure.meta) && isText(pure.label ?? ''),
    ),
    pendingCallData: isMapOf(isText),
    pendingAnnouncements: isMapOf(isListOf((ann) => isRecord(ann) && isText(ann.callHash) && isText(ann.callDataHex))),
};

function assertSharePayload(parsed: unknown): MultisigSharePayload {
    if (!isRecord(parsed)) throw new Error('Invalid share data.');
    const { version, signatories, threshold } = parsed;
    if (version !== 1) throw new Error(`Unsupported payload version: ${version}`);
    if (!Array.isArray(signatories) || signatories.length === 0 || !signatories.every(isText))
        throw new Error('Invalid share data: missing signatories.');
    if (!Number.isSafeInteger(threshold) || (threshold as number) < 1)
        throw new Error('Invalid share data: invalid threshold.');
    for (const [field, isValid] of Object.entries(OPTIONAL_FIELDS)) {
        if (parsed[field] != null && !isValid(parsed[field])) throw new Error(`Invalid share data: invalid ${field}.`);
    }
    return parsed as unknown as MultisigSharePayload;
}
