/**
 * Unit tests for ledger-utils (src/shared/__tests__/ledger-utils.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { computeKeyHint, stripLedgerPrefix, KEY_HINT_LENGTH } from '../ledger-utils';

describe('computeKeyHint', () => {
    it('returns deterministic value for the same input', () => {
        const pubkey = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
        expect(computeKeyHint(pubkey)).toBe(computeKeyHint(pubkey));
    });

    it('strips 0x prefix and produces the same result', () => {
        const raw = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef01a1b2c3d4';
        const prefixed = '0x' + raw;
        expect(computeKeyHint(raw)).toBe(computeKeyHint(prefixed));
    });

    it('returns exactly KEY_HINT_LENGTH characters', () => {
        const pubkey = '0xabcdef0123456789abcdef0123456789abcdef0123456789abcdef01a1b2c3d4';
        const hint = computeKeyHint(pubkey);
        expect(hint).toHaveLength(KEY_HINT_LENGTH);
        expect(hint).toBe('a1b2c3d4');
    });
});

describe('stripLedgerPrefix', () => {
    it('removes "Ledger " prefix', () => {
        expect(stripLedgerPrefix('Ledger Nano S Plus')).toBe('Nano S Plus');
    });

    it('removes "LEDGER " prefix (case-insensitive)', () => {
        expect(stripLedgerPrefix('LEDGER Stax')).toBe('Stax');
    });

    it('leaves names without "Ledger" prefix untouched', () => {
        expect(stripLedgerPrefix('Nano X')).toBe('Nano X');
    });
});
