import type { PendingMultisigOp, VaultAccountPublicInfo, MultisigSigner } from './types';
import { KIND } from './types';
import { hasCapability } from '../domain/capabilities';

/**
 * Stable empty ops array for `pendingMultisigOps?.[addr] ?? EMPTY_PENDING_OPS` fallbacks.
 * Inlining `?? []` creates a NEW array identity on every render, which cascades through
 * `useMemo`/`useEffect` identity checks into setState-per-render — an infinite render
 * loop that froze and eventually crashed the popup whenever a multisig screen mounted
 * before the first pending reconcile populated the address key.
 */
export const EMPTY_PENDING_OPS: PendingMultisigOp[] = [];

/** Stable empty map for `state.pendingMultisigOps ?? EMPTY_PENDING_OPS_MAP` fallbacks (same identity rule as above). */
export const EMPTY_PENDING_OPS_MAP: Record<string, PendingMultisigOp[]> = {};

/** True when one approval only submits an operation of this account: the chain runs it once enough signatories have approved. */
export function awaitsOtherApprovals(account: VaultAccountPublicInfo | null | undefined): boolean {
    return account?.signer.kind === KIND.multisig && (account.signer as MultisigSigner).threshold > 1;
}

export function filterActionableOps(
    ops: PendingMultisigOp[],
    localSignatoryAddresses: string[],
    threshold: number,
): PendingMultisigOp[] {
    return ops.filter((op) => {
        const canApprove = localSignatoryAddresses.some((a) => !op.approvals.includes(a));
        const canCancel = localSignatoryAddresses.some((a) => a === op.depositor);
        const allApproved = op.approvals.length >= threshold;
        return canApprove || canCancel || (allApproved && localSignatoryAddresses.length > 0);
    });
}

/**
 * Addresses of the multisig's signatories that are locally held and can sign
 * (i.e. hold `can_be_multisig_signatory`). Empty for non-multisig accounts.
 */
export function localSignatoryAddresses(
    multisig: VaultAccountPublicInfo,
    accounts: readonly VaultAccountPublicInfo[],
): string[] {
    if (multisig.signer.kind !== KIND.multisig) return [];
    const signatories = (multisig.signer as MultisigSigner).signatories;
    return accounts
        .filter((a) => signatories.includes(a.address) && hasCapability(a, 'can_be_multisig_signatory'))
        .map((a) => a.address);
}

/** Multisig accounts the user can act on (has at least one locally-held signatory). */
export function getActionableMultisigs(accounts: readonly VaultAccountPublicInfo[]): VaultAccountPublicInfo[] {
    return accounts.filter((a) => a.signer.kind === KIND.multisig && localSignatoryAddresses(a, accounts).length > 0);
}

/** Number of pending ops on `multisig` the user can approve, cancel, or execute. */
export function countActionableOps(
    multisig: VaultAccountPublicInfo,
    accounts: readonly VaultAccountPublicInfo[],
    ops: PendingMultisigOp[],
): number {
    if (multisig.signer.kind !== KIND.multisig) return 0;
    const locals = localSignatoryAddresses(multisig, accounts);
    return filterActionableOps(ops, locals, (multisig.signer as MultisigSigner).threshold).length;
}
