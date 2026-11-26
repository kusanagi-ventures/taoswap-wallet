import type { PendingAnnouncement } from '../shared/types';
import { KIND } from '../shared/types';
import { hasCapability } from './capabilities';
import { findAccountByAddress } from '../shared/identity';

type AnnouncementAccount = {
    address: string;
    signer: { kind: string; signatories?: string[] };
};

export type AnnouncementWithdrawRoute = 'direct' | 'multisig';

export interface SupportedAnnouncementActions {
    withdraw: { route: AnnouncementWithdrawRoute; signerAddress: string } | null;
    reject: { signerAddress: string } | null;
}

/** Resolves the cancellation routes the unlocked wallet can actually sign for one stored announcement. */
export function resolveSupportedAnnouncementActions(
    announcement: Pick<PendingAnnouncement, 'delegateAddress' | 'realAddress'>,
    accounts: readonly AnnouncementAccount[],
): SupportedAnnouncementActions {
    const delegate = findAccountByAddress(accounts, announcement.delegateAddress);
    const real = findAccountByAddress(accounts, announcement.realAddress);

    let withdraw: SupportedAnnouncementActions['withdraw'] = null;
    if (delegate && hasCapability(delegate, 'can_sign')) {
        withdraw = { route: 'direct', signerAddress: delegate.address };
    } else if (delegate?.signer.kind === KIND.multisig) {
        const signatories = delegate.signer.signatories ?? [];
        const hasSignatory = signatories.some((address) => {
            const account = findAccountByAddress(accounts, address);
            return account !== undefined && hasCapability(account, 'can_be_multisig_signatory');
        });
        if (hasSignatory && real) withdraw = { route: 'multisig', signerAddress: delegate.address };
    }

    const reject = real && hasCapability(real, 'can_sign') ? { signerAddress: real.address } : null;

    return { withdraw, reject };
}

export function listSupportedCancellationActions(actions: SupportedAnnouncementActions): Array<'withdraw' | 'reject'> {
    return [...(actions.withdraw ? (['withdraw'] as const) : []), ...(actions.reject ? (['reject'] as const) : [])];
}
