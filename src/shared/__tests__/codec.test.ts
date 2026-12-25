import { describe, it, expect } from 'vitest';
import { hexToU8a, stringToHex, stringToU8a, u8aToHex, u8aWrapBytes } from '@polkadot/util';
import {
    canPlaceLimitOrder,
    toBytes,
    decodeHex,
    decodeCompactU8Array,
    parseMultiSignature,
    signableMessageBytes,
    toBigIntSafeObject,
} from '../codec';

describe('toBytes', () => {
    it('converts Uint8Array as-is', () => {
        const input = new Uint8Array([3, 0, 0, 0]);
        expect(toBytes(input)).toEqual(input);
    });

    it('converts number array to Uint8Array', () => {
        expect(toBytes([3, 0, 0, 0])).toEqual(new Uint8Array([3, 0, 0, 0]));
    });

    it('converts PAPI byte-object to Uint8Array', () => {
        expect(toBytes({ 0: 3, 1: 0, 2: 0, 3: 0 })).toEqual(new Uint8Array([3, 0, 0, 0]));
    });

    it('converts PAPI hex string (SizedBytes output) to Uint8Array', () => {
        expect(toBytes('0x03000000')).toEqual(new Uint8Array([3, 0, 0, 0]));
    });

    it('converts single-byte PAPI hex string', () => {
        expect(toBytes('0x07')).toEqual(new Uint8Array([7]));
    });

    it('returns null for non-hex string', () => {
        expect(toBytes('not-hex')).toBeNull();
    });

    it('returns null for bare "0x"', () => {
        expect(toBytes('0x')).toBeNull();
    });

    it('returns null for odd-length hex string', () => {
        expect(toBytes('0x030')).toBeNull();
    });

    it('returns null for null/undefined', () => {
        expect(toBytes(null)).toBeNull();
        expect(toBytes(undefined)).toBeNull();
    });

    it('returns null for empty array', () => {
        expect(toBytes([])).toBeNull();
    });

    it('returns null for empty object', () => {
        expect(toBytes({})).toBeNull();
    });
});

describe('decodeHex', () => {
    it('decodes a valid hex string to UTF-8', () => {
        expect(decodeHex('0x46616c636f6e')).toBe('Falcon');
    });

    it('decodes hex with special characters', () => {
        expect(decodeHex('0x46616c636f6e20285629')).toBe('Falcon (V)');
    });

    it('returns empty string for "0x" (length < 4)', () => {
        expect(decodeHex('0x')).toBe('');
    });

    it('returns empty string for empty string input', () => {
        expect(decodeHex('')).toBe('');
    });

    it('returns empty string for non-string input', () => {
        expect(decodeHex(null)).toBe('');
        expect(decodeHex(undefined)).toBe('');
        expect(decodeHex(123)).toBe('');
    });

    it('returns empty string for string not starting with 0x', () => {
        expect(decodeHex('PlainText')).toBe('');
    });

    it('decodes single-byte hex', () => {
        expect(decodeHex('0x41')).toBe('A');
    });

    it('decodes multi-byte UTF-8 (e.g. emoji would be truncated but ASCII works)', () => {
        expect(decodeHex('0x4d5556')).toBe('MUV');
    });

    it('trims leading and trailing whitespace', () => {
        // " Falcon " = 0x2046616c636f6e20
        expect(decodeHex('0x2046616c636f6e20')).toBe('Falcon');
    });

    it('decodes Uint8Array to UTF-8', () => {
        expect(decodeHex(new Uint8Array([70, 97, 108, 99, 111, 110]))).toBe('Falcon');
    });

    it('decodes PAPI byte-object ({0:b, 1:b, ...}) to UTF-8', () => {
        expect(decodeHex({ 0: 70, 1: 97, 2: 108, 3: 99, 4: 111, 5: 110 })).toBe('Falcon');
    });

    it('returns empty string for empty byte-object', () => {
        expect(decodeHex({})).toBe('');
    });

    it('returns empty string for empty Uint8Array', () => {
        expect(decodeHex(new Uint8Array([]))).toBe('');
    });
});

describe('decodeCompactU8Array', () => {
    it('decodes byte array to string', () => {
        expect(decodeCompactU8Array([70, 97, 108, 99, 111, 110])).toBe('Falcon');
    });

    it('returns empty string for empty array', () => {
        expect(decodeCompactU8Array([])).toBe('');
    });

    it('returns empty string for non-array input', () => {
        expect(decodeCompactU8Array(null)).toBe('');
        expect(decodeCompactU8Array(undefined)).toBe('');
        expect(decodeCompactU8Array('not-array')).toBe('');
    });

    it('decodes single byte', () => {
        expect(decodeCompactU8Array([65])).toBe('A');
    });

    it('decodes "ALP" token symbol', () => {
        expect(decodeCompactU8Array([65, 76, 80])).toBe('ALP');
    });

    it('trims leading and trailing whitespace', () => {
        // " ALP " encoded as bytes
        expect(decodeCompactU8Array([32, 65, 76, 80, 32])).toBe('ALP');
    });

    it('decodes Uint8Array to string', () => {
        expect(decodeCompactU8Array(new Uint8Array([65, 76, 80]))).toBe('ALP');
    });

    it('decodes PAPI byte-object ({0:b, 1:b, ...}) to string', () => {
        expect(decodeCompactU8Array({ 0: 65, 1: 76, 2: 80 })).toBe('ALP');
    });

    it('returns empty string for empty byte-object', () => {
        expect(decodeCompactU8Array({})).toBe('');
    });

    it('returns empty string for empty Uint8Array', () => {
        expect(decodeCompactU8Array(new Uint8Array([]))).toBe('');
    });
});

describe('toBigIntSafeObject', () => {
    it('converts bigints to decimal strings at any depth', () => {
        expect(toBigIntSafeObject({ fee: 42n, nested: { amounts: [7n, 8n] } })).toEqual({
            fee: '42',
            nested: { amounts: ['7', '8'] },
        });
    });

    it('passes through JSON-safe values unchanged', () => {
        expect(toBigIntSafeObject({ a: 1, b: 'x', c: null })).toEqual({ a: 1, b: 'x', c: null });
    });

    it('returns undefined for values that cannot be serialized', () => {
        const circular: Record<string, unknown> = {};
        circular.self = circular;
        expect(toBigIntSafeObject(circular)).toBeUndefined();
    });
});

describe('parseMultiSignature', () => {
    const rawSig = 'ab'.repeat(64);

    it('treats a bare 64-byte signature as Sr25519', () => {
        const result = parseMultiSignature(`0x${rawSig}`);
        expect(result.signingType).toBe('Sr25519');
        expect(result.bytes).toEqual(new Uint8Array(64).fill(0xab));
    });

    it('parses 0x00-prefixed 65-byte signature as Ed25519 and strips the prefix', () => {
        const result = parseMultiSignature(`0x00${rawSig}`);
        expect(result.signingType).toBe('Ed25519');
        expect(result.bytes).toEqual(new Uint8Array(64).fill(0xab));
    });

    it('parses 0x01-prefixed 65-byte signature as Sr25519 and strips the prefix', () => {
        const result = parseMultiSignature(`0x01${rawSig}`);
        expect(result.signingType).toBe('Sr25519');
        expect(result.bytes).toEqual(new Uint8Array(64).fill(0xab));
    });

    it('parses 0x02-prefixed 65-byte signature as Ecdsa and strips the prefix', () => {
        const result = parseMultiSignature(`0x02${rawSig}`);
        expect(result.signingType).toBe('Ecdsa');
        expect(result.bytes).toEqual(new Uint8Array(64).fill(0xab));
    });

    it('accepts signatures without 0x prefix', () => {
        const result = parseMultiSignature(`00${rawSig}`);
        expect(result.signingType).toBe('Ed25519');
        expect(result.bytes.length).toBe(64);
    });

    it('throws on unknown MultiSignature prefix byte', () => {
        expect(() => parseMultiSignature(`0x03${rawSig}`)).toThrow('unknown MultiSignature prefix');
    });

    it('throws on unexpected signature length', () => {
        expect(() => parseMultiSignature('0xabcd')).toThrow('unexpected signature length');
    });

    it('throws on non-hex input', () => {
        expect(() => parseMultiSignature('zz'.repeat(65))).toThrow();
    });
});

describe('signableMessageBytes', () => {
    it('decodes hex data and wraps with <Bytes>', () => {
        expect(u8aToHex(signableMessageBytes('0xdeadbeef'))).toBe(u8aToHex(u8aWrapBytes(hexToU8a('0xdeadbeef'))));
    });

    it('encodes plain strings as utf-8 and wraps with <Bytes>', () => {
        expect(u8aToHex(signableMessageBytes('hello'))).toBe(u8aToHex(u8aWrapBytes(stringToU8a('hello'))));
    });

    it('does not double-wrap data the dApp already wrapped', () => {
        const preWrapped = '<Bytes>hello</Bytes>';
        expect(u8aToHex(signableMessageBytes(preWrapped))).toBe(u8aToHex(stringToU8a(preWrapped)));
    });
});

describe('canPlaceLimitOrder', () => {
    const TEXT = 'Thirty-two characters, all text.';
    const ID = `0x${'ab'.repeat(32)}`;
    const wrapped = (text: string) => `<Bytes>${text}</Bytes>`;

    it.each([
        ['an id', ID],
        ['32 characters of text', TEXT],
        ['16 characters of two bytes', 'é'.repeat(16)],
        ['a text its page wrapped', wrapped(TEXT)],
        ['an id its page wrapped', `${stringToHex('<Bytes>')}${ID.slice(2)}${stringToHex('</Bytes>').slice(2)}`],
    ])('is so of 32 bytes signed between the marks: %s', (_, data) => {
        for (const isLedger of [false, true]) expect(canPlaceLimitOrder(data, isLedger)).toBe(true);
    });

    it.each([
        ['31 bytes', ID.slice(0, -2)],
        ['33 bytes', `${ID}ab`],
        ['32 characters, one of two bytes', TEXT.replace('T', 'É')],
        ['32 bytes, the marks included', wrapped('x'.repeat(17))],
        ['32 bytes signed without the marks', '\u0019Ethereum Signed Message:\n6hello!'],
        ['a sentence', 'Sign in to dapp.example'],
        ['the marks alone', wrapped('')],
    ])('is not so of %s', (_, data) => {
        for (const isLedger of [false, true]) expect(canPlaceLimitOrder(data, isLedger)).toBe(false);
    });

    it.each(['Limit order v1: Stop-loss 1 on subnet 1', 'TAO.com order v2: Limit buy 1 on subnet 1'])(
        'is so of the sentence of an order on a Ledger, which signs it as the chain reads it: %s',
        (sentence) => {
            for (const data of [sentence, wrapped(sentence), stringToHex(sentence)]) {
                expect(canPlaceLimitOrder(data, true)).toBe(true);
                expect(canPlaceLimitOrder(data, false)).toBe(false);
            }
        },
    );

    it('is not so of a text that only speaks of an order', () => {
        for (const text of ['limit order v1: Stop-loss', ' Limit order v1: Stop-loss', 'Limit orders are open'])
            expect(canPlaceLimitOrder(text, true)).toBe(false);
    });
});
