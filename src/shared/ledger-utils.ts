/** Length of the hex key hint suffix. */
export const KEY_HINT_LENGTH = 8;

/**
 * Derive a short visual hint from a Ledger account public key.
 * NOT a unique device identifier -- same seed on different devices
 * produces the same hint. Used for display purposes only.
 */
export function computeKeyHint(publicKeyHex: string): string {
    const normalized = publicKeyHex.startsWith('0x') ? publicKeyHex.slice(2) : publicKeyHex;
    return normalized.slice(-KEY_HINT_LENGTH);
}

const LEDGER_PREFIX_RE = /^ledger\s+/i;

/** Strip redundant "Ledger " prefix from browser-reported productName. */
export function stripLedgerPrefix(deviceName: string): string {
    return deviceName.replace(LEDGER_PREFIX_RE, '');
}
