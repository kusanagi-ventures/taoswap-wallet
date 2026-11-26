/**
 * Unit tests for externally opened popup screen stacks.
 */
import { describe, expect, it } from 'vitest';
import { getInitialRoutedScreenStack } from '../routedScreenStack';

describe('getInitialRoutedScreenStack', () => {
    it('routes Ledger account setup through Add Account and Home', () => {
        expect(getInitialRoutedScreenStack('account-ledger')).toEqual(['home', 'add-account', 'account-ledger']);
    });

    it('routes Polkadot Vault account setup through Add Account and Home', () => {
        expect(getInitialRoutedScreenStack('account-vault')).toEqual(['home', 'add-account', 'account-vault']);
    });

    it('keeps unrelated routed screens as direct entries', () => {
        expect(getInitialRoutedScreenStack('settings')).toEqual(['settings']);
    });
});
