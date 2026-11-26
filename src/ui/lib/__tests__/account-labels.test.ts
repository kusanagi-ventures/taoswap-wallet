/**
 * Unit tests for localized default account labels.
 */
// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { initLanguage } from '../../../i18n';
import { defaultSoftwareAccountLabel, defaultVaultAccountLabel, defaultLedgerAccountLabel } from '../account-labels';
import { KIND } from '../../../shared/types';
import { nextVaultAccountIndex, EMPTY_ACCOUNTS } from '../../../shared/account-labels';

beforeAll(async () => {
    await initLanguage();
});

describe('defaultSoftwareAccountLabel', () => {
    it('returns Account 1 for empty wallet', () => {
        expect(defaultSoftwareAccountLabel(0)).toBe('Account 1');
    });

    it('increments index from existing count', () => {
        expect(defaultSoftwareAccountLabel(2)).toBe('Account 3');
    });
});

describe('defaultVaultAccountLabel', () => {
    it('returns Vault Account 1 when no qr_signer accounts exist', () => {
        expect(defaultVaultAccountLabel([])).toBe('Vault Account 1');
        expect(defaultVaultAccountLabel(EMPTY_ACCOUNTS)).toBe('Vault Account 1');
    });

    it('counts only qr_signer accounts for the next index', () => {
        const accounts = [
            { signer: { kind: KIND.software } },
            { signer: { kind: KIND.qr_signer } },
            { signer: { kind: KIND.ledger } },
            { signer: { kind: KIND.qr_signer } },
        ];
        expect(defaultVaultAccountLabel(accounts)).toBe('Vault Account 3');
        expect(nextVaultAccountIndex(accounts)).toBe(3);
    });
});

describe('defaultLedgerAccountLabel', () => {
    it('returns localized Ledger index label', () => {
        expect(defaultLedgerAccountLabel(0)).toBe('Ledger 0');
        expect(defaultLedgerAccountLabel(2)).toBe('Ledger 2');
    });
});
