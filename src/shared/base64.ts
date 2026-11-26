/** Base64 helpers for extension contexts that may or may not have Node `Buffer`. */

function hasBuffer(): boolean {
    return typeof globalThis.Buffer !== 'undefined';
}

/** Encodes bytes to standard base64 (uses Buffer when available). */
export function toBase64(bytes: Uint8Array): string {
    if (hasBuffer()) {
        return globalThis.Buffer.from(bytes).toString('base64');
    }

    let binary = '';
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary);
}

/** Decodes base64 to a byte array (uses Buffer when available). */
export function fromBase64(value: string): Uint8Array {
    if (hasBuffer()) {
        return new Uint8Array(globalThis.Buffer.from(value, 'base64'));
    }

    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }

    return bytes;
}
