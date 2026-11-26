import { describe, expect, it } from 'vitest';
import { shouldShowIncapableExecutionSheetHint } from '../execution-sheet-hint';

describe('shouldShowIncapableExecutionSheetHint', () => {
    it('returns false for an empty list', () => {
        expect(shouldShowIncapableExecutionSheetHint([])).toBe(false);
    });

    it('returns true when every item is incapable', () => {
        expect(shouldShowIncapableExecutionSheetHint([{ canExecute: false }, { canExecute: false }])).toBe(true);
    });

    it('returns false when at least one item is capable', () => {
        expect(shouldShowIncapableExecutionSheetHint([{ canExecute: false }, { canExecute: true }])).toBe(false);
    });

    it('returns false when incapable items have capable fallback options', () => {
        expect(shouldShowIncapableExecutionSheetHint([{ canExecute: false }], 1)).toBe(false);
    });
});
