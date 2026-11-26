/**
 * Unit tests for utils (src/shared/__tests__/utils.test.ts).
 */
import { describe, expect, it } from 'vitest';
import {
    normalizeOrigin,
    isHexString,
    isHexSeed,
    isHexSr25519SecretKey,
    isHexSoftwareSecretInput,
    createId,
    taoStringToRao,
    raoToTaoString,
    isValidSS58Address,
    formatExtrinsicIndexDecimal,
    parseExtrinsicIndexFromEventValue,
    formatPureProxyMetaForExport,
} from '../utils';
import { resolveSignerKind, KIND } from '../types';

describe('normalizeOrigin', () => {
    it('strips path and query from URL', () => {
        expect(normalizeOrigin('https://app.example.com/foo?bar=1')).toBe('https://app.example.com');
    });

    it('preserves port', () => {
        expect(normalizeOrigin('http://localhost:3000/page')).toBe('http://localhost:3000');
    });

    it('returns empty string for invalid URL', () => {
        expect(normalizeOrigin('not-a-url')).toBe('');
    });

    it('rejects non-web protocols', () => {
        expect(normalizeOrigin('javascript:alert(1)')).toBe('');
        expect(normalizeOrigin('data:text/html,hello')).toBe('');
        expect(normalizeOrigin('file:///etc/passwd')).toBe('');
    });

    it('accepts ws/wss protocols', () => {
        expect(normalizeOrigin('ws://localhost:9945')).toBe('ws://localhost:9945');
        expect(normalizeOrigin('wss://entrypoint-finney.opentensor.ai:443')).toBe(
            'wss://entrypoint-finney.opentensor.ai',
        );
    });

    it('normalizes https protocol', () => {
        expect(normalizeOrigin('https://Example.COM/path')).toBe('https://example.com');
    });
});

describe('isHexString', () => {
    it('accepts valid 0x-prefixed hex', () => {
        expect(isHexString('0xdeadbeef')).toBe(true);
        expect(isHexString('0x00')).toBe(true);
        expect(isHexString('0xABCDEF0123456789')).toBe(true);
    });

    it('rejects non-hex', () => {
        expect(isHexString('deadbeef')).toBe(false);
        expect(isHexString('0x')).toBe(false);
        expect(isHexString('0xGHIJ')).toBe(false);
        expect(isHexString('')).toBe(false);
        expect(isHexString('hello')).toBe(false);
    });
});

describe('isHexSeed', () => {
    it('accepts valid 0x-prefixed 32-byte hex seed', () => {
        expect(isHexSeed('0x' + 'ab'.repeat(32))).toBe(true);
    });

    it('accepts uppercase hex', () => {
        expect(isHexSeed('0x' + 'AB'.repeat(32))).toBe(true);
    });

    it('rejects without 0x prefix', () => {
        expect(isHexSeed('ab'.repeat(32))).toBe(false);
    });

    it('rejects too-short hex (31 bytes)', () => {
        expect(isHexSeed('0x' + 'ab'.repeat(31))).toBe(false);
    });

    it('rejects too-long hex (33 bytes)', () => {
        expect(isHexSeed('0x' + 'ab'.repeat(33))).toBe(false);
    });

    it('rejects non-hex characters', () => {
        expect(isHexSeed('0x' + 'zz'.repeat(32))).toBe(false);
    });

    it('rejects empty string', () => {
        expect(isHexSeed('')).toBe(false);
    });
});

describe('isHexSr25519SecretKey', () => {
    it('accepts valid 0x-prefixed 64-byte expanded secret', () => {
        expect(isHexSr25519SecretKey('0x' + 'cd'.repeat(64))).toBe(true);
    });

    it('accepts uppercase hex', () => {
        expect(isHexSr25519SecretKey('0x' + 'CD'.repeat(64))).toBe(true);
    });

    it('rejects 32-byte seed length', () => {
        expect(isHexSr25519SecretKey('0x' + 'ab'.repeat(32))).toBe(false);
    });

    it('rejects 127 hex chars after 0x', () => {
        expect(isHexSr25519SecretKey('0x' + 'ab'.repeat(63) + 'a')).toBe(false);
    });

    it('rejects 129 hex chars after 0x', () => {
        expect(isHexSr25519SecretKey('0x' + 'ab'.repeat(64) + 'aa')).toBe(false);
    });

    it('rejects non-hex', () => {
        expect(isHexSr25519SecretKey('0x' + 'zz'.repeat(64))).toBe(false);
    });
});

describe('isHexSoftwareSecretInput', () => {
    it('accepts 32-byte hex seed', () => {
        expect(isHexSoftwareSecretInput('0x' + 'ab'.repeat(32))).toBe(true);
    });

    it('accepts 64-byte expanded secret', () => {
        expect(isHexSoftwareSecretInput('0x' + '12'.repeat(64))).toBe(true);
    });

    it('rejects invalid lengths', () => {
        expect(isHexSoftwareSecretInput('0x' + 'ab'.repeat(31))).toBe(false);
        expect(isHexSoftwareSecretInput('0x' + 'ab'.repeat(33))).toBe(false);
        expect(isHexSoftwareSecretInput('0x' + 'ab'.repeat(63))).toBe(false);
        expect(isHexSoftwareSecretInput('0x' + 'ab'.repeat(65))).toBe(false);
    });
});

describe('createId', () => {
    it('generates unique IDs', () => {
        const ids = new Set(Array.from({ length: 100 }, () => createId('test')));
        expect(ids.size).toBe(100);
    });

    it('uses prefix', () => {
        expect(createId('acct')).toMatch(/^acct_[0-9a-f]{24}$/);
    });

    it('uses default prefix', () => {
        expect(createId()).toMatch(/^id_[0-9a-f]{24}$/);
    });
});

describe('taoStringToRao', () => {
    it('converts whole TAO', () => {
        expect(taoStringToRao('1')).toBe(1_000_000_000n);
        expect(taoStringToRao('100')).toBe(100_000_000_000n);
    });

    it('converts fractional TAO', () => {
        expect(taoStringToRao('1.5')).toBe(1_500_000_000n);
        expect(taoStringToRao('0.1')).toBe(100_000_000n);
    });

    it('handles minimum rao (0.000000001)', () => {
        expect(taoStringToRao('0.000000001')).toBe(1n);
    });

    it('handles 9 decimal places exactly', () => {
        expect(taoStringToRao('1.123456789')).toBe(1_123_456_789n);
    });

    it('rejects trailing dot (incomplete input)', () => {
        expect(() => taoStringToRao('5.')).toThrow(/invalid tao amount/i);
    });

    it('trims whitespace', () => {
        expect(taoStringToRao('  2.5  ')).toBe(2_500_000_000n);
    });

    it('rejects empty string', () => {
        expect(() => taoStringToRao('')).toThrow(/invalid tao amount/i);
    });

    it('rejects negative numbers', () => {
        expect(() => taoStringToRao('-1')).toThrow(/invalid tao amount/i);
    });

    it('rejects zero', () => {
        expect(() => taoStringToRao('0')).toThrow(/greater than zero/i);
    });

    it('rejects more than 9 decimals', () => {
        expect(() => taoStringToRao('1.1234567890')).toThrow(/invalid tao amount/i);
    });

    it('rejects non-numeric strings', () => {
        expect(() => taoStringToRao('abc')).toThrow(/invalid tao amount/i);
        expect(() => taoStringToRao('1.2.3')).toThrow(/invalid tao amount/i);
    });
});

describe('raoToTaoString', () => {
    it('converts whole TAO amounts', () => {
        expect(raoToTaoString(1_000_000_000n)).toBe('1');
        expect(raoToTaoString(100_000_000_000n)).toBe('100');
    });

    it('converts fractional amounts', () => {
        expect(raoToTaoString(1_500_000_000n)).toBe('1.5');
        expect(raoToTaoString(100_000_000n)).toBe('0.1');
    });

    it('preserves minimum rao', () => {
        expect(raoToTaoString(1n)).toBe('0.000000001');
    });

    it('strips trailing zeros', () => {
        expect(raoToTaoString(1_100_000_000n)).toBe('1.1');
    });

    it('handles zero', () => {
        expect(raoToTaoString(0n)).toBe('0');
    });
});

describe('isValidSS58Address', () => {
    it('accepts valid Bittensor address (starts with 5)', () => {
        expect(isValidSS58Address('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY')).toBe(true);
        expect(isValidSS58Address('5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd')).toBe(true);
    });

    it('rejects Polkadot address (starts with 1)', () => {
        expect(isValidSS58Address('1a1LcydS2MLsho97rnp7TnAuiPc7HjBGjm5xNRRfERqTi9')).toBe(false);
    });

    it('rejects too-short address', () => {
        expect(isValidSS58Address('5GrwvaEF5zXb26Fz9rcQpDW')).toBe(false);
    });

    it('rejects too-long address', () => {
        expect(isValidSS58Address('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQYx')).toBe(false);
    });

    it('rejects address with invalid base58 chars (0, O, I, l)', () => {
        expect(isValidSS58Address('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcN0HGKutQY')).toBe(false);
        expect(isValidSS58Address('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNOHGKutQY')).toBe(false);
        expect(isValidSS58Address('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNIHGKutQY')).toBe(false);
        expect(isValidSS58Address('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNlHGKutQY')).toBe(false);
    });

    it('rejects empty string', () => {
        expect(isValidSS58Address('')).toBe(false);
    });

    it('rejects hex address', () => {
        expect(isValidSS58Address('0x' + 'aa'.repeat(32))).toBe(false);
    });

    it('trims whitespace before validating', () => {
        expect(isValidSS58Address('  5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY  ')).toBe(true);
    });
});

describe('formatExtrinsicIndexDecimal', () => {
    it('formats decimal numbers', () => {
        expect(formatExtrinsicIndexDecimal(6)).toBe('6');
        expect(formatExtrinsicIndexDecimal(0)).toBe('0');
    });

    it('formats hex strings to decimal', () => {
        expect(formatExtrinsicIndexDecimal('0x00000006')).toBe('6');
    });

    it('returns 0 for nullish', () => {
        expect(formatExtrinsicIndexDecimal(null)).toBe('0');
        expect(formatExtrinsicIndexDecimal(undefined)).toBe('0');
    });
});

describe('parseExtrinsicIndexFromEventValue', () => {
    it('returns undefined for nullish', () => {
        expect(parseExtrinsicIndexFromEventValue(undefined)).toBeUndefined();
        expect(parseExtrinsicIndexFromEventValue(null)).toBeUndefined();
    });

    it('parses codec-like values to number', () => {
        expect(parseExtrinsicIndexFromEventValue(6)).toBe(6);
        expect(parseExtrinsicIndexFromEventValue('0x00000006')).toBe(6);
    });
});

describe('formatPureProxyMetaForExport', () => {
    it('produces valid JSON with all metadata fields', () => {
        const meta = {
            spawner: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight: 12345,
            creationExtrinsicIndex: 6,
        };
        const result = JSON.parse(formatPureProxyMetaForExport(meta, '5TestAddr'));
        expect(result).toEqual({
            address: '5TestAddr',
            spawner: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight: 12345,
            creationExtrinsicIndex: 6,
        });
    });

    it('normalizes hex creationExtrinsicIndex to decimal number', () => {
        const meta = {
            spawner: '5GrwvaEF',
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight: 100,
            creationExtrinsicIndex: '0x00000006' as unknown as number,
        };
        const result = JSON.parse(formatPureProxyMetaForExport(meta, '5HexTest'));
        expect(result.address).toBe('5HexTest');
        expect(result.creationExtrinsicIndex).toBe(6);
    });
});

describe('resolveSignerKind', () => {
    it('returns ledger for ledger accounts', () => {
        expect(resolveSignerKind({ signer: { kind: KIND.ledger } })).toBe('ledger');
    });

    it('returns qr_signer for qr_signer accounts', () => {
        expect(resolveSignerKind({ signer: { kind: KIND.qr_signer } })).toBe('qr_signer');
    });

    it('returns multisig for multisig accounts', () => {
        expect(resolveSignerKind({ signer: { kind: KIND.multisig } })).toBe('multisig');
    });

    it('returns watch_only for watch_only accounts', () => {
        expect(resolveSignerKind({ signer: { kind: KIND.watch_only } })).toBe('watch_only');
    });

    it('returns software for software accounts', () => {
        expect(resolveSignerKind({ signer: { kind: KIND.software } })).toBe('software');
    });

    it('returns software for dev accounts', () => {
        expect(resolveSignerKind({ signer: { kind: KIND.dev } })).toBe('software');
    });

    it('returns software for unknown kinds', () => {
        expect(resolveSignerKind({ signer: { kind: 'unknown_future_kind' } })).toBe('software');
    });
});
