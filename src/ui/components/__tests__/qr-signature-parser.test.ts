/**
 * Unit tests for qr-signature-parser.
 */
import { describe, expect, it, vi } from 'vitest';
import { parseSignatureResponse, processScannedSignature } from '../qr-signature-parser';

vi.mock('../../lib/api', () => ({
    sendMessage: vi.fn().mockResolvedValue(null),
}));

import { sendMessage } from '../../lib/api';

describe('parseSignatureResponse', () => {
    it('parses 65-byte hex with 0x prefix (crypto type + 64 bytes)', () => {
        const hex = '0x01' + 'ab'.repeat(64);
        const result = parseSignatureResponse(hex);
        expect(result).toBe(hex);
    });

    it('parses 65-byte hex without 0x prefix', () => {
        const hex = '01' + 'ab'.repeat(64);
        const result = parseSignatureResponse(hex);
        expect(result).toBe('0x' + hex);
    });

    it('passes a 64-byte message signature through verbatim (no type prefix)', () => {
        const hex = '0x' + 'cd'.repeat(64);
        const result = parseSignatureResponse(hex);
        expect(result).toBe(hex);
    });

    it('throws for signatures shorter than 64 bytes', () => {
        const hex = '0x' + 'aa'.repeat(10);
        expect(() => parseSignatureResponse(hex)).toThrow('expected 64 or 65 bytes');
    });

    it('throws for signatures longer than 65 bytes', () => {
        const hex = '0x01' + 'ff'.repeat(100);
        expect(() => parseSignatureResponse(hex)).toThrow('expected 64 or 65 bytes');
    });

    it('handles ed25519 prefix (0x00)', () => {
        const hex = '0x00' + 'ab'.repeat(64);
        const result = parseSignatureResponse(hex);
        expect(result).toBe(hex);
        expect(result.startsWith('0x00')).toBe(true);
    });

    it('handles ecdsa prefix (0x02)', () => {
        const hex = '0x02' + 'ab'.repeat(64);
        const result = parseSignatureResponse(hex);
        expect(result).toBe(hex);
    });

    it('throws for non-hex input (substrate: URI)', () => {
        expect(() => parseSignatureResponse('substrate:5GrwvaEF:0xabc')).toThrow('not a hex string');
    });

    it('throws for random text input', () => {
        expect(() => parseSignatureResponse('hello world')).toThrow('not a hex string');
    });

    it('throws for unsupported crypto prefix', () => {
        const hex = '0x73' + 'ab'.repeat(64);
        expect(() => parseSignatureResponse(hex)).toThrow('unsupported crypto prefix');
    });
});

describe('processScannedSignature', () => {
    it('parses data and calls submit_qr_signature', async () => {
        const hex = '0x01' + 'ab'.repeat(64);
        await processScannedSignature(hex, 'req-42');
        expect(sendMessage).toHaveBeenCalledWith('submit_qr_signature', {
            requestId: 'req-42',
            signature: hex,
        });
    });

    it('throws parse error for invalid data (does not call sendMessage)', async () => {
        vi.mocked(sendMessage).mockClear();
        await expect(processScannedSignature('not-hex', 'req-42')).rejects.toThrow('not a hex string');
        expect(sendMessage).not.toHaveBeenCalled();
    });
});
