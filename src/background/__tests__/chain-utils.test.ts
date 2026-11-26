/**
 * Unit tests for chain-utils (src/background/__tests__/chain-utils.test.ts).
 */
import { describe, expect, it } from 'vitest';
import {
    decodeScaleCompact,
    encodeScaleCompact,
    hexToBytes,
    readU64LE,
    decodeProxyProxyCall,
    multisigEntriesPrefix,
    proxyProxiesKey,
    proxyProxiesPrefix,
    extractRealPubKeyFromProxiesStorageKey,
    extractCallHashFromKey,
} from '../chain-utils';

// ── hexToBytes ──

describe('hexToBytes', () => {
    it('decodes hex with 0x prefix', () => {
        expect(hexToBytes('0xff00ab')).toEqual(new Uint8Array([0xff, 0x00, 0xab]));
    });

    it('decodes hex without prefix', () => {
        expect(hexToBytes('ff00ab')).toEqual(new Uint8Array([0xff, 0x00, 0xab]));
    });

    it('returns empty array for empty input', () => {
        expect(hexToBytes('0x')).toEqual(new Uint8Array([]));
        expect(hexToBytes('')).toEqual(new Uint8Array([]));
    });

    it('throws on odd-length hex', () => {
        expect(() => hexToBytes('0x123')).toThrow('odd-length');
        expect(() => hexToBytes('abc')).toThrow('odd-length');
    });

    it('throws on invalid hex characters', () => {
        expect(() => hexToBytes('0xgg')).toThrow('invalid hex');
        expect(() => hexToBytes('xyz0')).toThrow('invalid hex');
    });
});

// ── readU64LE ──

describe('readU64LE', () => {
    it('reads zero', () => {
        expect(readU64LE(new Uint8Array(8), 0)).toBe(0n);
    });

    it('reads known on-chain value (SubnetTAO for Root)', () => {
        const bytes = hexToBytes('9c9b9c9112e11200');
        expect(readU64LE(bytes, 0)).toBe(5314019449412508n);
    });

    it('reads at non-zero offset', () => {
        const bytes = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
        expect(readU64LE(bytes, 8)).toBe(1n);
    });

    it('reads max u64', () => {
        const bytes = new Uint8Array(8).fill(0xff);
        expect(readU64LE(bytes, 0)).toBe(18446744073709551615n);
    });

    it('throws on out-of-bounds offset', () => {
        const bytes = new Uint8Array(4);
        expect(() => readU64LE(bytes, 0)).toThrow('need 8 bytes');
    });
});

// ── decodeScaleCompact ──

describe('decodeScaleCompact', () => {
    it('mode 0: single-byte (0–63)', () => {
        // value=0 → byte=0x00
        expect(decodeScaleCompact(new Uint8Array([0x00]), 0)).toEqual([0n, 1]);
        // value=1 → byte=0x04
        expect(decodeScaleCompact(new Uint8Array([0x04]), 0)).toEqual([1n, 1]);
        // value=42 → byte=0xa8
        expect(decodeScaleCompact(new Uint8Array([0xa8]), 0)).toEqual([42n, 1]);
        // value=63 → byte=0xfc
        expect(decodeScaleCompact(new Uint8Array([0xfc]), 0)).toEqual([63n, 1]);
    });

    it('mode 1: two-byte (64–16383)', () => {
        // value=64 → 0x0101
        expect(decodeScaleCompact(new Uint8Array([0x01, 0x01]), 0)).toEqual([64n, 2]);
        // value=16383 → 0xfdff
        expect(decodeScaleCompact(new Uint8Array([0xfd, 0xff]), 0)).toEqual([16383n, 2]);
    });

    it('mode 2: four-byte (16384–1073741823)', () => {
        // value=16384 → 0x02000100
        expect(decodeScaleCompact(new Uint8Array([0x02, 0x00, 0x01, 0x00]), 0)).toEqual([16384n, 4]);
        // value=1073741823 → 0xfeffffff
        expect(decodeScaleCompact(new Uint8Array([0xfe, 0xff, 0xff, 0xff]), 0)).toEqual([1073741823n, 4]);
    });

    it('mode 3: big-integer (>1073741823)', () => {
        // value=1073741824 = 0x40000000, needs 4 LE bytes
        // first byte: ((4-4) << 2) | 3 = 0x03
        // followed by 0x00, 0x00, 0x00, 0x40
        expect(decodeScaleCompact(new Uint8Array([0x03, 0x00, 0x00, 0x00, 0x40]), 0)).toEqual([1073741824n, 5]);
    });

    it('mode 3: stake value from real chain data (57816438)', () => {
        // From the 1-entry test: stake bytes = dad5c80d
        // mode 2: 0xda & 3 = 2, value = (0xda | 0xd5<<8 | 0xc8<<16 | 0x0d<<24) >>> 2
        const bytes = hexToBytes('dad5c80d');
        const [val, sz] = decodeScaleCompact(bytes, 0);
        expect(sz).toBe(4);
        expect(val).toBe(BigInt((0xda | (0xd5 << 8) | (0xc8 << 16) | ((0x0d << 24) >>> 0)) >>> 2));
    });

    it('respects offset parameter', () => {
        const bytes = new Uint8Array([0xff, 0xff, 0x04, 0xff]);
        expect(decodeScaleCompact(bytes, 2)).toEqual([1n, 1]);
    });
});

// ── decodeProxyProxyCall ──

describe('decodeProxyProxyCall', () => {
    it('returns null for non-proxy calls', () => {
        // balances.transfer: 0x05 0x00 0x00 + 32-byte recipient + compact amount
        const transferHex = '0x050000' + '00'.repeat(32) + '04';
        expect(decodeProxyProxyCall(transferHex, 0x10)).toBeNull();
    });

    it('returns null for malformed data', () => {
        expect(decodeProxyProxyCall('0x10', 0x10)).toBeNull();
    });
});

// ── encodeScaleCompact ──

describe('encodeScaleCompact', () => {
    it('encodes mode-0 (single byte, value < 64)', () => {
        expect(encodeScaleCompact(0)).toEqual(new Uint8Array([0x00]));
        expect(encodeScaleCompact(1)).toEqual(new Uint8Array([0x04]));
        expect(encodeScaleCompact(63)).toEqual(new Uint8Array([0xfc]));
    });

    it('encodes mode-1 (two bytes, value 64..16383)', () => {
        expect(encodeScaleCompact(64)).toEqual(new Uint8Array([0x01, 0x01]));
    });

    it('throws on negative values', () => {
        expect(() => encodeScaleCompact(-1)).toThrow('negative');
    });

    it('roundtrips with decodeScaleCompact', () => {
        for (const n of [0, 1, 63, 64, 16383, 16384]) {
            const encoded = encodeScaleCompact(n);
            const [decoded] = decodeScaleCompact(encoded, 0);
            expect(Number(decoded)).toBe(n);
        }
    });
});

// ── Storage key builders ──

describe('storage key builders', () => {
    const pubKey = new Uint8Array(32).fill(0xab);

    it('multisigEntriesPrefix has correct length and is deterministic', () => {
        const prefix = multisigEntriesPrefix(pubKey);
        expect(prefix.startsWith('0x')).toBe(true);
        // twox128(Multisig) + twox128(Multisigs) + twox64Concat(pubKey) = 16+16+8+32 = 72 bytes = 144 hex + '0x' = 146
        expect(prefix.length).toBe(146);
        expect(multisigEntriesPrefix(pubKey)).toBe(prefix);
    });

    it('proxyProxiesKey has correct length', () => {
        const key = proxyProxiesKey(pubKey);
        expect(key.startsWith('0x')).toBe(true);
        // twox128(Proxy) + twox128(Proxies) + twox64Concat(pubKey) = 16+16+8+32 = 72 bytes = 144 hex + '0x'
        expect(key.length).toBe(146);
    });

    it('proxyProxiesPrefix is a prefix of proxyProxiesKey', () => {
        const prefix = proxyProxiesPrefix();
        const key = proxyProxiesKey(pubKey);
        expect(key.startsWith(prefix)).toBe(true);
        expect(prefix.length).toBe(66);
    });

    it('extractRealPubKeyFromProxiesStorageKey round-trips account id from proxyProxiesKey', () => {
        const key = proxyProxiesKey(pubKey);
        expect(extractRealPubKeyFromProxiesStorageKey(key)).toEqual(pubKey);
    });

    it('different pubkeys produce different keys', () => {
        const other = new Uint8Array(32).fill(0x01);
        expect(proxyProxiesKey(pubKey)).not.toBe(proxyProxiesKey(other));
    });
});

// ── extractCallHashFromKey ──

describe('extractCallHashFromKey', () => {
    it('extracts last 32 bytes as 0x-prefixed hex', () => {
        const callHash = 'cc'.repeat(32);
        const prefix = 'aa'.repeat(56);
        const result = extractCallHashFromKey('0x' + prefix + callHash);
        expect(result).toBe('0x' + callHash);
    });

    it('throws on too-short key', () => {
        expect(() => extractCallHashFromKey('0xaabb')).toThrow('key too short');
    });
});
