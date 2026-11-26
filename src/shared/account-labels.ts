/**
 * Single source of truth for default account label indices, i18n keys, and English domain fallbacks.
 */
import { isQrSigner } from './types';

/** Accounts list for onboarding flows where the wallet is still empty. */
export const EMPTY_ACCOUNTS: readonly { signer: { kind: string } }[] = [];

/** i18n keys for localized default account labels in popup UI. */
export const ACCOUNT_LABEL_KEYS = {
    software: 'accounts:defaultAccountLabel',
    vault: 'accounts:vault.defaultAccountLabel',
    ledger: 'onboarding:ledger.accountDefaultLabel',
} as const;

export function nextSoftwareAccountIndex(existingAccountCount: number): number {
    return existingAccountCount + 1;
}

export function nextVaultAccountIndex(accounts: readonly { signer: { kind: string } }[]): number {
    return accounts.filter(isQrSigner).length + 1;
}

/** English fallback for domain/background when no UI label is provided. */
export function softwareAccountLabel(index: number): string {
    return `Account ${index}`;
}

export function vaultAccountLabel(index: number): string {
    return `Vault Account ${index}`;
}

export function ledgerAccountLabel(index: number): string {
    return `Ledger ${index}`;
}
