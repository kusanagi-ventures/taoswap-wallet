/** Small helpers: ids, time, origins, SS58, and TAO↔rao string math. */

import { getSs58AddressInfo, type SS58String } from '@polkadot-api/substrate-bindings';
import type { PureProxyMeta } from './types';
import { debug, errDetail } from './logger';

/** Random id with optional prefix (used for correlation ids). */
export function createId(prefix = 'id'): string {
    const random = crypto.getRandomValues(new Uint8Array(12));
    const hex = Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${prefix}_${hex}`;
}

/** Current time as ISO-8601 (vault metadata). */
export function nowIso(): string {
    return new Date().toISOString();
}

/** Normalizes a URL string to `origin` or empty if unsupported. */
export function normalizeOrigin(origin: string): string {
    try {
        const parsed = new URL(origin);
        if (!['http:', 'https:', 'ws:', 'wss:'].includes(parsed.protocol)) return '';
        return parsed.origin;
    } catch (err) {
        debug('[utils]', 'parse origin URL failed', errDetail(err));
        return '';
    }
}

/** True if `value` is `0x` + hex (used for chain fields). */
export function isHexString(value: string): boolean {
    return /^0x[0-9a-fA-F]+$/.test(value);
}

/** True if `value` is a valid 32-byte hex seed (0x + 64 hex chars). */
export function isHexSeed(value: string): boolean {
    return /^0x[0-9a-fA-F]{64}$/.test(value);
}

/** True if `value` is `0x` + 128 hex chars (64 bytes), expanded sr25519 secret key encoding. */
export function isHexSr25519SecretKey(value: string): boolean {
    return /^0x[0-9a-fA-F]{128}$/.test(value);
}

/** True for supported software-account hex secrets: 32-byte seed or 64-byte expanded secret. */
export function isHexSoftwareSecretInput(value: string): boolean {
    return isHexSeed(value) || isHexSr25519SecretKey(value);
}

/** True if `value` looks like a hex seed attempt (has 0x prefix or is 64 hex chars without prefix). */
export function isHexLike(value: string): boolean {
    return value.startsWith('0x') || /^[0-9a-fA-F]{64}$/.test(value);
}

const SS58_REGEX = /^5[1-9A-HJ-NP-Za-km-z]{47}$/;

/** Whether `address` names an account under Bittensor's prefix, its checksum included. */
export function isValidSS58Address(address: string): boolean {
    const trimmed = address.trim();
    return SS58_REGEX.test(trimmed) && getSs58AddressInfo(trimmed as SS58String).isValid;
}

/**
 * String-based TAO → rao conversion. Avoids floating-point precision loss.
 * Accepts up to 9 decimal places (1 rao = 0.000000001 TAO).
 */
export function taoStringToRao(input: string): bigint {
    const trimmed = input.trim();
    if (!trimmed || !/^(\d+\.?\d{0,9}|\.\d{1,9})$/.test(trimmed)) {
        throw new Error('Invalid TAO amount. Use a positive number with up to 9 decimal places.');
    }
    const [whole, frac = ''] = trimmed.split('.');
    const result = BigInt(whole + frac.padEnd(9, '0'));
    if (result <= 0n) throw new Error('Amount must be greater than zero.');
    return result;
}

/**
 * rao → TAO display string. For UI display only; never use for calculations.
 */
export function raoToTaoString(rao: bigint): string {
    const negative = rao < 0n;
    const abs = negative ? -rao : rao;
    const whole = abs / 1_000_000_000n;
    const frac = abs % 1_000_000_000n;
    const fracStr = frac.toString().padStart(9, '0').replace(/0+$/, '');
    const formatted = fracStr ? `${whole}.${fracStr}` : `${whole}`;
    return negative ? `-${formatted}` : formatted;
}

/** Promise delay (tests and backoff). */
export function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Coerce chain / stored extrinsic index to a non-negative integer (decimal). */
function extrinsicIndexCoerce(value: unknown): number {
    if (value === null || value === undefined) return 0;
    if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
    if (typeof value === 'bigint') return Number(value);
    const s = String(value).trim();
    if (/^0x[0-9a-f]+$/i.test(s)) {
        try {
            return Number(BigInt(s));
        } catch (err) {
            debug('[utils]', 'BigInt conversion failed', errDetail(err));
            return 0;
        }
    }
    const n = Number(s);
    return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/** Display extrinsic index as decimal (handles hex strings from legacy event data). */
export function formatExtrinsicIndexDecimal(value: unknown): string {
    return String(extrinsicIndexCoerce(value));
}

/** Parse extrinsic index from event phase when present. */
export function parseExtrinsicIndexFromEventValue(value: unknown): number | undefined {
    if (value === null || value === undefined) return undefined;
    return extrinsicIndexCoerce(value);
}

/** Serialize pure proxy metadata into a copy-friendly JSON string. */
export function formatPureProxyMetaForExport(meta: PureProxyMeta, address: string): string {
    return JSON.stringify(
        {
            address,
            spawner: meta.spawner,
            proxyType: meta.proxyType,
            spawnerIndex: meta.spawnerIndex,
            creationHeight: meta.creationHeight,
            creationExtrinsicIndex: extrinsicIndexCoerce(meta.creationExtrinsicIndex),
        },
        null,
        2,
    );
}

export function truncateMiddle(str: string, headLen = 6, tailLen = 6): string {
    if (!str || str.length <= headLen + tailLen + 3) return str;
    return `${str.slice(0, headLen)}...${str.slice(-tailLen)}`;
}

export const TRUNCATE = {
    DEFAULT: [8, 6] as const,
    WIDE: [10, 8] as const,
    DEBUG: [12, 8] as const,
} as const;

/** Convert a hex-encoded or numeric chain value to its decimal string representation. */
export function hexToDecimal(value: string | number): string {
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string' && value.startsWith('0x')) return String(Number(value));
    return String(value);
}

/**
 * True if the Substrate era encoding represents an immortal (non-expiring) transaction. The runtime and every signer read
 * one off a first byte of zero, whatever follows it.
 */
export function isImmortalEra(era: string): boolean {
    const raw = era.startsWith('0x') ? era.slice(2) : era;
    return raw.length < 4 || raw.startsWith('00');
}

/** ISO 4217 currency code → English display name via Intl API. */
const currencyDisplayNames = (() => {
    try {
        return new Intl.DisplayNames(['en'], { type: 'currency' });
    } catch (err) {
        debug('[utils]', 'Intl.DisplayNames init failed', errDetail(err));
        return null;
    }
})();

export function getCurrencyDisplayName(code: string): string {
    try {
        return currencyDisplayNames?.of(code.toUpperCase()) ?? code.toUpperCase();
    } catch (err) {
        debug('[utils]', 'get currency display name failed', errDetail(err));
        return code.toUpperCase();
    }
}
