/**
 * Signer-aware UI helpers: button variant, icon, badge type, filter key.
 * Keeps UI components free from signer-behavior internals.
 */
import type { ComponentChild } from 'preact';
import { KIND } from '../../shared/types';
import type { ButtonVariant } from '../components/AlertSheet';
import { LedgerIcon, VaultIcon } from '../components/icons';

type AccountLike = { signer: { kind: string } };

/** Returns the appropriate Button variant for a given account's signer kind. */
export function signerButtonVariant(account: AccountLike): ButtonVariant {
    if (account.signer.kind === KIND.ledger) return 'ledger';
    if (account.signer.kind === KIND.qr_signer) return 'vault' as ButtonVariant;
    return 'primary';
}

/** Returns a device icon element for the signer kind, or null for software/unknown. */
export function signerButtonIcon(account: AccountLike | null | undefined): ComponentChild {
    if (!account) return null;
    if (account.signer.kind === KIND.ledger) return <LedgerIcon size={16} />;
    if (account.signer.kind === KIND.qr_signer) return <VaultIcon size={16} />;
    return null;
}
