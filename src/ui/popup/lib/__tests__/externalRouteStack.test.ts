/**
 * Unit tests for lock-aware external popup route resolution.
 */
import { describe, expect, it } from 'vitest';
import { makePopupState } from '../../../../test-helpers/popup-state';
import { resolveExternalRouteStack } from '../externalRouteStack';

describe('resolveExternalRouteStack', () => {
    it('keeps routed account setup screens available for unlocked wallets', () => {
        const state = makePopupState({ hasVault: true, isLocked: false });

        expect(resolveExternalRouteStack('account-ledger', state)).toEqual(['home', 'add-account', 'account-ledger']);
        expect(resolveExternalRouteStack('account-vault', state)).toEqual(['home', 'add-account', 'account-vault']);
    });

    it('routes locked wallets to unlock instead of account setup screens', () => {
        const state = makePopupState({ hasVault: true, isLocked: true });

        expect(resolveExternalRouteStack('account-ledger', state)).toEqual(['unlock']);
        expect(resolveExternalRouteStack('account-vault', state)).toEqual(['unlock']);
    });

    it('routes missing vault state to welcome instead of account setup screens', () => {
        const state = makePopupState({ hasVault: false, isLocked: true });

        expect(resolveExternalRouteStack('account-ledger', state)).toEqual(['welcome']);
        expect(resolveExternalRouteStack('account-vault', state)).toEqual(['welcome']);
    });

    it('keeps onboarding routes available before a vault exists', () => {
        const state = makePopupState({ hasVault: false, isLocked: true });

        expect(resolveExternalRouteStack('create-password', state)).toEqual(['create-password']);
        expect(resolveExternalRouteStack('restore-backup', state)).toEqual(['restore-backup']);
    });
});
