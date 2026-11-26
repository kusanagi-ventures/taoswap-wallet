/**
 * Unit tests for default account label builders.
 */
import { describe, expect, it } from 'vitest';
import { KIND } from '../types';
import {
    ledgerAccountLabel,
    nextSoftwareAccountIndex,
    nextVaultAccountIndex,
    softwareAccountLabel,
    vaultAccountLabel,
} from '../account-labels';

describe('nextSoftwareAccountIndex', () => {
    it('returns the next index from total account count', () => {
        expect(nextSoftwareAccountIndex(0)).toBe(1);
        expect(nextSoftwareAccountIndex(2)).toBe(3);
    });
});

describe('softwareAccountLabel', () => {
    it('formats indexed software labels', () => {
        expect(softwareAccountLabel(1)).toBe('Account 1');
        expect(softwareAccountLabel(3)).toBe('Account 3');
    });
});

describe('vaultAccountLabel', () => {
    it('formats indexed vault labels', () => {
        expect(vaultAccountLabel(1)).toBe('Vault Account 1');
        expect(vaultAccountLabel(2)).toBe('Vault Account 2');
    });
});

describe('ledgerAccountLabel', () => {
    it('formats indexed ledger labels', () => {
        expect(ledgerAccountLabel(0)).toBe('Ledger 0');
        expect(ledgerAccountLabel(2)).toBe('Ledger 2');
    });
});

describe('nextVaultAccountIndex', () => {
    it('counts only qr_signer accounts', () => {
        const accounts = [
            { signer: { kind: KIND.software } },
            { signer: { kind: KIND.qr_signer } },
            { signer: { kind: KIND.ledger } },
        ];
        expect(nextVaultAccountIndex(accounts)).toBe(2);
    });
});
