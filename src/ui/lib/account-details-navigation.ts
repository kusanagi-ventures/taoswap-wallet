/**
 * Account details navigation: routing logic and summary helpers.
 */
import type { ProxyRelationship, VaultAccountPublicInfo } from '../../shared/types';
import { isLedger, isMultisig, isPureProxy, isQrSigner, KIND } from '../../shared/types';
import { push, type ScreenName } from './navigate';
import { selectedProxyDetailId } from './store';
import { i18n } from '../../i18n';

interface AccountDetailsContext {
    proxyRelationships: ProxyRelationship[];
}

/** Returns true if the account type has a dedicated details screen. */
export function hasAccountDetails(account: VaultAccountPublicInfo, ctx: AccountDetailsContext): boolean {
    if (isMultisig(account)) return true;
    if (isPureProxy(account)) return true;
    if (isLedger(account)) return true;
    if (isQrSigner(account)) return true;
    if (hasProxyRelationships(account, ctx.proxyRelationships)) return true;
    return false;
}

/** Navigates to the appropriate detail screen for the given account type. */
export function navigateToAccountDetails(account: VaultAccountPublicInfo, ctx: AccountDetailsContext): void {
    if (isMultisig(account)) {
        push('multisig-details');
        return;
    }
    if (isPureProxy(account)) {
        selectedProxyDetailId.value = account.address;
        push('pure-proxy-details');
        return;
    }
    if (isLedger(account)) {
        push('ledger-details');
        return;
    }
    if (isQrSigner(account)) {
        push('vault-details');
        return;
    }
    if (hasProxyRelationships(account, ctx.proxyRelationships)) {
        selectedProxyDetailId.value = account.address;
        push('proxy-details');
        return;
    }
}

/** Returns the target ScreenName (useful for tests / programmatic access). */
export function getAccountDetailsScreen(
    account: VaultAccountPublicInfo,
    ctx: AccountDetailsContext,
): ScreenName | null {
    if (isMultisig(account)) return 'multisig-details';
    if (isPureProxy(account)) return 'pure-proxy-details';
    if (isLedger(account)) return 'ledger-details';
    if (isQrSigner(account)) return 'vault-details';
    if (hasProxyRelationships(account, ctx.proxyRelationships)) return 'proxy-details';
    return null;
}

function hasProxyRelationships(account: VaultAccountPublicInfo, rels: ProxyRelationship[]): boolean {
    return rels.some((r) => r.kind === KIND.proxy && r.realAddress === account.address);
}

/** Icon kind for the account details row (maps to specific icons in UI). */
export type AccountDetailsIconKind = 'multisig' | 'pure-proxy' | 'ledger' | 'vault' | 'proxy';

/** Returns the icon kind to display for this account's details row. */
export function getAccountDetailsIconKind(
    account: VaultAccountPublicInfo,
    ctx: AccountDetailsContext,
): AccountDetailsIconKind | null {
    if (isMultisig(account)) return 'multisig';
    if (isPureProxy(account)) return 'pure-proxy';
    if (isLedger(account)) return 'ledger';
    if (isQrSigner(account)) return 'vault';
    if (hasProxyRelationships(account, ctx.proxyRelationships)) return 'proxy';
    return null;
}

/** A single navigable detail option for the account. */
export interface AccountDetailOption {
    kind: AccountDetailsIconKind;
    label: string;
    screen: ScreenName;
}

/** Returns ALL available detail options for the account (used when >1 to show a picker). */
export function getAvailableAccountDetailOptions(
    account: VaultAccountPublicInfo,
    ctx: AccountDetailsContext,
): AccountDetailOption[] {
    const options: AccountDetailOption[] = [];

    if (isMultisig(account) && account.signer.kind === KIND.multisig) {
        options.push({
            kind: 'multisig',
            label: `Multisig ${i18n.t('common:details')}`,
            screen: 'multisig-details',
        });
    }
    if (isPureProxy(account)) {
        options.push({
            kind: 'pure-proxy',
            label: `Pure Proxy ${i18n.t('common:details')}`,
            screen: 'pure-proxy-details',
        });
    }
    if (isLedger(account) && account.signer.kind === KIND.ledger) {
        options.push({
            kind: 'ledger',
            label: `Ledger ${i18n.t('common:details')}`,
            screen: 'ledger-details',
        });
    }
    if (isQrSigner(account)) {
        options.push({ kind: 'vault', label: `Polkadot Vault ${i18n.t('common:details')}`, screen: 'vault-details' });
    }
    if (hasProxyRelationships(account, ctx.proxyRelationships)) {
        options.push({ kind: 'proxy', label: `Proxy ${i18n.t('common:details')}`, screen: 'proxy-details' });
    }

    return options;
}

/** Navigate to a specific detail option (sets selectedProxyDetailId as needed). */
export function navigateToDetailOption(option: AccountDetailOption, address: string): void {
    if (option.screen === 'pure-proxy-details' || option.screen === 'proxy-details') {
        selectedProxyDetailId.value = address;
    }
    push(option.screen);
}
