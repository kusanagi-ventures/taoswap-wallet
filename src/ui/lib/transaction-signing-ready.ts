import type { AuthResult } from '../components/AuthConfirm';

/**
 * Determines whether a software signing credential (password or passkey PRF)
 * is available for the current submit attempt.
 *
 * `auth` is the value received from the current `handleAuth` callback tick —
 * it bypasses stale React state and resolves the PRF race condition where
 * `setPasskeyAuthed(true)` hasn't flushed yet when `handleSubmit` runs.
 */
export function isSoftwareSigningReady(
    auth: AuthResult | undefined,
    state: { password: string; passkeyAuthed: boolean },
): boolean {
    if (auth?.passkeyPrfOutput) return true;
    if (auth?.password?.trim()) return true;
    if (state.password.trim()) return true;
    if (state.passkeyAuthed) return true;
    return false;
}
