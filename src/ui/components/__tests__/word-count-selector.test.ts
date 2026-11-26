/**
 * Unit tests for WordCountSelector helpers.
 */
import { describe, expect, it } from 'vitest';
import { resolveWordCount, WORD_COUNTS } from '../WordCountSelector';

describe('resolveWordCount', () => {
    it('returns valid mnemonic lengths unchanged', () => {
        expect(resolveWordCount(12)).toBe(12);
        expect(resolveWordCount(15)).toBe(15);
        expect(resolveWordCount(18)).toBe(18);
        expect(resolveWordCount(21)).toBe(21);
        expect(resolveWordCount(24)).toBe(24);
    });

    it('falls back for invalid lengths', () => {
        expect(resolveWordCount(13)).toBe(WORD_COUNTS[0]);
        expect(resolveWordCount(0)).toBe(WORD_COUNTS[0]);
        expect(resolveWordCount(null)).toBe(WORD_COUNTS[0]);
        expect(resolveWordCount(undefined)).toBe(WORD_COUNTS[0]);
    });

    it('uses custom fallback when provided', () => {
        expect(resolveWordCount(13, 24)).toBe(24);
    });
});
