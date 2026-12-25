/**
 * Unit tests for guards-full (src/shared/__tests__/guards-full.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { parseSignRawRequest, parseSignPayloadRequest } from '../guards';

// ── parseSignRawRequest ──

describe('parseSignRawRequest', () => {
    const valid = {
        address: '5F3sa2TJAWMqDhXG6jhV4N8ko9fT5MgQnYQvH2fPjRj8T9kX',
        data: '0xdeadbeef',
        type: 'bytes',
    };

    it('accepts valid request', () => {
        const req = parseSignRawRequest(valid);
        expect(req.address).toBe(valid.address);
        expect(req.data).toBe(valid.data);
        expect(req.type).toBe('bytes');
    });

    it('accepts type=payload', () => {
        const req = parseSignRawRequest({ ...valid, type: 'payload' });
        expect(req.type).toBe('payload');
    });

    it('rejects null input', () => {
        expect(() => parseSignRawRequest(null)).toThrow();
    });

    it('rejects non-object input', () => {
        expect(() => parseSignRawRequest('string')).toThrow();
    });

    it('rejects missing address', () => {
        expect(() => parseSignRawRequest({ ...valid, address: '' })).toThrow(/address/i);
    });

    it('rejects missing data', () => {
        expect(() => parseSignRawRequest({ ...valid, data: '' })).toThrow(/data/i);
    });

    it('rejects invalid type', () => {
        expect(() => parseSignRawRequest({ ...valid, type: 'unknown' })).toThrow(/type/i);
    });

    it('rejects oversized hex data', () => {
        const huge = `0x${'ab'.repeat(16 * 1024 + 1)}`;
        expect(() => parseSignRawRequest({ ...valid, data: huge })).toThrow(/too large/i);
    });

    it('accepts data at exact max size', () => {
        const maxHex = `0x${'ab'.repeat(16 * 1024)}`;
        expect(() => parseSignRawRequest({ ...valid, data: maxHex })).not.toThrow();
    });

    it('calculates utf8 byte size for non-hex data', () => {
        // 4-byte UTF8 char repeated to exceed limit
        const emoji = '😀'.repeat(4097);
        expect(() => parseSignRawRequest({ ...valid, data: emoji })).toThrow(/too large/i);
    });
});

// ── parseSignPayloadRequest ──

describe('parseSignPayloadRequest', () => {
    const valid = {
        address: '5F3sa2TJAWMqDhXG6jhV4N8ko9fT5MgQnYQvH2fPjRj8T9kX',
        blockHash: '0x' + 'ab'.repeat(32),
        blockNumber: '1',
        era: '0x00',
        genesisHash: '0x' + 'cd'.repeat(32),
        method: '0x0501',
        nonce: '0',
        specVersion: '1',
        tip: '0',
        transactionVersion: '1',
        version: 4,
    };

    it('accepts valid request', () => {
        const req = parseSignPayloadRequest(valid);
        expect(req.address).toBe(valid.address);
        expect(req.blockHash).toBe(valid.blockHash);
    });

    it('rejects null input', () => {
        expect(() => parseSignPayloadRequest(null)).toThrow();
    });

    it('rejects non-hex blockHash', () => {
        expect(() => parseSignPayloadRequest({ ...valid, blockHash: 'not-hex' })).toThrow(/hex/i);
    });

    it('rejects short blockHash', () => {
        expect(() => parseSignPayloadRequest({ ...valid, blockHash: '0x1234' })).toThrow(/32-byte/i);
    });

    it('rejects short genesisHash', () => {
        expect(() => parseSignPayloadRequest({ ...valid, genesisHash: '0x1234' })).toThrow(/32-byte/i);
    });

    it('rejects missing address', () => {
        expect(() => parseSignPayloadRequest({ ...valid, address: '' })).toThrow(/address/i);
    });

    it('rejects oversized method', () => {
        const huge = '0x' + 'ab'.repeat(64 * 1024 + 1);
        expect(() => parseSignPayloadRequest({ ...valid, method: huge })).toThrow(/too large/i);
    });

    it('defaults optional fields', () => {
        const req = parseSignPayloadRequest({
            address: valid.address,
            blockHash: valid.blockHash,
            era: valid.era,
            genesisHash: valid.genesisHash,
            method: valid.method,
        });
        expect(req.nonce).toBe('0');
        expect(req.tip).toBe('0');
        expect(req.version).toBe(4);
        expect(req.specVersion).toBe('0');
        expect(req.transactionVersion).toBe('0');
    });

    // What is signed is what these say, so they are only taken in the forms that the approval reads as the signer does.
    describe.each(['nonce', 'tip', 'specVersion', 'transactionVersion'])('%s', (field) => {
        it.each([0, 7, '0', '120297160704', '0x0', '0x0000000000000007', '0xFF', undefined, null])(
            'takes %j',
            (value) => {
                const parsed = parseSignPayloadRequest({ ...valid, [field]: value });
                expect(parsed[field as 'tip']).toBe(value ?? '0');
            },
        );

        it.each([-1, 1.5, NaN, 2 ** 53, '', ' 7', '-7', '1e9', '0b11', '0o17', '0x', 'seven', true, [['7']], {}])(
            'refuses %j',
            (value) => {
                expect(() => parseSignPayloadRequest({ ...valid, [field]: value })).toThrow(
                    `signPayload ${field} must be a whole number.`,
                );
            },
        );
    });

    it.each(['0x00', '0x4502', '0xC501'])('takes the era %s', (era) => {
        expect(parseSignPayloadRequest({ ...valid, era }).era).toBe(era.toLowerCase());
    });

    it.each(['0x45', '0x0000', '0x0009', '0x450200', '0x45021c0b0000'])('refuses the era %s', (era) => {
        expect(() => parseSignPayloadRequest({ ...valid, era })).toThrow('signPayload era must be 0x00, or 2 bytes');
    });

    it.each(['0x', '0x5', '0x050', '0x05g1', '0501'])(
        'refuses the call %s, whose bytes are not all written',
        (method) => {
            expect(() => parseSignPayloadRequest({ ...valid, method })).toThrow(
                'signPayload field method must be a hex',
            );
        },
    );

    it('takes a hash or a call in capitals, and keeps it as the wallet writes its own', () => {
        const hashes = { blockHash: `0x${'AB'.repeat(32)}`, genesisHash: `0x${'CD'.repeat(32)}`, method: '0x0501Ff' };
        const metadataHash = `0x${'EF'.repeat(32)}`;
        expect(parseSignPayloadRequest({ ...valid, ...hashes, mode: 1, metadataHash })).toMatchObject({
            blockHash: valid.blockHash,
            genesisHash: valid.genesisHash,
            method: '0x0501ff',
            metadataHash: metadataHash.toLowerCase(),
        });
    });

    describe('the digest of the metadata', () => {
        const metadataHash = `0x${'ef'.repeat(32)}`;

        it('goes with the mode that signs it', () => {
            expect(parseSignPayloadRequest({ ...valid, mode: 1, metadataHash })).toMatchObject({
                mode: 1,
                metadataHash,
            });
        });

        it.each([undefined, 0])('is left out with the mode %s', (mode) => {
            expect(parseSignPayloadRequest({ ...valid, mode, metadataHash }).metadataHash).toBeNull();
        });

        it.each([undefined, null, '0x00', metadataHash.slice(0, -2), `${metadataHash}00`])(
            'is not %s in the mode that signs it',
            (value) => {
                expect(() => parseSignPayloadRequest({ ...valid, mode: 1, metadataHash: value })).toThrow(
                    'signPayload metadataHash must be 32-byte hex in mode 1.',
                );
            },
        );

        it.each([-1, 2, 255, 1.5, 'on'])('has no mode %s', (mode) => {
            expect(() => parseSignPayloadRequest({ ...valid, mode, metadataHash })).toThrow(
                'signPayload mode must be 0 or 1.',
            );
        });
    });

    it('takes no asset to pay the fee with, which the approval would not show', () => {
        for (const assetId of [undefined, null, '']) {
            expect(parseSignPayloadRequest({ ...valid, assetId })).not.toHaveProperty('assetId');
        }
        expect(() => parseSignPayloadRequest({ ...valid, assetId: '0x01' })).toThrow(
            'signPayload assetId is not supported: fees are paid in TAO.',
        );
    });

    it('parses signedExtensions array', () => {
        const req = parseSignPayloadRequest({ ...valid, signedExtensions: ['CheckNonce', 'ChargeTransactionPayment'] });
        expect(req.signedExtensions).toEqual(['CheckNonce', 'ChargeTransactionPayment']);
    });

    it('accepts every signed extension the Finney and testnet runtimes declare', () => {
        const declared = [
            'CheckNonZeroSender',
            'CheckSpecVersion',
            'CheckTxVersion',
            'CheckGenesis',
            'CheckMortality',
            'CheckNonce',
            'CheckWeight',
            'ChargeTransactionPayment',
            'SudoTransactionExtension',
            'CheckShieldedTxValidity',
            'SubtensorTransactionExtension',
            'DrandPriority',
            'CheckPqBinding',
            'CheckMetadataHash',
        ];
        expect(parseSignPayloadRequest({ ...valid, signedExtensions: declared }).signedExtensions).toEqual(declared);
    });

    it('rejects unsupported signedExtensions', () => {
        expect(() =>
            parseSignPayloadRequest({ ...valid, signedExtensions: ['CheckNonce', 'UnknownExtension'] }),
        ).toThrow(/unsupported extension/i);
    });

    it('rejects duplicate signedExtensions', () => {
        expect(() => parseSignPayloadRequest({ ...valid, signedExtensions: ['CheckNonce', 'CheckNonce'] })).toThrow(
            /duplicate extension/i,
        );
    });

    it('rejects non-array signedExtensions', () => {
        expect(() =>
            parseSignPayloadRequest({ ...valid, signedExtensions: 'CheckNonce' as unknown as string[] }),
        ).toThrow(/signedExtensions must be an array/i);
    });

    it('rejects oversized signedExtensions list', () => {
        const many = Array.from({ length: 33 }, () => 'CheckNonce');
        expect(() => parseSignPayloadRequest({ ...valid, signedExtensions: many })).toThrow(
            /signedExtensions is too large/i,
        );
    });

    it('rejects invalid version values', () => {
        expect(() => parseSignPayloadRequest({ ...valid, version: -1 })).toThrow(/version/i);
        expect(() => parseSignPayloadRequest({ ...valid, version: 1.5 })).toThrow(/version/i);
        expect(() => parseSignPayloadRequest({ ...valid, version: 'oops' })).toThrow(/version/i);
        expect(() => parseSignPayloadRequest({ ...valid, version: 256 })).toThrow(/version/i);
    });
});
