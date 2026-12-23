/**
 * Unit tests for hexToDecimal and decodeEra helpers.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    i18n: { getUILanguage: () => 'en' },
});

vi.mock('../../../../lib/api', () => ({ sendMessage: vi.fn() }));

import { setupI18nForTests } from '../../../../../i18n/test-setup';
import { hexToDecimal } from '../../../../../shared/utils';
import { decodeEra } from '../../../../lib/format';

beforeAll(async () => {
    await setupI18nForTests();
});

describe('hexToDecimal', () => {
    it('converts hex string to decimal', () => {
        expect(hexToDecimal('0x006a266c')).toBe('6956652');
    });

    it('returns number as-is', () => {
        expect(hexToDecimal(143)).toBe('143');
        expect(hexToDecimal(0)).toBe('0');
    });

    it('passes through plain numeric string', () => {
        expect(hexToDecimal('42')).toBe('42');
    });

    it('converts small hex values', () => {
        expect(hexToDecimal('0x00')).toBe('0');
        expect(hexToDecimal('0x01')).toBe('1');
        expect(hexToDecimal('0x0000008f')).toBe('143');
    });

    it('converts spec/tx version hex', () => {
        expect(hexToDecimal('0x0000018d')).toBe('397');
        expect(hexToDecimal('0x00000001')).toBe('1');
    });
});

describe('decodeEra', () => {
    it('returns Immortal for empty string', () => {
        expect(decodeEra('')).toBe('Immortal');
    });

    it('returns Immortal for 0x00', () => {
        expect(decodeEra('0x00')).toBe('Immortal');
    });

    it('returns Immortal for short hex (< 4 nibbles)', () => {
        expect(decodeEra('0x0')).toBe('Immortal');
        expect(decodeEra('0xff')).toBe('Immortal');
    });

    it('decodes mortal era 0xc400 as 32 blocks', () => {
        expect(decodeEra('0xc400')).toBe('Mortal (32 blocks)');
    });

    it('decodes mortal era without 0x prefix', () => {
        expect(decodeEra('c400')).toBe('Mortal (32 blocks)');
    });

    it('decodes mortal era 0xd501 as 64 blocks', () => {
        expect(decodeEra('0xd501')).toBe('Mortal (64 blocks)');
    });

    it('reads a first byte of zero as the runtime does, whatever follows it', () => {
        expect(decodeEra('0x0000')).toBe('Immortal');
        expect(decodeEra('0x0010')).toBe('Immortal');
        expect(decodeEra('0x0500')).toBe('Mortal (64 blocks)');
    });
});
