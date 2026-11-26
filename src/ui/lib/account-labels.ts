/**
 * Localized default account labels for popup UI.
 */
import { i18n } from '../../i18n';
import { ACCOUNT_LABEL_KEYS, nextSoftwareAccountIndex, nextVaultAccountIndex } from '../../shared/account-labels';

export function defaultSoftwareAccountLabel(existingCount: number): string {
    return i18n.t(ACCOUNT_LABEL_KEYS.software, { index: nextSoftwareAccountIndex(existingCount) });
}

export function defaultVaultAccountLabel(accounts: readonly { signer: { kind: string } }[]): string {
    return i18n.t(ACCOUNT_LABEL_KEYS.vault, { index: nextVaultAccountIndex(accounts) });
}

export function defaultLedgerAccountLabel(accountIndex: number): string {
    return i18n.t(ACCOUNT_LABEL_KEYS.ledger, { index: accountIndex });
}
