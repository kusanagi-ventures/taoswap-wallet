/**
 * Wraps a serialized unlock session with a WebAuthn PRF-derived AES-GCM key.
 */
import { fromBase64, toBase64 } from '../shared/base64';
import { debug, errDetail } from '../shared/logger';
import type { SerializedUnlockSession } from './crypto';

const AES_GCM_IV_LENGTH = 12;

function asBufferSource(data: Uint8Array): ArrayBuffer {
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

export async function wrapSession(
    session: SerializedUnlockSession,
    prfOutput: Uint8Array,
): Promise<{ encrypted: string; iv: string }> {
    const key = await crypto.subtle.importKey(
        'raw',
        asBufferSource(prfOutput),
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt'],
    );

    const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_LENGTH));
    const plaintext = new TextEncoder().encode(JSON.stringify(session));

    const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: asBufferSource(iv) },
        key,
        asBufferSource(plaintext),
    );

    return {
        encrypted: toBase64(new Uint8Array(ciphertext)),
        iv: toBase64(iv),
    };
}

export async function unwrapSession(
    encrypted: string,
    iv: string,
    prfOutput: Uint8Array,
): Promise<SerializedUnlockSession> {
    const key = await crypto.subtle.importKey(
        'raw',
        asBufferSource(prfOutput),
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt'],
    );

    let plaintext: ArrayBuffer;
    try {
        plaintext = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: asBufferSource(fromBase64(iv)) },
            key,
            asBufferSource(fromBase64(encrypted)),
        );
    } catch (err) {
        debug('[passkey-session]', 'passkey decrypt failed', errDetail(err));
        throw new Error('Passkey data is outdated. Please unlock with your password and re-enable passkey.');
    }

    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as SerializedUnlockSession;

    if (typeof parsed.key !== 'string' || typeof parsed.salt !== 'string' || typeof parsed.iterations !== 'number') {
        throw new Error('Corrupted passkey session data.');
    }

    return parsed;
}
