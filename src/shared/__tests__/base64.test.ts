/**
 * Unit tests for base64 (src/shared/__tests__/base64.test.ts).
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { toBase64, fromBase64 } from '../base64';

describe('base64 roundtrip', () => {
    it('roundtrips empty array', () => {
        const bytes = new Uint8Array([]);
        expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    });

    it('roundtrips single byte', () => {
        const bytes = new Uint8Array([0xff]);
        expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    });

    it('roundtrips typical vault-sized payload (~1KB)', () => {
        const bytes = new Uint8Array(1024);
        for (let i = 0; i < bytes.length; i++) bytes[i] = i & 0xff;
        const decoded = fromBase64(toBase64(bytes));
        expect(decoded).toEqual(bytes);
    });

    it('roundtrips all byte values 0–255', () => {
        const bytes = new Uint8Array(256);
        for (let i = 0; i < 256; i++) bytes[i] = i;
        expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    });

    it('produces valid base64 string', () => {
        const b64 = toBase64(new Uint8Array([72, 101, 108, 108, 111]));
        expect(b64).toBe('SGVsbG8=');
    });

    it('decodes known base64', () => {
        const bytes = fromBase64('SGVsbG8=');
        expect(Array.from(bytes)).toEqual([72, 101, 108, 108, 111]);
    });
});

describe('base64 without Buffer (btoa/atob path)', () => {
    let originalBuffer: typeof globalThis.Buffer;

    beforeAll(() => {
        originalBuffer = globalThis.Buffer;
        // @ts-expect-error — force removal to exercise the btoa/atob fallback
        delete globalThis.Buffer;
    });

    afterAll(() => {
        globalThis.Buffer = originalBuffer;
    });

    it('toBase64 produces correct output', () => {
        const bytes = new Uint8Array([72, 101, 108, 108, 111]);
        expect(toBase64(bytes)).toBe('SGVsbG8=');
    });

    it('fromBase64 produces correct output', () => {
        const bytes = fromBase64('SGVsbG8=');
        expect(Array.from(bytes)).toEqual([72, 101, 108, 108, 111]);
    });

    it('roundtrips empty array', () => {
        const bytes = new Uint8Array([]);
        expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    });

    it('roundtrips all byte values 0–255', () => {
        const bytes = new Uint8Array(256);
        for (let i = 0; i < 256; i++) bytes[i] = i;
        expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    });

    it('roundtrips 1KB payload', () => {
        const bytes = new Uint8Array(1024);
        for (let i = 0; i < bytes.length; i++) bytes[i] = i & 0xff;
        expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    });
});
