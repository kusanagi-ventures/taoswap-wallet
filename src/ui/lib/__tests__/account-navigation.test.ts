/**
 * Unit tests for account-navigation.ts
 */
// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { KIND, type VaultAccountPublicInfo } from '../../../shared/types';

const { pushMock, switchTabMock, selectAccountMock } = vi.hoisted(() => ({
    pushMock: vi.fn(),
    switchTabMock: vi.fn(),
    selectAccountMock: vi.fn(),
}));

vi.mock('../navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
    switchTab: (...args: unknown[]) => switchTabMock(...args),
}));

vi.mock('../store', () => ({
    selectAccount: (...args: unknown[]) => selectAccountMock(...args),
    selectedProxyDetailId: { value: null as string | null },
}));

import { navigateToAccount, navigateToAccountByAddress } from '../account-navigation';
import { selectedProxyDetailId } from '../store';

function makeAccount(
    kind: string,
    address = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
): VaultAccountPublicInfo {
    const base: VaultAccountPublicInfo = {
        id: 'test',
        label: 'Test',
        address,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    };
    if (kind === KIND.multisig) {
        return { ...base, signer: { kind: KIND.multisig, signatories: [], threshold: 2 } };
    }
    if (kind === KIND.pure_proxy) {
        return { ...base, signer: { kind: KIND.pure_proxy } };
    }
    return { ...base, signer: { kind } as any };
}

describe('navigateToAccount', () => {
    beforeEach(() => {
        pushMock.mockClear();
        switchTabMock.mockClear();
        selectAccountMock.mockClear();
        selectedProxyDetailId.value = null;
    });

    it('navigates to multisig-details for multisig accounts', () => {
        const account = makeAccount(KIND.multisig, '5Addr1');
        navigateToAccount(account);

        expect(selectAccountMock).toHaveBeenCalledWith('5Addr1');
        expect(pushMock).toHaveBeenCalledWith('multisig-details');
        expect(selectedProxyDetailId.value).toBeNull();
    });

    it('navigates to pure-proxy-details for pure proxy accounts', () => {
        const account = makeAccount(KIND.pure_proxy, '5Addr2');
        navigateToAccount(account);

        expect(selectAccountMock).not.toHaveBeenCalled();
        expect(selectedProxyDetailId.value).toBe('5Addr2');
        expect(pushMock).toHaveBeenCalledWith('pure-proxy-details');
    });

    it('selects account and switches to home for regular accounts', () => {
        const account = makeAccount(KIND.software, '5Addr3');
        navigateToAccount(account);

        expect(selectAccountMock).toHaveBeenCalledWith('5Addr3');
        expect(switchTabMock).toHaveBeenCalledWith('home');
        expect(pushMock).not.toHaveBeenCalled();
        expect(selectedProxyDetailId.value).toBeNull();
    });
});

describe('navigateToAccountByAddress', () => {
    beforeEach(() => {
        pushMock.mockClear();
        switchTabMock.mockClear();
        selectAccountMock.mockClear();
        selectedProxyDetailId.value = null;
    });

    it('resolves a regular account by address and routes home', () => {
        const accounts = [makeAccount(KIND.software, '5Addr1'), makeAccount(KIND.software, '5Addr2')];
        navigateToAccountByAddress(accounts, '5Addr2');

        expect(selectAccountMock).toHaveBeenCalledWith('5Addr2');
        expect(switchTabMock).toHaveBeenCalledWith('home');
        expect(pushMock).not.toHaveBeenCalled();
    });

    it('routes a multisig account to its detail screen', () => {
        const accounts = [makeAccount(KIND.multisig, '5Msig')];
        navigateToAccountByAddress(accounts, '5Msig');

        expect(selectAccountMock).toHaveBeenCalledWith('5Msig');
        expect(pushMock).toHaveBeenCalledWith('multisig-details');
    });

    it('is a no-op when the address is absent from the snapshot', () => {
        const accounts = [makeAccount(KIND.software, '5Addr1')];
        navigateToAccountByAddress(accounts, '5Missing');

        expect(selectAccountMock).not.toHaveBeenCalled();
        expect(switchTabMock).not.toHaveBeenCalled();
        expect(pushMock).not.toHaveBeenCalled();
    });

    it('is a no-op for a null or undefined address', () => {
        const accounts = [makeAccount(KIND.software, '5Addr1')];
        navigateToAccountByAddress(accounts, null);
        navigateToAccountByAddress(accounts, undefined);

        expect(selectAccountMock).not.toHaveBeenCalled();
        expect(switchTabMock).not.toHaveBeenCalled();
        expect(pushMock).not.toHaveBeenCalled();
    });
});
