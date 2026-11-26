/**
 * Shared navigation helper: navigate to an account's detail screen.
 */
import { push, switchTab } from './navigate';
import { selectAccount, selectedProxyDetailId } from './store';
import { isMultisig, isPureProxy } from '../../shared/types';
import type { VaultAccountPublicInfo } from '../../shared/types';

export function navigateToAccount(account: VaultAccountPublicInfo): void {
    if (isMultisig(account)) {
        selectAccount(account.address);
        push('multisig-details');
    } else if (isPureProxy(account)) {
        selectedProxyDetailId.value = account.address;
        push('pure-proxy-details');
    } else {
        selectAccount(account.address);
        switchTab('home');
    }
}

/**
 * Navigate to a freshly added/imported account, resolved by address from the
 * latest accounts snapshot. Activates the account globally and lands on its
 * home/detail screen via {@link navigateToAccount}. No-op when the address is
 * absent from the snapshot.
 */
export function navigateToAccountByAddress(
    accounts: VaultAccountPublicInfo[],
    address: string | null | undefined,
): void {
    if (!address) return;
    const account = accounts.find((a) => a.address === address);
    if (account) navigateToAccount(account);
}
