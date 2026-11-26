import { describe, expect, it } from 'vitest';
import { isSoftwareSigningReady } from '../transaction-signing-ready';

describe('isSoftwareSigningReady', () => {
    const emptyState = { password: '', passkeyAuthed: false };

    it('returns true when auth has passkeyPrfOutput (PRF race fix)', () => {
        expect(isSoftwareSigningReady({ passkeyPrfOutput: 'abc123' }, emptyState)).toBe(true);
    });

    it('returns true when auth has password', () => {
        expect(isSoftwareSigningReady({ password: 'secret' }, emptyState)).toBe(true);
    });

    it('returns true when state has non-empty password', () => {
        expect(isSoftwareSigningReady(undefined, { password: 'secret', passkeyAuthed: false })).toBe(true);
    });

    it('returns true when state passkeyAuthed is true', () => {
        expect(isSoftwareSigningReady(undefined, { password: '', passkeyAuthed: true })).toBe(true);
    });

    it('returns false when no password and not passkeyAuthed and empty auth', () => {
        expect(isSoftwareSigningReady(undefined, emptyState)).toBe(false);
    });

    it('returns false when auth is empty', () => {
        expect(isSoftwareSigningReady({}, emptyState)).toBe(false);
    });

    it('returns false when auth password is only whitespace and no other credentials', () => {
        expect(isSoftwareSigningReady({ password: '   ' }, emptyState)).toBe(false);
    });

    it('returns false when state password is only whitespace and not passkeyAuthed', () => {
        expect(isSoftwareSigningReady(undefined, { password: '   ', passkeyAuthed: false })).toBe(false);
    });
});
