/**
 * Fine-grained capability checks per account kind (sign, dApp, proxy, etc.).
 */
import { KIND } from '../shared/types';
import { isPostQuantumProfile } from './subtensor-crypto/types';

type AccountLike = { signer: { kind: string }; cryptoType?: string };

/** What an account is allowed to do in the UI and background. */
export type AccountCapability =
    | 'can_sign'
    | 'can_sign_raw'
    | 'can_send_direct'
    | 'can_connect_dapp'
    | 'can_sign_dapp_payload'
    | 'can_be_proxy_delegate'
    | 'can_be_proxy_real'
    | 'can_be_pure_controller'
    | 'can_be_multisig_signatory'
    | 'can_export_seed'
    | 'can_receive';

/** Optional context that influences capability resolution. */
export interface CapabilityContext {
    developerMode?: boolean;
}

/** Returns whether `account` may perform `cap`. */
export function hasCapability(account: AccountLike, cap: AccountCapability, ctx?: CapabilityContext): boolean {
    const sk = account.signer.kind;
    const canSign = sk === KIND.software || sk === KIND.ledger || sk === KIND.qr_signer || sk === KIND.dev;
    const isDev = sk === KIND.dev;

    switch (cap) {
        case 'can_sign':
            return canSign;
        case 'can_sign_raw':
            return canSign && !isPostQuantumProfile(account.cryptoType);
        case 'can_send_direct':
            return canSign;
        case 'can_connect_dapp':
            return (
                (canSign && !isDev) ||
                sk === KIND.pure_proxy ||
                sk === KIND.multisig ||
                (sk === KIND.watch_only && !!ctx?.developerMode)
            );
        case 'can_sign_dapp_payload':
            return canSign && !isDev;
        case 'can_be_proxy_delegate':
            return canSign || sk === KIND.multisig;
        case 'can_be_proxy_real':
            return canSign;
        case 'can_be_pure_controller':
            return canSign || sk === KIND.multisig;
        case 'can_be_multisig_signatory':
            return canSign;
        case 'can_export_seed':
            return sk === KIND.software;
        case 'can_receive':
            return true;
    }
}

/** Accounts in `accounts` that satisfy `capability`. */
export function getEligibleAccounts<T extends AccountLike>(
    accounts: T[],
    capability: AccountCapability,
    ctx?: CapabilityContext,
): T[] {
    return accounts.filter((a) => hasCapability(a, capability, ctx));
}
