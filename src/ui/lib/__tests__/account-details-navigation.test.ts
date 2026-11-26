/**
 * Unit tests for account-details-navigation.ts
 */
// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { KIND, type VaultAccountPublicInfo, type ProxyRelationship } from '../../../shared/types';

const { pushMock } = vi.hoisted(() => ({
    pushMock: vi.fn(),
}));

vi.mock('../navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
}));

vi.mock('../store', () => ({
    selectedProxyDetailId: { value: null as string | null },
}));

vi.mock('../../../i18n', () => ({
    i18n: { t: (key: string) => key.split(':').pop() },
}));

import {
    hasAccountDetails,
    navigateToAccountDetails,
    getAccountDetailsScreen,
    getAccountDetailsIconKind,
    getAvailableAccountDetailOptions,
    navigateToDetailOption,
} from '../account-details-navigation';
import { selectedProxyDetailId } from '../store';

function makeAccount(
    kind: string,
    address = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    extra?: Record<string, unknown>,
): VaultAccountPublicInfo {
    const base: VaultAccountPublicInfo = {
        id: 'test',
        label: 'Test',
        address,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    };
    if (kind === KIND.multisig) {
        return { ...base, signer: { kind: KIND.multisig, signatories: ['5A', '5B', '5C'], threshold: 2 } };
    }
    if (kind === KIND.pure_proxy) {
        return { ...base, signer: { kind: KIND.pure_proxy } };
    }
    if (kind === KIND.ledger) {
        return {
            ...base,
            signer: {
                kind: KIND.ledger,
                publicKeyHex: '0xabc123',
                derivationPath: "m/44'/354'/0'/0'/0'",
                ledgerAccountIndex: 2,
                ledgerAddressOffset: 0,
                ledgerDeviceName: 'Ledger Nano X',
                ledgerKeyHint: 'a3f2b1c4',
                ...extra,
            },
        };
    }
    if (kind === KIND.qr_signer) {
        return { ...base, signer: { kind: KIND.qr_signer, publicKeyHex: '0xdef456' } };
    }
    return { ...base, signer: { kind } as any };
}

function makeProxyRel(realAddress: string, delegateAddress = '5Delegate'): ProxyRelationship {
    return {
        id: 'rel-1',
        kind: KIND.proxy,
        realAddress,
        delegateAddress,
        proxyType: 'Any',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        verified: true,
        realPaysFee: false,
    };
}

const NO_PROXY_RELS: ProxyRelationship[] = [];

describe('hasAccountDetails', () => {
    it('returns true for multisig accounts', () => {
        const account = makeAccount(KIND.multisig);
        expect(hasAccountDetails(account, { proxyRelationships: NO_PROXY_RELS })).toBe(true);
    });

    it('returns true for pure proxy accounts', () => {
        const account = makeAccount(KIND.pure_proxy);
        expect(hasAccountDetails(account, { proxyRelationships: NO_PROXY_RELS })).toBe(true);
    });

    it('returns true for ledger accounts', () => {
        const account = makeAccount(KIND.ledger);
        expect(hasAccountDetails(account, { proxyRelationships: NO_PROXY_RELS })).toBe(true);
    });

    it('returns true for vault (qr_signer) accounts', () => {
        const account = makeAccount(KIND.qr_signer);
        expect(hasAccountDetails(account, { proxyRelationships: NO_PROXY_RELS })).toBe(true);
    });

    it('returns true for accounts with proxy relationships', () => {
        const account = makeAccount(KIND.software, '5Real');
        const rels = [makeProxyRel('5Real')];
        expect(hasAccountDetails(account, { proxyRelationships: rels })).toBe(true);
    });

    it('returns false for software accounts without proxy relationships', () => {
        const account = makeAccount(KIND.software);
        expect(hasAccountDetails(account, { proxyRelationships: NO_PROXY_RELS })).toBe(false);
    });

    it('returns false for watch-only accounts', () => {
        const account = makeAccount(KIND.watch_only);
        expect(hasAccountDetails(account, { proxyRelationships: NO_PROXY_RELS })).toBe(false);
    });

    it('returns false for dev accounts', () => {
        const account = makeAccount(KIND.dev);
        expect(hasAccountDetails(account, { proxyRelationships: NO_PROXY_RELS })).toBe(false);
    });

    it('ignores proxy relationships where account is delegate (not real)', () => {
        const account = makeAccount(KIND.software, '5Delegate');
        const rels = [makeProxyRel('5OtherReal', '5Delegate')];
        expect(hasAccountDetails(account, { proxyRelationships: rels })).toBe(false);
    });
});

describe('getAccountDetailsScreen', () => {
    it('returns multisig-details for multisig', () => {
        const account = makeAccount(KIND.multisig);
        expect(getAccountDetailsScreen(account, { proxyRelationships: NO_PROXY_RELS })).toBe('multisig-details');
    });

    it('returns pure-proxy-details for pure proxy', () => {
        const account = makeAccount(KIND.pure_proxy);
        expect(getAccountDetailsScreen(account, { proxyRelationships: NO_PROXY_RELS })).toBe('pure-proxy-details');
    });

    it('returns proxy-details for accounts with proxy rels', () => {
        const account = makeAccount(KIND.software, '5Real');
        const rels = [makeProxyRel('5Real')];
        expect(getAccountDetailsScreen(account, { proxyRelationships: rels })).toBe('proxy-details');
    });

    it('returns ledger-details for ledger', () => {
        const account = makeAccount(KIND.ledger);
        expect(getAccountDetailsScreen(account, { proxyRelationships: NO_PROXY_RELS })).toBe('ledger-details');
    });

    it('returns vault-details for qr_signer', () => {
        const account = makeAccount(KIND.qr_signer);
        expect(getAccountDetailsScreen(account, { proxyRelationships: NO_PROXY_RELS })).toBe('vault-details');
    });

    it('returns null for software without proxy', () => {
        const account = makeAccount(KIND.software);
        expect(getAccountDetailsScreen(account, { proxyRelationships: NO_PROXY_RELS })).toBeNull();
    });
});

describe('navigateToAccountDetails', () => {
    beforeEach(() => {
        pushMock.mockClear();
        selectedProxyDetailId.value = null;
    });

    it('navigates to multisig-details for multisig', () => {
        const account = makeAccount(KIND.multisig);
        navigateToAccountDetails(account, { proxyRelationships: NO_PROXY_RELS });
        expect(pushMock).toHaveBeenCalledWith('multisig-details');
    });

    it('sets selectedProxyDetailId and navigates to pure-proxy-details', () => {
        const account = makeAccount(KIND.pure_proxy, '5PureAddr');
        navigateToAccountDetails(account, { proxyRelationships: NO_PROXY_RELS });
        expect(selectedProxyDetailId.value).toBe('5PureAddr');
        expect(pushMock).toHaveBeenCalledWith('pure-proxy-details');
    });

    it('sets selectedProxyDetailId and navigates to proxy-details for proxy rels', () => {
        const account = makeAccount(KIND.software, '5ProxyReal');
        const rels = [makeProxyRel('5ProxyReal')];
        navigateToAccountDetails(account, { proxyRelationships: rels });
        expect(selectedProxyDetailId.value).toBe('5ProxyReal');
        expect(pushMock).toHaveBeenCalledWith('proxy-details');
    });

    it('navigates to ledger-details for ledger', () => {
        const account = makeAccount(KIND.ledger);
        navigateToAccountDetails(account, { proxyRelationships: NO_PROXY_RELS });
        expect(pushMock).toHaveBeenCalledWith('ledger-details');
    });

    it('navigates to vault-details for qr_signer', () => {
        const account = makeAccount(KIND.qr_signer);
        navigateToAccountDetails(account, { proxyRelationships: NO_PROXY_RELS });
        expect(pushMock).toHaveBeenCalledWith('vault-details');
    });

    it('does not navigate for software without proxy rels', () => {
        const account = makeAccount(KIND.software);
        navigateToAccountDetails(account, { proxyRelationships: NO_PROXY_RELS });
        expect(pushMock).not.toHaveBeenCalled();
    });

    it('prioritizes ledger-details over proxy-details when ledger has proxy rels', () => {
        const account = makeAccount(KIND.ledger, '5LedgerWithProxy');
        const rels = [makeProxyRel('5LedgerWithProxy')];
        navigateToAccountDetails(account, { proxyRelationships: rels });
        expect(pushMock).toHaveBeenCalledWith('ledger-details');
        expect(selectedProxyDetailId.value).toBeNull();
    });

    it('prioritizes vault-details over proxy-details when vault has proxy rels', () => {
        const account = makeAccount(KIND.qr_signer, '5VaultWithProxy');
        const rels = [makeProxyRel('5VaultWithProxy')];
        navigateToAccountDetails(account, { proxyRelationships: rels });
        expect(pushMock).toHaveBeenCalledWith('vault-details');
        expect(selectedProxyDetailId.value).toBeNull();
    });
});

describe('getAccountDetailsIconKind', () => {
    it('returns "multisig" for multisig accounts', () => {
        const account = makeAccount(KIND.multisig);
        expect(getAccountDetailsIconKind(account, { proxyRelationships: NO_PROXY_RELS })).toBe('multisig');
    });

    it('returns "pure-proxy" for pure proxy accounts', () => {
        const account = makeAccount(KIND.pure_proxy);
        expect(getAccountDetailsIconKind(account, { proxyRelationships: NO_PROXY_RELS })).toBe('pure-proxy');
    });

    it('returns "ledger" for ledger accounts (even with proxy rels)', () => {
        const account = makeAccount(KIND.ledger, '5LedgerAddr');
        const rels = [makeProxyRel('5LedgerAddr')];
        expect(getAccountDetailsIconKind(account, { proxyRelationships: rels })).toBe('ledger');
    });

    it('returns "vault" for vault accounts (even with proxy rels)', () => {
        const account = makeAccount(KIND.qr_signer, '5VaultAddr');
        const rels = [makeProxyRel('5VaultAddr')];
        expect(getAccountDetailsIconKind(account, { proxyRelationships: rels })).toBe('vault');
    });

    it('returns "proxy" for software accounts with proxy rels', () => {
        const account = makeAccount(KIND.software, '5Real');
        const rels = [makeProxyRel('5Real')];
        expect(getAccountDetailsIconKind(account, { proxyRelationships: rels })).toBe('proxy');
    });

    it('returns null for accounts without details', () => {
        const account = makeAccount(KIND.software);
        expect(getAccountDetailsIconKind(account, { proxyRelationships: NO_PROXY_RELS })).toBeNull();
    });
});

describe('getAvailableAccountDetailOptions', () => {
    it('returns single option for ledger without proxy', () => {
        const account = makeAccount(KIND.ledger);
        const options = getAvailableAccountDetailOptions(account, { proxyRelationships: NO_PROXY_RELS });
        expect(options).toHaveLength(1);
        expect(options[0].kind).toBe('ledger');
        expect(options[0].screen).toBe('ledger-details');
    });

    it('returns single option for vault without proxy', () => {
        const account = makeAccount(KIND.qr_signer);
        const options = getAvailableAccountDetailOptions(account, { proxyRelationships: NO_PROXY_RELS });
        expect(options).toHaveLength(1);
        expect(options[0].kind).toBe('vault');
        expect(options[0].screen).toBe('vault-details');
    });

    it('returns two options for ledger with proxy relationships', () => {
        const account = makeAccount(KIND.ledger, '5LedgerAddr');
        const rels = [makeProxyRel('5LedgerAddr')];
        const options = getAvailableAccountDetailOptions(account, { proxyRelationships: rels });
        expect(options).toHaveLength(2);
        expect(options[0].kind).toBe('ledger');
        expect(options[1].kind).toBe('proxy');
    });

    it('returns two options for vault with proxy relationships', () => {
        const account = makeAccount(KIND.qr_signer, '5VaultAddr');
        const rels = [makeProxyRel('5VaultAddr')];
        const options = getAvailableAccountDetailOptions(account, { proxyRelationships: rels });
        expect(options).toHaveLength(2);
        expect(options[0].kind).toBe('vault');
        expect(options[1].kind).toBe('proxy');
    });

    it('returns single option for multisig', () => {
        const account = makeAccount(KIND.multisig);
        const options = getAvailableAccountDetailOptions(account, { proxyRelationships: NO_PROXY_RELS });
        expect(options).toHaveLength(1);
        expect(options[0].kind).toBe('multisig');
        expect(options[0].label).toBe('Multisig details');
    });

    it('returns single option for software with proxy', () => {
        const account = makeAccount(KIND.software, '5Addr');
        const rels = [makeProxyRel('5Addr')];
        const options = getAvailableAccountDetailOptions(account, { proxyRelationships: rels });
        expect(options).toHaveLength(1);
        expect(options[0].kind).toBe('proxy');
    });

    it('returns empty array for software without proxy', () => {
        const account = makeAccount(KIND.software);
        const options = getAvailableAccountDetailOptions(account, { proxyRelationships: NO_PROXY_RELS });
        expect(options).toHaveLength(0);
    });
});

describe('navigateToDetailOption', () => {
    beforeEach(() => {
        pushMock.mockClear();
        selectedProxyDetailId.value = null;
    });

    it('navigates to ledger-details without setting selectedProxyDetailId', () => {
        navigateToDetailOption({ kind: 'ledger', label: 'Ledger details', screen: 'ledger-details' }, '5Addr');
        expect(pushMock).toHaveBeenCalledWith('ledger-details');
        expect(selectedProxyDetailId.value).toBeNull();
    });

    it('navigates to vault-details without setting selectedProxyDetailId', () => {
        navigateToDetailOption({ kind: 'vault', label: 'Polkadot Vault details', screen: 'vault-details' }, '5Addr');
        expect(pushMock).toHaveBeenCalledWith('vault-details');
        expect(selectedProxyDetailId.value).toBeNull();
    });

    it('sets selectedProxyDetailId for proxy-details', () => {
        navigateToDetailOption({ kind: 'proxy', label: 'Proxy details', screen: 'proxy-details' }, '5ProxyAddr');
        expect(pushMock).toHaveBeenCalledWith('proxy-details');
        expect(selectedProxyDetailId.value).toBe('5ProxyAddr');
    });

    it('sets selectedProxyDetailId for pure-proxy-details', () => {
        navigateToDetailOption(
            { kind: 'pure-proxy', label: 'Pure Proxy details', screen: 'pure-proxy-details' },
            '5PureAddr',
        );
        expect(pushMock).toHaveBeenCalledWith('pure-proxy-details');
        expect(selectedProxyDetailId.value).toBe('5PureAddr');
    });

    it('navigates to multisig-details without setting selectedProxyDetailId', () => {
        navigateToDetailOption({ kind: 'multisig', label: 'Multisig details', screen: 'multisig-details' }, '5Addr');
        expect(pushMock).toHaveBeenCalledWith('multisig-details');
        expect(selectedProxyDetailId.value).toBeNull();
    });
});
